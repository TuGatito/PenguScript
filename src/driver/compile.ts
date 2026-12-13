// Driver de compilación. Dos backends tras el mismo análisis:
//
// - `cpp` (por defecto): fuente → C++20 → ejecutable nativo, en
//   `.pengu-cache/<hash>/` junto a la cabecera del runtime.
// - `js`: fuente → módulos ESM, en `.pengu-cache/js-<hash>/` o en `--out`
//   (ver `compile_js.ts`).
//
// La caché es deliberadamente simple (sin manifiesto de dependencias todavía):
// el hash incluye ruta y contenido.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { make_diagnostic } from "../diagnostics/diagnostic.ts";
import { CODES } from "../diagnostics/codes.ts";
import { make_sink } from "../diagnostics/sink.ts";
import { analyze_graph } from "./analyze.ts";
import { validate_target } from "./target_check.ts";
import { generate_program, collect_type_realms } from "../codegen/cpp_module.ts";
import type { ProgramUnit } from "../codegen/cpp_module.ts";
import { check_program } from "../semantic/checker.ts";
import { RUNTIME_HEADER } from "../codegen/runtime_source.ts";
import type { ExprNode } from "../frontend/ast_expr.ts";
import type { ModuleInfo } from "../semantic/module_info.ts";
import type { PenguType } from "../semantic/types.ts";
import { make_source, span_from } from "../util/span.ts";
import { find_cxx } from "./toolchain.ts";
import { link_flags } from "./link.ts";
import { compile_js_file } from "./compile_js.ts";
import type { NativePlan } from "./native.ts";
import { empty_native_plan, has_native_declarations, plan_native } from "./native.ts";
import { package_of } from "../project/layout.ts";
import type { Target } from "./target.ts";
import { DEFAULT_TARGET } from "./target.ts";
import type { Int64Mode } from "../codegen/js_types.ts";
import type { AndroidAbi, BuildPlatform } from "./platform.ts";
import {
  DEFAULT_PLATFORM,
  parse_android_abi,
  parse_android_api,
  parse_platform,
  platform_label,
} from "./platform.ts";
import { resolve_android } from "./android.ts";
import { resolve_emscripten } from "./emscripten.ts";

export interface CompileOptions {
  // Objetos o bibliotecas extra para el enlazador (`.o`, `.a`, `-lm`...).
  readonly link?: readonly string[];
  readonly compiler?: string;
  readonly cc?: string;
  readonly out_dir?: string;
  // Backend de generación (`--target`). Por defecto, C++20.
  readonly target?: Target;
  // Salida del backend JS: un directorio (§12.1 #3).
  readonly out?: string;
  // `--release`: optimiza (`-O2`) en vez de `-O1`.
  readonly release?: boolean;
  // Representación de los enteros de 64 bits en JS (`--int64`).
  readonly int64?: Int64Mode;
  // Comentarios JSDoc en el código generado (`--jsdoc`, P6).
  readonly jsdoc?: boolean;
  // Plataforma del backend C++ (`--platform`). Host conserva el camino
  // histórico; Android y Emscripten usan su propio toolchain.
  readonly platform?: BuildPlatform;
  readonly android_abi?: AndroidAbi;
  readonly android_api?: number;
  readonly ndk?: string;
  readonly emsdk?: string;
  readonly threads?: boolean;
}

export interface CompileResult {
  readonly ok: boolean;
  readonly diagnostics: readonly Diagnostic[];
  readonly output: string;
  readonly target?: Target;
  readonly source_path?: string;
  readonly cpp_path?: string;
  readonly binary_path?: string;
  readonly cache_dir?: string;
  readonly reused?: boolean;
  // Backend JS: directorio con los `.mjs` y punto de entrada del programa.
  readonly output_dir?: string;
  readonly js_entry_path?: string;
  readonly files?: readonly string[];
  readonly native_plan?: NativePlan;
  readonly platform?: BuildPlatform;
  readonly wasm_path?: string;
  // Emscripten con `--out app.html`: glue JS que acompaña al HTML.
  readonly js_path?: string;
  readonly artifacts?: readonly string[];
  readonly toolchain_version?: string;
}

export function compile_file(path: string, options: CompileOptions = {}): CompileResult {
  const target = options.target ?? DEFAULT_TARGET;
  const source_path = resolve(path);
  if (!existsSync(source_path)) {
    return {
      ok: false,
      target,
      output: "",
      diagnostics: [
        make_diagnostic({
          code: CODES.file_not_found,
          message: `no existe el archivo «${path}»`,
          span: { file: source_path, start: { line: 1, column: 1, offset: 0 }, end: { line: 1, column: 1, offset: 0 } },
        }),
      ],
    };
  }
  const platform = options.platform ?? DEFAULT_PLATFORM;
  const parsed_platform = parse_platform(platform);
  if (!parsed_platform.ok) {
    return {
      ok: false,
      target,
      output: "",
      diagnostics: [
        make_diagnostic({
          code: CODES.target_invalid,
          message: parsed_platform.message,
          span: { file: source_path, start: { line: 1, column: 1, offset: 0 }, end: { line: 1, column: 1, offset: 0 } },
        }),
      ],
    };
  }
  if (target === "js" && parsed_platform.value !== "host") {
    return {
      ok: false,
      target,
      output: "",
      diagnostics: [
        make_diagnostic({
          code: CODES.platform_unsupported,
          message: `--platform ${parsed_platform.value} no se aplica al backend JavaScript`,
          span: { file: source_path, start: { line: 1, column: 1, offset: 0 }, end: { line: 1, column: 1, offset: 0 } },
          notes: ["usa --target cpp; el backend js ya genera ESM portable"],
        }),
      ],
    };
  }
  if (target === "js") return compile_js_file(source_path, options);
  return compile_cpp_file(source_path, options);
}

export interface EmitCppOptions {
  /** Directorio donde se escriben `module.cpp` y `pengu_rt.hpp`. */
  readonly out: string;
}

// Emite el C++ generado sin construir el plan nativo ni invocar al compilador.
// Es la entrada de los builds Android/Web, que tienen su propio CMake/NDK o
// Emscripten y no deben depender de `[native]` en tiempo de emisión.
export function emit_cpp_file(path: string, options: EmitCppOptions): CompileResult {
  const source_path = resolve(path);
  if (!existsSync(source_path)) {
    return {
      ok: false,
      target: "cpp",
      output: "",
      diagnostics: [
        make_diagnostic({
          code: CODES.file_not_found,
          message: `no existe el archivo «${path}»`,
          span: { file: source_path, start: { line: 1, column: 1, offset: 0 }, end: { line: 1, column: 1, offset: 0 } },
        }),
      ],
    };
  }

  const text = readFileSync(source_path, "utf8");
  const source = make_source(source_path, text);
  const sink = make_sink({ max: 200 });
  const analysis = analyze_graph(source_path, sink, { target: "cpp" });
  const units = analysis.units;
  const entry_module = analysis.entry_module;
  if (entry_module === undefined) {
    return { ok: false, target: "cpp", diagnostics: sink.diagnostics, output: "", source_path };
  }
  validate_target(units, "cpp", sink, analysis.graph.layout);
  if (sink.has_errors()) {
    return { ok: false, target: "cpp", diagnostics: sink.diagnostics, output: "", source_path };
  }

  const generated = generate_program(units, entry_module, sink);
  if (sink.has_errors()) {
    return { ok: false, target: "cpp", diagnostics: sink.diagnostics, output: "", source_path };
  }

  const out_dir = resolve(options.out);
  const cpp_path = join(out_dir, "module.cpp");
  const header_path = join(out_dir, "pengu_rt.hpp");
  try {
    mkdirSync(out_dir, { recursive: true });
    writeFileSync(cpp_path, generated.code);
    writeFileSync(header_path, RUNTIME_HEADER);
  } catch (error) {
    return {
      ok: false,
      target: "cpp",
      output: "",
      diagnostics: [
        make_diagnostic({
          code: CODES.compile_failed,
          message: `no se pudo escribir el C++ generado en «${out_dir}»`,
          span: span_from(source, 0, 0),
          notes: [String(error)],
        }),
      ],
      source_path,
    };
  }

  return {
    ok: true,
    target: "cpp",
    diagnostics: sink.diagnostics,
    output: "",
    source_path,
    cpp_path,
    cache_dir: out_dir,
  };
}

function compile_cpp_file(path: string, options: CompileOptions): CompileResult {
  const source_path = resolve(path);
  const text = readFileSync(source_path, "utf8");
  const source = make_source(source_path, text);
  const sink = make_sink({ max: 200 });

  const analysis = analyze_graph(source_path, sink, { target: "cpp" });
  const units = analysis.units;
  const entry_module = analysis.entry_module;
  if (entry_module === undefined) {
    return { ok: false, target: "cpp", diagnostics: sink.diagnostics, output: "", source_path };
  }
  // El backend C++ no puede emitir `host` ni `std/js/*` (T1).
  validate_target(units, "cpp", sink, analysis.graph.layout);
  if (sink.has_errors()) {
    return { ok: false, target: "cpp", diagnostics: sink.diagnostics, output: "", source_path };
  }
  // Los módulos pueden declarar sus bibliotecas con `link "..."`; se
  // suman a las de la línea de órdenes.
  const used_packages = new Set<string>();
  if (analysis.graph.layout !== undefined) {
    used_packages.add(analysis.graph.layout.root.id);
    for (const unit of units) {
      const pkg = package_of(analysis.graph.layout, unit.module.file);
      if (pkg !== undefined) used_packages.add(pkg.id);
    }
  }
  const platform = parse_platform(options.platform ?? DEFAULT_PLATFORM);
  if (!platform.ok) {
    return {
      ok: false,
      target: "cpp",
      diagnostics: [
        make_diagnostic({
          code: CODES.target_invalid,
          message: platform.message,
          span: span_from(source, 0, 0),
        }),
      ],
      output: "",
      source_path,
    };
  }
  const build_platform = platform.value;
  if (build_platform !== "host") {
    if (options.compiler !== undefined) {
      return {
        ok: false,
        target: "cpp",
        diagnostics: [
          make_diagnostic({
            code: CODES.target_invalid,
            message: `--cxx no se aplica a ${platform_label(build_platform)}`,
            span: span_from(source, 0, 0),
            notes: ["el compilador lo elige el NDK o emsdk; usa --ndk o --emsdk para cambiar de toolchain"],
          }),
        ],
        output: "",
        source_path,
      };
    }
    if (options.cc !== undefined) {
      return {
        ok: false,
        target: "cpp",
        diagnostics: [
          make_diagnostic({
            code: CODES.target_invalid,
            message: `--cc no se aplica a ${platform_label(build_platform)}`,
            span: span_from(source, 0, 0),
            notes: ["los builds cruzados no compilan [native]; usa --emit-cpp con tu CMake/NDK"],
          }),
        ],
        output: "",
        source_path,
      };
    }
    if (has_native_declarations(analysis.graph.layout, used_packages)) {
      return {
        ok: false,
        target: "cpp",
        diagnostics: [
          make_diagnostic({
            code: CODES.platform_unsupported,
            message: `[native] no está soportado en un build ${platform_label(build_platform)}`,
            span: span_from(source, 0, 0),
            notes: [
              "usa `pengu emit-cpp` y compila el C++ con el CMake/NDK o el emsdk del proyecto",
              "en F1 solo se garantiza la stdlib portable en Android y Emscripten",
            ],
          }),
        ],
        output: "",
        source_path,
      };
    }
  }
  let native: { ok: true; plan: NativePlan } | { ok: false; diagnostics: readonly Diagnostic[] };
  if (build_platform === "host") {
    native = plan_native(analysis.graph.layout, "cpp", {
      release: options.release === true,
      cc: options.cc,
      used_packages,
    });
  } else {
    native = { ok: true, plan: empty_native_plan() };
  }
  if (!native.ok) {
    for (const diagnostic of native.diagnostics) sink.add(diagnostic);
    return { ok: false, target: "cpp", diagnostics: sink.diagnostics, output: "", source_path };
  }
  const link = link_flags([
    ...native.plan.link_args,
    ...units.flatMap((unit) => unit.module.links),
    ...(options.link ?? []),
  ]);
  const generated = generate_program(units, entry_module, sink);

  if (sink.has_errors()) {
    return { ok: false, target: "cpp", diagnostics: sink.diagnostics, output: "", source_path };
  }

  const abi_choice = parse_android_abi(options.android_abi);
  if (!abi_choice.ok) {
    return {
      ok: false,
      target: "cpp",
      output: "",
      diagnostics: [
        make_diagnostic({ code: CODES.target_invalid, message: abi_choice.message, span: span_from(source, 0, 0) }),
      ],
      source_path,
    };
  }
  const api_choice = parse_android_api(options.android_api);
  if (!api_choice.ok) {
    return {
      ok: false,
      target: "cpp",
      output: "",
      diagnostics: [
        make_diagnostic({ code: CODES.target_invalid, message: api_choice.message, span: span_from(source, 0, 0) }),
      ],
      source_path,
    };
  }

  let compiler: string | undefined;
  let toolchain_version = "";
  let shell = false;
  if (build_platform === "host") {
    compiler = options.compiler ?? find_cxx();
    if (compiler === undefined) {
      return {
        ok: false,
        target: "cpp",
        output: "",
        diagnostics: [
          make_diagnostic({
            code: CODES.toolchain_missing,
            message: "no se encontró un compilador de C++20 (g++ o clang++)",
            span: span_from(source, 0, 0),
            notes: ["instala g++ o clang++ y vuelve a intentarlo"],
          }),
        ],
        source_path,
      };
    }
  } else if (build_platform === "android") {
    const resolved = resolve_android({ ndk: options.ndk, abi: abi_choice.value, api: api_choice.value });
    if (!resolved.ok) {
      return {
        ok: false,
        target: "cpp",
        output: "",
        diagnostics: [
          make_diagnostic({
            code: resolved.kind === "invalid" ? CODES.target_invalid : CODES.toolchain_missing,
            message: resolved.message,
            span: span_from(source, 0, 0),
            notes: [
              "define ANDROID_NDK_HOME o pasa --ndk <ruta>",
              "el NDK debe incluir toolchains/llvm/prebuilt y ser r29 o superior",
            ],
          }),
        ],
        source_path,
      };
    }
    compiler = resolved.value.compiler;
    toolchain_version = resolved.value.version;
    shell = /\.cmd$/i.test(compiler);
  } else {
    const resolved = resolve_emscripten({ emsdk: options.emsdk });
    if (!resolved.ok) {
      return {
        ok: false,
        target: "cpp",
        output: "",
        diagnostics: [
          make_diagnostic({
            code: resolved.kind === "invalid" ? CODES.target_invalid : CODES.toolchain_missing,
            message: resolved.message,
            span: span_from(source, 0, 0),
            notes: ["instala emsdk y activa su entorno, o pasa --emsdk <ruta>"],
          }),
        ],
        source_path,
      };
    }
    compiler = resolved.value.command;
    toolchain_version = resolved.value.version;
    shell = resolved.value.shell;
  }

  // La clave de caché depende del C++ generado, del runtime y de las
  // opciones de enlace: si cambia cualquier módulo importado, cambia.
  // En host se mantiene exactamente la clave histórica.
  const cache_parts = [generated.code, RUNTIME_HEADER, compiler, native.plan.fingerprint, ...link];
  const emscripten_name = build_platform === "emscripten" ? emscripten_artifact_name(options.out) : undefined;
  const emscripten_html = emscripten_name !== undefined && /\.html$/i.test(emscripten_name);
  if (build_platform !== "host") {
    cache_parts.push(build_platform, toolchain_version, options.threads === true ? "pthread" : "single");
    if (build_platform === "android") cache_parts.push(abi_choice.value, String(api_choice.value));
    if (emscripten_name !== undefined) cache_parts.push(emscripten_name);
  }
  const cache_key = cache_parts.join("\u0000");
  const cache_dir = options.out_dir ?? join(dirname(source_path), ".pengu-cache", content_hash(source_path, cache_key));
  mkdirSync(cache_dir, { recursive: true });
  const cpp_path = join(cache_dir, "module.cpp");
  const binary_path = join(cache_dir, emscripten_name ?? "program");
  const js_path =
    emscripten_html && emscripten_name !== undefined
      ? join(cache_dir, emscripten_name.replace(/\.html$/i, ".js"))
      : undefined;
  const wasm_path =
    emscripten_name === undefined
      ? undefined
      : join(cache_dir, emscripten_name.replace(/\.(m?js|cjs|html)$/i, ".wasm"));
  const artifacts =
    build_platform === "emscripten"
      ? [binary_path, ...(js_path === undefined ? [] : [js_path]), wasm_path!]
      : [binary_path];

  if (artifacts.every((path) => existsSync(path)) && existsSync(cpp_path)) {
    return {
      ok: true,
      target: "cpp",
      diagnostics: [],
      output: "",
      source_path,
      cpp_path,
      binary_path,
      cache_dir,
      reused: true,
      native_plan: native.plan,
      platform: build_platform,
      artifacts,
      ...(wasm_path === undefined ? {} : { wasm_path }),
      ...(js_path === undefined ? {} : { js_path }),
      ...(toolchain_version === "" ? {} : { toolchain_version }),
    };
  }

  writeFileSync(join(cache_dir, "pengu_rt.hpp"), RUNTIME_HEADER);
  writeFileSync(cpp_path, generated.code);

  const optimization = options.release === true ? "-O2" : "-O1";
  const common_args = [
    cpp_path,
    "-std=c++20",
    optimization,
    "-Wall",
    "-Wextra",
    "-Wno-unused-parameter",
    "-Wno-unused-variable",
    "-Wno-unused-but-set-variable",
  ];
  const compile_args =
    build_platform === "android"
      ? [...common_args, "-fPIE", "-pie", "-static-libstdc++", "-o", binary_path, ...link]
      : build_platform === "emscripten"
        ? [
            ...common_args,
            "-fexceptions",
            "-sALLOW_MEMORY_GROWTH=1",
            "-sFORCE_FILESYSTEM=1",
            "-sEXIT_RUNTIME=1",
            ...(options.threads === true ? ["-pthread"] : []),
            "-o",
            binary_path,
            ...link,
          ]
        : [...common_args, "-o", binary_path, ...link];
  const compile = spawnSync(compiler, compile_args, { encoding: "utf8", shell });

  if (compile.status !== 0) {
    const stderr = (compile.stderr ?? "").trim();
    const linker = /undefined reference|undefined symbol|collect2|linker command failed|duplicate symbol|cannot find -l|ld:\s/i.test(stderr);
    return {
      ok: false,
      target: "cpp",
      output: stderr,
      diagnostics: [
        make_diagnostic({
          code: linker ? CODES.native_link : CODES.compile_failed,
          message: linker ? "el enlazador rechazó el plan nativo" : "el compilador de C++ rechazó el código generado",
          span: span_from(source, 0, 0),
          notes: stderr.length > 0 ? [stderr.slice(-4000)] : [],
        }),
      ],
      source_path,
      cpp_path,
      cache_dir,
      platform: build_platform,
      artifacts,
      ...(wasm_path === undefined ? {} : { wasm_path }),
      ...(js_path === undefined ? {} : { js_path }),
      ...(toolchain_version === "" ? {} : { toolchain_version }),
    };
  }

  return {
    ok: true,
    target: "cpp",
    diagnostics: sink.diagnostics,
    output: (compile.stderr ?? "").trim(),
    source_path,
    cpp_path,
    binary_path,
    cache_dir,
    native_plan: native.plan,
    platform: build_platform,
    artifacts,
    ...(wasm_path === undefined ? {} : { wasm_path }),
    ...(js_path === undefined ? {} : { js_path }),
    ...(toolchain_version === "" ? {} : { toolchain_version }),
  };
}

// Emscripten incrusta el nombre del `.wasm` en el `.js`. El artefacto de la
// caché debe usar el mismo nombre que el `--out` final para que al copiar
// ambos archivos el glue encuentre su wasm.
function emscripten_artifact_name(out: string | undefined): string {
  if (out === undefined) return "program.cjs";
  const name = basename(out);
  return /\.(m?js|cjs|html)$/i.test(name) ? name : `${name}.cjs`;
}

function content_hash(path: string, text: string): string {
  let hash = 2166136261;
  const input = `${path}\u0000${text}`;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}
