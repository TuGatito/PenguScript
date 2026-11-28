// Parser del subconjunto de TOML que usan `pengu.toml` y `pengu.lock`.
//
// No pretende ser TOML completo: solo tablas, claves punteadas, strings
// básicos/literales, enteros, booleanos y arrays. Todo lo demás se rechaza con
// E0309 para que un manifiesto raro no se interprete a medias.

import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import { CODES } from "../diagnostics/codes.ts";
import type { Source, Span } from "../util/span.ts";
import { make_source, span_from } from "../util/span.ts";

export interface TomlString {
  readonly kind: "string";
  readonly value: string;
  readonly span: Span;
}

export interface TomlInteger {
  readonly kind: "integer";
  readonly value: number;
  readonly span: Span;
}

export interface TomlBoolean {
  readonly kind: "boolean";
  readonly value: boolean;
  readonly span: Span;
}

export interface TomlArray {
  readonly kind: "array";
  readonly value: readonly TomlValue[];
  readonly span: Span;
}

export type TomlValue = TomlString | TomlInteger | TomlBoolean | TomlArray;

export interface TomlTable {
  readonly entries: Map<string, TomlNode>;
  readonly span: Span;
  explicit: boolean;
}

export type TomlNode = TomlValue | TomlTable;

export interface TomlDocument {
  readonly root: TomlTable;
  readonly source: Source;
}

export type TomlParse =
  | { readonly ok: true; readonly document: TomlDocument }
  | { readonly ok: false; readonly source: Source; readonly diagnostics: readonly Diagnostic[] };

export function is_table(node: TomlNode): node is TomlTable {
  return "entries" in node;
}

interface ParseState {
  readonly source: Source;
  readonly text: string;
  index: number;
  readonly diagnostics: Diagnostic[];
  readonly root: TomlTable;
  current: TomlTable;
}

interface KeySegment {
  readonly name: string;
  readonly span: Span;
}

interface KeyPath {
  readonly segments: readonly KeySegment[];
}

function char_at(state: ParseState): string {
  return state.text[state.index] ?? "";
}

function make_table(span: Span, explicit: boolean): TomlTable {
  return { entries: new Map(), span, explicit };
}

function report(state: ParseState, message: string, start: number, end: number, ...notes: string[]): void {
  state.diagnostics.push(
    make_error(CODES.manifest_syntax, message, span_from(state.source, start, Math.max(start, end)), ...notes),
  );
}

function skip_inline(state: ParseState): void {
  while (true) {
    const ch = char_at(state);
    if (ch === " " || ch === "\t") {
      state.index += 1;
      continue;
    }
    break;
  }
}

function skip_comment(state: ParseState): void {
  while (true) {
    const ch = char_at(state);
    if (ch === "" || ch === "\n" || ch === "\r") break;
    state.index += 1;
  }
}

function skip_blank(state: ParseState): void {
  while (true) {
    const ch = char_at(state);
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      state.index += 1;
      continue;
    }
    if (ch === "#") {
      skip_comment(state);
      continue;
    }
    break;
  }
}

function skip_to_newline(state: ParseState): void {
  while (true) {
    const ch = char_at(state);
    if (ch === "" || ch === "\n" || ch === "\r") break;
    state.index += 1;
  }
  if (char_at(state) === "\r") state.index += 1;
  if (char_at(state) === "\n") state.index += 1;
}

// Consume el final de una sentencia: espacios, comentario opcional y salto.
function finish_statement(state: ParseState): void {
  skip_inline(state);
  if (char_at(state) === "#") skip_comment(state);
  const ch = char_at(state);
  if (ch === "") return;
  if (ch === "\n") {
    state.index += 1;
    return;
  }
  if (ch === "\r") {
    state.index += 1;
    if (char_at(state) === "\n") state.index += 1;
    return;
  }
  report(state, "se esperaba el final de la línea", state.index, state.index + 1);
  skip_to_newline(state);
}

function is_bare_key_char(ch: string): boolean {
  return /^[A-Za-z0-9_-]$/.test(ch);
}

function is_hex(ch: string): boolean {
  return /^[0-9A-Fa-f]$/.test(ch);
}

function is_value_terminator(ch: string): boolean {
  return ch === "" || ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "#" || ch === "," || ch === "]";
}

function read_unicode_escape(state: ParseState, digits: number): string | undefined {
  const start = state.index;
  let hex = "";
  for (let count = 0; count < digits; count += 1) {
    const ch = char_at(state);
    if (!is_hex(ch)) {
      report(state, "escape unicode incompleto", start, state.index + 1);
      return undefined;
    }
    hex += ch;
    state.index += 1;
  }
  const code = Number.parseInt(hex, 16);
  if (!Number.isFinite(code) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
    report(state, "escape unicode fuera del rango válido", start, state.index);
    return undefined;
  }
  return String.fromCodePoint(code);
}

function read_escape(state: ParseState): string | undefined {
  const start = state.index;
  const ch = char_at(state);
  if (ch === "") {
    report(state, "escape sin terminar", start, start + 1);
    return undefined;
  }
  state.index += 1;
  switch (ch) {
    case "b":
      return "\b";
    case "t":
      return "\t";
    case "n":
      return "\n";
    case "f":
      return "\f";
    case "r":
      return "\r";
    case "\"":
      return "\"";
    case "\\":
      return "\\";
    case "u":
      return read_unicode_escape(state, 4);
    case "U":
      return read_unicode_escape(state, 8);
    default:
      report(state, "escape desconocido en una cadena", start, state.index, "usa \\\\n, \\\\t, \\\\\" o \\\\uXXXX");
      return undefined;
  }
}

function parse_basic_string(state: ParseState): TomlString | undefined {
  const start = state.index;
  state.index += 1;
  let value = "";
  while (true) {
    const ch = char_at(state);
    if (ch === "" || ch === "\n" || ch === "\r") {
      report(state, "cadena sin cerrar", start, state.index);
      return undefined;
    }
    if (ch === "\"") {
      state.index += 1;
      return { kind: "string", value, span: span_from(state.source, start, state.index) };
    }
    if (ch === "\\") {
      state.index += 1;
      const escaped = read_escape(state);
      if (escaped === undefined) return undefined;
      value += escaped;
      continue;
    }
    value += ch;
    state.index += 1;
  }
}

function parse_literal_string(state: ParseState): TomlString | undefined {
  const start = state.index;
  state.index += 1;
  let value = "";
  while (true) {
    const ch = char_at(state);
    if (ch === "" || ch === "\n" || ch === "\r") {
      report(state, "cadena sin cerrar", start, state.index);
      return undefined;
    }
    if (ch === "'") {
      state.index += 1;
      return { kind: "string", value, span: span_from(state.source, start, state.index) };
    }
    value += ch;
    state.index += 1;
  }
}

function parse_integer(state: ParseState): TomlInteger | undefined {
  const start = state.index;
  let negative = false;
  const sign = char_at(state);
  if (sign === "+" || sign === "-") {
    negative = sign === "-";
    state.index += 1;
  }
  let digits = 0;
  let previous_underscore = false;
  let cleaned = "";
  while (true) {
    const ch = char_at(state);
    if (ch === "_") {
      if (digits === 0 || previous_underscore) {
        report(state, "guion bajo mal colocado en un entero", state.index, state.index + 1);
        return undefined;
      }
      previous_underscore = true;
      state.index += 1;
      continue;
    }
    if (ch >= "0" && ch <= "9") {
      cleaned += ch;
      digits += 1;
      previous_underscore = false;
      state.index += 1;
      continue;
    }
    break;
  }
  if (digits === 0 || previous_underscore) {
    report(state, "se esperaba un entero", start, state.index + 1);
    return undefined;
  }
  if (cleaned.length > 1 && cleaned.startsWith("0")) {
    report(state, "un entero no puede empezar por cero", start, state.index);
    return undefined;
  }
  const next = char_at(state);
  if (!is_value_terminator(next)) {
    report(state, "solo se admiten enteros (sin floats ni fechas)", start, state.index + 1);
    return undefined;
  }
  const value = Number(negative ? "-" + cleaned : cleaned);
  if (!Number.isSafeInteger(value)) {
    report(state, "entero fuera del rango seguro de JavaScript", start, state.index);
    return undefined;
  }
  return { kind: "integer", value, span: span_from(state.source, start, state.index) };
}

function parse_boolean(state: ParseState): TomlBoolean | undefined {
  const start = state.index;
  for (const word of ["true", "false"] as const) {
    if (!state.text.startsWith(word, state.index)) continue;
    const end = state.index + word.length;
    const next = state.text[end] ?? "";
    if (is_bare_key_char(next)) continue;
    state.index = end;
    return { kind: "boolean", value: word === "true", span: span_from(state.source, start, state.index) };
  }
  report(state, "se esperaba true o false", start, state.index + 1);
  return undefined;
}

function parse_array(state: ParseState): TomlArray | undefined {
  const start = state.index;
  state.index += 1;
  const items: TomlValue[] = [];
  while (true) {
    skip_blank(state);
    const ch = char_at(state);
    if (ch === "") {
      report(state, "array sin cerrar", start, state.index);
      return undefined;
    }
    if (ch === "]") {
      state.index += 1;
      return { kind: "array", value: items, span: span_from(state.source, start, state.index) };
    }
    const value = parse_value(state);
    if (value === undefined) return undefined;
    items.push(value);
    skip_blank(state);
    const after = char_at(state);
    if (after === ",") {
      state.index += 1;
      continue;
    }
    if (after === "]") {
      state.index += 1;
      return { kind: "array", value: items, span: span_from(state.source, start, state.index) };
    }
    report(state, "se esperaba «,» o «]» en el array", state.index, state.index + 1);
    return undefined;
  }
}

function parse_value(state: ParseState): TomlValue | undefined {
  const ch = char_at(state);
  if (ch === "\"") {
    if (state.text.startsWith("\"\"\"", state.index)) {
      report(state, "las cadenas multilínea no están soportadas", state.index, state.index + 3);
      return undefined;
    }
    return parse_basic_string(state);
  }
  if (ch === "'") {
    if (state.text.startsWith("'''", state.index)) {
      report(state, "las cadenas multilínea no están soportadas", state.index, state.index + 3);
      return undefined;
    }
    return parse_literal_string(state);
  }
  if (ch === "[") return parse_array(state);
  if (ch === "{") {
    report(state, "las tablas inline no están soportadas", state.index, state.index + 1);
    return undefined;
  }
  if (ch === "t" || ch === "f") return parse_boolean(state);
  if (ch === "+" || ch === "-" || (ch >= "0" && ch <= "9")) return parse_integer(state);
  report(state, "se esperaba un valor TOML (cadena, entero, booleano o array)", state.index, state.index + 1);
  return undefined;
}

function parse_key_segment(state: ParseState): KeySegment | undefined {
  const start = state.index;
  const ch = char_at(state);
  if (ch === "\"") {
    const value = parse_basic_string(state);
    if (value === undefined) return undefined;
    return { name: value.value, span: value.span };
  }
  if (ch === "'") {
    const value = parse_literal_string(state);
    if (value === undefined) return undefined;
    return { name: value.value, span: value.span };
  }
  while (is_bare_key_char(char_at(state))) state.index += 1;
  if (state.index === start) {
    report(state, "se esperaba una clave", start, start + 1);
    return undefined;
  }
  return { name: state.text.slice(start, state.index), span: span_from(state.source, start, state.index) };
}

function parse_key_path(state: ParseState): KeyPath | undefined {
  skip_inline(state);
  const first = parse_key_segment(state);
  if (first === undefined) return undefined;
  const segments: KeySegment[] = [first];
  while (true) {
    skip_inline(state);
    if (char_at(state) !== ".") break;
    state.index += 1;
    skip_inline(state);
    const next = parse_key_segment(state);
    if (next === undefined) return undefined;
    segments.push(next);
  }
  return { segments };
}

function define_table(state: ParseState, segments: readonly KeySegment[]): TomlTable | undefined {
  let table = state.root;
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (segment === undefined) return undefined;
    const last = index === segments.length - 1;
    const existing = table.entries.get(segment.name);
    if (existing === undefined) {
      const child = make_table(segment.span, last);
      table.entries.set(segment.name, child);
      table = child;
      continue;
    }
    if (!is_table(existing)) {
      report(state, "la tabla «" + segment.name + "» choca con un valor", segment.span.start.offset, segment.span.end.offset);
      return undefined;
    }
    if (last && existing.explicit) {
      report(state, "la tabla «" + segment.name + "» ya está definida", segment.span.start.offset, segment.span.end.offset);
      return undefined;
    }
    if (last) existing.explicit = true;
    table = existing;
  }
  return table;
}

function assign_value(state: ParseState, segments: readonly KeySegment[], value: TomlValue): void {
  let table = state.current;
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index];
    if (segment === undefined) return;
    const existing = table.entries.get(segment.name);
    if (existing === undefined) {
      const child = make_table(segment.span, false);
      table.entries.set(segment.name, child);
      table = child;
      continue;
    }
    if (!is_table(existing)) {
      report(state, "la clave «" + segment.name + "» ya contiene un valor", segment.span.start.offset, segment.span.end.offset);
      return;
    }
    table = existing;
  }
  const last = segments[segments.length - 1];
  if (last === undefined) return;
  if (table.entries.has(last.name)) {
    report(state, "clave duplicada «" + last.name + "»", last.span.start.offset, last.span.end.offset);
    return;
  }
  table.entries.set(last.name, value);
}

function parse_table_header(state: ParseState): void {
  const start = state.index;
  state.index += 1;
  if (char_at(state) === "[") {
    report(state, "los arrays de tablas no están soportados", start, state.index + 1);
    skip_to_newline(state);
    return;
  }
  const path = parse_key_path(state);
  if (path === undefined) {
    skip_to_newline(state);
    return;
  }
  skip_inline(state);
  if (char_at(state) !== "]") {
    report(state, "se esperaba «]» al cerrar la tabla", state.index, state.index + 1);
    skip_to_newline(state);
    return;
  }
  state.index += 1;
  finish_statement(state);
  const table = define_table(state, path.segments);
  if (table !== undefined) state.current = table;
}

function parse_key_value(state: ParseState): void {
  const path = parse_key_path(state);
  if (path === undefined) {
    skip_to_newline(state);
    return;
  }
  skip_inline(state);
  if (char_at(state) !== "=") {
    report(state, "se esperaba «=» tras la clave", state.index, state.index + 1);
    skip_to_newline(state);
    return;
  }
  state.index += 1;
  skip_inline(state);
  const value = parse_value(state);
  if (value === undefined) {
    skip_to_newline(state);
    return;
  }
  assign_value(state, path.segments, value);
  finish_statement(state);
}

export function parse_toml(file: string, text: string): TomlParse {
  const source = make_source(file, text);
  const root = make_table(span_from(source, 0, 0), true);
  const state: ParseState = { source, text, index: 0, diagnostics: [], root, current: root };
  while (true) {
    skip_blank(state);
    if (char_at(state) === "") break;
    if (char_at(state) === "[") parse_table_header(state);
    else parse_key_value(state);
  }
  if (state.diagnostics.length > 0) {
    return { ok: false, source, diagnostics: state.diagnostics };
  }
  return { ok: true, document: { root, source } };
}
