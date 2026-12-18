// Comando `pengu build`: compila un archivo a un binario nativo (backend
// C++) o a un conjunto de módulos ESM (backend JavaScript).

import { copyFileSync, cpSync, existsSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, dirname, join, resolve } from "node:path";
import { compile_file } from "../driver/compile.ts";
import { render_diagnostics } from "../diagnostics/render.ts";
import { make_source } from "../util/span.ts";
import { readFileSync } from "node:fs";
import { flag_bool, flag_string, type ParsedArgs } from "./args.ts";
import { render_entry_failure, resolve_entry } from "./entry.ts";
import { parse_target } from "../driver/target.ts";
import { parse_int64_mode } from "../codegen/js_types.ts";
import { read_platform_options } from "./platform_options.ts";
import { read_build_profile } from "./build_profile.ts";
import type { BuildPlatform } from "../driver/platform.ts";
import { is_directory } from "../driver/platform.ts";

export interface CommandResult {
  readonly exit_code: number;
  readonly output: string;
}

// ¿La salida va a un `--out` explícito (no a la caché)?
function options_out(args: ParsedArgs): boolean {
  return flag_string(args, "out") !== undefined;
}

interface EmscriptenOut {
  readonly js: string;
  readonly wasm: string;
  readonly html?: string;
}

function package_is_esm(path: string): boolean {
  let directory = dirname(resolve(path));
  for (;;) {
    const manifest = join(directory, "package.json");
    if (existsSync(manifest)) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(manifest, "utf8"));
        if (typeof parsed === "object" && parsed !== null) {
          return (parsed as Record<string, unknown>)["type"] === "module";
        }
      } catch {
        return false;
      }
      return false;
    }
    const parent = dirname(directory);
    if (parent === directory) return false;
    directory = parent;
  }
}

function emscripten_out(path: string): EmscriptenOut | { readonly error: string } {
  const lower = path.toLowerCase();
  if (lower.endsWith(".wasm") || lower.endsWith(".mjs")) {
    return {
      error:
        "en esta fase --out debe ser .cjs, .js o .html; .mjs y .wasm standalone no están soportados",
    };
  }
  if (lower.endsWith(".html")) {
    return {
      html: path,
      js: path.replace(/\.html$/i, ".js"),
      wasm: path.replace(/\.html$/i, ".wasm"),
    };
  }
  const js = /\.(m?js|cjs)$/i.test(path) ? path : `${path}.cjs`;
  if (js.toLowerCase().endsWith(".js") && package_is_esm(js)) {
    return {
      error:
        "un .js CommonJS de Emscripten falla dentro de un paquete con \"type\": \"module\"; usa --out <archivo>.cjs",
    };
  }
  return { js, wasm: js.replace(/\.(m?js|cjs)$/i, ".wasm") };
}

function emscripten_message(platform: BuildPlatform, result: ReturnType<typeof compile_file>): string | undefined {
  if (platform !== "emscripten" || result.binary_path === undefined || result.wasm_path === undefined) return undefined;
  const artifacts = [result.binary_path, ...(result.js_path === undefined ? [] : [result.js_path]), result.wasm_path];
  return `  artefactos: ${artifacts.join(", ")}`;
}

// Informa de las dependencias dinámicas reales del binario Linux. Es una
// lectura best-effort de `ldd`: si no está disponible no se rompe el build.
function dependency_report(binary: string): string | undefined {
  if (process.platform !== "linux" || !existsSync(binary)) return undefined;
  const ldd = spawnSync("ldd", [binary], { encoding: "utf8" });
  if (ldd.error !== undefined) return undefined;
  const text = `${ldd.stdout ?? ""}\n${ldd.stderr ?? ""}`;
  if (/not a dynamic executable|statically linked|not a dynamic object/i.test(text)) {
    return "  dependencias: estático";
  }
  const names = new Set<string>();
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    const arrow = trimmed.match(/^(\S+)\s+=>\s+(\S+)/);
    if (arrow !== null) {
      const name = arrow[1]!;
      if (name.startsWith("linux-vdso") || name.startsWith("linux-gate")) continue;
      names.add(name);
      continue;
    }
    const direct = trimmed.match(/^(\/\S+)\s+\(0x/);
    if (direct !== null) {
      const name = basename(direct[1]!);
      if (name.startsWith("ld-linux") || name.startsWith("ld-musl")) continue;
      names.add(name);
    }
  }
  if (names.size === 0) return ldd.status === 0 ? "  dependencias: estático" : undefined;
  return "  dependencias: " + [...names].sort().join(", ");
}

export function run_build(args: ParsedArgs): CommandResult {
  const resolution = resolve_entry(args.positionals);
  if (!resolution.ok) {
    return { exit_code: 1, output: render_entry_failure(resolution.failure, process.stderr.isTTY === true) };
  }
  const file = resolution.file;
  const out = flag_string(args, "out");
  const compiler = flag_string(args, "cxx") ?? flag_string(args, "compiler");
  const link = flag_string(args, "link");
  const choice = parse_target(flag_string(args, "target"));
  if (!choice.ok) return { exit_code: 1, output: `error: ${choice.message}` };
  const int64 = parse_int64_mode(flag_string(args, "int64"));
  if (!int64.ok) return { exit_code: 1, output: `error: ${int64.message}` };
  const platform = read_platform_options(args, choice.target, "build");
  if (!platform.ok) return { exit_code: 1, output: `error: ${platform.message}` };
  const em_out = platform.value.platform === "emscripten" && out !== undefined ? emscripten_out(resolve(out)) : undefined;
  if (em_out !== undefined && "error" in em_out) return { exit_code: 1, output: `error: ${em_out.error}` };
  const profile = read_build_profile(args);
  if (!profile.ok) return { exit_code: 1, output: `error: ${profile.message}` };
  const is_static = flag_bool(args, "lib") || flag_bool(args, "staticlib");
  const is_shared = flag_bool(args, "cdylib");
  if (is_static && is_shared) {
    return { exit_code: 1, output: "error: --lib/--staticlib y --cdylib son excluyentes" };
  }
  const library = is_shared ? "shared" as const : is_static ? "static" as const : undefined;
  if (library !== undefined && choice.target !== "cpp") {
    return { exit_code: 1, output: "error: --lib/--cdylib solo aplica a --target cpp" };
  }

  if (platform.value.platform === "android" && platform.value.android_abis.length > 1) {
    const out_dir = out === undefined ? undefined : resolve(out);
    if (out_dir !== undefined) {
      if (existsSync(out_dir) && !is_directory(out_dir)) {
        return {
          exit_code: 1,
          output: `error: --out debe ser un directorio para compilar varias ABIs; «${out}» es un archivo`,
        };
      }
      try {
        mkdirSync(out_dir, { recursive: true });
      } catch (error) {
        return { exit_code: 1, output: `error: no se pudo crear el directorio «${out}» (${String(error)})` };
      }
    }
    const stem = basename(file).replace(/\.pengu$/, "");
    const lines: string[] = [];
    let first: ReturnType<typeof compile_file> | undefined;
    for (const abi of platform.value.android_abis) {
      const built = compile_file(file, {
        compiler,
        cc: flag_string(args, "cc"),
        link: link === undefined ? [] : link.split(",").map((item) => item.trim()).filter((item) => item.length > 0),
        target: choice.target,
        out: undefined,
        mode: "build", release: profile.value.release, size: profile.value.size, debug: profile.value.debug, lto: profile.value.lto, pch: profile.value.pch, library,
        int64: int64.mode,
        jsdoc: flag_bool(args, "jsdoc"),
        platform: platform.value.platform,
        target_os: platform.value.target_os,
        target_arch: platform.value.target_arch,
        android_abi: abi,
        android_api: platform.value.android_api,
        ndk: platform.value.ndk,
        emsdk: platform.value.emsdk,
        threads: platform.value.threads,
      });
      if (!built.ok) return { exit_code: 1, output: explain_failure(built, file) };
      first ??= built;
      if (out_dir !== undefined && built.binary_path !== undefined) {
        const suffix = /\.apk$/i.test(built.binary_path) ? `${stem}-${abi}.apk` : `${stem}-${abi}`;
        const destination = join(out_dir, suffix);
        copyFileSync(built.binary_path, destination);
        lines.push(`✓ ${abi}: ${destination}`);
      } else {
        lines.push(`✓ ${abi}: ${built.binary_path ?? "sin artefacto"}`);
      }
    }
    const extra = first === undefined ? undefined : emit_cpp_notice(args, file, first);
    return { exit_code: 0, output: [...lines, extra].filter((line) => line !== undefined).join("\n") };
  }

  const result = compile_file(file, {
    compiler,
    cc: flag_string(args, "cc"),
    link: link === undefined ? [] : link.split(",").map((item) => item.trim()).filter((item) => item.length > 0),
    target: choice.target,
    out:
      em_out !== undefined && !("error" in em_out)
        ? em_out.html ?? em_out.js
        : out === undefined
          ? undefined
          : resolve(out),
    mode: "build", release: profile.value.release, size: profile.value.size, debug: profile.value.debug, lto: profile.value.lto, pch: profile.value.pch, library,
    int64: int64.mode,
    jsdoc: flag_bool(args, "jsdoc"),
    platform: platform.value.platform,
    target_os: platform.value.target_os,
    target_arch: platform.value.target_arch,
    android_abi: platform.value.android_abi,
    android_api: platform.value.android_api,
    ndk: platform.value.ndk,
    emsdk: platform.value.emsdk,
    threads: platform.value.threads,
  });

  if (!result.ok) {
    return { exit_code: 1, output: explain_failure(result, file) };
  }

  if (choice.target === "js") {
    const dir = result.output_dir ?? "";
    const count = result.files?.length ?? 0;
    const generated = `✓ ${count} módulo(s) generados en ${dir}`;
    const cached = options_out(args) ? `✓ ${file} sin cambios en ${dir}` : `✓ ${file} sin cambios (caché)`;
    const message = result.reused === true ? cached : generated;
    const entry = result.js_entry_path;
    const base = entry === undefined ? message : `${message}\n  entrada: ${entry}`;
    const extra = emit_cpp_notice(args, file, result);
    return { exit_code: 0, output: extra === undefined ? base : `${base}\n${extra}` };
  }

  let message = result.reused === true ? `✓ ${file} sin cambios (caché)` : `✓ ${file} compilado`;
  if (result.binary_path !== undefined) {
    if (platform.value.platform === "emscripten") {
      if (em_out !== undefined && result.wasm_path !== undefined) {
        if (em_out.html !== undefined) {
          copyFileSync(result.binary_path, em_out.html);
          if (result.js_path !== undefined) copyFileSync(result.js_path, em_out.js);
          copyFileSync(result.wasm_path, em_out.wasm);
          message =
            result.reused === true
              ? `✓ ${file} sin cambios (caché)`
              : `✓ ${file} compilado en ${em_out.html} (+ ${em_out.js}, ${em_out.wasm})`;
        } else {
          copyFileSync(result.binary_path, em_out.js);
          copyFileSync(result.wasm_path, em_out.wasm);
          message =
            result.reused === true
              ? `✓ ${file} sin cambios (caché)`
              : `✓ ${file} compilado en ${em_out.js} (+ ${em_out.wasm})`;
        }
      } else {
        message =
          result.reused === true
            ? `✓ ${file} sin cambios (caché)`
            : `✓ ${file} compilado en ${result.binary_path} (+ ${result.wasm_path ?? "program.wasm"})`;
      }
    } else if (out !== undefined) {
      copyFileSync(result.binary_path, out);
      if (result.c_header_path !== undefined && existsSync(result.c_header_path)) {
        const header_out = out.replace(/\.(a|so|dylib|lib|dll)$/i, ".h");
        copyFileSync(result.c_header_path, header_out);
      }
      message = result.reused === true ? `✓ ${file} sin cambios (caché)` : `✓ ${file} compilado en ${out}`;
    } else {
      message =
        result.reused === true
          ? `✓ ${file} sin cambios (caché)`
          : `✓ ${file} compilado en ${result.binary_path}`;
    }
  }
  const extra = emit_cpp_notice(args, file, result);
  const runtime = result.native_plan?.runtime_dirs ?? [];
  const dynamic = runtime.length === 0 ? undefined : `  dinámicas: ${runtime.join(", ")}`;
  const deps_binary =
    library === undefined && platform.value.platform === "host"
      ? (out === undefined ? result.binary_path : out)
      : undefined;
  const dependencies = deps_binary === undefined ? undefined : dependency_report(deps_binary);
  const artifacts = out === undefined ? emscripten_message(platform.value.platform, result) : undefined;
  const output = [message, dynamic, dependencies, artifacts, extra].filter((line) => line !== undefined).join("\n");
  return { exit_code: 0, output };
}

// `--emit-cpp`: copia el `.cpp` generado y la cabecera del runtime junto al
// fuente, para poder leerlos o depurarlos.
function emit_cpp_notice(
  args: ParsedArgs,
  file: string,
  result: ReturnType<typeof compile_file>,
): string | undefined {
  if (!flag_bool(args, "emit-cpp")) return undefined;
  // El backend JavaScript no genera C++: se avisa en vez de ignorarlo en
  // silencio.
  if (result.target === "js") {
    return "aviso: --emit-cpp solo aplica a --target cpp; se ignoró";
  }
  if (result.cpp_path === undefined || result.cache_dir === undefined) return undefined;
  const target_dir = dirname(resolve(file));
  const stem = basename(file).replace(/\.pengu$/, "");
  const cpp_out = join(target_dir, `${stem}.cpp`);
  const header_out = join(target_dir, "pengu_rt.hpp");
  try {
    mkdirSync(target_dir, { recursive: true });
    copyFileSync(result.cpp_path, cpp_out);
    copyFileSync(join(result.cache_dir, "pengu_rt.hpp"), header_out);
    if (result.arca_assets !== undefined) {
      copyFileSync(result.arca_assets.cpp_path, join(target_dir, "arca_assets.cpp"));
      copyFileSync(result.arca_assets.codec_path, join(target_dir, "arca_codec.cpp"));
      if (result.arca_assets.asm_path !== undefined) {
        copyFileSync(result.arca_assets.asm_path, join(target_dir, "arca_assets.s"));
      }
      cpSync(result.arca_assets.assets_dir, join(target_dir, "arca"), { recursive: true });
    }
  } catch (error) {
    return `aviso: no se pudo conservar el C++ generado (${String(error)})`;
  }
  return `  C++ generado: ${cpp_out}`;
}

export function explain_failure(
  result: ReturnType<typeof compile_file>,
  file: string,
): string {
  const source_path = resolve(result.source_path ?? file);
  const sources = new Map<string, ReturnType<typeof make_source>>();
  if (existsSync(source_path)) {
    sources.set(source_path, make_source(source_path, readFileSync(source_path, "utf8")));
  }
  const rendered = render_diagnostics(result.diagnostics, sources, { color: process.stderr.isTTY === true });
  if (result.output.length > 0 && rendered.length === 0) return result.output;
  return rendered.length > 0 ? rendered : result.output;
}
