// Fase 4: `shared<T>` inmutable, `Mutex<T>`/`RwLock<T>` y guardas.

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

describe("shared inmutable y guardas", () => {
  test("shared ya no expone set ni get_mut", () => {
    const codes = check(
      `invoke "std/memory"
main = -> void
  p = shared<int>(1)
  p.set(2)
  q = p.get_mut()
`,
    );
    expect(codes).toContain(CODES.unknown_field);
  });

  test("Mutex<T>.lock devuelve una guarda mutable válida", () => {
    expect(
      check(
        `main = -> void
  m = Mutex<int>(0)
  mut g = m.lock()
  g.set(1)
  g.get_mut()
  g.get()
`,
      ),
    ).toEqual([]);
  });

  test("una guarda inmutable no permite get_mut ni set", () => {
    const codes = check(
      `main = -> int
  m = Mutex<int>(0)
  g = m.lock()
  g.set(1)
  g.get_mut()
`,
    );
    expect(codes).toContain(CODES.mutable_required);
  });

  test("dos guardas mutables activas del mismo Mutex son E0602", () => {
    const codes = check(
      `main = -> void
  m = Mutex<int>(0)
  g1 = m.lock()
  g2 = m.lock()
`,
    );
    expect(codes).toContain(CODES.exclusive_borrow);
  });

  test("cerrar el ámbito libera el préstamo de la guarda", () => {
    expect(
      check(
        `main = -> void
  m = Mutex<int>(0)
  if true
    g = m.lock()
    g.get()
  mut g2 = m.lock()
  g2.set(1)
`,
      ),
    ).toEqual([]);
  });

  test("RwLock permite varias lecturas pero excluye la escritura", () => {
    expect(
      check(
        `main = -> void
  rw = RwLock<int>(1)
  r1 = rw.read()
  r2 = rw.read()
  r1.get()
  r2.get()
`,
      ),
    ).toEqual([]);
    const codes = check(
      `main = -> void
  rw = RwLock<int>(1)
  r = rw.read()
  mut w = rw.write()
  w.set(2)
`,
    );
    expect(codes).toContain(CODES.exclusive_borrow);
  });

  test("una guarda de lectura no permite get_mut ni set", () => {
    const codes = check(
      `main = -> void
  rw = RwLock<int>(1)
  r = rw.read()
  r.get_mut()
  r.set(2)
`,
    );
    expect(codes).toContain(CODES.unknown_field);
  });

  test("shared<Mutex<T>> es Send/Sync si T es Send", () => {
    expect(
      check(
        `run = (estado: shared<Mutex<vector<int>>>) -> void
  mut t = thread(() -> shared<Mutex<vector<int>>>
    estado
  )
  t.join()
`,
      ),
    ).toEqual([]);
    const codes = check(
      `run = (estado: shared<Mutex<raw<int>>>) -> void
  mut t = thread(() -> shared<Mutex<raw<int>>>
    estado
  )
  t.join()
`,
    );
    expect(codes).toContain(CODES.thread_unsafe);
  });
});

describe("unsafe inscribe Send/Sync", () => {
  test("inscribe Send sin unsafe es E0603", () => {
    const codes = check(
      `rune Caja
  datos: shared<vector<int>>

inscribe Send for Caja
`,
    );
    expect(codes).toContain(CODES.unsafe_required);
  });

  test("unsafe inscribe Send permite transferir el rune a un hilo", () => {
    expect(
      check(
        `rune Caja
  id: int
  datos: shared<vector<int>>

unsafe inscribe Send for Caja

run = (caja: Caja) -> void
  mut t = thread(() -> int
    caja.id
  )
  t.join()
`,
      ),
    ).toEqual([]);
  });
});
