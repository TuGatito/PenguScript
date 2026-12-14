// El ejemplo completo de pipes y referencias debe compilar y ejecutarse en C++ y JS.

import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";
import { find_executable } from "../../src/driver/platform.ts";

const source = join(process.cwd(), "examples", "pipes_showcase", "main.pengu");
const node = find_executable("node");

function expect_ok(result: ReturnType<typeof compile_file>): void {
  if (!result.ok) {
    throw new Error(result.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n") + "\n" + result.output);
  }
}

const expected = [
  "single=Ada: 105",
  "multi=Ada: 105",
  "snapshot=Ada: 105",
  "read=read Ada: 105",
  "kind=pipe!",
  "abs=12.5",
  "total=Ada: 105",
];

describe("ejemplo de pipes y referencias", () => {
  test("C++", () => {
    const result = compile_file(source);
    expect_ok(result);
    const run = spawnSync(result.binary_path ?? "", [], { encoding: "utf8" });
    expect(run.status).toBe(0);
    for (const line of expected) expect(run.stdout).toContain(line);
  });

  test.skipIf(node === undefined)("JavaScript", () => {
    const out = mkdtempSync(join(tmpdir(), "pengu_pipes_showcase_js_"));
    const result = compile_file(source, { target: "js", out });
    expect_ok(result);
    const run = spawnSync(node ?? "node", [join(out, "index.mjs")], { encoding: "utf8" });
    expect(run.status).toBe(0);
    for (const line of expected) expect(run.stdout).toContain(line);
  });
});
