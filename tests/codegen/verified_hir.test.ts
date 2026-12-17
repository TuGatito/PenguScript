// El codegen consume el HIR congelado dentro de VerifiedModule. Estas pruebas
// impiden volver a leer el AST del parser o la IR legacy desde los emisores.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";
import { analyze_graph, analyze_project } from "../../src/driver/analyze.ts";
import { generate_program } from "../../src/codegen/cpp_module.ts";
import { build_codegen_hir, require_hir, validate_codegen_hir } from "../../src/ir/semantic/hir.ts";
import type { VerifiedModule } from "../../src/ir/semantic/index.ts";
import type { ExprNode } from "../../src/ir/semantic/hir.ts";
import type { PenguType } from "../../src/semantic/types.ts";

// Fixture mínimo autocontenido para no depender de helpers privados.
function temp_project(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), "pengu-hir-"));
  writeFileSync(join(dir, "main.pengu"), source);
  return join(dir, "main.pengu");
}

describe("codegen desde HIR verificada", () => {
  test("la unidad de análisis lleva el HIR congelado del VerifiedModule", () => {
    const file = temp_project(`main = ->
  x = 1 + 2
  io::println("#{x}")
`);
    const sink = make_sink({ max: 100 });
    const analysis = analyze_graph(file, sink);
    expect(sink.has_errors()).toBe(false);
    const unit = analysis.units[0];
    expect(unit?.verified).toBeDefined();
    expect(unit?.verified?.hir).toBeDefined();
    expect(unit?.program).toBe(unit?.verified?.hir?.program);
    expect(unit?.types).toBe(unit?.verified?.hir?.types);
    expect(unit?.member_targets).toBe(unit?.verified?.hir?.member_targets);
  });

  test("el HIR conserva tipos inferidos de parámetros y descriptores sobre sus propios nodos", () => {
    const file = temp_project(`rune Caja
  valor: int

sumar = (a, b = 2) -> int
  a + b

main = ->
  campos = mirror<Caja>
  sumar(1)
`);
    const project = analyze_project(file);
    const unit = project.modules[0]?.unit;
    const hir = unit?.verified?.hir;
    expect(hir).toBeDefined();
    if (unit === undefined || hir === undefined) return;
    expect(unit.param_types).toBe(hir.param_types);
    expect(unit.descriptor_info).toBe(hir.descriptor_info);
    expect(hir.param_types.size).toBeGreaterThan(0);
    expect(hir.descriptor_info.size).toBeGreaterThan(0);
    const nodes = new Set<object>();
    const visit = (value: unknown): void => {
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
        return;
      }
      if (typeof value !== "object" || value === null || nodes.has(value)) return;
      nodes.add(value);
      for (const item of Object.values(value)) visit(item);
    };
    visit(hir.program);
    for (const param of hir.param_types.keys()) expect(nodes.has(param)).toBe(true);
    for (const expr of hir.descriptor_info.keys()) expect(nodes.has(expr)).toBe(true);
  });

  test("los parámetros ref conservan su mutabilidad en C++", () => {
    const file = temp_project(`mutar = (mut xs: ref<vector<int>>) -> void
  xs.push(1)

leer = (xs: ref<vector<int>>) -> int
  xs.size()

main = -> 0
`);
    const project = analyze_project(file);
    const units = project.modules.map((item) => item.unit);
    const entry = project.entry?.loaded.info;
    expect(entry).toBeDefined();
    if (entry === undefined) return;
    const generated = generate_program(units, entry, make_sink({ max: 100 }));
    expect(generated.code).toContain("::pengu::Ref<std::vector<int>> xs");
    expect(generated.code).toContain("::pengu::Ref<const std::vector<int>> xs");
  });

  test("el HIR está separado del AST original: mutar el AST no cambia el código emitido", () => {
    const file = temp_project(`main = ->
  x = 1 + 2
  io::println("#{x}")
`);
    const sink = make_sink({ max: 100 });
    const project = analyze_project(file);
    const units = project.modules.map((item) => item.unit);
    const entry_module = project.entry?.loaded.info;
    const unit = units[0];
    expect(unit?.verified).toBeDefined();
    if (unit === undefined || entry_module === undefined) return;
    const first = generate_program(units, entry_module, make_sink({ max: 100 }));
    const original = project.modules[0]?.loaded.program;
    expect(original).toBeDefined();
    if (original !== undefined) (original as unknown as { decls: unknown[] }).decls.length = 0;
    const second = generate_program(units, entry_module, make_sink({ max: 100 }));
    expect(second.code).toBe(first.code);
  });

  test("una unidad sin VerifiedModule/HIR falla cerrada antes de emitir", () => {
    const file = temp_project(`main = ->
  1
`);
    const analysis = analyze_graph(file, make_sink({ max: 100 }));
    const unit = analysis.units[0];
    if (unit === undefined || analysis.entry_module === undefined) return;
    const broken = { ...unit, verified: undefined };
    expect(() => generate_program([broken], analysis.entry_module!, make_sink({ max: 100 }))).toThrow(/HIR|VerifiedModule/);
  });

  test("el HIR rechaza metadatos inválidos y no se acepta sin construir", () => {
    const parsed = parse_text("hir.pengu", `main = ->\n  1\n`);
    const types = new Map<ExprNode, PenguType>();
    const hir = build_codegen_hir(parsed.program, types, new Map());
    expect(validate_codegen_hir(hir)).toEqual([]);
    expect(() => require_hir(undefined)).toThrow(/HIR/);
    expect(validate_codegen_hir({ ...hir, version: 99 as typeof hir.version }).length).toBeGreaterThan(0);
  });

  test("los emisores no importan el AST fuente ni la IR legacy", () => {
    const dir = join(import.meta.dir, "../../src/codegen");
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".ts")) continue;
      const source = readFileSync(join(dir, name), "utf8");
      expect(source, name).not.toMatch(/from\s+"\.\.\/frontend\/ast/);
      expect(source, name).not.toMatch(/from\s+"\.\.\/ir\/(index|ir|lower|analysis|summary)\.ts"/);
      expect(source, name).not.toMatch(/\blower_program\b/);
    }
  });

  test("un if sin else en posición de valor no produce E0610 falso", () => {
    const parsed = parse_text("hir.pengu", `main = ->
  const vidas = 2
  const aviso: string? = if vidas == 1 then "última vida"
  aviso
`);
    const sink = make_sink({ max: 100 });
    check_program("hir.pengu", parsed.program, sink);
    expect(sink.has_errors()).toBe(false);
  });

  test("check_program entrega un VerifiedModule con HIR y sin opciones legacy", () => {
    const parsed = parse_text("hir.pengu", `main = ->\n  x = 1\n  x\n`);
    const sink = make_sink({ max: 100 });
    const types = new Map<ExprNode, PenguType>();
    let verified: VerifiedModule | undefined;
    check_program("hir.pengu", parsed.program, sink, {
      types,
      semantic_ir: (module) => {
        verified = module;
      },
    });
    expect(verified?.hir?.program).toBeDefined();
    expect(verified?.hir?.types.size).toBeGreaterThan(0);
    expect(sink.has_errors()).toBe(false);
  });
});
