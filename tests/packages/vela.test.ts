// F10.6: el paquete puro `vela` compila, ejecuta su suite en C++ y JavaScript,
// mantiene la paridad del ejemplo y pasa la auditoría sin código nativo.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "vela");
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

describe("vela (F10.6)", () => {
  test("ejecuta la suite PenguScript del paquete en C++ y JavaScript", () => {
    const cpp = run(["test", "."], package_root);
    expect(cpp.stderr).toBe("");
    expect(cpp.stdout).toContain("1 pass / 0 fail");
    expect(cpp.status).toBe(0);

    const js = run(["run", "--target", "js", "tests/vela.test.pengu"], package_root);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
  }, 300000);

  test("ejemplo con precedencia y paridad C++ y JavaScript", () => {
    const cpp = run(["run", "examples/demo.pengu"], package_root);
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    expect(cpp.stdout).toContain("puerto=6000 host=env origen=args");
    expect(cpp.stdout).toContain("modo=prod token=[redacted]");
    expect(cpp.stdout).toContain('"token":"[redacted]"');
    expect(cpp.stdout).not.toContain("file-secret");
    expect(cpp.stdout).toContain("validada=si");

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
    expect(manifest).not.toContain("static_libs");
    expect(manifest).not.toContain("shared_libs");
    expect(manifest).not.toContain("[binding]");

    const sources = [
      "src/vela.pengu",
      "src/types.pengu",
      "src/path.pengu",
      "src/layers.pengu",
      "src/support.pengu",
      "src/config.pengu",
    ];
    for (const file of sources) {
      const source = readFileSync(join(package_root, file), "utf8");
      for (const line of source.split("\n")) {
        if (line.trimStart().startsWith("--")) continue;
        expect(line).not.toContain("raw<");
        expect(line).not.toContain("extern ");
        expect(line).not.toContain("unsafe");
      }
    }

    expect(existsSync(join(package_root, "LICENSE"))).toBe(true);
    expect(existsSync(join(package_root, "README.md"))).toBe(true);
    expect(existsSync(join(package_root, "pengu.lock"))).toBe(true);
    expect(existsSync(join(package_root, "docs", "api.md"))).toBe(true);
    expect(existsSync(join(package_root, "examples", "demo.pengu"))).toBe(true);
    expect(existsSync(join(package_root, "benchmarks", "bench.pengu"))).toBe(true);
    expect(readFileSync(join(package_root, "docs", "api.md"), "utf8")).toContain("Generado por pengu doc");

    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain("lock íntegro");
  }, 120000);
});
