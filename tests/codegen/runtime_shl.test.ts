// El runtime debe compilar en objetivos de 32 bits sin __int128 (armv7).
//
// Forzamos la ausencia del macro en un compilador de 64 bits para ejercitar
// el camino alternativo de checked_shl.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { RUNTIME_HEADER } from "../../src/codegen/runtime_source.ts";

describe("runtime sin __int128", () => {
  test("checked_shl compila y conserva el signo", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu-shl-"));
    try {
      writeFileSync(join(dir, "pengu_rt.hpp"), RUNTIME_HEADER);
      writeFileSync(
        join(dir, "main.cpp"),
        [
          '#include "pengu_rt.hpp"',
          "",
          "int main() {",
          "  if (::pengu::checked_shl<int>(1, 4) != 16) return 1;",
          "  if (::pengu::checked_shl<int>(-1, 4) != -16) return 2;",
          "  if (::pengu::checked_shl<long long>(-3, 3) != -24) return 3;",
          "  if (::pengu::checked_shl<unsigned>(3, 4) != 48) return 4;",
          "  return 0;",
          "}",
          "",
        ].join("\n"),
      );

      const binary = join(dir, "shl");
      const compile = spawnSync(
        "c++",
        [
          "-std=c++20",
          "-U__SIZEOF_INT128__",
          "-I",
          dir,
          join(dir, "main.cpp"),
          "-o",
          binary,
        ],
        { encoding: "utf8" },
      );
      expect(compile.status).toBe(0);
      expect(compile.stderr).toBe("");

      const run = spawnSync(binary, [], { encoding: "utf8" });
      expect(run.status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);
});
