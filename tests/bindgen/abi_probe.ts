// Sondas de ABI contra una cabecera C/C++ real.
//
// La sonda no hardcodea tamaños ni desplazamientos: genera un programa C++
// que incluye la cabecera y mide con el compilador que ejecuta la prueba.
// La comparación con PenguScript la hace `pengu size` compilado con ese mismo
// compilador. Si la plataforma o el compilador cambian, cambian ambos lados y
// la prueba sigue comparando peras con peras.

import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export interface AbiQuery {
  readonly type: string;
  // Etiqueta de la medición. Por defecto es el propio tipo C/C++.
  readonly label?: string;
  // Solo campos no-bitfield: C++ no permite `offsetof` sobre un bitfield.
  readonly fields?: readonly string[];
}

export interface AbiMeasurement {
  readonly size: number;
  readonly align: number;
  readonly offsets: Readonly<Record<string, number>>;
}

export interface AbiProbeOptions {
  readonly compiler: string;
  readonly dir: string;
  readonly header: string;
  readonly queries: readonly AbiQuery[];
}

export interface AbiProbeResult {
  readonly measurements: ReadonlyMap<string, AbiMeasurement>;
  readonly source: string;
}

export function cpp_compiler(): string | undefined {
  for (const candidate of ["c++", "g++", "clang++"]) {
    if (spawnSync(candidate, ["--version"], { encoding: "utf8" }).status === 0) {
      return candidate;
    }
  }
  return undefined;
}

function probe_source(header: string, queries: readonly AbiQuery[]): string {
  const lines = [
    "#include <cstddef>",
    "#include <cstdio>",
    `#include "${basename(header)}"`,
    "",
    "int main() {",
  ];
  for (const query of queries) {
    const label = query.label ?? query.type;
    lines.push(
      `  std::printf("SIZE\\t%s\\t%zu\\t%zu\\n", ${JSON.stringify(label)}, sizeof(${query.type}), alignof(${query.type}));`,
    );
    for (const field of query.fields ?? []) {
      lines.push(
        `  std::printf("OFFSET\\t%s\\t%s\\t%zu\\n", ${JSON.stringify(label)}, ${JSON.stringify(field)}, offsetof(${query.type}, ${field}));`,
      );
    }
  }
  lines.push("  return 0;", "}");
  return `${lines.join("\n")}\n`;
}

function failure_detail(stderr: string | null): string {
  const detail = (stderr ?? "").trim();
  return detail === "" ? "sin stderr" : detail.split("\n").slice(0, 8).join("\n");
}

function parse_output(output: string): Map<string, AbiMeasurement> {
  const measurements = new Map<string, AbiMeasurement>();
  for (const line of output.split("\n")) {
    const parts = line.split("\t");
    if (parts[0] === "SIZE" && parts.length >= 4) {
      const name = parts[1] ?? "";
      const size = Number(parts[2] ?? "NaN");
      const align = Number(parts[3] ?? "NaN");
      if (name === "" || !Number.isFinite(size) || !Number.isFinite(align)) {
        throw new Error(`sonda de ABI: línea SIZE inválida: «${line}»`);
      }
      const previous = measurements.get(name);
      measurements.set(name, { size, align, offsets: previous?.offsets ?? {} });
      continue;
    }
    if (parts[0] === "OFFSET" && parts.length >= 4) {
      const name = parts[1] ?? "";
      const field = parts[2] ?? "";
      const offset = Number(parts[3] ?? "NaN");
      const previous = measurements.get(name);
      if (previous === undefined || field === "" || !Number.isFinite(offset)) {
        throw new Error(`sonda de ABI: línea OFFSET inválida o sin SIZE previo: «${line}»`);
      }
      measurements.set(name, {
        ...previous,
        offsets: { ...previous.offsets, [field]: offset },
      });
    }
  }
  return measurements;
}

// Compila y ejecuta la sonda. Los fallos incluyen el stderr del compilador:
// una sonda de ABI que no compila no puede degradarse a "sin cobertura".
export function run_abi_probe(options: AbiProbeOptions): AbiProbeResult {
  const source = probe_source(options.header, options.queries);
  const cpp_path = join(options.dir, "abi_probe.cpp");
  const binary_path = join(options.dir, "abi_probe");
  writeFileSync(cpp_path, source);

  const built = spawnSync(
    options.compiler,
    ["-std=c++20", "-O0", "-I", dirname(options.header), cpp_path, "-o", binary_path],
    { encoding: "utf8", timeout: 60_000 },
  );
  if (built.status !== 0) {
    throw new Error(
      `la sonda de ABI no compiló con «${options.compiler}»:\n${failure_detail(built.stderr)}`,
    );
  }

  const ran = spawnSync(binary_path, [], { encoding: "utf8", timeout: 30_000 });
  if (ran.status !== 0) {
    throw new Error(
      `la sonda de ABI compiló pero falló al ejecutarse:\n${failure_detail(ran.stderr)}`,
    );
  }
  return { measurements: parse_output(ran.stdout ?? ""), source };
}
