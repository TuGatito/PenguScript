// F6/F9: paridad de ABI con C/C++ en tipos que mezclan struct, unión,
// bitfields, arrays, callbacks y punteros. La sonda C++ imprime
// sizeof/alignof/offsetof y se compara con la medición real de `pengu size`
// usando el mismo compilador. El fixture `bridge.h` también cruza una
// llamada real con buffer `char*`, struct por valor y callback.

import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { compile_file } from "../../src/driver/compile.ts";
import { run_size } from "../../src/cli/size_command.ts";
import { run_bindgen } from "../../src/cli/bindgen_command.ts";
import { parse_args } from "../../src/cli/args.ts";
import { find_clang } from "../../src/bindgen/clang_ast.ts";
import { run_abi_probe, cpp_compiler } from "./abi_probe.ts";
import { build_object, c_compiler } from "./native.ts";

const C_SOURCE = [
  'extern "C" {',
  "union Dato { int entero; double real; void* puntero; };",
  "struct Mezcla { char etiqueta; Dato dato; unsigned int a:3; unsigned int b:5; float pesos[2]; };",
  "Mezcla crear() { Mezcla m; m.etiqueta = 'p'; m.dato.entero = 7; m.a = 3; m.b = 5; m.pesos[0] = 1.5f; m.pesos[1] = 2.5f; return m; }",
  "int leer(Mezcla m) { return m.dato.entero * 100 + (int)m.a * 10 + (int)m.b + (int)(m.pesos[0] + m.pesos[1]); }",
  "}",
  "",
].join("\n");

const PROBE = [
  "#include <cstddef>",
  "#include <cstdio>",
  C_SOURCE,
  "int main() {",
  `  std::printf("%zu %zu %zu %zu %zu\\n", sizeof(Mezcla), alignof(Mezcla),`,
  "    offsetof(Mezcla, etiqueta), offsetof(Mezcla, dato), offsetof(Mezcla, pesos));",
  "  return 0;",
  "}",
  "",
].join("\n");

const PENGU = [
  'invoke "std/io"',
  "",
  "meld Dato",
  "  entero: int",
  "  real: double",
  "  puntero: raw<void>",
  "",
  "rune Mezcla",
  "  etiqueta: char",
  "  dato: Dato",
  "  bits 3 a: uint32_t",
  "  bits 5 b: uint32_t",
  "  pesos: array<float, 2>",
  "",
  'extern "C"',
  "  crear = () -> Mezcla",
  "  leer = (m: Mezcla) -> int",
  "",
  "main = -> void",
  "  m = unsafe",
  "    crear()",
  "  unsafe",
  "    io::println(leer(m))",
  "  io::println(m.etiqueta)",
  "  unsafe",
  "    io::println(m.dato.entero)",
  "",
].join("\n");

interface SizeRow {
  readonly name: string;
  readonly size: number;
  readonly align: number;
  readonly fields: readonly { readonly name: string; readonly offset?: number; readonly size: number; readonly width?: number }[];
}

const HEADER = join(import.meta.dir, "..", "fixtures", "native", "bridge.h");

// El binding generado se mide a partir de sus propias declaraciones de tipo.
// Se conserva `realm bridge` para que los nombres coincidan con el `.d.pengu`;
// se descartan `invoke`, `extern` y `define`, que no afectan al layout.
function type_declarations(text: string): string {
  const kept: string[] = [];
  let in_type = false;
  for (const line of text.split("\n")) {
    if (line.trim() === "") {
      if (in_type) kept.push(line);
      continue;
    }
    if (!line.startsWith(" ")) {
      in_type =
        line === "realm bridge" ||
        /^(rune|meld|omen|seal|opaque|alias|callback) /.test(line);
    }
    if (in_type) kept.push(line);
  }
  kept.push("", "rune AbiPointerProbe", "  p: raw<void>", "", "main = -> void", "  pass", "");
  return kept.join("\n");
}

describe("ABI de uniones, bitfields y arrays", () => {
  test("coincide con C++ y cruza llamadas por valor", () => {
    const compiler = cpp_compiler();
    if (compiler === undefined) return;

    const dir = mkdtempSync(join(tmpdir(), "pengu-abi-"));
    try {
      const probe_source = join(dir, "probe.cpp");
      writeFileSync(probe_source, PROBE);
      const probe_binary = join(dir, "probe");
      const built = spawnSync(compiler, ["-std=c++20", "-O0", probe_source, "-o", probe_binary], { encoding: "utf8" });
      expect(built.status).toBe(0);
      const probe = spawnSync(probe_binary, [], { encoding: "utf8" });
      expect(probe.status).toBe(0);
      const [size, align, etiqueta, dato, pesos] = (probe.stdout as string).trim().split(" ").map(Number);
      expect(size).toBeDefined();

      const source = join(dir, "main.pengu");
      writeFileSync(source, PENGU);
      const measured = run_size([source], { json: true, compiler });
      expect(measured.exit_code).toBe(0);
      const payload = JSON.parse(measured.output) as { types: SizeRow[] };
      const row = payload.types.find((item) => item.name === "main_realm::Mezcla");
      expect(row).toBeDefined();
      expect(row?.size).toBe(size as number);
      expect(row?.align).toBe(align as number);
      const field = (name: string) => row?.fields.find((item) => item.name === name);
      expect(field("etiqueta")?.offset).toBe(etiqueta as number);
      expect(field("dato")?.offset).toBe(dato as number);
      expect(field("pesos")?.offset).toBe(pesos as number);
      expect(field("a")?.width).toBe(3);
      expect(field("b")?.width).toBe(5);

      const object = join(dir, "abi.o");
      const object_built = spawnSync(compiler, ["-std=c++20", "-O0", "-c", "-x", "c++", "-o", object, "-"], {
        input: C_SOURCE,
        encoding: "utf8",
      });
      expect(object_built.status).toBe(0);

      const result = compile_file(source, { link: [object] });
      expect(result.diagnostics.map((diagnostic) => diagnostic.message)).toEqual([]);
      const ran = spawnSync(result.binary_path as string, [], { encoding: "utf8" });
      // 7*100 + 3*10 + 5 + 4 = 739
      expect(ran.stdout).toBe("739\np\n7\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

const IMPLEMENTATION = [
  '#include "bridge.h"',
  "#include <string.h>",
  "",
  "int bridge_llenar(char *destino, int capacidad) {",
  '  if (capacidad < 7) return -1;',
  '  memcpy(destino, "puente", 7);',
  "  return 6;",
  "}",
  "",
  "int bridge_medir(const char *texto) {",
  "  int n = 0;",
  "  while (texto[n] != '\\0') n++;",
  "  return n;",
  "}",
  "",
  "BridgePoint bridge_punto(float x, float y) {",
  "  BridgePoint p = {x, y};",
  "  return p;",
  "}",
  "",
  "int bridge_registrar(BridgeCallback callback, BridgeState *estado) {",
  "  BridgeState local;",
  "  if (estado == 0) {",
  "    memset(&local, 0, sizeof local);",
  "    estado = &local;",
  "  }",
  "  estado->activo = 1;",
  "  estado->nivel = 5;",
  "  callback(estado, 7);",
  "  return (int)estado->activo + (int)estado->nivel;",
  "}",
  "",
].join("\n");

describe("ABI de un binding nativo", () => {
  test("el binding generado conserva sizeof, alignof y offsetof de bridge.h", () => {
    if (find_clang() === undefined) return;
    const compiler = cpp_compiler();
    if (compiler === undefined) return;

    const dir = mkdtempSync(join(tmpdir(), "pengu-abi-bridge-"));
    try {
      const header = join(dir, "bridge.h");
      copyFileSync(HEADER, header);
      const binding = join(dir, "bridge.d.pengu");
      const generated = run_bindgen(
        parse_args(["bindgen", header, "--out", binding, "--realm", "bridge"]),
      );
      expect(generated.exit_code).toBe(0);

      const text = readFileSync(binding, "utf8");
      for (const needle of [
        "rune BridgePoint\n  x: float\n  y: float",
        "meld BridgeValue\n  entero: int\n  real: double",
        "rune BridgeState\n  punto: BridgePoint\n  valor: BridgeValue\n  bits 1 activo: uint32_t\n  bits 3 nivel: uint32_t\n  etiqueta: array<char, 8>",
        "callback BridgeCallback = (a0: raw<BridgeState>, a1: int) -> void",
      ]) {
        expect(text).toContain(needle);
      }

      const layout_source = join(dir, "layout.pengu");
      writeFileSync(layout_source, type_declarations(text));
      const measured = run_size([layout_source], { json: true, compiler });
      expect(measured.exit_code).toBe(0);
      const payload = JSON.parse(measured.output) as { types: SizeRow[] };
      const row = (name: string): SizeRow => {
        const found = payload.types.find((item) => item.name === `bridge::${name}`);
        if (found === undefined) throw new Error(`pengu size no midió «bridge::${name}»`);
        return found;
      };

      const probe = run_abi_probe({
        compiler,
        dir,
        header,
        queries: [
          { type: "BridgePoint", fields: ["x", "y"] },
          { type: "BridgeValue", fields: ["entero", "real"] },
          { type: "BridgeState", fields: ["punto", "valor", "etiqueta"] },
          { type: "BridgeCallback" },
          { type: "void*", label: "pointer" },
        ],
      });

      // Compara tamaño, alineación y cada desplazamiento medido en C++ con la
      // fila que `pengu size` obtuvo del binding generado.
      const compare = (name: string, label = name) => {
        const measurement = probe.measurements.get(label);
        if (measurement === undefined) throw new Error(`la sonda de ABI no midió «${label}»`);
        const layout = row(name);
        expect(layout.size).toBe(measurement.size);
        expect(layout.align).toBe(measurement.align);
        for (const [field, offset] of Object.entries(measurement.offsets)) {
          const measured_field = layout.fields.find((item) => item.name === field);
          expect(measured_field?.offset).toBe(offset);
        }
        return measurement;
      };

      compare("BridgePoint");
      compare("BridgeValue");
      compare("BridgeState");

      // Los bitfields no admiten `offsetof`: la sonda compara el tamaño total
      // y `pengu size` confirma los anchos declarados.
      const state = row("BridgeState");
      const width = (name: string) => state.fields.find((field) => field.name === name)?.width;
      expect(width("activo")).toBe(1);
      expect(width("nivel")).toBe(3);
      expect(state.fields.find((field) => field.name === "activo")?.offset).toBeUndefined();

      // La runa de sonda demuestra que `raw<void>` usa el mismo ancho y
      // alineación que `void*` en este compilador y plataforma.
      const pointer = compare("AbiPointerProbe", "pointer");
      expect(pointer.size).toBeGreaterThan(0);
      expect(row("AbiPointerProbe").fields.find((field) => field.name === "p")?.offset).toBe(0);

      // El callback es un puntero a función: la sonda mide su tamaño real;
      // el cruce de la llamada se prueba en el test siguiente.
      const callback = probe.measurements.get("BridgeCallback");
      if (callback === undefined) throw new Error("la sonda de ABI no midió «BridgeCallback»");
      expect(callback.size).toBeGreaterThan(0);
      expect(callback.align).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  test("callback, buffer char* y struct por valor cruzan con el binding generado", () => {
    if (find_clang() === undefined) return;
    const cc = c_compiler();
    if (cc === undefined) return;

    const dir = mkdtempSync(join(tmpdir(), "pengu-abi-cross-"));
    try {
      copyFileSync(HEADER, join(dir, "bridge.h"));
      const binding = join(dir, "bridge.d.pengu");
      const generated = run_bindgen(
        parse_args(["bindgen", join(dir, "bridge.h"), "--out", binding, "--realm", "bridge"]),
      );
      expect(generated.exit_code).toBe(0);
      const object = build_object(cc, dir, "bridge_impl", IMPLEMENTATION);

      const source = join(dir, "main.pengu");
      writeFileSync(
        source,
        [
          'invoke "std/io"',
          'invoke "std/ffi"',
          'invoke "./bridge"',
          "",
          "aviso = (estado: raw<bridge::BridgeState>, codigo: int) -> void",
          '  io::println("callback: #{codigo}")',
          "",
          "main = -> void",
          "  p = unsafe",
          "    bridge::bridge_punto(1.5, 2.5)",
          '  io::println("punto: #{p.x} #{p.y}")',
          '  mut texto = ffi::cstring("", 8)',
          "  escritos = unsafe",
          "    bridge::bridge_llenar(mut ref(texto), 8)",
          '  io::println("buffer: #{escritos} #{texto.text()}")',
          '  unsafe',
          '    io::println("medir: #{bridge::bridge_medir("puente")}")',
          '    io::println("registrar: #{bridge::bridge_registrar(aviso, nullptr)}")',
          "",
        ].join("\n"),
      );

      const result = compile_file(source, { link: [object] });
      if (!result.ok) throw new Error(result.output);
      if (result.binary_path === undefined) throw new Error("sin binario");
      const ran = spawnSync(result.binary_path, [], { encoding: "utf8" });
      expect(ran.status).toBe(0);
      expect(ran.stdout).toBe(
        [
          "punto: 1.5 2.5",
          "buffer: 6 puente",
          "medir: 6",
          "callback: 7",
          "registrar: 6",
          "",
        ].join("\n"),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
