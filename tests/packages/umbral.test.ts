// F11.A.2 / F11.B.1.2a: `umbral` compila, ejecuta su suite en C++ y
// JavaScript, mantiene la paridad del ejemplo, depende de tinta híbrida y pasa
// la auditoría. Su núcleo sigue siendo portable; las capas cpp/js existen por
// la reclasificación de F11.B.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "umbral");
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

describe("umbral (F11.A.2)", () => {
  test("ejecuta la suite PenguScript del paquete en C++ y JavaScript", () => {
    const cpp = run(["test", "."], package_root);
    expect(cpp.stderr).toBe("");
    expect(cpp.stdout).toContain("1 pass / 0 fail");
    expect(cpp.status).toBe(0);

    const js = run(["run", "--target", "js", "tests/umbral.test.pengu"], package_root);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
  }, 300000);

  test("ejemplo con paridad C++ y JavaScript", () => {
    const cpp = run(["run", "examples/demo.pengu"], package_root);
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    expect(cpp.stdout).toContain("match=found id=42");
    expect(cpp.stdout).toContain("usuario=200 usuario:42");
    expect(cpp.stdout).toContain("buscar=q:hola mundo");
    expect(cpp.stdout).toContain("404=404 ruta desconocida");
    expect(cpp.stdout).toContain("405=405 allow=GET, HEAD, POST, OPTIONS");
    expect(cpp.stdout).toContain("options=204 allow=GET, HEAD, POST, OPTIONS");

    const js = run(["run", "--target", "js", "examples/demo.pengu"], package_root);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
    expect(js.stdout).toBe(cpp.stdout);
  }, 240000);

  test("es un paquete híbrido, depende de tinta y la auditoría está limpia", () => {
    const manifest = readFileSync(join(package_root, "pengu.toml"), "utf8");
    expect(manifest).toContain('kind = "hybrid"');
    expect(manifest).toContain("[targets.cpp]");
    expect(manifest).toContain("[targets.js]");
    for (const forbidden of ["[native]", "[binding]", "c_sources", "static_libs", "shared_libs", "[dependencies"]) {
      expect(manifest).not.toContain(forbidden);
    }

    const source_root = join(package_root, "src");
    const files = readdirSync(source_root).filter((entry) => entry.endsWith(".pengu"));
    let uses_tinta = false;
    for (const file of files) {
      const source = readFileSync(join(source_root, file), "utf8");
      if (source.includes("../../tinta/src/tinta")) uses_tinta = true;
      for (const line of source.split("\n")) {
        if (line.trimStart().startsWith("--")) continue;
        expect(line).not.toContain("raw<");
        expect(line).not.toContain("extern ");
        expect(line).not.toContain("unsafe");
        for (const forbidden of ["socket", "listen(", "accept(", "Tls", "tls_", "../../faro"]) {
          expect(line).not.toContain(forbidden);
        }
      }
    }
    expect(uses_tinta).toBe(true);
    expect(readFileSync(join(root, "packages", "tinta", "src", "tinta.pengu"), "utf8")).not.toContain("umbral");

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
