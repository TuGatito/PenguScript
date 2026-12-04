// F11.A.3: `faro` compila, ejecuta su suite en C++ y JavaScript, mantiene la
// paridad del ejemplo, no depende de tinta/umbral y pasa la auditoría.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "faro");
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

describe("faro (F11.A.3)", () => {
  test("ejecuta la suite PenguScript del paquete en C++ y JavaScript", () => {
    const cpp = run(["test", "."], package_root);
    expect(cpp.stderr).toBe("");
    expect(cpp.stdout).toContain("1 pass / 0 fail");
    expect(cpp.status).toBe(0);

    const js = run(["run", "--target", "js", "tests/faro.test.pengu"], package_root);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
  }, 300000);

  test("ejemplo con paridad C++ y JavaScript", () => {
    const cpp = run(["run", "examples/demo.pengu"], package_root);
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    expect(cpp.stdout).toContain("counter=3");
    expect(cpp.stdout).toContain("histogram=2 suma=1.7 min=0.2 max=1.5");
    expect(cpp.stdout).toContain("span=00000000000000000000000000000001:0000000000000001 duracion=15");
    expect(cpp.stdout).toContain('"password":"[redacted]"');
    expect(cpp.stdout).toContain('"status":"error"');
    expect(cpp.stdout).not.toContain('"secreto"');

    const js = run(["run", "--target", "js", "examples/demo.pengu"], package_root);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
    expect(js.stdout).toBe(cpp.stdout);
  }, 240000);

  test("es un paquete puro, no depende de tinta/umbral y la auditoría está limpia", () => {
    const manifest = readFileSync(join(package_root, "pengu.toml"), "utf8");
    expect(manifest).toContain('kind = "pengu"');
    for (const forbidden of ["[native]", "[binding]", "c_sources", "static_libs", "shared_libs", "[dependencies"]) {
      expect(manifest).not.toContain(forbidden);
    }

    const source_root = join(package_root, "src");
    const files = readdirSync(source_root).filter((entry) => entry.endsWith(".pengu"));
    for (const file of files) {
      const source = readFileSync(join(source_root, file), "utf8");
      for (const line of source.split("\n")) {
        if (line.trimStart().startsWith("--")) continue;
        expect(line).not.toContain("raw<");
        expect(line).not.toContain("extern ");
        expect(line).not.toContain("unsafe");
        for (const forbidden of ["../../tinta", "../../umbral", "socket", "listen(", "accept(", "Tls", "tls_"]) {
          expect(line).not.toContain(forbidden);
        }
      }
    }

    for (const artifact of ["LICENSE", "README.md", "pengu.lock", "docs/api.md", "benchmarks/bench.pengu"]) {
      expect(existsSync(join(package_root, artifact))).toBe(true);
    }
    expect(existsSync(join(package_root, "examples", "demo.pengu"))).toBe(true);
    expect(readFileSync(join(package_root, "docs", "api.md"), "utf8")).toContain("Generado por pengu doc");

    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain("lock íntegro");
  }, 120000);
});
