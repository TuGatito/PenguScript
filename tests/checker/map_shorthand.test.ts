// Claves de mapa: cadenas implícitas, claves calculadas y shorthand.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";

function check(text: string): { codes: readonly string[]; messages: readonly string[] } {
  const parsed = parse_text("mapas.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  check_program("mapas.pengu", parsed.program, sink);
  return {
    codes: sink.diagnostics.map((item) => item.code),
    messages: sink.diagnostics.map((item) => item.message),
  };
}

describe("literales de mapa", () => {
  test("acepta identificadores y palabras clave como claves de cadena", () => {
    const result = check(`main = ->
  config = {host: "localhost", puerto: "8080"}
  config
`);
    expect(result.codes).toEqual([]);
  });

  test("una clave desnuda es cadena aunque exista una variable con ese nombre", () => {
    const result = check(`main = ->
  nombre = "Ada"
  tabla = {nombre: 1}
  tabla
`);
    expect(result.codes).toEqual([]);
  });

  test("acepta claves calculadas entre corchetes", () => {
    const result = check(`main = ->
  clave = "dinámica"
  tabla = {[clave]: 42, ["fija"]: 7}
  tabla
`);
    expect(result.codes).toEqual([]);
  });

  test("expande el shorthand de variables", () => {
    const result = check(`main = ->
  nombre = "Ada"
  nivel = "alto"
  usuario = {nombre, nivel}
  usuario
`);
    expect(result.codes).toEqual([]);
  });

  test("mezcla shorthand y entradas explícitas", () => {
    const result = check(`main = ->
  nombre = "Ada"
  usuario = {nombre, nivel: "alto"}
  usuario
`);
    expect(result.codes).toEqual([]);
  });

  test("rechaza shorthand de una variable inexistente", () => {
    const result = check(`main = ->
  {nombre}
`);
    expect(result.codes).toContain("E0403");
  });

  test("la clave de una comprehension sigue siendo una expresión", () => {
    const result = check(`main = ->
  xs = [1, 2]
  cuadrados = {x: x * x for x in xs}
  cuadrados
`);
    expect(result.codes).toEqual([]);
  });

  test("acepta mapa tipado con shorthand y clave calculada", () => {
    const result = check(`main = ->
  nombre = "Ada"
  tabla: map<string, int> = {nombre: 1, ["x"]: 2}
  tabla
`);
    expect(result.codes).toEqual([]);
  });
});
