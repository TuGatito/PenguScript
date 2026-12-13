// Benchmark reproducible de compilación.
//
// Mide, para varios programas, el build en frío (sin caché), el build en
// caliente (caché) y el tamaño del binario con los perfiles por defecto,
// `--release` y `--size`. No usa dependencias externas ni toca el proyecto:
// cada caso vive en un directorio temporal.
//
// Uso:
//   bun run scripts/bench_build.ts [--json]

import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const main = join(root, "src", "main.ts");
const json = process.argv.includes("--json");
const work = mkdtempSync(join(tmpdir(), "pengu-bench-"));

interface Case {
  readonly name: string;
  readonly source: string;
  readonly manifest: string;
  readonly files: Readonly<Record<string, string>>;
}

interface Measurement {
  readonly case: string;
  readonly profile: string;
  readonly cold_ms: number;
  readonly hot_ms: number;
  readonly bytes: number;
}

const manifest = (name: string, arca: boolean, compress?: string): string =>
  [
    "[package]",
    `name = "${name}"`,
    'version = "0.1.0"',
    'type = "bin"',
    'kind = "cpp"',
    'entry = "src/main.pengu"',
    ...(arca ? ["", "[arca]", 'dir = "resources"', ...(compress === undefined ? [] : [`compress = "${compress}"`])] : []),
    "",
  ].join("\n");

const arca_source = [
  'invoke "std/io"',
  'invoke "std/arca"',
  "",
  "main = -> void",
  '  const asset = arca::find("hello.txt")',
  '  io::println(asset.value().text().value_or("?"))',
  "",
].join("\n");
const arca_files = { "resources/hello.txt": "hola arca compression ".repeat(4000) };

const cases: readonly Case[] = [
  {
    name: "hello",
    manifest: manifest("bench_hello", false),
    source: ['invoke "std/io"', "", "main = -> void", '  io::println("hello")', ""].join("\n"),
    files: {},
  },
  {
    name: "std",
    manifest: manifest("bench_std", false),
    source: [
      'invoke "std/io"',
      'invoke "std/fs"',
      'invoke "std/os"',
      "",
      "main = -> void",
      '  io::println(os::current_dir().value_or("?"))',
      '  io::println(os::platform())',
      '  fs::exists(".")',
      "",
    ].join("\n"),
    files: {},
  },
  {
    name: "arca-none",
    manifest: manifest("bench_arca_none", true, "none"),
    source: arca_source,
    files: arca_files,
  },
  {
    name: "arca-auto",
    manifest: manifest("bench_arca_auto", true, "auto"),
    source: arca_source,
    files: arca_files,
  },
  {
    name: "arca-max",
    manifest: manifest("bench_arca_max", true, "max"),
    source: arca_source,
    files: arca_files,
  },
];

const profiles: readonly { name: string; args: readonly string[] }[] = [
  { name: "default", args: [] },
  { name: "release", args: ["--release"] },
  { name: "size", args: ["--size"] },
];

function run_case(item: Case, profile: { name: string; args: readonly string[] }): Measurement {
  const dir = join(work, `${item.name}-${profile.name}`);
  const source = join(dir, "src", "main.pengu");
  const binary = join(dir, "app");
  mkdirSync(dirname(source), { recursive: true });
  writeFileSync(join(dir, "pengu.toml"), item.manifest);
  writeFileSync(source, item.source);
  for (const [name, text] of Object.entries(item.files)) {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  const env = { ...process.env, PENGU_CACHE_DIR: join(dir, "cache") };
  const build = (): number => {
    const started = performance.now();
    const result = spawnSync(
      process.execPath,
      ["run", main, "build", source, "--out", binary, ...profile.args],
      { cwd: root, env, encoding: "utf8" },
    );
    if (result.status !== 0) {
      throw new Error(`${item.name}/${profile.name}: ${result.stderr || result.stdout}`);
    }
    return Math.round(performance.now() - started);
  };
  rmSync(binary, { force: true });
  rmSync(join(dir, "cache"), { recursive: true, force: true });
  const cold = build();
  const hot = build();
  const bytes = statSync(binary).size;
  return { case: item.name, profile: profile.name, cold_ms: cold, hot_ms: hot, bytes };
}

const rows: Measurement[] = [];
for (const item of cases) {
  for (const profile of profiles) rows.push(run_case(item, profile));
}

rmSync(work, { recursive: true, force: true });

if (json) {
  console.log(JSON.stringify({ rows }, null, 2));
} else {
  console.log("caso\tperfil\tfrío (ms)\tcaliente (ms)\tbytes");
  for (const row of rows) {
    console.log(`${row.case}\t${row.profile}\t${row.cold_ms}\t${row.hot_ms}\t${row.bytes}`);
  }
}
