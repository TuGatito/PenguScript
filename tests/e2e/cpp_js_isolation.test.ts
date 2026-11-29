// F7: el núcleo de un paquete hybrid no mezcla host ni FFI con las capas.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run_check } from "../../src/cli/check_command.ts";

function project(core: string): string {
  const root = mkdtempSync(join(tmpdir(), "pengu_isolation_"));
  const write = (path: string, text: string): void => {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  };
  write(
    join(root, "pengu.toml"),
    '[package]\nname = "demo"\nversion = "0.1.0"\ntype = "lib"\nkind = "hybrid"\nentry = "src/core.pengu"\n\n[targets.cpp]\nentry = "src/cpp.pengu"\n\n[targets.js]\nentry = "src/js.pengu"\n',
  );
  write(join(root, "src", "core.pengu"), core);
  write(join(root, "src", "cpp.pengu"), 'realm demo_cpp\nvalor = (x: int) -> int\n  x\n');
  write(join(root, "src", "js.pengu"), 'realm demo_js\nvalor = (x: int) -> int\n  x\n');
  return join(root, "src", "core.pengu");
}

function codes(output: string): string[] {
  return [...output.matchAll(/E\d{4}/g)].map((match) => match[0] ?? "");
}

describe("aislamiento del núcleo hybrid", () => {
  test("std/js en el núcleo es E0812/E0518, no un error de emisión", () => {
    const file = project('invoke "std/js/console"\nmain = -> void\n  console.log("hola")\n');
    for (const target of ["cpp", "js"] as const) {
      const result = run_check([file], { target });
      expect(result.exit_code).toBe(1);
      expect(codes(result.output)).toContain("E0812");
    }
  });

  test("extern C en el núcleo es E0812", () => {
    const file = project('realm demo\n\nextern "C"\n  demo_triple = (x: int) -> int\n');
    for (const target of ["cpp", "js"] as const) {
      const result = run_check([file], { target });
      expect(result.exit_code).toBe(1);
      expect(codes(result.output)).toContain("E0812");
    }
  });

  test("un tipo del host en el núcleo es E0812", () => {
    const file = project('host js::Point\n\nvalor = -> int\n  1\n');
    for (const target of ["cpp", "js"] as const) {
      const result = run_check([file], { target });
      expect(result.exit_code).toBe(1);
      expect(codes(result.output)).toContain("E0812");
    }
  });

  test("un meld en el núcleo es E0812", () => {
    const file = project('meld Valor\n  entero: int\n\nvalor = -> int\n  1\n');
    for (const target of ["cpp", "js"] as const) {
      const result = run_check([file], { target });
      expect(result.exit_code).toBe(1);
      expect(codes(result.output)).toContain("E0812");
    }
  });

  test("link nativo en el núcleo es E0812", () => {
    const file = project('realm demo\nlink "demo_native"\n\nvalor = -> int\n  1\n');
    const result = run_check([file], { target: "cpp" });
    expect(result.exit_code).toBe(1);
    expect(codes(result.output)).toContain("E0812");
  });
});
