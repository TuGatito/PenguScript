import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";
import type { ModuleInfo } from "../../src/semantic/module_info.ts";

interface Checked {
  readonly codes: readonly string[];
  readonly messages: readonly string[];
  readonly module: ModuleInfo;
}

function check(text: string): Checked {
  const parsed = parse_text("test.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  const module = check_program("test.pengu", parsed.program, sink);
  return {
    codes: sink.diagnostics.map((item) => item.code),
    messages: sink.diagnostics.map((item) => item.message),
    module,
  };
}

function expect_ok(text: string): Checked {
  const result = check(text);
  expect(result.codes).toEqual([]);
  return result;
}

function expect_code(text: string, code: string): Checked {
  const result = check(text);
  expect(result.codes).toContain(code);
  return result;
}

describe("origen de referencias", () => {
  test("devolver ref de una variable local es E0605", () => {
    const result = expect_code(
      `f = -> ref<int>
  x = 5
  ref(x)
`,
      "E0605",
    );
    expect(result.messages.some((message) => message.includes("«x»"))).toBe(true);
  });

  test("devolver un ref local guardado en otra variable también es E0605", () => {
    expect_code(
      `f = -> ref<int>
  x = 5
  r = ref(x)
  r
`,
      "E0605",
    );
  });

  test("devolver ref de un parámetro por valor es E0605", () => {
    expect_code(
      `f = (x: int) -> ref<int>
  ref(x)
`,
      "E0605",
    );
  });

  test("devolver ref de un parámetro ref o mut es seguro", () => {
    expect_ok(
      `desde_ref = (x: ref<int>) -> ref<int>
  x

desde_mut = (mut x: int) -> ref<int>
  ref(x)
`,
    );
  });

  test("propagar el origen a través de otra función ref es seguro", () => {
    expect_ok(
      `get = (x: ref<int>) -> ref<int>
  x

outer = (x: ref<int>) -> ref<int>
  get(x)
`,
    );
  });

  test("propagar un origen local a través de una función es E0605", () => {
    expect_code(
      `get = (x: ref<int>) -> ref<int>
  x

bad = -> ref<int>
  x = 5
  get(ref(x))
`,
      "E0605",
    );
  });

  test("reasignar un ref local a uno seguro no borra el origen local", () => {
    expect_code(
      `bad = (x: ref<int>, c: bool) -> ref<int>
  mut n = 5
  mut r = ref(n)
  if c
    r = x
  r
`,
      "E0605",
    );
  });

  test("las ramas de un if conservan el origen", () => {
    expect_ok(
      `elegir = (x: ref<int>, c: bool) -> ref<int>
  if c then x else x
`,
    );
    expect_code(
      `elegir = (x: int, c: bool) -> ref<int>
  if c then ref(x) else ref(x)
`,
      "E0605",
    );
  });

  test("un unique local no puede prestar su valor al retorno", () => {
    expect_code(
      `invoke "std/memory"

rune Caja
  valor: int
  constructor(valor: int)

malo = -> ref<Caja>
  caja = unique<Caja>(1)
  caja.get()
`,
      "E0605",
    );
  });

  test("el receptor de un método puede escapar, un valor por copia no", () => {
    expect_ok(
      `rune Holder
  x: int

enchanting Holder
  get = -> ref<int>
    ref(@x)

desde_ref = (h: ref<Holder>) -> ref<int>
  h.get()
`,
    );
    expect_code(
      `rune Holder
  x: int

enchanting Holder
  get = -> ref<int>
    ref(@x)

desde_valor = (h: Holder) -> ref<int>
  h.get()
`,
      "E0605",
    );
  });

  test("el receptor de un tipo por valor no puede escapar", () => {
    expect_code(
      `enchanting int
  get = -> ref<int>
    ref(@)
`,
      "E0605",
    );
  });

  test("una función unsafe conserva la escapatoria explícita", () => {
    expect_ok(
      `unsafe fabricar = -> ref<int>
  x = 5
  ref(x)
`,
    );
  });
});

describe("almacenamiento de referencias", () => {
  test("un campo ref directo es E0605", () => {
    expect_code(
      `rune Holder
  x: int
  r: ref<int>
`,
      "E0605",
    );
  });

  test("un campo con vector<ref> es E0605", () => {
    expect_code(
      `rune Holder
  xs: vector<ref<int>>
`,
      "E0605",
    );
  });

  test("un campo con optional<ref> es E0605", () => {
    expect_code(
      `rune Holder
  r: ref<int>?
`,
      "E0605",
    );
  });

  test("un payload de omen con ref es E0605", () => {
    expect_code(
      `omen Valor
  Malo(ref<int>)
`,
      "E0605",
    );
  });

  test("un seal no puede envolver una referencia", () => {
    expect_code(
      `seal Puntero = ref<int>
`,
      "E0605",
    );
  });

  test("una variable local vector<ref> es E0605", () => {
    expect_code(
      `main = ->
  xs: vector<ref<int>> = []
`,
      "E0605",
    );
  });

  test("un ref de nivel superior sigue siendo válido", () => {
    expect_ok(
      `main = ->
  x = 5
  r: ref<int> = ref(x)
`,
    );
  });
});
