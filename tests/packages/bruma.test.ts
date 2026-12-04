// F10.1: el paquete puro `bruma` compila, ejecuta sus tests y mantiene la
// paridad C++/JavaScript en el ejemplo principal.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "bruma");
const cli = join(root, "src", "main.ts");

function run(args: readonly string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: join(package_root, ".pengu-cache") },
    timeout: 120000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

describe("bruma (F10.1)", () => {
  test("ejecuta la suite PenguScript del paquete", () => {
    const result = run(["test", "."], package_root);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("1 pass / 0 fail");
    expect(result.status).toBe(0);
  }, 180000);

  test("ejemplo con paridad C++ y JavaScript", () => {
    const cpp = run(["run", "examples/demo.pengu"], package_root);
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    expect(cpp.stdout).toContain("validado:");
    const js = run(["run", "--target", "js", "examples/demo.pengu"], package_root);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
    expect(js.stdout).toBe(cpp.stdout);
  }, 180000);
});
