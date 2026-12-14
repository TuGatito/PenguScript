// Los paquetes locales del workspace conservan su identidad nativa: un
// paquete híbrido solo aporta `[native]` cuando se importa su capa C++.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile_file } from "../../src/driver/compile.ts";

function write(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

function manifest(name: string, kind: string, entry: string, extra = ""): string {
  return [
    "[package]",
    `name = "${name}"`,
    'version = "0.1.0"',
    'type = "lib"',
    `kind = "${kind}"`,
    `entry = "${entry}"`,
    extra,
    "",
  ].join("\n");
}

function setup(): string {
  const root = mkdtempSync(join(tmpdir(), "pengu_native_workspace_"));
  write(
    join(root, "pengu.toml"),
    [
      "[package]",
      'name = "app"',
      'version = "0.1.0"',
      'type = "bin"',
      'kind = "pengu"',
      'entry = "src/main.pengu"',
      "",
    ].join("\n"),
  );
  write(join(root, "src", "main.pengu"), 'invoke "std/hybrid"\nmain = -> int\n  hybrid::valor()\n');
  write(
    join(root, "packages", "hybrid", "pengu.toml"),
    manifest(
      "hybrid",
      "hybrid",
      "src/core.pengu",
      [
        "[targets.cpp]",
        'entry = "src/cpp.pengu"',
        "",
        "[targets.js]",
        'entry = "src/js.pengu"',
        "",
        "[native]",
        'c_sources = ["native/helper.c"]',
        "",
      ].join("\n"),
    ),
  );
  write(join(root, "packages", "hybrid", "src", "core.pengu"), "realm hybrid\nvalor = -> int\n  1\n");
  write(join(root, "packages", "hybrid", "src", "cpp.pengu"), "realm hybrid_cpp\nvalor = -> int\n  2\n");
  write(join(root, "packages", "hybrid", "src", "js.pengu"), "realm hybrid_js\nvalor = -> int\n  3\n");
  write(join(root, "packages", "hybrid", "native", "helper.c"), "int pengu_workspace_helper(void) { return 1; }\n");
  return root;
}

describe("identidad nativa de paquetes del workspace", () => {
  test("el núcleo híbrido no arrastra [native]", () => {
    const root = setup();
    const result = compile_file(join(root, "src", "main.pengu"), { target: "cpp" });
    expect(result.ok).toBe(true);
    expect(result.native_plan?.objects ?? []).toHaveLength(0);
  }, 120000);

  test("la capa cpp del híbrido sí compila sus fuentes C", () => {
    const root = setup();
    write(join(root, "src", "main.pengu"), 'invoke "std/hybrid/cpp"\nmain = -> int\n  hybrid_cpp::valor()\n');
    const result = compile_file(join(root, "src", "main.pengu"), { target: "cpp" });
    expect(result.ok).toBe(true);
    expect(result.native_plan?.objects.length ?? 0).toBeGreaterThan(0);
  }, 120000);

  test("un paquete local kind=cpp conserva su [native]", () => {
    const root = setup();
    write(
      join(root, "packages", "native", "pengu.toml"),
      manifest("native", "cpp", "src/native.pengu", ['[native]', 'c_sources = ["native/helper.c"]', ""].join("\n")),
    );
    write(join(root, "packages", "native", "src", "native.pengu"), "realm native\nvalor = -> int\n  7\n");
    write(join(root, "packages", "native", "native", "helper.c"), "int pengu_native_helper(void) { return 7; }\n");
    write(join(root, "src", "main.pengu"), 'invoke "std/native"\nmain = -> int\n  native::valor()\n');
    const result = compile_file(join(root, "src", "main.pengu"), { target: "cpp" });
    expect(result.ok).toBe(true);
    expect(result.native_plan?.objects.length ?? 0).toBeGreaterThan(0);
  }, 120000);
});
