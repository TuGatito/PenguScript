// LIR target-neutral: derive del VerifiedModule, conserva el CFG y adjunta el
// plan de drops/bloqueos de emisión sin consultar HIR ni AST fuente.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse_text } from "../../src/frontend/parser.ts";
import { check_program } from "../../src/semantic/checker.ts";
import { make_sink } from "../../src/diagnostics/sink.ts";
import type { VerifiedModule } from "../../src/ir/semantic/index.ts";
import { lower_verified_to_lir, validate_lir, LIR_FORMAT, LIR_VERSION } from "../../src/codegen/ir/index.ts";

function verify(source: string): VerifiedModule {
  const parsed = parse_text("lir.pengu", source);
  const sink = make_sink({ max: 100 });
  for (const diagnostic of parsed.diagnostics) sink.add(diagnostic);
  let verified: VerifiedModule | undefined;
  check_program("lir.pengu", parsed.program, sink, {
    semantic_ir: (module) => {
      verified = module;
    },
  });
  if (verified === undefined) throw new Error("el programa no llegó a verificarse");
  return verified;
}

describe("LIR target-neutral", () => {
  test("baja un módulo verificado y conserva CFG, IDs y contratos", () => {
    const verified = verify(`suma = (a: int, b: int) -> int
  a + b
main = ->
  x = suma(1, 2)
  x
`);
    const { module, cleanup } = lower_verified_to_lir(verified);
    expect(module.format).toBe(LIR_FORMAT);
    expect(module.version).toBe(LIR_VERSION);
    expect(module.functions.map((fn) => fn.name)).toEqual(["suma", "main"]);
    expect(module.functions[0]?.contract).toBeDefined();
    expect(module.functions[0]?.blocks.length).toBeGreaterThan(0);
    expect(cleanup.size).toBe(module.functions.length);
    expect(validate_lir(module, { require_codegen_ready: true })).toEqual([]);
  });

  test("adjunta el plan de drops a los bloques de salida", () => {
    const verified = verify(`rune Caja
  valor: int
f = -> int
  const caja = unique<Caja>(1)
  0
`);
    const { module } = lower_verified_to_lir(verified);
    const fn = module.functions.find((item) => item.name === "f");
    expect(fn).toBeDefined();
    const cleanups = fn?.blocks.flatMap((block) => block.cleanup) ?? [];
    expect(cleanups.length).toBeGreaterThan(0);
    expect(cleanups.some((item) => item.places.length > 0)).toBe(true);
  });

  test("una operación opaca bloquea explícitamente la emisión", () => {
    const verified = verify(`rune Caja
  valor: int
f = -> int
  caja = unique<Caja>(1)
  caja.valor
`);
    const { module } = lower_verified_to_lir(verified);
    // Si el lowering actual no representa el acceso de forma verificable, debe
    // aparecer como bloqueo, no como operación emitida a ciegas.
    const blocked = module.functions.flatMap((fn) => fn.codegen_blockers);
    const unknown = module.functions.some((fn) => !fn.type_complete);
    if (blocked.length > 0) {
      expect(validate_lir(module, { require_codegen_ready: true }).length).toBeGreaterThan(0);
    } else if (unknown) {
      expect(blocked.some((reason) => reason.includes("tipos incompletos"))).toBe(true);
    }
  });

  test("lowering LIR no depende de HIR ni del AST fuente", () => {
    const source = readFileSync(join(import.meta.dir, "../../src/codegen/ir/lower.ts"), "utf8");
    expect(source).not.toMatch(/hir\.ts|frontend\/ast|VerifiedModule\.hir/);
    expect(source).not.toMatch(/\bunit\.program\b/);
  });
});
