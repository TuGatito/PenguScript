// Fuzzing determinista del frontend/checker: ninguna entrada generada debe
// lanzar una excepción no controlada ni colgar el compilador.

import { describe, expect, test } from "bun:test";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const fragments = [
  "main = -> void\n",
  "  x = 1 + 2\n",
  "  r: ref<int> = ref(x)\n",
  "  mut y = unique<int>(3)\n",
  "  z = y.get()\n",
  "  if x > 0\n",
  "    y.get()\n",
  "  else\n",
  "    x = 4\n",
  "  m = Mutex<int>(0)\n",
  "  mut g = m.lock()\n",
  "  g.set(1)\n",
  "  unsafe\n",
  "  return x\n",
  "  while x < 2\n",
  "    x = x + 1\n",
  "rune Caja\n",
  "  id: int\n",
  "unsafe inscribe Send for Caja\n",
];

describe("fuzzing determinista del checker", () => {
  test("fragmentos aleatorios no lanzan excepciones", () => {
    const random = rng(0x5eed);
    for (let iteration = 0; iteration < 300; iteration += 1) {
      const count = 1 + Math.floor(random() * 8);
      let source = "";
      for (let index = 0; index < count; index += 1) {
        source += fragments[Math.floor(random() * fragments.length)] ?? "";
      }
      const parsed = parse_text("fuzz.pengu", source);
      const sink = make_sink({ max: 200 });
      for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
      expect(() => check_program("fuzz.pengu", parsed.program, sink)).not.toThrow();
      expect(sink.diagnostics.length).toBeLessThanOrEqual(200);
    }
  });
});
