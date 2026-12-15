// Fase D: Channel<T>, ThreadPool y espera de condition_variable con guardas.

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

describe("concurrencia Fase D", () => {
  test("Channel<T> expone send, recv, try_recv y close y es Send/Sync si T lo es", () => {
    expect(
      check(
        `main = -> void
  c = Channel<int>()
  c.send(1)
  valor = c.recv()
  opcional = c.try_recv()
  c.close()
`,
      ),
    ).toEqual([]);
  });

  test("Channel<raw<int>> no puede cruzar a un hilo", () => {
    const codes = check(
      `main = -> void
  c = Channel<raw<int>>()
  hilo = thread(() -> void c.close())
`,
    );
    expect(codes).toContain(CODES.thread_unsafe);
  });

  test("ThreadPool acepta un submit y rechaza cruzar el pool entre hilos", () => {
    const valido = check(
      `main = -> void
  pool = ThreadPool(2)
  pool.submit(() -> void io::println("tarea"))
  pool.shutdown()
`,
    );
    expect(valido).not.toContain(CODES.thread_unsafe);

    const invalido = check(
      `main = -> void
  pool = ThreadPool(2)
  hilo = thread(() -> void pool.shutdown())
`,
    );
    expect(invalido).toContain(CODES.thread_unsafe);
  });

  test("condition_variable.wait acepta una MutexGuard", () => {
    const codes = check(
      `main = -> void
  m = Mutex<int>(0)
  cv = condition_variable()
  guard = m.lock()
  cv.wait(guard)
  cv.notify_one()
  cv.notify_all()
`,
    );
    expect(codes).not.toContain(CODES.type_mismatch);
    expect(codes).not.toContain(CODES.unknown_field);
  });
});
