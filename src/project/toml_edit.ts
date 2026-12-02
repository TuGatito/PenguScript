// Edición textual de bloques [dependencies.<alias>] sin reescribir el resto
// del manifiesto. Los comentarios y el orden de las demás tablas se conservan.

import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import { CODES } from "../diagnostics/codes.ts";
import { make_source, span_from, type Span } from "../util/span.ts";

export type DependencyTable = "dependencies" | "dev-dependencies";

export interface DependencyFields {
  readonly git: string;
  readonly ref?: string;
  readonly version?: string;
  readonly subpath?: string;
}

export type EditOutcome =
  | { readonly ok: true; readonly text: string; readonly changed: boolean }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

interface Header {
  readonly start: number;
  readonly body_start: number;
  end: number;
  readonly path: readonly string[];
  readonly span: Span;
}

function quote(value: string): string {
  return JSON.stringify(value);
}

function key(value: string): string {
  return /^[A-Za-z0-9_-]+$/.test(value) ? value : quote(value);
}

function unquote(value: string): string | undefined {
  const text = value.trim();
  if (text.startsWith('"') && text.endsWith('"')) {
    try {
      return JSON.parse(text) as string;
    } catch {
      return undefined;
    }
  }
  if (text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1);
  if (/^[A-Za-z0-9_-]+$/.test(text)) return text;
  return undefined;
}

function split_path(content: string): readonly string[] | undefined {
  const parts: string[] = [];
  let start = 0;
  let quote_char = "";
  for (let index = 0; index < content.length; index += 1) {
    const char = content[index] ?? "";
    if (quote_char !== "") {
      if (char === "\\" && quote_char === '"') index += 1;
      else if (char === quote_char) quote_char = "";
      continue;
    }
    if (char === '"' || char === "'") {
      quote_char = char;
      continue;
    }
    if (char === ".") {
      const part = unquote(content.slice(start, index));
      if (part === undefined) return undefined;
      parts.push(part);
      start = index + 1;
    }
  }
  if (quote_char !== "") return undefined;
  const last = unquote(content.slice(start));
  if (last === undefined) return undefined;
  parts.push(last);
  return parts.length === 0 ? undefined : parts;
}

function find_close(text: string, from: number): number {
  let quote_char = "";
  for (let index = from; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (quote_char !== "") {
      if (char === "\\" && quote_char === '"') index += 1;
      else if (char === quote_char) quote_char = "";
      continue;
    }
    if (char === '"' || char === "'") {
      quote_char = char;
      continue;
    }
    if (char === "]") return index;
    if (char === "\n") return -1;
  }
  return -1;
}

function scan_headers(file: string, text: string): readonly Header[] {
  const source = make_source(file, text);
  const headers: Header[] = [];
  let line_start = 0;
  while (line_start <= text.length) {
    const newline = text.indexOf("\n", line_start);
    const line_end = newline < 0 ? text.length : newline;
    let index = line_start;
    while (index < line_end && (text[index] === " " || text[index] === "\t")) index += 1;
    if (text[index] === "[" && text[index + 1] !== "[") {
      const close = find_close(text, index + 1);
      if (close >= 0) {
        const path = split_path(text.slice(index + 1, close));
        if (path !== undefined) {
          headers.push({
            start: line_start,
            body_start: newline < 0 ? text.length : newline + 1,
            end: text.length,
            path,
            span: span_from(source, index, close + 1),
          });
        }
      }
    }
    if (newline < 0) break;
    line_start = newline + 1;
  }
  for (let index = 0; index < headers.length; index += 1) {
    const header = headers[index]!;
    const next = headers[index + 1];
    headers[index] = { ...header, end: content_end(text, header.body_start, next?.start ?? text.length) };
  }
  return headers;
}

function content_end(text: string, start: number, limit: number): number {
  let offset = start;
  let last = start;
  while (offset < limit) {
    const newline = text.indexOf("\n", offset);
    const line_end = newline < 0 || newline > limit ? limit : newline;
    const line = text.slice(offset, line_end).trim();
    if (line.length > 0 && !line.startsWith("#")) last = Math.min(limit, line_end + 1);
    if (newline < 0 || newline >= limit) break;
    offset = newline + 1;
  }
  return last;
}

function is_dependency_header(header: Header, table: DependencyTable, alias: string): boolean {
  return header.path.length === 2 && header.path[0] === table && header.path[1] === alias;
}

function format_fields(fields: DependencyFields): string {
  const lines = ["git = " + quote(fields.git)];
  if (fields.ref !== undefined && fields.ref !== "") lines.push("ref = " + quote(fields.ref));
  if (fields.version !== undefined && fields.version !== "") lines.push("version = " + quote(fields.version));
  if (fields.subpath !== undefined && fields.subpath !== ".") lines.push("subpath = " + quote(fields.subpath));
  return lines.join("\n") + "\n";
}

function unsupported(file: string, text: string, header: Header): EditOutcome {
  const source = make_source(file, text);
  return {
    ok: false,
    diagnostics: [
      make_error(
        CODES.manifest_invalid,
        "forma no soportada de «[" + header.path.join(".") + "]»",
        header.span,
        "usa [dependencies.<alias>] o [dev-dependencies.<alias>]",
      ),
    ],
  };
}

export function upsert_dependency(
  file: string,
  text: string,
  table: DependencyTable,
  alias: string,
  fields: DependencyFields,
): EditOutcome {
  const headers = scan_headers(file, text);
  const base_header = headers.find((header) => header.path.length === 1 && header.path[0] === table);
  const block = headers.find((header) => is_dependency_header(header, table, alias));

  if (block !== undefined) {
    const body = format_fields(fields);
    const rest = text.slice(block.end);
    const separator = rest.length > 0 && !rest.startsWith("\n") ? "\n" : "";
    return {
      ok: true,
      text: text.slice(0, block.body_start) + body + separator + rest,
      changed: true,
    };
  }
  if (base_header !== undefined) return unsupported(file, text, base_header);

  const prefix = text.length === 0 ? "" : text.endsWith("\n") ? "\n" : "\n\n";
  const addition =
    prefix + "[" + table + "." + key(alias) + "]\n" + format_fields(fields);
  return {
    ok: true,
    text: text + addition,
    changed: true,
  };
}

export function remove_dependency(
  file: string,
  text: string,
  table: DependencyTable,
  alias: string,
): EditOutcome {
  const headers = scan_headers(file, text);
  const block = headers.find((header) => is_dependency_header(header, table, alias));
  if (block === undefined) return { ok: true, text, changed: false };
  let start = block.start;
  if (start > 0 && text[start - 1] === "\n" && (start < 2 || text[start - 2] === "\n")) start -= 1;
  let updated = text.slice(0, start) + text.slice(block.end);
  if (updated.length > 0 && !updated.endsWith("\n")) updated += "\n";
  return { ok: true, text: updated, changed: true };
}

export function set_dependency_ref(
  file: string,
  text: string,
  table: DependencyTable,
  alias: string,
  ref: string,
): EditOutcome {
  const headers = scan_headers(file, text);
  const block = headers.find((header) => is_dependency_header(header, table, alias));
  if (block === undefined) {
    const source = make_source(file, text);
    return {
      ok: false,
      diagnostics: [
        make_error(
          CODES.manifest_invalid,
          "no existe «[" + table + "." + alias + "]»",
          span_from(source, 0, 0),
        ),
      ],
    };
  }
  const body = text.slice(block.body_start, block.end);
  const lines = body.split("\n");
  let found = false;
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^(\s*)ref\s*=/.exec(lines[index] ?? "");
    if (match === null) continue;
    lines[index] = (match[1] ?? "") + "ref = " + quote(ref);
    found = true;
    break;
  }
  if (!found) {
    let insert_at = lines.length;
    while (insert_at > 0 && (lines[insert_at - 1] ?? "").trim() === "") insert_at -= 1;
    lines.splice(insert_at, 0, "ref = " + quote(ref));
  }
  const updated_body = lines.join("\n");
  return {
    ok: true,
    text: text.slice(0, block.body_start) + updated_body + text.slice(block.end),
    changed: true,
  };
}
