// F10.2: `bruma-yaml` es un binding opcional sobre libyaml. La prueba ejecuta
// la suite PenguScript, el ejemplo nativo, la auditoría de metadata y la
// comprobación de deriva del `.d.pengu` generado.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "bruma-yaml");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");

function run(args: readonly string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: cache },
    timeout: 180000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

describe("bruma-yaml (F10.2)", () => {
  test("ejecuta la suite PenguScript del paquete con el parser nativo", () => {
    const result = run(["test", "."], package_root);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("1 pass / 0 fail");
    expect(result.status).toBe(0);
  }, 180000);

  test("el ejemplo parsea, serializa y valida YAML", () => {
    const result = run(["run", "examples/demo.pengu"], package_root);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("json: {\"servicio\":\"api\"");
    expect(result.stdout).toContain("alias: {\"base\":{\"x\":1},\"copia\":{\"x\":1}}");
    expect(result.stdout).toContain("valido: false");
  }, 180000);

  test("la auditoría verifica el árbol vendorizado y el .d.pengu", () => {
    const result = run(["audit"], package_root);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("binding «libyaml» 0.2.5");
    expect(result.stdout).toContain("árbol vendorizado íntegro");
    expect(result.stdout).toContain("1/1 archivo(s) generado(s) íntegro(s)");
  }, 120000);

  test("el .d.pengu comprometido está al día", () => {
    const result = run(
      [
        "bindgen",
        "native/include/bruma_yaml.h",
        "--out",
        "bindings/bruma_yaml/bruma_yaml.d.pengu",
        "--realm",
        "bruma_yaml_native",
        "--check",
      ],
      package_root,
    );
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("al día");
  }, 120000);

  test("el binding cpp no finge paridad JavaScript", () => {
    const result = run(["check", "--target", "js", "examples/demo.pengu"], package_root);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain("E0812");
  }, 120000);
});
