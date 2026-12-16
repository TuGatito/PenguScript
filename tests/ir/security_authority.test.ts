// Contrato de autoridad de E0601–E0609: el verificador es el único emisor.
// Los diagnósticos llegan al sink y a VerifiedModule.diagnostics sin
// duplicados; el checker no contiene las decisiones ni el estado de seguridad.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";
import type { VerifiedModule } from "../../src/ir/semantic/index.ts";

const CASES: readonly { readonly code: string; readonly source: string }[] = [
  {
    code: "E0601",
    source: `rune Caja
  valor: int
consumir = (c: unique<Caja>) -> int
  c.valor
main = ->
  caja = unique<Caja>(1)
  consumir(caja)
  consumir(caja)
`,
  },
  {
    code: "E0602",
    source: `main = ->
  mut x = 1
  r = ref(x)
  x = 2
`,
  },
  {
    code: "E0603",
    source: `main = ->
  n = 3.5 as int
`,
  },
  {
    code: "E0604",
    source: `main = ->
  mut xs = [1, 2, 3]
  for x in xs
    xs.push(4)
`,
  },
  {
    code: "E0605",
    source: `f = -> ref<int>
  x = 5
  ref(x)
`,
  },
  {
    code: "E0606",
    source: `async esperar = () -> void
  pass

async leer = (texto: ref<string>) -> string
  r = ref(texto)
  await esperar()
  *r
`,
  },
  {
    code: "E0607",
    source: `main = ->
  mut x = 1
  r = ref(x)
  f = () -> int
    r
  f()
`,
  },
  {
    code: "E0608",
    source: `main = ->
  mut x = 1
  f = () -> int
    x = 2
    0
  f()
`,
  },
  {
    code: "E0609",
    source: `run = (xs: shared<vector<int>>) -> void
  mut t = thread(() -> int
    xs[0]
  )
  t.join()
`,
  },
];

describe("autoridad única de E0601–E0609", () => {
  for (const item of CASES) {
    test(`${item.code} sale del verificador y llega sin duplicados a la IR verificada`, () => {
      const parsed = parse_text("authority.pengu", item.source);
      const sink = make_sink({ max: 100 });
      for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
      let verified: VerifiedModule | undefined;
      check_program("authority.pengu", parsed.program, sink, {
        semantic_ir: (module) => {
          verified = module;
        },
      });
      expect(verified).toBeDefined();
      expect(verified?.diagnostics.some((diagnostic) => diagnostic.code === item.code)).toBe(true);
      const matches = sink.diagnostics.filter((diagnostic) => diagnostic.code === item.code);
      expect(matches.length).toBe(1);
      const keys = new Set(sink.diagnostics.map((d) => `${d.code}:${d.span.start.offset}:${d.message}`));
      expect(keys.size).toBe(sink.diagnostics.length);
    });
  }

  test("el checker no emite ni contiene los códigos de seguridad migrados", () => {
    const dir = join(import.meta.dir, "../../src/semantic");
    const forbidden = /CODES\.(use_after_move|exclusive_borrow|unsafe_required|mutation_during_iteration|dangling_reference|borrow_across_await|invalid_closure_capture|captured_mutation|thread_unsafe)/;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".ts")) continue;
      const source = readFileSync(join(dir, name), "utf8");
      expect(source, name).not.toMatch(forbidden);
      expect(source, name).not.toMatch(/\b(moved|borrowed):\s*boolean/);
    }
  });

  test("ir_diagnostics:false no suprime los diagnósticos de seguridad del verificador", () => {
    const parsed = parse_text("authority.pengu", CASES[1]?.source ?? "");
    const sink = make_sink({ max: 100 });
    let verified: VerifiedModule | undefined;
    check_program("authority.pengu", parsed.program, sink, {
      ir_diagnostics: false,
      semantic_ir: (module) => {
        verified = module;
      },
    });
    expect(verified?.diagnostics.some((diagnostic) => diagnostic.code === "E0602")).toBe(true);
    // E0602 es un hecho de la sesión de verificación y se publica en el sink
    // durante el recorrido; el interruptor de la IR no lo silencia.
    expect(sink.diagnostics.filter((diagnostic) => diagnostic.code === "E0602").length).toBe(1);
  });
});
