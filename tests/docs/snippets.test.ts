// F0: los ejemplos que la documentación declara ejecutables no pueden mentir.
//
// Convención: un bloque de código precedido por `<!-- compile -->` es un
// programa completo y se compila en CI. Los demás bloques son fragmentos y no
// se presentan como programas autónomos (ver la cabecera de cheatsheet.md).

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { compile_file } from "../../src/driver/compile.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const MARKER = "<!-- compile -->";

interface Snippet {
  readonly source: string;
  readonly line: number;
  readonly code: string;
}

function extract_snippets(text: string, source: string): Snippet[] {
  const lines = text.split("\n");
  const snippets: Snippet[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index]?.trim() !== MARKER) continue;
    let open = index + 1;
    while (open < lines.length && lines[open]?.trim() === "") open += 1;
    const fence = lines[open]?.trim() ?? "";
    if (!/^```(?:pengu|coffee)$/.test(fence)) {
      throw new Error(`${source}:${index + 1}: ${MARKER} debe preceder a un bloque pengu/coffee`);
    }
    const body: string[] = [];
    let close = open + 1;
    while (close < lines.length && lines[close]?.trim() !== "```") {
      body.push(lines[close] ?? "");
      close += 1;
    }
    if (close >= lines.length) throw new Error(`${source}:${open + 1}: bloque sin cierre`);
    snippets.push({ source, line: open + 1, code: body.join("\n") });
    index = close;
  }
  return snippets;
}

const documents = ["README.md", "docs/cheatsheet.md", "docs/testing.md"] as const;
const snippets = documents.flatMap((path) =>
  extract_snippets(readFileSync(join(root, path), "utf8"), path),
);

describe("snippets ejecutables", () => {
  test("hay ejemplos marcados en README y cheatsheet", () => {
    expect(snippets.length).toBeGreaterThanOrEqual(2);
    expect(snippets.some((snippet) => snippet.source === "README.md")).toBe(true);
    expect(snippets.some((snippet) => snippet.source === "docs/cheatsheet.md")).toBe(true);
  });

  for (const [index, snippet] of snippets.entries()) {
    test(`${snippet.source}:${snippet.line} compila (${index})`, () => {
      const dir = mkdtempSync(join(tmpdir(), "pengu-docs-"));
      try {
        const file = join(dir, "snippet.pengu");
        writeFileSync(file, `${snippet.code}\n`);
        const result = compile_file(file, { out_dir: join(dir, "cache") });
        if (!result.ok) {
          const details = result.diagnostics
            .map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`)
            .join("\n");
          throw new Error(`${snippet.source}:${snippet.line}\n${details}\n${result.output}`);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 60000);
  }

  test("la cheatsheet no conserva sintaxis de thread ya inválida", () => {
    const text = readFileSync(join(root, "docs/cheatsheet.md"), "utf8");
    expect(text).not.toContain("thread(->");
    expect(text).not.toContain("\nt = thread(");
    expect(text).toContain("mut hilo = thread(() -> void");
    expect(text).toContain("E0609");
    expect(text).toContain("Concurrency, `Send` and `Sync`");
  });

  test("la cheatsheet describe la captura de closures por copia", () => {
    const text = readFileSync(join(root, "docs/cheatsheet.md"), "utf8");
    expect(text).not.toContain("supports safe closures");
    expect(text).not.toContain("emits `[&]` for every closure");
    expect(text).toContain("Captured by copy");
    expect(text).toContain("E0607");
    expect(text).toContain("E0608");
  });
});
