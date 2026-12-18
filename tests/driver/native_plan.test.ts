// F6: plan nativo, merge por plataforma, orden de enlace y entorno.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse_manifest } from "../../src/project/manifest.ts";
import type { PackageRecord, ProjectLayout } from "../../src/project/layout.ts";
import { plan_native, runtime_env } from "../../src/driver/native.ts";
import type { NativePlan } from "../../src/driver/native.ts";
import { CODES } from "../../src/diagnostics/codes.ts";

function write_file(path: string, content = ""): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
}

function package_record(
  root: string,
  name: string,
  native_toml = "",
  requires: ReadonlyMap<string, PackageRecord> = new Map(),
): PackageRecord {
  const manifest_text = [
    "[package]",
    'name = "' + name + '"',
    'version = "0.1.0"',
    'type = "lib"',
    'kind = "cpp"',
    'entry = "src/lib.pengu"',
    native_toml,
    "",
  ].join("\n");
  write_file(join(root, "pengu.toml"), manifest_text);
  write_file(join(root, "src", "lib.pengu"), "realm " + name + "\n");
  const parsed = parse_manifest(join(root, "pengu.toml"), manifest_text);
  if (!parsed.ok) throw new Error(parsed.diagnostics.map((item) => item.message).join("\n"));
  return { id: "pkg:" + name, name, root, manifest: parsed.manifest, requires, dev: false, origin: "lock" };
}

function layout_of(root: PackageRecord, packages: readonly PackageRecord[]): ProjectLayout {
  return {
    root,
    packages,
    workspace: [],
    by_root: new Map(packages.map((pkg) => [pkg.root, pkg])),
    workspace_issues: new Map(),
  };
}

describe("plan_native", () => {
  test("hace merge base → os → arch y ordena el enlace", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_native_"));
    const dep = package_record(
      join(base, "dep"),
      "demo",
      [
        "[native]",
        'include_dirs = ["include"]',
        'lib_dirs = ["lib"]',
        'static_libs = ["lib/libdemo.a"]',
        'shared_libs = ["lib/libdemo.so"]',
        'links = ["m", "-Wl,--as-needed"]',
        "",
        "[native.linux]",
        'include_dirs = ["include/linux"]',
        'lib_dirs = ["lib/linux"]',
        "",
        "[native.linux.x86_64]",
        'static_libs = ["lib/linux/libarch.a"]',
      ].join("\n"),
    );
    for (const file of ["include/.keep", "include/linux/.keep", "lib/linux/.keep", "lib/libdemo.a", "lib/libdemo.so", "lib/linux/libarch.a"]) {
      write_file(join(dep.root, file));
    }
    const root = package_record(join(base, "app"), "app", "", new Map([["demo", dep]]));
    const plan = plan_native(layout_of(root, [root, dep]), "cpp", {
      platform: { os: "linux", arch: "x86_64" },
    });
    if (!plan.ok) throw new Error(plan.diagnostics.map((item) => item.message).join("\n"));
    expect(plan.plan.paths.include_dirs).toEqual([join(dep.root, "include"), join(dep.root, "include/linux")]);
    expect(plan.plan.paths.lib_dirs).toContain(join(dep.root, "lib/linux"));
    expect(plan.plan.link_args[0]?.startsWith("-L")).toBe(true);
    expect(plan.plan.link_args).toContain(join(dep.root, "lib/libdemo.a"));
    expect(plan.plan.link_args).toContain(join(dep.root, "lib/linux/libarch.a"));
    expect(plan.plan.link_args).toContain(join(dep.root, "lib/libdemo.so"));
    expect(plan.plan.link_args).toContain("-lm");
    expect(plan.plan.link_args).toContain("-Wl,--as-needed");
    expect(plan.plan.link_args.some((arg) => arg.startsWith("-Wl,-rpath,"))).toBe(true);
    expect(plan.plan.runtime_dirs).toContain(join(dep.root, "lib"));
  });

  test("deduplica rutas y no añade rpath en Windows", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_native_"));
    const dep = package_record(
      join(base, "dep"),
      "demo",
      '[native]\nlib_dirs = ["lib", "lib"]\nshared_libs = ["lib/demo.dll"]\n',
    );
    write_file(join(dep.root, "lib", "demo.dll"));
    const root = package_record(join(base, "app"), "app", "", new Map([["demo", dep]]));
    const plan = plan_native(layout_of(root, [root, dep]), "cpp", {
      platform: { os: "windows", arch: "x86_64" },
    });
    if (!plan.ok) throw new Error(plan.diagnostics.map((item) => item.message).join("\n"));
    expect(plan.plan.link_args.filter((arg) => arg === "-L" + join(dep.root, "lib"))).toHaveLength(1);
    expect(plan.plan.link_args.some((arg) => arg.startsWith("-Wl,-rpath,"))).toBe(false);
    expect(plan.plan.runtime_dirs).toContain(join(dep.root, "lib"));
  });

  test("una ruta inexistente es E0318", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_native_"));
    const root = package_record(join(base, "app"), "app", '[native]\ninclude_dirs = ["no-existe"]\n');
    const plan = plan_native(layout_of(root, [root]), "cpp");
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.diagnostics[0]?.code).toBe(CODES.native_path);
  });

  test("omite dependencias declaradas pero no importadas", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_native_"));
    const dep = package_record(join(base, "dep"), "demo", '[native]\ninclude_dirs = ["no-existe"]\n');
    const root = package_record(join(base, "app"), "app", "", new Map([["demo", dep]]));
    const layout = layout_of(root, [root, dep]);

    const pure = plan_native(layout, "cpp", { used_packages: new Set([root.id]) });
    expect(pure.ok).toBe(true);

    const imported = plan_native(layout, "cpp", { used_packages: new Set([root.id, dep.id]) });
    expect(imported.ok).toBe(false);
    if (!imported.ok) expect(imported.diagnostics[0]?.code).toBe(CODES.native_path);
  });

  test("un nombre suelto de librería se convierte en -l", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_native_"));
    const root = package_record(join(base, "app"), "app", '[native]\nstatic_libs = ["demo"]\nlinks = ["m"]\n');
    const plan = plan_native(layout_of(root, [root]), "cpp", {
      platform: { os: "linux", arch: "x86_64" },
    });
    if (!plan.ok) throw new Error(plan.diagnostics.map((item) => item.message).join("\n"));
    expect(plan.plan.link_args).toContain("-ldemo");
    expect(plan.plan.link_args).toContain("-lm");
  });

  test("linkage static-runtime añade los flags al inicio del enlace", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_native_"));
    const root = package_record(
      join(base, "app"),
      "app",
      '[native]\nlinkage = "static-runtime"\nlinks = ["m"]\n',
    );
    const plan = plan_native(layout_of(root, [root]), "cpp", {
      platform: { os: "linux", arch: "x86_64" },
    });
    if (!plan.ok) throw new Error(plan.diagnostics.map((item) => item.message).join("\n"));
    expect(plan.plan.linkage).toBe("static-runtime");
    expect(plan.plan.link_args.slice(0, 2)).toEqual(["-static-libstdc++", "-static-libgcc"]);
    expect(plan.plan.link_args).toContain("-lm");
  });

  test("linkage static rechaza shared_libs con E0810", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_native_"));
    const dep = package_record(
      join(base, "dep"),
      "demo",
      '[native]\nshared_libs = ["lib/libdemo.so"]\n',
    );
    write_file(join(dep.root, "lib", "libdemo.so"));
    const root = package_record(
      join(base, "app"),
      "app",
      '[native]\nlinkage = "static"\n',
      new Map([["demo", dep]]),
    );
    const plan = plan_native(layout_of(root, [root, dep]), "cpp", {
      platform: { os: "linux", arch: "x86_64" },
    });
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.diagnostics[0]?.code).toBe(CODES.native_build);
  });

  test("linkage distinto de system solo se admite en host Linux", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_native_"));
    const root = package_record(
      join(base, "app"),
      "app",
      '[native]\nlinkage = "static-runtime"\n',
    );
    const mac = plan_native(layout_of(root, [root]), "cpp", {
      platform: { os: "macos", arch: "aarch64" },
    });
    expect(mac.ok).toBe(false);
    if (!mac.ok) expect(mac.diagnostics[0]?.code).toBe(CODES.native_build);
    const lib = plan_native(layout_of(root, [root]), "cpp", {
      platform: { os: "linux", arch: "x86_64" },
      library: "shared",
    });
    expect(lib.ok).toBe(false);
    if (!lib.ok) expect(lib.diagnostics[0]?.code).toBe(CODES.native_build);
  });

  test("acepta defines, cflags, frameworks, link_args y fuentes Objective-C", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_native_"));
    const root = package_record(
      join(base, "app"),
      "app",
      [
        "[native.macos]",
        'objc_sources = ["native/glue.c"]',
        'defines = ["FOO=1"]',
        'cflags = ["-O0"]',
        'frameworks = ["Cocoa", "OpenGL"]',
        'link_args = ["-Wl,-dead_strip"]',
        "",
      ].join("\n"),
    );
    write_file(join(root.root, "native", "glue.c"), "#if !defined(FOO)\n#error\n#endif\n");
    const parsed = parse_manifest(
      join(root.root, "pengu.toml"),
      [
        "[package]",
        'name = "app"',
        'version = "0.1.0"',
        'type = "bin"',
        'kind = "cpp"',
        'entry = "src/main.pengu"',
        "",
        "[native.macos]",
        'objc_sources = ["native/glue.c"]',
        'defines = ["FOO=1"]',
        'cflags = ["-O0"]',
        'frameworks = ["Cocoa", "OpenGL"]',
        'link_args = ["-Wl,-dead_strip"]',
        "",
      ].join("\n"),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const layer = parsed.manifest.native.platforms.get("macos");
    expect(layer?.objc_sources).toEqual(["native/glue.c"]);
    expect(layer?.defines).toEqual(["FOO=1"]);
    expect(layer?.cflags).toEqual(["-O0"]);
    expect(layer?.frameworks).toEqual(["Cocoa", "OpenGL"]);
    expect(layer?.link_args).toEqual(["-Wl,-dead_strip"]);
  });

  test("las frameworks se emiten como pares -framework", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_native_"));
    const root = package_record(
      join(base, "app"),
      "app",
      '[native]\nframeworks = ["Cocoa", "OpenGL"]\nlink_args = ["-Wl,-dead_strip"]\n',
    );
    const plan = plan_native(layout_of(root, [root]), "cpp", {
      platform: { os: "macos", arch: "aarch64" },
    });
    if (!plan.ok) throw new Error(plan.diagnostics.map((item) => item.message).join("\n"));
    expect(plan.plan.link_args).toContain("-framework");
    expect(plan.plan.link_args).toContain("Cocoa");
    expect(plan.plan.link_args).toContain("OpenGL");
    expect(plan.plan.link_args).toContain("-Wl,-dead_strip");
  });

  test("cross ignora [native] raíz y aplica la capa de destino", () => {
    const base = mkdtempSync(join(tmpdir(), "pengu_native_"));
    const root = package_record(
      join(base, "app"),
      "app",
      '[native]\nlinks = ["hostonly"]\n[native.windows]\nlinks = ["user32"]\n',
    );
    const plan = plan_native(layout_of(root, [root]), "cpp", {
      platform: { os: "windows", arch: "x86_64", cross: true },
    });
    if (!plan.ok) throw new Error(plan.diagnostics.map((item) => item.message).join("\n"));
    expect(plan.plan.link_args).toContain("-luser32");
    expect(plan.plan.link_args).not.toContain("-lhostonly");
  });

  test("runtime_env conserva y deduplica el valor anterior", () => {
    const plan: NativePlan = {
      paths: { include_dirs: [], lib_dirs: [], static_libs: [], shared_libs: [], links: [], c_sources: [], objc_sources: [], defines: [], cflags: [], frameworks: [], link_args: [] },
      objects: [],
      link_args: [],
      runtime_dirs: ["/opt/demo/lib", "/opt/demo/lib"],
      linkage: "system",
      fingerprint: "x",
    };
    const env = runtime_env(plan, { LD_LIBRARY_PATH: "/usr/lib" });
    expect(env.LD_LIBRARY_PATH).toBe("/opt/demo/lib" + (process.platform === "win32" ? ";" : ":") + "/usr/lib");
  });
});
