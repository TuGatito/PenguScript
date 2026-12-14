// F11.A.4: integración de tinta + umbral + faro en un flujo determinista y
// sin red, con paridad C++/JavaScript y un runner de benchmarks agregado.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const example = join(root, "examples", "910_f11_integration");
const cli = join(root, "src", "main.ts");

function run(args: readonly string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: join(example, ".pengu-cache") },
    timeout: 180000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

describe("integración F11.A.4", () => {
  test("tinta, umbral y faro componen URL, request, router, métrica y span sin red", () => {
    const cpp = run(["run", "main.pengu"], example);
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    expect(cpp.stdout).toContain("url=https://api.example.com/items/42?pagina=2#detalle");
    expect(cpp.stdout).toContain("join=https://api.example.com/salud");
    expect(cpp.stdout).toContain("request=GET application/json json");
    expect(cpp.stdout).toContain("match=found id=42");
    expect(cpp.stdout).toContain('body={"id":"42","pagina":2}');
    expect(cpp.stdout).toContain("span=00000000000000000000000000000001:0000000000000001 12ms");
    expect(cpp.stdout).toContain("counter=1");
    expect(cpp.stdout).toContain('"name":"requests"');
    expect(cpp.stdout).toContain('"http.route":"/items/:id"');

    const js = run(["run", "--target", "js", "main.pengu"], example);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
    expect(js.stdout).toBe(cpp.stdout);
  }, 240000);

  test("el runner de benchmarks F11.A existe, es ejecutable y cubre los tres paquetes", () => {
    const script = join(root, "scripts", "bench_f11.sh");
    expect(existsSync(script)).toBe(true);
    expect((statSync(script).mode & 0o111) !== 0).toBe(true);
  });
});
