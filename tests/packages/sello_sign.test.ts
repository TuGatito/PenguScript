// F10.4: `sello-sign` es un binding opcional de firmas Ed25519 sobre OpenSSL 3.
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
const package_root = join(root, "packages", "sello-sign");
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

describe("sello-sign (F10.4)", () => {
  test("ejecuta la suite PenguScript con Ed25519 nativo", () => {
    const result = run(["test", "."], package_root);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("1 pass / 0 fail");
    expect(result.status).toBe(0);
  }, 240000);

  test("el ejemplo reproduce RFC 8032 y detecta un mensaje alterado", () => {
    const result = run(["run", "examples/demo.pengu"], package_root);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("openssl: OpenSSL ");
    expect(result.stdout).toContain("public: d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
    expect(result.stdout).toContain(
      "signature: e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
    );
    expect(result.stdout).toContain("verify: ok");
    expect(result.stdout).toContain("tamper: invalid_signature");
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
        "native/include/sello_sign.h",
        "--out",
        "bindings/sello_sign/sello_sign.d.pengu",
        "--realm",
        "sello_sign_native",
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
    const dir = mkdtempSync(join(tmpdir(), "pengu-sello-sign-cc-"));
    try {
      const object = join(dir, "sello_sign.o");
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
          join(package_root, "native", "src", "sello_sign.c"),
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
    const dir = mkdtempSync(join(tmpdir(), "pengu-sello-sign-abi-"));
    try {
      const header = join(package_root, "native", "include", "sello_sign.h");
      const probe = run_abi_probe({
        compiler,
        dir,
        header,
        queries: [{ type: "sello_sign_status", fields: ["ok", "kind", "needed"] }],
      });
      const measured = probe.measurements.get("sello_sign_status");
      expect(measured).toBeDefined();

      const source = join(dir, "main.pengu");
      writeFileSync(
        source,
        [
          "realm sello_sign_abi",
          "",
          "rune sello_sign_status",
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
      const row = payload.types.find((item) => item.name.endsWith("::sello_sign_status"));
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
