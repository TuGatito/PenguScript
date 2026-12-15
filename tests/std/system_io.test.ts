// Ronda 5 (P4): E/S de sistema controlada en std/file.
// C++ real para acceso aleatorio, fsync, mmap y bloqueos; paridad C++/JS
// para el subconjunto portable que Node puede implementar.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";

const has_node = spawnSync("node", ["--version"], { encoding: "utf8" }).status === 0;

function run_cpp(name: string, source: string): string {
  const dir = mkdtempSync(join(tmpdir(), `pengu_sysio_${name}_`));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  const result = compile_file(file);
  if (!result.ok) {
    throw new Error(
      result.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n") + "\n" + result.output,
    );
  }
  const run = spawnSync(result.binary_path ?? "", [], { encoding: "utf8" });
  expect(run.status).toBe(0);
  return run.stdout ?? "";
}

function portable_program(ruta: string): string {
  return `invoke "std/file"
invoke "std/io"
invoke "std/vector"

main = -> void
  abierto = file::open("${ruta}", "w+")
  if abierto.is_none()
    io::println("no se pudo abrir")
    return
  mut archivo = abierto.value()
  mut datos: vector<uint8_t> = vector<uint8_t>[65, 66, 67, 68]
  io::println("escribe: #{archivo.write_at(0, ref(datos))}")
  io::println("tamano: #{archivo.size().value_or(-1)}")
  const leidos = archivo.read_at(1, 2)
  io::println("leidos: #{leidos.is_some()} #{#leidos.value_or(vector<uint8_t>[])}")
  const todo = archivo.read_at(0, 100)
  io::println("recorta: #{#todo.value_or(vector<uint8_t>[])}")
  mut cambio: vector<uint8_t> = vector<uint8_t>[90]
  io::println("cambia: #{archivo.write_at(1, ref(cambio))}")
  mut final: vector<uint8_t> = archivo.read_at(0, 4).value_or(vector<uint8_t>[])
  io::println("bytes: #{final[0] == 65} #{final[1] == 90} #{final[2] == 67} #{final[3] == 68}")
  io::println("negativos: #{archivo.read_at(-1, 1).is_none()} #{archivo.write_at(-1, ref(cambio))} #{archivo.truncate(-1)}")
  io::println("trunca: #{archivo.truncate(3)}")
  io::println("tamano2: #{archivo.size().value_or(-1)}")
  io::println("sync: #{archivo.sync()} #{archivo.sync_data()}")
  archivo.close()
  io::println("cerrado: #{archivo.size().is_none()}")
`;
}

const PORTABLE_EXPECTED = [
  "escribe: true",
  "tamano: 4",
  "leidos: true 2",
  "recorta: 4",
  "cambia: true",
  "bytes: true true true true",
  "negativos: true false false",
  "trunca: true",
  "tamano2: 3",
  "sync: true true",
  "cerrado: true",
  "",
].join("\n");

describe("std/file: E/S de sistema", () => {
  test("C++: acceso aleatorio, tamaño, truncado y fsync", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu_sysio_cpp_"));
    const out = run_cpp("portable", portable_program(join(dir, "datos.bin")));
    expect(out).toBe(PORTABLE_EXPECTED);
  }, 30_000);

  test("C++/JS: paridad del subconjunto portable", () => {
    if (!has_node) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu_sysio_parity_"));
    const file = join(dir, "main.pengu");
    writeFileSync(file, portable_program(join(dir, "datos.bin")));
    const native = compile_file(file);
    if (!native.ok) {
      throw new Error(native.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n"));
    }
    const cpp = spawnSync(native.binary_path ?? "", [], { encoding: "utf8" });

    const js = compile_file(file, { target: "js" });
    if (!js.ok) {
      throw new Error(js.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n"));
    }
    writeFileSync(join(dir, "datos.bin"), "");
    const node = spawnSync("node", [js.js_entry_path ?? ""], { encoding: "utf8" });
    expect(cpp.stdout).toBe(PORTABLE_EXPECTED);
    expect(node.stdout).toBe(PORTABLE_EXPECTED);
  }, 60_000);

  test("C++: mmap escribe, sincroniza, ve cambios y valida rangos", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu_sysio_map_"));
    const ruta = join(dir, "mapa.bin");
    const out = run_cpp(
      "map",
      `invoke "std/file"
invoke "std/io"
invoke "std/vector"

main = -> void
  abierto = file::open("${ruta}", "w+")
  if abierto.is_none()
    io::println("no se pudo abrir")
    return
  mut archivo = abierto.value()
  mut datos: vector<uint8_t> = vector<uint8_t>[10, 20, 30, 40]
  archivo.write_at(0, ref(datos))
  archivo.sync()
  const quizas = archivo.map(0, 4, true)
  if quizas.is_none()
    io::println("map fallo")
    archivo.close()
    return
  mut mapa = quizas.value()
  io::println("mapa: #{mapa.len()} #{mapa.is_writable()} #{mapa.is_open()}")
  const leidos = mapa.read_at(1, 2)
  io::println("mapa lee: #{leidos.is_some()} #{#leidos.value_or(vector<uint8_t>[])}")
  mut nuevo: vector<uint8_t> = vector<uint8_t>[99]
  io::println("mapa escribe: #{mapa.write_at(2, ref(nuevo))} #{mapa.flush()}")
  io::println("rangos: #{mapa.read_at(-1, 1).is_none()} #{mapa.read_at(3, 2).is_none()} #{mapa.write_at(4, ref(nuevo))}")
  io::println("cierra: #{mapa.close()} #{mapa.is_open()} #{mapa.close()}")
  const releido = archivo.read_at(0, 4).value_or(vector<uint8_t>[])
  io::println("archivo ve: #{releido[2] == 99}")
  io::println("vacio: #{archivo.map(0, 0).is_none()} #{archivo.map(0, 5).is_none()}")
  archivo.close()
`,
    );
    expect(out).toBe(
      [
        "mapa: 4 true true",
        "mapa lee: true 2",
        "mapa escribe: true true",
        "rangos: true true false",
        "cierra: true false false",
        "archivo ve: true",
        "vacio: true true",
        "",
      ].join("\n"),
    );
  }, 30_000);

  test("C++: bloqueo exclusivo y compartido entre manejadores", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu_sysio_lock_"));
    const ruta = join(dir, "lock.bin");
    const out = run_cpp(
      "lock",
      `invoke "std/file"
invoke "std/io"

main = -> void
  primero = file::open("${ruta}", "w+")
  if primero.is_none()
    io::println("no se pudo abrir")
    return
  mut inicial = primero.value()
  inicial.close()
  a = file::open("${ruta}", "r+")
  b = file::open("${ruta}", "r+")
  if a.is_none() or b.is_none()
    io::println("no se pudo abrir para bloquear")
    return
  mut uno = a.value()
  mut dos = b.value()
  io::println("exclusivo: #{uno.lock_exclusive()} #{dos.try_lock_exclusive()}")
  io::println("libera: #{uno.unlock()} #{dos.try_lock_exclusive()}")
  io::println("compartido: #{dos.lock_shared(false)} #{uno.try_lock_exclusive()}")
  io::println("desbloquea: #{dos.unlock()} #{uno.try_lock_exclusive()} #{uno.unlock()}")
  uno.close()
  dos.close()
`,
    );
    expect(out).toBe(
      [
        "exclusivo: true false",
        "libera: true true",
        "compartido: true false",
        "desbloquea: true true true",
        "",
      ].join("\n"),
    );
  }, 30_000);

  test("JS: locks y mmap fallan de forma limpia, sin romper la stdlib", () => {
    if (!has_node) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu_sysio_js_"));
    const file = join(dir, "main.pengu");
    writeFileSync(
      file,
      `invoke "std/file"
invoke "std/io"

main = -> void
  abierto = file::open("${join(dir, "datos.bin")}", "w+")
  if abierto.is_none()
    io::println("no se pudo abrir")
    return
  mut archivo = abierto.value()
  io::println("sin soporte: #{archivo.map(0, 1).is_none()} #{archivo.lock_exclusive(false)} #{archivo.unlock()}")
  archivo.close()
`,
    );
    const js = compile_file(file, { target: "js" });
    if (!js.ok) {
      throw new Error(js.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n"));
    }
    const node = spawnSync("node", [js.js_entry_path ?? ""], { encoding: "utf8" });
    expect(node.stdout).toBe("sin soporte: true false false\n");
  }, 60_000);
});
