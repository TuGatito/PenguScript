// `private`: visibilidad opt-in con ámbito de realm (E0405).

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";
import type { Diagnostic } from "../../src/diagnostics/diagnostic.ts";
import { analyze_graph } from "../../src/driver/analyze.ts";

function check(text: string): { codes: string[]; messages: string[]; diagnostics: readonly Diagnostic[] } {
  const parsed = parse_text("private.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  check_program("private.pengu", parsed.program, sink);
  return {
    codes: sink.diagnostics.map((item) => item.code),
    messages: sink.diagnostics.map((item) => item.message),
    diagnostics: sink.diagnostics,
  };
}

function analyze_project(files: Readonly<Record<string, string>>): readonly Diagnostic[] {
  const dir = mkdtempSync(join(tmpdir(), "pengu_private_"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const sink = make_sink({ max: 100 });
  analyze_graph(join(dir, "main.pengu"), sink);
  return sink.diagnostics;
}

const CAJA = `realm caja

private LIMITE = 100

private normalizar = (x: int) -> int
  if x < 0
    0
  else if x > LIMITE
    LIMITE
  else
    x

rune Cuenta
  private saldo: int
  private constructor(inicial: int)
    @saldo = inicial

enchanting Cuenta
  private mut sumar = (x: int) -> void
    @saldo = @saldo + x

  mostrar = -> int
    @saldo

  mut reponer = (x: int) -> void
    @.sumar(x)

crear = (inicial: int) -> Cuenta
  Cuenta(normalizar(inicial))
`;

describe("visibilidad private", () => {
  test("el parser conserva private en declaraciones, campos, constructor y métodos", () => {
    const parsed = parse_text("caja.pengu", CAJA);
    expect(parsed.diagnostics).toEqual([]);
    const fn = parsed.program.decls.find((decl) => decl.kind === "function_decl" && decl.name === "normalizar");
    expect(fn?.kind === "function_decl" && fn.is_private).toBe(true);
    const rune = parsed.program.decls.find((decl) => decl.kind === "rune_decl");
    expect(rune?.kind === "rune_decl" && rune.fields[0]?.is_private).toBe(true);
    expect(rune?.kind === "rune_decl" && rune.constructor?.is_private).toBe(true);
    const enchanting = parsed.program.decls.find((decl) => decl.kind === "enchanting_decl");
    expect(enchanting?.kind === "enchanting_decl" && enchanting.methods[0]?.is_private).toBe(true);
  });

  test("el mismo módulo puede usar sus símbolos privados", () => {
    expect(check(CAJA).codes).toEqual([]);
  });

  test("otro realm no puede llamar a una función ni leer una constante privada", () => {
    const diagnostics = analyze_project({
      "caja.pengu": CAJA,
      "main.pengu": `realm app
invoke "./caja" as caja
main = ->
  a = caja::normalizar(5)
  b = caja::LIMITE
`,
    });
    const codes = diagnostics.map((item) => item.code);
    expect(codes.filter((code) => code === "E0405").length).toBe(2);
    expect(diagnostics.map((item) => item.message).join("\n")).toContain("privado del realm «caja»");
  });

  test("otro realm no puede acceder a campos ni métodos privados", () => {
    const diagnostics = analyze_project({
      "caja.pengu": CAJA,
      "main.pengu": `realm app
invoke "./caja" as caja
main = ->
  mut c = caja::crear(10)
  a = c.saldo
  c.sumar(2)
`,
    });
    const codes = diagnostics.map((item) => item.code);
    expect(codes.filter((code) => code === "E0405").length).toBe(2);
  });

  test("otro realm no puede construir con un constructor privado", () => {
    const diagnostics = analyze_project({
      "caja.pengu": CAJA,
      "main.pengu": `realm app
invoke "./caja" as caja
main = ->
  c = caja::Cuenta(10)
`,
    });
    expect(diagnostics.map((item) => item.code)).toContain("E0405");
  });

  test("los imports selectivos respetan private", () => {
    const diagnostics = analyze_project({
      "caja.pengu": CAJA,
      "main.pengu": `realm app
invoke {normalizar} from "./caja"
main = ->
  normalizar(5)
`,
    });
    expect(diagnostics.map((item) => item.code)).toContain("E0405");
  });

  test("reabrir el mismo realm permite usar símbolos privados entre archivos", () => {
    const diagnostics = analyze_project({
      "interno.pengu": `realm comun
private ajustar = (x: int) -> int
  x + 1
`,
      "publico.pengu": `realm comun
publico = (x: int) -> int
  ajustar(x)
`,
      "main.pengu": `realm app
invoke "./interno"
invoke "./publico"
main = ->
  comun::publico(4)
`,
    });
    expect(diagnostics.map((item) => item.code)).toEqual([]);
  });

  test("private no se admite en realm ni en destructor", () => {
    const realm = check(`private realm app\nmain = ->\n  pass\n`);
    expect(realm.codes).toContain("E0208");
    const destructor = check(`rune R\n  private destructor\n    pass\n`);
    expect(destructor.codes).toContain("E0208");
  });

  test("un método privado enhechizado no se expone a otro realm", () => {
    const diagnostics = analyze_project({
      "extra.pengu": `realm extra
enchanting string
  private recortar = -> string
    @
`,
      "main.pengu": `realm app
invoke "./extra" as extra
main = ->
  "hola".recortar()
`,
    });
    expect(diagnostics.map((item) => item.code)).toContain("E0405");
  });
});
