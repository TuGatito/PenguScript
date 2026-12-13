// Plan nativo: [native] de la app y sus dependencias, fuentes C y enlace.
//
// El plan solo se construye para el target C++. El target JS ignora [native]
// por completo y no exige compilador de C.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, relative, resolve } from "node:path";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import { CODES } from "../diagnostics/codes.ts";
import type { NativeInfo, NativePaths } from "../project/manifest.ts";
import type { PackageRecord, ProjectLayout } from "../project/layout.ts";
import type { Target } from "./target.ts";
import { find_cc } from "./toolchain.ts";
import { link_flag } from "./link.ts";

export type NativeOS = "linux" | "windows" | "macos";
export type NativeArch = "x86_64" | "aarch64";

export interface NativePlan {
  readonly paths: NativePaths;
  readonly objects: readonly string[];
  readonly link_args: readonly string[];
  readonly runtime_dirs: readonly string[];
  readonly fingerprint: string;
}

export type NativeResult =
  | { readonly ok: true; readonly plan: NativePlan }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

export interface NativeOptions {
  readonly release?: boolean;
  readonly cc?: string;
  readonly platform?: { readonly os: NativeOS; readonly arch: NativeArch };
  // Paquetes realmente alcanzados por el grafo de módulos. Si se indica, las
  // dependencias declaradas pero no importadas no aportan rutas ni librerías.
  readonly used_packages?: ReadonlySet<string>;
}

interface ResolvedNative {
  readonly include_dirs: string[];
  readonly lib_dirs: string[];
  readonly static_args: string[];
  readonly shared_args: string[];
  readonly links: string[];
  readonly c_sources: string[];
}

const EMPTY_PATHS: NativePaths = {
  include_dirs: [],
  lib_dirs: [],
  static_libs: [],
  shared_libs: [],
  links: [],
  c_sources: [],
};

export function empty_native_plan(): NativePlan {
  return { paths: EMPTY_PATHS, objects: [], link_args: [], runtime_dirs: [], fingerprint: "" };
}

function default_platform(): { os: NativeOS; arch: NativeArch } {
  const os: NativeOS = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";
  const arch: NativeArch = process.arch === "arm64" || String(process.arch) === "aarch64" ? "aarch64" : "x86_64";
  return { os, arch };
}

function arch_keys(arch: NativeArch): readonly string[] {
  return arch === "aarch64" ? ["aarch64", "arm64"] : ["x86_64", "x64", "amd64"];
}

function combine_layers(layers: readonly NativeInfo[]): NativePaths {
  const out = {
    include_dirs: [] as string[],
    lib_dirs: [] as string[],
    static_libs: [] as string[],
    shared_libs: [] as string[],
    links: [] as string[],
    c_sources: [] as string[],
  };
  for (const layer of layers) {
    out.include_dirs.push(...layer.include_dirs);
    out.lib_dirs.push(...layer.lib_dirs);
    out.static_libs.push(...layer.static_libs);
    out.shared_libs.push(...layer.shared_libs);
    out.links.push(...layer.links);
    out.c_sources.push(...layer.c_sources);
  }
  out.links = [...new Set(out.links)];
  return out;
}

function merged_native(pkg: PackageRecord, platform: { os: NativeOS; arch: NativeArch }): NativePaths {
  const native = pkg.manifest.native;
  const layers: NativeInfo[] = [native];
  const os_layer = native.platforms.get(platform.os);
  if (os_layer !== undefined) {
    layers.push(os_layer);
    for (const key of arch_keys(platform.arch)) {
      const arch_layer = os_layer.architectures.get(key);
      if (arch_layer !== undefined) {
        layers.push(arch_layer);
        break;
      }
    }
  }
  return combine_layers(layers);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function is_bare_library(value: string): boolean {
  return !value.includes("/") && !value.includes("\\") && !value.includes(".");
}

function truncate(text: string): string {
  return text.trim().slice(-4000);
}

function path_error(pkg: PackageRecord, message: string, note: string): Diagnostic {
  return make_error(CODES.native_path, message, pkg.manifest.native.span, note);
}

function resolve_package_paths(
  pkg: PackageRecord,
  platform: { os: NativeOS; arch: NativeArch },
  diagnostics: Diagnostic[],
): ResolvedNative {
  const merged = merged_native(pkg, platform);
  const include_dirs: string[] = [];
  const lib_dirs: string[] = [];
  const static_args: string[] = [];
  const shared_args: string[] = [];
  const c_sources: string[] = [];

  for (const value of merged.include_dirs) {
    const path = resolve(pkg.root, value);
    let is_dir = false;
    try {
      is_dir = statSync(path).isDirectory();
    } catch {
      is_dir = false;
    }
    if (!is_dir) diagnostics.push(path_error(pkg, "directorio de include inexistente «" + value + "»", "revisa include_dirs en [native]"));
    else include_dirs.push(path);
  }
  for (const value of merged.lib_dirs) {
    const path = resolve(pkg.root, value);
    let is_dir = false;
    try {
      is_dir = statSync(path).isDirectory();
    } catch {
      is_dir = false;
    }
    if (!is_dir) diagnostics.push(path_error(pkg, "directorio de librerías inexistente «" + value + "»", "revisa lib_dirs en [native]"));
    else lib_dirs.push(path);
  }
  for (const [value, target] of [...merged.static_libs.map((item) => [item, static_args] as const), ...merged.shared_libs.map((item) => [item, shared_args] as const)]) {
    if (is_bare_library(value)) {
      target.push("-l" + value);
      continue;
    }
    const path = resolve(pkg.root, value);
    let is_file = false;
    try {
      is_file = statSync(path).isFile();
    } catch {
      is_file = false;
    }
    if (!is_file) diagnostics.push(path_error(pkg, "biblioteca inexistente «" + value + "»", "revisa static_libs/shared_libs en [native]"));
    else target.push(path);
  }
  for (const value of merged.c_sources) {
    const path = resolve(pkg.root, value);
    let is_file = false;
    try {
      is_file = statSync(path).isFile();
    } catch {
      is_file = false;
    }
    if (!is_file || !/\.(c|cc|cpp|cxx)$/i.test(path)) {
      diagnostics.push(path_error(pkg, "fuente C/C++ no válida «" + value + "»", "usa .c, .cc, .cpp o .cxx"));
    } else {
      c_sources.push(path);
    }
  }
  return {
    include_dirs,
    lib_dirs,
    static_args,
    shared_args,
    links: [...merged.links],
    c_sources,
  };
}

function collect_order(layout: ProjectLayout, used: ReadonlySet<string> | undefined): PackageRecord[] {
  const seen = new Set<string>();
  const order: PackageRecord[] = [];
  // Un paquete usado puede necesitar los artefactos nativos de sus
  // dependencias aunque su módulo no se importe (por ejemplo, un `.a` que
  // referencia un objeto de B). Por eso solo se filtra el primer nivel: las
  // dependencias directas no usadas se omiten, pero las de un paquete usado
  // se incluyen siempre.
  const visit = (pkg: PackageRecord, required: boolean): void => {
    if (seen.has(pkg.id)) return;
    if (!required && used !== undefined && !used.has(pkg.id)) return;
    seen.add(pkg.id);
    for (const dependency of pkg.requires.values()) visit(dependency, pkg.id === layout.root.id ? false : true);
    order.push(pkg);
  };
  visit(layout.root, true);
  return order;
}

function native_layer_declared(info: NativeInfo): boolean {
  if (
    info.include_dirs.length > 0 ||
    info.lib_dirs.length > 0 ||
    info.static_libs.length > 0 ||
    info.shared_libs.length > 0 ||
    info.links.length > 0 ||
    info.c_sources.length > 0
  ) {
    return true;
  }
  for (const layer of info.platforms.values()) {
    if (native_layer_declared(layer)) return true;
  }
  for (const layer of info.architectures.values()) {
    if (native_layer_declared(layer)) return true;
  }
  return false;
}

// Un build cruzado no puede reutilizar las rutas ni las bibliotecas del host.
// Esta comprobación permite rechazarlo con un diagnóstico claro en vez de
// intentar compilar `[native]` con el `cc` equivocado.
export function has_native_declarations(
  layout: ProjectLayout | undefined,
  used: ReadonlySet<string> | undefined,
): boolean {
  if (layout === undefined) return false;
  return collect_order(layout, used).some((pkg) => native_layer_declared(pkg.manifest.native));
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function object_path(layout: ProjectLayout, pkg: PackageRecord, source: string): string {
  const rel = relative(pkg.root, source);
  const safe = (rel === "" ? "source" : rel).replace(/[\\/]+/g, "__").replace(/\.\./g, "up");
  return join(layout.root.root, ".pengu-cache", "native", sha256(pkg.id).slice(0, 12), safe + ".o");
}

function compile_c_sources(
  layout: ProjectLayout,
  sources: readonly { readonly pkg: PackageRecord; readonly source: string }[],
  include_dirs: readonly string[],
  options: NativeOptions,
): { ok: true; objects: string[] } | { ok: false; diagnostics: readonly Diagnostic[] } {
  if (sources.length === 0) return { ok: true, objects: [] };
  const cc = find_cc(options.cc);
  if (cc === undefined) {
    const first = sources[0]!;
    return {
      ok: false,
      diagnostics: [
        make_error(
          CODES.native_build,
          "no se encontró un compilador de C para las fuentes de [native]",
          first.pkg.manifest.native.span,
          "instala cc, gcc o clang, o define PENGU_CC/--cc",
        ),
      ],
    };
  }
  const optimization = options.release === true ? "-O2" : "-O1";
  const includeArgs = unique(include_dirs).map((dir) => "-I" + dir);
  const objects: string[] = [];
  for (const item of sources) {
    const object = object_path(layout, item.pkg, item.source);
    const key_file = object + ".key";
    const content = readFileSync(item.source, "utf8");
    const key = sha256([item.source, content, cc, optimization, ...includeArgs].join("\u0000"));
    if (existsSync(object) && existsSync(key_file) && readFileSync(key_file, "utf8") === key) {
      objects.push(object);
      continue;
    }
    mkdirSync(dirname(object), { recursive: true });
    const result = spawnSync(cc, ["-c", optimization, "-fPIC", ...includeArgs, "-o", object, item.source], {
      encoding: "utf8",
    });
    if (result.status !== 0) {
      try {
        rmSync(object, { force: true });
        rmSync(key_file, { force: true });
      } catch {
        // El objeto parcial no siempre existe.
      }
      return {
        ok: false,
        diagnostics: [
          make_error(
            CODES.native_build,
            "el compilador de C rechazó «" + relative(item.pkg.root, item.source) + "»",
            item.pkg.manifest.native.span,
            ...(truncate(result.stderr ?? "") === "" ? [] : [truncate(result.stderr ?? "")]),
          ),
        ],
      };
    }
    writeFileSync(key_file, key, "utf8");
    objects.push(object);
  }
  return { ok: true, objects };
}

function shared_runtime_dirs(lib_dirs: readonly string[], shared_args: readonly string[]): string[] {
  const dirs = new Set<string>();
  for (const arg of shared_args) {
    if (!arg.startsWith("-l")) dirs.add(dirname(arg));
  }
  for (const dir of lib_dirs) {
    try {
      for (const entry of readdirSync(dir)) {
        if (/\.(so|dylib|dll)(\.[0-9]+)*$/i.test(entry)) {
          dirs.add(dir);
          break;
        }
      }
    } catch {
      // El directorio ya se validó; si desapareció, el enlace fallará.
    }
  }
  return [...dirs].sort();
}

export function plan_native(layout: ProjectLayout | undefined, target: Target, options: NativeOptions = {}): NativeResult {
  if (target !== "cpp" || layout === undefined) {
    return { ok: true, plan: { paths: EMPTY_PATHS, objects: [], link_args: [], runtime_dirs: [], fingerprint: sha256("") } };
  }
  const platform = options.platform ?? default_platform();
  const packages = collect_order(layout, options.used_packages);
  const diagnostics: Diagnostic[] = [];
  const include_dirs: string[] = [];
  const lib_dirs: string[] = [];
  const static_args: string[] = [];
  const shared_args: string[] = [];
  const links: string[] = [];
  const c_sources: { pkg: PackageRecord; source: string }[] = [];

  for (const pkg of packages) {
    const resolved = resolve_package_paths(pkg, platform, diagnostics);
    include_dirs.push(...resolved.include_dirs);
    lib_dirs.push(...resolved.lib_dirs);
    static_args.push(...resolved.static_args);
    shared_args.push(...resolved.shared_args);
    links.push(...resolved.links);
    for (const source of resolved.c_sources) c_sources.push({ pkg, source });
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };

  const dirs = unique(include_dirs);
  const libs = unique(lib_dirs);
  const static_libs = unique(static_args);
  const shared_libs = unique(shared_args);
  const compiled = compile_c_sources(layout, c_sources, dirs, options);
  if (!compiled.ok) return compiled;

  const runtime_dirs = shared_runtime_dirs(libs, shared_libs);
  const link_args: string[] = [];
  for (const dir of [...libs].sort()) link_args.push("-L" + dir);
  link_args.push(...compiled.objects);
  link_args.push(...static_libs);
  link_args.push(...shared_libs);
  for (const value of links) link_args.push(link_flag(value));
  if (platform.os !== "windows") {
    for (const dir of runtime_dirs) link_args.push("-Wl,-rpath," + dir);
  }
  const final_link_args = unique(link_args);

  const fingerprint_parts = [
    ...dirs,
    ...libs,
    ...final_link_args,
    ...runtime_dirs,
    options.release === true ? "release" : "debug",
    c_sources.length > 0 ? (find_cc(options.cc) ?? "sin-cc") : "sin-c",
  ];
  for (const source of c_sources) fingerprint_parts.push(source.source, sha256(readFileSync(source.source, "utf8")));
  for (const lib of [...static_libs, ...shared_libs]) {
    if (lib.startsWith("-")) continue;
    try {
      const stat = statSync(lib);
      fingerprint_parts.push(lib, String(stat.size), String(stat.mtimeMs));
    } catch {
      // El enlace reportará el problema si desapareció.
    }
  }
  const paths: NativePaths = {
    include_dirs: dirs,
    lib_dirs: libs,
    static_libs,
    shared_libs,
    links,
    c_sources: c_sources.map((item) => item.source),
  };
  return {
    ok: true,
    plan: {
      paths,
      objects: compiled.objects,
      link_args: final_link_args,
      runtime_dirs,
      fingerprint: sha256(fingerprint_parts.join("\u0000")),
    },
  };
}

export function runtime_env(plan: NativePlan, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (plan.runtime_dirs.length === 0) return env;
  const name = process.platform === "win32" ? "PATH" : process.platform === "darwin" ? "DYLD_LIBRARY_PATH" : "LD_LIBRARY_PATH";
  const current = (env[name] ?? "").split(delimiter).filter((value) => value.length > 0);
  return { ...env, [name]: unique([...plan.runtime_dirs, ...current]).join(delimiter) };
}
