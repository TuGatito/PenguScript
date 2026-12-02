// Fase 3: `thread` solo acepta funciones sin argumentos cuyas capturas sean
// copiables y seguras para ejecutarse en otro hilo. No hay `Send`/`Sync`.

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
});
