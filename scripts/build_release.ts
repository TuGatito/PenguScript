// Construye un binario standalone de PenguScript para un target concreto.
//
// `bun run build` compila para la máquina local; este script añade el target
// cruzado que necesita el workflow de release y reutiliza `scripts/embed_std.ts`
// para que la biblioteca estándar viaje dentro del ejecutable.

import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION } from "../src/version.ts";
import {
  RELEASE_TARGETS,
  artifact_name,
  bun_target,
  is_release_target,
} from "./release_contract.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function argument_value(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function usage(): void {
  console.error("uso: bun run scripts/build_release.ts --target <target> [--out <directorio>]");
  console.error(`targets: ${RELEASE_TARGETS.join(", ")}`);
}

function run(program: string, args: readonly string[]): void {
  const result = spawnSync(program, args, { cwd: root, stdio: "inherit" });
  if (result.error !== undefined) {
    console.error(`no se pudo ejecutar ${program}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function main(): number {
  const target = argument_value("--target");
  if (target === undefined) {
    usage();
    return 2;
  }
  if (!is_release_target(target)) {
    console.error(`target desconocido: ${target}`);
    usage();
    return 1;
  }

  const out_dir = resolve(root, argument_value("--out") ?? "dist");
  mkdirSync(out_dir, { recursive: true });

  // Mismo generador que `bun run build`: el bundle es la única copia de `std/`
  // que el binario puede leer cuando se ejecuta fuera del repositorio.
  run(process.execPath, [join(root, "scripts/embed_std.ts")]);

  const outfile = join(out_dir, artifact_name(target, VERSION));
  run(process.execPath, [
    "build",
    "--compile",
    `--target=${bun_target(target)}`,
    "--outfile",
    outfile,
    "src/main.ts",
  ]);

  console.log(`construido ${outfile}`);
  return 0;
}

if (import.meta.main) {
  process.exit(main());
}
