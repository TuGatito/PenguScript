// El decoder DEFLATE de Arca se prueba contra flujos reales de zlib:
// bloques almacenados (nivel 0), dinámicos/fijos (nivel 9), vacío y truncado.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { deflateRawSync } from "node:zlib";
import { RUNTIME_HEADER } from "../../src/codegen/runtime_source.ts";
import { ARCA_DEFLATE_SOURCE } from "../../src/codegen/arca_deflate_source.ts";
import { find_cxx } from "../../src/driver/toolchain.ts";

function array(name: string, data: Buffer): string {
  const values = Array.from(data, (value) => `0x${value.toString(16).padStart(2, "0")}`).join(",");
  return `static const unsigned char ${name}[] = {${values}};`;
}

describe("decoder DEFLATE de Arca", () => {
  test("descomprime bloques almacenados, fijos/dinámicos, vacío y rechaza truncados", () => {
    const compiler = find_cxx();
    if (compiler === undefined) return;
    const stored = Buffer.from(Array.from({ length: 2048 }, (_, index) => index % 251));
    const dynamic = Buffer.from("hello deflate compression ".repeat(300));
    const empty = Buffer.alloc(0);
    const stored_raw = deflateRawSync(stored, { level: 0 });
    const dynamic_raw = deflateRawSync(dynamic, { level: 9 });
    const empty_raw = deflateRawSync(empty, { level: 9 });

    const dir = mkdtempSync(join(tmpdir(), "pengu_arca_codec_"));
    writeFileSync(join(dir, "pengu_rt.hpp"), RUNTIME_HEADER);
    writeFileSync(join(dir, "codec.cpp"), ARCA_DEFLATE_SOURCE);
    writeFileSync(
      join(dir, "harness.cpp"),
      `#include "pengu_rt.hpp"
#include <cstddef>

${array("STORED_RAW", stored_raw)}
${array("STORED_EXPECTED", stored)}
${array("DYNAMIC_RAW", dynamic_raw)}
${array("DYNAMIC_EXPECTED", dynamic)}
${array("EMPTY_RAW", empty_raw)}

static bool check(const unsigned char* raw, std::size_t raw_size,
                  const unsigned char* expected, std::size_t expected_size) {
  auto decoded = pengu::arca_deflate_decode(raw, raw_size, expected_size);
  if (!decoded.has_value() || decoded->size() != expected_size) return false;
  for (std::size_t index = 0; index < expected_size; ++index) {
    if ((*decoded)[index] != expected[index]) return false;
  }
  return true;
}

int main() {
  if (!check(STORED_RAW, sizeof(STORED_RAW), STORED_EXPECTED, sizeof(STORED_EXPECTED))) return 1;
  if (!check(DYNAMIC_RAW, sizeof(DYNAMIC_RAW), DYNAMIC_EXPECTED, sizeof(DYNAMIC_EXPECTED))) return 2;
  if (!check(EMPTY_RAW, sizeof(EMPTY_RAW), EMPTY_RAW, 0)) return 3;
  if (pengu::arca_deflate_decode(STORED_RAW, sizeof(STORED_RAW) - 1, sizeof(STORED_EXPECTED)).has_value()) return 4;
  return 0;
}
`,
    );

    const binary = join(dir, "harness");
    const compiled = spawnSync(
      compiler,
      ["-std=c++20", "-Wall", "-Wextra", "-Werror", "-I", dir, "harness.cpp", "codec.cpp", "-o", binary],
      { cwd: dir, encoding: "utf8" },
    );
    expect(compiled.status).toBe(0);
    const executed = spawnSync(binary, [], { encoding: "utf8" });
    expect(executed.status).toBe(0);
  });
});
