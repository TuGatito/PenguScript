// F10.3: el paquete puro `sello` compila, ejecuta sus tests, mantiene la
// paridad C++/JavaScript del ejemplo y pasa la auditoría sin código nativo.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "sello");
const cli = join(root, "src", "main.ts");

function run(args: readonly string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: join(package_root, ".pengu-cache") },
    timeout: 180000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

describe("sello (F10.3)", () => {
  test("ejecuta la suite PenguScript del paquete", () => {
    const result = run(["test", "."], package_root);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("1 pass / 0 fail");
    expect(result.status).toBe(0);
  }, 240000);

  test("ejemplo con paridad C++ y JavaScript", () => {
    const cpp = run(["run", "examples/demo.pengu"], package_root);
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    expect(cpp.stdout).toContain("sha256:");
    expect(cpp.stdout).toContain("uuid-v7: versión=7 variante=2");
    const js = run(["run", "--target", "js", "examples/demo.pengu"], package_root);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
    expect(js.stdout).toBe(cpp.stdout);
  }, 240000);

  test("es un paquete puro y la auditoría está limpia", () => {
    const manifest = readFileSync(join(package_root, "pengu.toml"), "utf8");
    expect(manifest).toContain('kind = "pengu"');
    expect(manifest).not.toContain("[native]");
    expect(manifest).not.toContain("c_sources");
    const sources = ["src/types.pengu", "src/ops.pengu", "src/sha256.pengu", "src/sha512.pengu", "src/sha3.pengu", "src/hmac.pengu", "src/kdf.pengu", "src/random.pengu", "src/uuid.pengu"];
    for (const file of sources) {
      const source = readFileSync(join(package_root, file), "utf8");
      expect(source).not.toContain("raw<");
      expect(source).not.toContain("extern ");
      expect(source).not.toContain("unsafe");
    }
    expect(existsSync(join(package_root, "LICENSE"))).toBe(true);
    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain("lock íntegro");
  }, 120000);
});
