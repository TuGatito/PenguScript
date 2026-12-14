// LSP: completar métodos en una cadena multilínea y respetar ref/mut ref.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build_project } from "../../src/lsp/project.ts";
import { completions_at } from "../../src/lsp/completion.ts";

function write(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

function setup(text: string) {
  const root = mkdtempSync(join(tmpdir(), "pengu_lsp_chain_"));
  write(
    join(root, "pengu.toml"),
    [
      "[package]",
      'name = "app"',
      'version = "0.1.0"',
      'type = "bin"',
      'kind = "pengu"',
      'entry = "src/main.pengu"',
      "",
    ].join("\n"),
  );
  const entry = join(root, "src", "main.pengu");
  write(entry, text);
  const project = build_project(entry, undefined, { root });
  const file = project.files.get(entry);
  if (file === undefined) throw new Error("no se analizó el archivo");
  return { project, file };
}

const base = `rune Counter
  value: int

enchanting Counter
  add = (n: int) -> Counter
    Counter(@value + n)
  mut bump = -> mut ref<Counter>
    @value += 1
    return @
  get = -> int
    @value
  peek = -> ref<Counter>
    return @
  mutable = -> mut ref<Counter>
    return @

main = ->
  c = Counter(0)
`;

describe("LSP de cadenas y referencias", () => {
  test("completa miembros en una línea indentada", () => {
    const text = `${base}  c
    .`;
    const { project, file } = setup(text);
    const offset = text.lastIndexOf(".") + 1;
    const labels = completions_at(project, file, offset).map((item) => item.label);
    expect(labels).toContain("get");
    expect(labels).toContain("add");
  });

  test("un ref inmutable no ofrece métodos mut", () => {
    const text = `${base}  r = c.peek()
  r
    .`;
    const { project, file } = setup(text);
    const offset = text.lastIndexOf(".") + 1;
    const labels = completions_at(project, file, offset).map((item) => item.label);
    expect(labels).toContain("get");
    expect(labels).not.toContain("bump");
  });

  test("un mut ref ofrece métodos mut", () => {
    const text = `${base}  r = c.mutable()
  r
    .`;
    const { project, file } = setup(text);
    const offset = text.lastIndexOf(".") + 1;
    const labels = completions_at(project, file, offset).map((item) => item.label);
    expect(labels).toContain("bump");
  });
});
