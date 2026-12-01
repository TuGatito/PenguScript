// Divide la suite por archivos para que CI pueda ejecutarla en paralelo sin
// duplicar tests. Uso:
//
//   SHARD=0 SHARDS=4 bun run scripts/test_shard.ts
//   SHARD=0 SHARDS=4 bun run scripts/test_shard.ts --list
//
// El reparto es estable (orden alfabético + módulo). No pretende equilibrar
// duración; los tests lentos se pueden mover de directorio si hace falta.

import { spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const tests_dir = join(root, "tests");

function collect(dir: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...collect(path));
    else if (name.endsWith(".test.ts")) files.push(relative(root, path).split("\\").join("/"));
  }
  return files;
}

function positive_int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    console.error(`${name} debe ser un entero >= 0`);
    process.exit(2);
  }
  return value;
}

const shards = positive_int("SHARDS", 1);
const shard = positive_int("SHARD", 0);
if (shards < 1 || shard >= shards) {
  console.error(`SHARD debe estar entre 0 y SHARDS-1 (SHARD=${shard}, SHARDS=${shards})`);
  process.exit(2);
}

const files = collect(tests_dir);
const selected = files.filter((_, index) => index % shards === shard);
if (selected.length === 0) {
  console.error(`el shard ${shard}/${shards} no tiene archivos de test`);
  process.exit(2);
}

if (process.argv.includes("--list")) {
  console.log(selected.join("\n"));
  process.exit(0);
}

console.log(`shard ${shard}/${shards}: ${selected.length}/${files.length} archivos`);
const result = spawnSync(
  process.execPath,
  ["test", "--isolate", "--timeout", "30000", ...selected],
  { cwd: root, stdio: "inherit" },
);
process.exit(result.status ?? 1);
