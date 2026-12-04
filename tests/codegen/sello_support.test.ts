// Regresiones que necesita `sello` en F10.3: préstamos `mut` en JavaScript,
// `mut ref(@campo)` dentro de un método `mut` y `int64_t::try_from` con BigInt.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";

function cpp(name: string, source: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_sello_${name}_`));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  const result = compile_file(file, { target: "cpp" });
  if (!result.ok || result.binary_path === undefined) {
    throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
  }
  const run = spawnSync(result.binary_path, [], { encoding: "utf8" });
  expect(run.status).toBe(0);
  return run.stdout;
}

function js(name: string, source: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_sello_js_${name}_`));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  const result = compile_file(file, { target: "js", out: join(dir, "out") });
  if (!result.ok || result.js_entry_path === undefined) {
    throw new Error(result.diagnostics.map((item) => item.code + ": " + item.message).join("\n"));
  }
  const run = spawnSync(process.execPath, [result.js_entry_path], { encoding: "utf8" });
  expect(run.status).toBe(0);
  return run.stdout;
}

describe("F10.3 · soporte de codegen para sello", () => {
  test("un parámetro mut de JavaScript no se clona", () => {
    const source = `invoke "std/io"

llenar = (mut xs: vector<int>) -> void
  xs.push(7)

main = ->
  mut xs: vector<int> = []
  llenar(mut xs)
  io::println("#{#xs}")
`;
    expect(cpp("mut_param", source)).toBe("1\n");
    expect(js("mut_param", source)).toBe("1\n");
  });

  test("mut ref(@campo) se permite dentro de un método mut", () => {
    const source = `invoke "std/crypto"
invoke "std/encoding"
invoke "std/io"

rune Caja
  datos: vector<byte>

  constructor(datos: vector<byte>)
    @datos = datos

enchanting Caja
  mut limpiar = -> void
    crypto::zeroize_raw(mut @datos)

main = ->
  mut caja = Caja(encoding::bytes("ab"))
  caja.limpiar()
  io::println("#{caja.datos[0]}")
`;
    expect(cpp("self_field", source)).toBe("0\n");
    expect(js("self_field", source)).toBe("0\n");
  });

  test("int64_t::try_from acepta valores grandes en JavaScript", () => {
    const source = `invoke "std/io"
invoke "std/int"

main = ->
  valor = int64_t::try_from(0x0123456789AB).value()
  io::println("#{valor}")
`;
    expect(cpp("int64_try", source)).toBe("1250999896491\n");
    expect(js("int64_try", source)).toBe("1250999896491\n");
  });
});
