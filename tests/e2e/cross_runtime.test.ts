// Portabilidad del runtime en toolchains cruzados.
//
// La compilación se prueba siempre que el SDK está disponible. La ejecución
// Android solo se hace si PENGU_ANDROID_RUN=1 para no lanzar procesos en el
// dispositivo del usuario por sorpresa.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { emit_cpp_file } from "../../src/driver/compile.ts";

function find_emscripten(): string | undefined {
  const candidates = [
    process.env.EMSDK === undefined ? undefined : join(process.env.EMSDK, "upstream", "emscripten", "em++"),
    join(homedir(), "emsdk", "upstream", "emscripten", "em++"),
    "em++",
  ].filter((value): value is string => value !== undefined);
  for (const candidate of candidates) {
    if (candidate.includes("/") && !existsSync(candidate)) continue;
    if (spawnSync(candidate, ["--version"], { encoding: "utf8" }).status === 0) return candidate;
  }
  return undefined;
}

function find_ndk(): string | undefined {
  const roots = [
    process.env.ANDROID_NDK_HOME,
    process.env.ANDROID_NDK_ROOT,
    process.env.ANDROID_HOME === undefined ? undefined : join(process.env.ANDROID_HOME, "ndk"),
  ].filter((value): value is string => value !== undefined);
  for (const root of roots) {
    if (!existsSync(root)) continue;
    const direct = join(root, "toolchains", "llvm", "prebuilt");
    if (existsSync(direct)) return root;
    // ANDROID_HOME/ndk contiene una carpeta por versión.
    for (const entry of readdirSync(root)) {
      const candidate = join(root, entry);
      if (existsSync(join(candidate, "toolchains", "llvm", "prebuilt"))) return candidate;
    }
  }
  return undefined;
}

function ndk_bin(root: string): string | undefined {
  const host = process.platform === "darwin" ? "darwin-x86_64" : "linux-x86_64";
  const bin = join(root, "toolchains", "llvm", "prebuilt", host, "bin");
  return existsSync(bin) ? bin : undefined;
}

function find_node(): string | undefined {
  return spawnSync("node", ["--version"], { encoding: "utf8" }).status === 0 ? "node" : undefined;
}

const emxx = find_emscripten();
const ndk_candidate = find_ndk();
function ndk_major(root: string | undefined): number {
  if (root === undefined) return 0;
  try {
    const text = readFileSync(join(root, "source.properties"), "utf8");
    const match = /^Pkg\.Revision\s*=\s*(\d+)/m.exec(text);
    return match === null ? 0 : Number(match[1]);
  } catch {
    return 0;
  }
}
// El runner de CI puede traer un NDK anterior a r29. El runtime usa
// std::from_chars para double, así que esa combinación no es soportada.
const ndk = ndk_major(ndk_candidate) >= 29 ? ndk_candidate : undefined;
const node = find_node();

const source_text = [
  'invoke "std/io"',
  'invoke "std/os"',
  'invoke "std/crypto"',
  "",
  "main = ->",
  '  io::println("platform=#{os::platform()} arch=#{os::arch()} cpus=#{os::cpu_count()}")',
  '  io::println("tmp=#{os::temp_dir().is_some()} cwd=#{os::current_dir().is_some()}")',
  '  io::println("rand=#{crypto::random_bytes(8).is_some()} pid=#{os::pid() > 0}")',
  "",
].join("\n");

function emit(dir: string): string {
  const source = join(dir, "main.pengu");
  writeFileSync(source, source_text);
  const out = join(dir, "generated");
  const result = emit_cpp_file(source, { out });
  expect(result.ok).toBe(true);
  return out;
}

describe("runtime portable", () => {
  test.skipIf(emxx === undefined || node === undefined)("Emscripten informa wasm32 y ejecuta con Node", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu-em-runtime-"));
    try {
      const out = emit(dir);
      const js = join(dir, "app.js");
      const build = spawnSync(
        emxx!,
        [
          join(out, "module.cpp"),
          "-std=c++20",
          "-O1",
          "-Wall",
          "-Wextra",
          "-Werror",
          "-Wno-unused-parameter",
          "-fexceptions",
          "-sALLOW_MEMORY_GROWTH=1",
          "-sFORCE_FILESYSTEM=1",
          "-sEXIT_RUNTIME=1",
          "-o",
          js,
        ],
        { encoding: "utf8" },
      );
      expect(build.stderr).not.toContain("warning:");
      expect(build.status).toBe(0);
      const run = spawnSync(node!, [js], { encoding: "utf8" });
      expect(run.status).toBe(0);
      expect(run.stdout).toContain("platform=emscripten arch=wasm32 cpus=1");
      expect(run.stdout).toContain("tmp=true cwd=true");
      expect(run.stdout).toContain("rand=true pid=true");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);

  test.skipIf(ndk === undefined)("Android compila las ABIs soportadas sin warnings", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu-android-runtime-"));
    try {
      const out = emit(dir);
      const bin = ndk_bin(ndk!);
      expect(bin).toBeDefined();
      const abis = ["aarch64-linux-android24", "armv7a-linux-androideabi24", "x86_64-linux-android24"];
      for (const abi of abis) {
        const target = join(bin!, `${abi}-clang++`);
        expect(existsSync(target)).toBe(true);
        const build = spawnSync(
          target,
          [
            join(out, "module.cpp"),
            "-std=c++20",
            "-O1",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-Wno-unused-parameter",
            "-fPIE",
            "-pie",
            "-static-libstdc++",
            "-o",
            join(dir, abi),
          ],
          { encoding: "utf8" },
        );
        expect(build.stderr).not.toContain("warning:");
        if (build.status !== 0) throw new Error(`${abi} falló:\n${build.stderr}`);
        expect(build.status).toBe(0);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);

  test.skipIf(ndk === undefined || process.env.PENGU_ANDROID_RUN !== "1")(
    "Android ejecuta en el dispositivo cuando se pide explícitamente",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "pengu-android-run-"));
      try {
        const out = emit(dir);
        const bin = ndk_bin(ndk!);
        const target = join(bin!, "aarch64-linux-android24-clang++");
        const binary = join(dir, "program");
        const build = spawnSync(
          target,
          [join(out, "module.cpp"), "-std=c++20", "-O1", "-fPIE", "-pie", "-static-libstdc++", "-o", binary],
          { encoding: "utf8" },
        );
        expect(build.status).toBe(0);
        const adb = process.env.ADB ?? join(process.env.ANDROID_HOME ?? "", "platform-tools", "adb");
        const remote = "/data/local/tmp/pengu-runtime-test";
        expect(spawnSync(adb, ["push", binary, remote], { encoding: "utf8" }).status).toBe(0);
        expect(spawnSync(adb, ["shell", "chmod", "755", remote], { encoding: "utf8" }).status).toBe(0);
        const run = spawnSync(adb, ["shell", remote], { encoding: "utf8" });
        expect(run.status).toBe(0);
        expect(run.stdout).toContain("platform=android arch=aarch64");
        expect(run.stdout).toContain("rand=true pid=true");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    180000,
  );
});
