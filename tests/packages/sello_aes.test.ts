// F10.4: `sello-aes` es un binding opcional de AES-256-GCM sobre OpenSSL 3.
// La prueba ejecuta la suite PenguScript con el shim nativo, el ejemplo, la
// auditoría, la deriva del `.d.pengu`, el ABI del struct de estado y el rechazo
// de `--target js`.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run_size } from "../../src/cli/size_command.ts";
import { c_compiler } from "../bindgen/native.ts";
import { cpp_compiler, run_abi_probe } from "../bindgen/abi_probe.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "sello-aes");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");

function run(args: readonly string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: cache },
    timeout: 240000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

describe("sello-aes (F10.4)", () => {
  test("ejecuta la suite PenguScript con AES-256-GCM nativo", () => {
    const result = run(["test", "."], package_root);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("1 pass / 0 fail");
    expect(result.status).toBe(0);
  }, 240000);

  test("el ejemplo cifra, descifra y detecta un tag alterado", () => {
    const result = run(["run", "examples/demo.pengu"], package_root);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("openssl: OpenSSL ");
    expect(result.stdout).toContain("ciphertext: 0aaa3cc304a8e4e7fba54bb17f9c4e");
    expect(result.stdout).toContain("tag: d120130130875fc561b37190da56aa84");
    expect(result.stdout).toContain("plaintext: mensaje secreto");
    expect(result.stdout).toContain("tamper: authentication_failed");
  }, 180000);

  test("la auditoría verifica el binding y el .d.pengu generado", () => {
    const result = run(["audit"], package_root);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("binding «openssl» 3.0.0");
    expect(result.stdout).toContain("checksum de upstream declarativo");
    expect(result.stdout).toContain("1/1 archivo(s) generado(s) íntegro(s)");
  }, 120000);

  test("el .d.pengu comprometido está al día", () => {
    const result = run(
      [
        "bindgen",
        "native/include/sello_aes.h",
        "--out",
        "bindings/sello_aes/sello_aes.d.pengu",
        "--realm",
        "sello_aes_native",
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

  test("el shim compila sin warnings con -Wall -Wextra -Werror", () => {
    const compiler = c_compiler();
    if (compiler === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu-sello-aes-cc-"));
    try {
      const object = join(dir, "sello_aes.o");
      const built = spawnSync(
        compiler,
        [
          "-std=c11",
          "-Wall",
          "-Wextra",
          "-Werror",
          "-O2",
          "-fPIC",
          "-I",
          join(package_root, "native", "include"),
          "-c",
          join(package_root, "native", "src", "sello_aes.c"),
          "-o",
          object,
        ],
        { encoding: "utf8", timeout: 60000 },
      );
      expect(built.stderr).toBe("");
      expect(built.status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);

  test("el struct de estado conserva el ABI de la cabecera", () => {
    const compiler = cpp_compiler();
    if (compiler === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu-sello-aes-abi-"));
    try {
      const header = join(package_root, "native", "include", "sello_aes.h");
      const probe = run_abi_probe({
        compiler,
        dir,
        header,
        queries: [{ type: "sello_aes_status", fields: ["ok", "kind", "needed"] }],
      });
      const measured = probe.measurements.get("sello_aes_status");
      expect(measured).toBeDefined();

      const source = join(dir, "main.pengu");
      writeFileSync(
        source,
        [
          "realm sello_aes_abi",
          "",
          "rune sello_aes_status",
          "  ok: int",
          "  kind: int",
          "  needed: size_t",
          "",
          "main = -> void",
          "  pass",
          "",
        ].join("\n"),
      );
      const sized = run_size([source], { json: true, compiler });
      expect(sized.exit_code).toBe(0);
      const payload = JSON.parse(sized.output) as {
        types: { name: string; size: number; align: number; fields: { name: string; offset?: number }[] }[];
      };
      const row = payload.types.find((item) => item.name.endsWith("::sello_aes_status"));
      expect(row).toBeDefined();
      expect(row?.size).toBe(measured?.size as number);
      expect(row?.align).toBe(measured?.align as number);
      for (const field of ["ok", "kind", "needed"] as const) {
        const actual = row?.fields.find((item) => item.name === field)?.offset;
        expect(actual).toBe(measured?.offsets[field] as number);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);
});
