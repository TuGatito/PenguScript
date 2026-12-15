// `thread`, `Send`/`Sync` y transferencia de `unique<T>` a hilos.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";
import { CODES } from "../../src/diagnostics/codes.ts";

function check(text: string): readonly string[] {
  const parsed = parse_text("test.pengu", text);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  check_program("test.pengu", parsed.program, sink);
  return sink.diagnostics.map((item) => item.code);
}

describe("thread safety", () => {
  test("una lambda sin capturas es segura", () => {
    expect(
      check(
        `main = -> void
  mut t = thread(() -> int
    1 + 1
  )
  t.join()
`,
      ),
    ).toEqual([]);
  });

  test("capturar un int por copia es seguro", () => {
    expect(
      check(
        `main = -> void
  n = 41
  mut t = thread(() -> int
    n + 1
  )
  t.join()
`,
      ),
    ).toEqual([]);
  });

  test("capturar un vector<int> por copia es seguro", () => {
    expect(
      check(
        `main = -> void
  xs = [1, 2, 3]
  mut t = thread(() -> int
    xs[0]
  )
  t.join()
`,
      ),
    ).toEqual([]);
  });

  test("capturar un shared<atomic<int>> es seguro", () => {
    expect(
      check(
        `run = (contador: shared<atomic<int>>) -> void
  mut t = thread(() -> int
    contador.fetch_add(1)
  )
  t.join()
`,
      ),
    ).toEqual([]);
  });

  test("capturar un shared<vector<int>> es E0609", () => {
    expect(
      check(
        `run = (xs: shared<vector<int>>) -> void
  mut t = thread(() -> int
    xs[0]
  )
  t.join()
`,
      ),
    ).toContain(CODES.thread_unsafe);
  });

  test("capturar un raw<T> es E0609", () => {
    expect(
      check(
        `run = (p: raw<int>) -> void
  mut t = thread(() -> void
    p
  )
  t.join()
`,
      ),
    ).toContain(CODES.thread_unsafe);
  });

  test("capturar una función es E0609", () => {
    expect(
      check(
        `run = (f: function<() -> int>) -> void
  mut t = thread(() -> void
    f()
  )
  t.join()
`,
      ),
    ).toContain(CODES.thread_unsafe);
  });

  test("capturar un string_view es E0609", () => {
    expect(
      check(
        `run = (s: string_view) -> void
  mut t = thread(() -> void
    s.len()
  )
  t.join()
`,
      ),
    ).toContain(CODES.thread_unsafe);
  });

  test("capturar any es E0609", () => {
    expect(
      check(
        `run = (v: any) -> void
  mut t = thread(() -> void
    v
  )
  t.join()
`,
      ),
    ).toContain(CODES.thread_unsafe);
  });

  test("capturar un weak<T> es E0609", () => {
    expect(
      check(
        `run = (w: weak<int>) -> void
  mut t = thread(() -> void
    w.lock()
  )
  t.join()
`,
      ),
    ).toContain(CODES.thread_unsafe);
  });

  test("thread(5) no es una función sin argumentos", () => {
    expect(
      check(
        `main = -> void
  mut t = thread(5)
`,
      ),
    ).toContain(CODES.thread_unsafe);
  });

  test("una variable local con tipo función no se acepta", () => {
    expect(
      check(
        `main = -> void
  f = () -> void
    1
  mut t = thread(f)
  t.join()
`,
      ),
    ).toContain(CODES.thread_unsafe);
  });

  test("una función de nivel superior sí se acepta", () => {
    expect(
      check(
        `worker = -> void
  1

main = -> void
  mut t = thread(worker)
  t.join()
`,
      ),
    ).toEqual([]);
  });

  test("join exige que el hilo sea mut", () => {
    expect(
      check(
        `main = -> void
  t = thread(() -> void
    1
  )
  t.join()
`,
      ),
    ).toContain(CODES.mutable_required);
  });
  test("capturar un unique<T> por movimiento es seguro y deja la variable movida", () => {
    expect(
      check(
        `main = -> void
  const caja = unique<int>(41)
  mut t = thread(() -> unique<int>
    caja
  )
  t.join()
`,
      ),
    ).toEqual([]);
  });

  test("usar un unique<T> después de moverlo al hilo es E0601", () => {
    expect(
      check(
        `main = -> void
  const caja = unique<int>(41)
  mut t = thread(() -> unique<int>
    caja
  )
  t.join()
  x = caja
`,
      ),
    ).toContain(CODES.use_after_move);
  });

  test("mover un unique<T> no Send a un hilo es E0609", () => {
    expect(
      check(
        `invoke "std/file"

main = -> void
  const caja = unique<file::File>(1)
  mut t = thread(() -> int
    caja.get()
  )
  t.join()
`,
      ),
    ).toContain(CODES.thread_unsafe);
  });

  test("needs Send acepta un tipo Send y rechaza shared<vector<int>>", () => {
    expect(
      check(
        `enviar = <T needs Send>(x: T) -> T
  x

run = (p: shared<vector<int>>) -> void
  enviar(p)
`,
      ),
    ).toContain(CODES.missing_capability);
  });

  test("needs Send se propaga a las capturas genéricas", () => {
    expect(
      check(
        `consumir = <U needs Send>(v: U) -> void
  pass

capturar = <T needs Send>(x: T) -> void
  mut t = thread(() -> void
    consumir(x)
  )
  t.join()
`,
      ),
    ).toEqual([]);
  });

  test("una captura genérica sin needs Send es E0609", () => {
    expect(
      check(
        `consumir = <U needs Send>(v: U) -> void
  pass

capturar = <T>(x: T) -> void
  mut t = thread(() -> void
    consumir(x)
  )
  t.join()
`,
      ),
    ).toContain(CODES.thread_unsafe);
  });

  test("unique<int> es Send pero no Sync; shared<atomic<int>> es Sync", () => {
    expect(
      check(
        `enviar = <T needs Send>(x: T) -> void
  pass

sincronizar = <T needs Sync>(x: T) -> void
  pass

run = (u: unique<int>, s: shared<atomic<int>>) -> void
  enviar(u)
  sincronizar(s)

mal = (u: unique<int>) -> void
  sincronizar(u)
`,
      ),
    ).toContain(CODES.missing_capability);
  });

  test("un rune derivado es Send si todos sus campos lo son; un recurso del sistema no", () => {
    expect(
      check(
        `rune Punto
  x: int
  y: int

rune ArchivoLocal
  descriptor: int

enviar = <T needs Send>(x: T) -> void
  pass

run = (p: Punto) -> void
  enviar(p)

run2 = (f: File) -> void
  enviar(f)
`,
      ),
    ).toContain(CODES.missing_capability);
  });

  test("needs Sync acepta int y mutex y rechaza string_view", () => {
    expect(
      check(
        `sincronizar = <T needs Sync>(x: T) -> void
  pass

run = (s: string_view) -> void
  sincronizar(s)
`,
      ),
    ).toContain(CODES.missing_capability);
  });
});
