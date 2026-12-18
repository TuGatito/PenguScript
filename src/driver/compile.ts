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
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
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
import type { NativePlan, NativePlatform, NativeArch, NativeOS } from "./native.ts";
import { default_platform, plan_native } from "./native.ts";
import { package_of } from "../project/layout.ts";
import type { Target } from "./target.ts";
import { DEFAULT_TARGET } from "./target.ts";
import type { Int64Mode } from "../codegen/js_types.ts";
import type { AndroidAbi, BuildPlatform, TargetArch, TargetOs } from "./platform.ts";
import {
  DEFAULT_PLATFORM,
  find_executable,
  parse_android_abi,
  parse_android_api,
  parse_platform,
  platform_label,
} from "./platform.ts";
import { resolve_android, android_c_compiler } from "./android.ts";
import type { AndroidToolchain } from "./android.ts";
import { compile_android_native_glue, package_android_apk, resolve_android_sdk_tools } from "./android_package.ts";
import { resolve_emscripten, emscripten_c_compiler } from "./emscripten.ts";
import { scan_arca } from "../project/arca.ts";
import type { ArcaCatalog } from "../project/arca.ts";
import { ARCA_CODEC_VERSION } from "../project/arca_compress.ts";
import { ARCA_FORMAT_VERSION, arca_embed_paths, embed_arca } from "./arca_embed.ts";
import type { ArcaEmbedded, ArcaFormat } from "./arca_embed.ts";
import { prepare_pch } from "./pch.ts";

const NATIVE_ARCH_BY_ABI: Readonly<Record<AndroidAbi, NativeArch>> = {
  "arm64-v8a": "aarch64",
  "armeabi-v7a": "armv7",
  x86_64: "x86_64",
  x86: "x86",
};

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
  readonly target_os?: TargetOs;
  readonly target_arch?: TargetArch;
  readonly android_abi?: AndroidAbi;
  readonly android_api?: number;
  readonly ndk?: string;
  readonly emsdk?: string;
  readonly threads?: boolean;
  // `run` usa por defecto un perfil de desarrollo rápido (-O0); `build`
  // conserva -O1.
  readonly mode?: "build" | "run";
  // Perfil de compilación. `--release` optimiza y elimina código/símbolos;
  // `--debug` conserva información de depuración; `--size` prioriza tamaño.
  readonly debug?: boolean;
  readonly size?: boolean;
  readonly lto?: boolean;
  // PCH del runtime; se desactiva con `--no-pch`.
  readonly pch?: boolean;
  // `--lib`/`--staticlib` (`.a`) o `--cdylib` (`.so`): biblioteca sin `main`.
  readonly library?: "static" | "shared";
}

export interface CompileResult {
  readonly ok: boolean;
  readonly diagnostics: readonly Diagnostic[];
  readonly output: string;
  readonly target?: Target;
  readonly source_path?: string;
  readonly cpp_path?: string;
  readonly binary_path?: string;
  readonly c_header_path?: string;
  readonly cache_dir?: string;
  readonly reused?: boolean;
  // Backend JS: directorio con los `.mjs` y punto de entrada del programa.
  readonly output_dir?: string;
  readonly js_entry_path?: string;
  readonly files?: readonly string[];
  readonly native_plan?: NativePlan;
  readonly platform?: BuildPlatform;
  readonly android_application_id?: string;
  readonly target_os?: string;
  readonly target_arch?: string;
  readonly wasm_path?: string;
  // Emscripten con `--out app.html`: glue JS que acompaña al HTML.
  readonly js_path?: string;
  readonly artifacts?: readonly string[];
  readonly toolchain_version?: string;
  // Arca: C++ y assembly del catálogo, más la instantánea de recursos.
  readonly arca_assets?: ArcaEmbedded;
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
  /** Formato del assembly de Arca cuando se compila a mano. */
  readonly platform?: BuildPlatform;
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

  const arca_info = analysis.graph.layout?.root.manifest.arca;
  const uses_arca = units.some((unit) => unit.module.realm === "arca");
  let arca_catalog: ArcaCatalog | undefined;
  if (arca_info !== undefined) {
    const scanned = scan_arca(analysis.graph.layout!.root.root, arca_info);
    if (!scanned.ok) {
      for (const diagnostic of scanned.diagnostics) sink.add(diagnostic);
      return { ok: false, target: "cpp", diagnostics: sink.diagnostics, output: "", source_path };
    }
    arca_catalog = scanned.catalog;
  } else if (uses_arca) {
    sink.add(
      make_diagnostic({
        code: CODES.arca_invalid,
        message: "std/arca requiere una tabla [arca] en pengu.toml",
        span: span_from(source, 0, 0),
        notes: ['añade [arca] con dir = "resources" y vuelve a compilar'],
      }),
    );
    return { ok: false, target: "cpp", diagnostics: sink.diagnostics, output: "", source_path };
  }

  const out_dir = resolve(options.out);
  const cpp_path = join(out_dir, "module.cpp");
  const header_path = join(out_dir, "pengu_rt.hpp");
  let arca_assets: ArcaEmbedded | undefined;
  try {
    mkdirSync(out_dir, { recursive: true });
    writeFileSync(cpp_path, generated.code);
    writeFileSync(header_path, RUNTIME_HEADER);
    if (arca_catalog !== undefined) {
      const embedded = embed_arca(out_dir, arca_catalog, arca_format_for(options.platform ?? "host"), arca_info!.compress);
      if (!embedded.ok) {
        return {
          ok: false,
          target: "cpp",
          output: "",
          diagnostics: [
            make_diagnostic({ code: embedded.code, message: embedded.message, span: span_from(source, 0, 0) }),
          ],
          source_path,
        };
      }
      arca_assets = embedded.embedded;
    }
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
    ...(arca_assets === undefined ? {} : { arca_assets }),
  };
}

// Flags extra del usuario/CI (por ejemplo sanitizers). Se aplican a la
// compilación, al enlace y a la PCH para que ASan/UBSan cubran el runtime.
function extra_cxx_flags(): string[] {
  const raw = process.env.PENGU_CXXFLAGS;
  if (raw === undefined) return [];
  const trimmed = raw.trim();
  return trimmed === "" ? [] : trimmed.split(/\s+/);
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
  // Los artefactos nativos de un paquete se aplican según su identidad y la
  // capa realmente cargada. El núcleo de un híbrido es portable: importar
  // `std/tinta` no debe arrastrar su `[native]`; solo `std/tinta/cpp` lo hace.
  const used_packages = new Set<string>();
  if (analysis.graph.layout !== undefined) {
    used_packages.add(analysis.graph.layout.root.id);
    const loaded = new Set(units.map((unit) => resolve(unit.module.file)));
    for (const unit of units) {
      const pkg = package_of(analysis.graph.layout, unit.module.file);
      if (pkg === undefined || used_packages.has(pkg.id)) continue;
      if (pkg.manifest.package.kind === "cpp") {
        used_packages.add(pkg.id);
      } else if (pkg.manifest.package.kind === "hybrid") {
        const cpp_entry = pkg.manifest.targets.get("cpp")?.entry;
        if (cpp_entry !== undefined && loaded.has(resolve(pkg.root, cpp_entry))) used_packages.add(pkg.id);
      }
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
  const android_config = analysis.graph.layout?.root.manifest.android;
  const android_apk = build_platform === "android" && android_config?.package === "apk";
  if (android_apk && options.library !== undefined) {
    return {
      ok: false,
      target: "cpp",
      diagnostics: [
        make_diagnostic({
          code: CODES.target_invalid,
          message: "[android] package = \"apk\" no se combina con --lib ni --cdylib",
          span: span_from(source, 0, 0),
          notes: ["quita package = \"apk\" o compila sin --lib/--cdylib"],
        }),
      ],
      output: "",
      source_path,
    };
  }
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
            notes: ["el compilador de C lo elige el NDK o emsdk; usa --ndk o --emsdk"],
          }),
        ],
        output: "",
        source_path,
      };
    }
  }
  const generated = generate_program(units, entry_module, sink, { emit_main: options.library === undefined, c_exports: options.library !== undefined });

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
  let cross_cc: string | undefined;
  let toolchain_version = "";
  let shell = false;
  let android_toolchain: AndroidToolchain | undefined;
  const host_native = default_platform();
  let host_target: NativePlatform | undefined;
  if (build_platform === "host") {
    const target_os = options.target_os ?? host_native.os;
    const target_arch = options.target_arch ?? host_native.arch;
    if (target_arch === "wasm32") {
      return {
        ok: false,
        target: "cpp",
        diagnostics: [make_diagnostic({ code: CODES.target_invalid, message: "la arquitectura wasm32 solo se aplica a --platform emscripten", span: span_from(source, 0, 0) })],
        output: "",
        source_path,
      };
    }
    const cross = target_os !== host_native.os || target_arch !== host_native.arch;
    host_target = { os: target_os, arch: target_arch, cross };
    const cross_cxx = cross ? cross_tool_name("g++", target_os, target_arch) : undefined;
    const cross_clang = cross ? cross_tool_name("clang++", target_os, target_arch) : undefined;
    compiler =
      options.compiler ??
      (cross
        ? (cross_cxx !== undefined && find_executable(cross_cxx) !== undefined
            ? cross_cxx
            : cross_clang !== undefined && find_executable(cross_clang) !== undefined
              ? cross_clang
              : undefined)
        : find_cxx());
    if (compiler === undefined) {
      return {
        ok: false,
        target: "cpp",
        output: "",
        diagnostics: [
          make_diagnostic({
            code: CODES.toolchain_missing,
            message: cross
              ? `no se encontró un compilador C++ para ${target_os}/${target_arch}`
              : "no se encontró un compilador de C++20 (g++ o clang++)",
            span: span_from(source, 0, 0),
            notes: [
              cross
                ? `instala el toolchain cruzado (por ejemplo ${cross_cxx ?? "x86_64-w64-mingw32-g++"}) o pasa --cxx`
                : "instala g++ o clang++ y vuelve a intentarlo",
            ],
          }),
        ],
        source_path,
      };
    }
    if (cross && options.cc === undefined) {
      const cc_name = cross_tool_name("gcc", target_os, target_arch);
      if (cc_name !== undefined && find_executable(cc_name) !== undefined) cross_cc = cc_name;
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
    cross_cc = android_c_compiler(resolved.value);
    android_toolchain = resolved.value;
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
    cross_cc = emscripten_c_compiler(resolved.value);
    toolchain_version = resolved.value.version;
    shell = resolved.value.shell;
  }

  const native_platform: NativePlatform | undefined =
    build_platform === "android"
      ? {
          os: "android",
          arch: NATIVE_ARCH_BY_ABI[abi_choice.value],
          abi: abi_choice.value,
          api: api_choice.value,
        }
      : build_platform === "emscripten"
        ? { os: "emscripten", arch: "wasm32" }
        : host_target;
  const native = plan_native(analysis.graph.layout, "cpp", {
    release: options.release === true,
    cc: build_platform === "host" ? (options.cc ?? cross_cc) : cross_cc,
    include_dirs:
      build_platform === "android" && android_toolchain !== undefined
        ? [join(android_toolchain.ndk_root, "sources", "android", "native_app_glue")]
        : undefined,
    platform: native_platform,
    used_packages,
    library: options.library,
  });
  if (!native.ok) {
    for (const diagnostic of native.diagnostics) sink.add(diagnostic);
    return { ok: false, target: "cpp", diagnostics: sink.diagnostics, output: "", source_path };
  }
  const link = [
    ...native.plan.link_args,
    ...link_flags([
      ...units.flatMap((unit) => unit.module.links),
      ...(options.link ?? []),
    ]),
  ];

  // Arca: el catálogo se lee antes de calcular la caché. El hash de los
  // recursos forma parte de la clave, igual que el C++ generado.
  const arca_info = analysis.graph.layout?.root.manifest.arca;
  const uses_arca = units.some((unit) => unit.module.realm === "arca");
  let arca_catalog: ArcaCatalog | undefined;
  if (arca_info !== undefined) {
    const scanned = scan_arca(analysis.graph.layout!.root.root, arca_info);
    if (!scanned.ok) {
      for (const diagnostic of scanned.diagnostics) sink.add(diagnostic);
      return { ok: false, target: "cpp", diagnostics: sink.diagnostics, output: "", source_path };
    }
    arca_catalog = scanned.catalog;
  } else if (uses_arca) {
    sink.add(
      make_diagnostic({
        code: CODES.arca_invalid,
        message: "std/arca requiere una tabla [arca] en pengu.toml",
        span: span_from(source, 0, 0),
        notes: ['añade [arca] con dir = "resources" y vuelve a compilar'],
      }),
    );
    return { ok: false, target: "cpp", diagnostics: sink.diagnostics, output: "", source_path };
  }
  const target_os = native_platform?.os ?? host_native.os;
  const target_arch = native_platform?.arch ?? host_native.arch;
  const arca_format = arca_catalog === undefined ? undefined : arca_format_for(build_platform, target_os);
  const optimized = options.release === true || options.size === true;
  const debug = options.debug === true;
  const optimization =
    options.size === true
      ? build_platform === "emscripten"
        ? "-Oz"
        : "-Os"
      : debug
        ? "-O0"
        : options.release === true
          ? "-O2"
          : options.mode === "run"
            ? "-O0"
            : "-O1";
  // GCC usa su propio plugin de LTO, que LLD no entiende. Con LTO dejamos el
  // enlazador nativo del compilador para no producir objetos sin `main`.
  const use_lld =
    (optimized || options.mode === "run") &&
    options.lto !== true &&
    build_platform === "host" &&
    target_os === "linux" &&
    target_arch === host_native.arch &&
    process.platform === "linux" &&
    find_executable("ld.lld") !== undefined;
  const user_flags = extra_cxx_flags();
  const profile_flags = [
    ...user_flags,
    ...(optimized ? ["-DNDEBUG", "-ffunction-sections", "-fdata-sections"] : []),
    ...(debug ? ["-g"] : []),
    ...(options.lto === true ? ["-flto"] : []),
    ...(build_platform === "emscripten" ? [] : ["-pipe"]),
  ];
  const profile_link_flags = [
    ...user_flags,
    ...(use_lld ? ["-fuse-ld=lld"] : []),
    ...(optimized && target_os === "macos" ? ["-Wl,-dead_strip"] : []),
    ...(optimized && target_os !== "macos" ? ["-Wl,--gc-sections"] : []),
    ...(optimized && (build_platform === "android" || target_os === "linux" || target_os === "freebsd" || target_os === "openbsd" || target_os === "netbsd" || target_os === "dragonfly")
      ? ["-Wl,--as-needed"]
      : []),
    ...(optimized && build_platform !== "emscripten" && target_os !== "windows" && target_os !== "macos" ? ["-s"] : []),
    ...(options.lto === true ? ["-flto"] : []),
  ];

  // La clave de caché depende del C++ generado, del runtime y de las
  // opciones de enlace: si cambia cualquier módulo importado, cambia. La PCH
  // entra como ruta (su digest ya cubre compilador, plataforma y flags).
  // La versión forma parte de la identidad del compilador: actualizar g++
  // en la misma ruta no debe reutilizar un binario viejo.
  const compiler_id =
    toolchain_version !== "" ? toolchain_version : compiler_version(compiler, shell);
  // La PCH debe compilarse con los mismos flags de lenguaje que el programa:
  // en Emscripten las excepciones están desactivadas por defecto y en Android
  // el ejecutable es PIE.
  const pch_target_args = [
    ...(build_platform === "android" ? ["-fPIE"] : []),
    ...(build_platform === "emscripten"
      ? ["-fexceptions", ...(options.threads === true ? ["-pthread"] : [])]
      : []),
  ];
  const pch =
    options.pch === false || options.lto === true
      ? undefined
      : prepare_pch({
          compiler,
          shell,
          platform: build_platform,
          profile_args: [optimization, ...profile_flags],
          target_args: pch_target_args,
          compiler_version: compiler_id,
        });
  const pch_warning = pch !== undefined && !pch.ok ? pch.warning : undefined;
  const cache_parts = [
    generated.code,
    RUNTIME_HEADER,
    compiler,
    compiler_id,
    native.plan.fingerprint,
    ...link,
  ];
  // El perfil cambia los flags; debe cambiar la caché. El perfil por
  // defecto de `build` conserva sus flags, pero la PCH también forma parte
  // de la clave.
  if (options.library !== undefined) cache_parts.push("library", options.library);
  if (options.mode === "run") cache_parts.push("mode:run");
  if (options.release === true) cache_parts.push("profile:release");
  if (options.size === true) cache_parts.push("profile:size");
  if (options.debug === true) cache_parts.push("profile:debug");
  if (options.lto === true) cache_parts.push("lto");
  if (pch?.ok === true) cache_parts.push("pch", pch.header);
  else cache_parts.push("nopch");
  if (use_lld) cache_parts.push("lld");
  if (optimized || debug || options.lto === true) {
    cache_parts.push(...profile_flags, ...profile_link_flags);
  }
  if (user_flags.length > 0) cache_parts.push("cxxflags", ...user_flags);
  const emscripten_name = build_platform === "emscripten" ? emscripten_artifact_name(options.out) : undefined;
  const emscripten_html = emscripten_name !== undefined && /\.html$/i.test(emscripten_name);
  if (arca_catalog !== undefined && arca_format !== undefined) {
    cache_parts.push(
      "arca",
      String(ARCA_FORMAT_VERSION),
      arca_format,
      arca_info!.compress,
      String(ARCA_CODEC_VERSION),
      arca_catalog.digest,
    );
    if (arca_info!.compress === "max") cache_parts.push("zlib", process.versions.zlib ?? "unknown");
  }
  if (build_platform === "host" && (target_os !== host_native.os || target_arch !== host_native.arch)) {
    cache_parts.push("target", target_os, target_arch);
  }
  if (build_platform !== "host") {
    cache_parts.push(build_platform, toolchain_version, options.threads === true ? "pthread" : "single");
    if (build_platform === "android") cache_parts.push(abi_choice.value, String(api_choice.value));
    if (android_apk && android_config !== undefined) {
      cache_parts.push(
        "apk",
        android_config.application_id,
        android_config.label,
        android_config.orientation,
        android_config.assets,
      );
    }
    if (emscripten_name !== undefined) cache_parts.push(emscripten_name);
  }
  const cache_key = cache_parts.join("\u0000");
  const cache_dir = options.out_dir ?? join(dirname(source_path), ".pengu-cache", content_hash(source_path, cache_key));
  mkdirSync(cache_dir, { recursive: true });
  const cpp_path = join(cache_dir, "module.cpp");
  const raw_binary_path = join(
    cache_dir,
    options.library === "static"
      ? "libprogram.a"
      : options.library === "shared"
        ? target_os === "macos"
          ? "libprogram.dylib"
          : target_os === "windows"
            ? "libprogram.dll"
            : "libprogram.so"
        : android_apk
          ? "libmain.so"
          : emscripten_name ?? (target_os === "windows" ? "program.exe" : "program"),
  );
  const binary_path = android_apk ? join(cache_dir, "app.apk") : raw_binary_path;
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
  let arca_assets = arca_catalog === undefined ? undefined : arca_embed_paths(cache_dir, arca_catalog.entries.length);
  const arca_ready = arca_assets === undefined || arca_assets.files.every((path) => existsSync(path));

  if (artifacts.every((path) => existsSync(path)) && existsSync(cpp_path) && arca_ready) {
    writeFileSync(join(cache_dir, "pengu_rt.hpp"), RUNTIME_HEADER);
    return {
      ok: true,
      target: "cpp",
      diagnostics: [],
      output: "",
      source_path,
      cpp_path,
      binary_path,
      ...(options.library !== undefined ? { c_header_path: join(cache_dir, "libprogram.h") } : {}),
      cache_dir,
      reused: true,
      native_plan: native.plan,
      platform: build_platform,
      target_os,
      target_arch,
      ...(android_apk && android_config !== undefined ? { android_application_id: android_config.application_id } : {}),
      artifacts,
      ...(wasm_path === undefined ? {} : { wasm_path }),
      ...(js_path === undefined ? {} : { js_path }),
      ...(toolchain_version === "" ? {} : { toolchain_version }),
      ...(arca_assets === undefined ? {} : { arca_assets }),
    };
  }

  if (pch?.ok === true) {
    // La PCH vive en la caché global; un `pengu_rt.hpp` local haría que el
    // compilador ignorase la PCH por orden de búsqueda de `#include "..."`.
    rmSync(join(cache_dir, "pengu_rt.hpp"), { force: true });
  } else {
    writeFileSync(join(cache_dir, "pengu_rt.hpp"), RUNTIME_HEADER);
  }
  writeFileSync(cpp_path, generated.code);
  const c_header_path = generated.c_header === undefined ? undefined : join(cache_dir, "libprogram.h");
  if (generated.c_header !== undefined && c_header_path !== undefined) {
    writeFileSync(c_header_path, generated.c_header);
  }
  if (arca_catalog !== undefined && arca_format !== undefined) {
    const embedded = embed_arca(cache_dir, arca_catalog, arca_format, arca_info!.compress);
    if (!embedded.ok) {
      return {
        ok: false,
        target: "cpp",
        output: "",
        diagnostics: [
          make_diagnostic({
            code: embedded.code,
            message: embedded.message,
            span: span_from(source, 0, 0),
          }),
        ],
        source_path,
        cache_dir,
        platform: build_platform,
        artifacts,
      };
    }
    arca_assets = embedded.embedded;
  }

  const common_args = [
    ...(pch?.ok === true ? pch.args : []),
    ...(arca_assets === undefined ? [] : [arca_assets.cpp_path]),
    ...(arca_assets?.codec_path === undefined ? [] : [arca_assets.codec_path]),
    ...(arca_assets?.asm_path === undefined ? [] : [arca_assets.asm_path]),
    cpp_path,
    "-std=c++20",
    optimization,
    ...profile_flags,
    "-Wall",
    "-Wextra",
    "-Wno-unused-parameter",
    "-Wno-unused-variable",
    "-Wno-unused-but-set-variable",
  ];
  // `.incbin` se resuelve desde el directorio de trabajo. Solo cambiamos de
  // cwd cuando hay Arca; en ese caso, los argumentos de enlace relativos se
  // absolutizan para no romper `--link ./foo.a` ni `-Llib`.
  const spawn_link = arca_assets === undefined ? link : absolute_link_args(link);
  const object_path = join(cache_dir, "module.o");
  let android_glue: string | undefined;
  if (android_apk) {
    if (android_toolchain === undefined) {
      return { ok: false, target: "cpp", diagnostics: sink.diagnostics, output: "falta el toolchain Android", source_path };
    }
    const glue = compile_android_native_glue(android_toolchain, cache_dir);
    if (!glue.ok || glue.object === undefined) {
      return {
        ok: false,
        target: "cpp",
        output: "",
        diagnostics: [
          make_diagnostic({
            code: CODES.native_build,
            message: "no se pudo compilar android_native_app_glue",
            span: span_from(source, 0, 0),
            notes: [glue.message ?? "el NDK no contiene native_app_glue"],
          }),
        ],
        source_path,
        cache_dir,
        platform: build_platform,
        artifacts,
      };
    }
    android_glue = glue.object;
  }
  const pic_flags = target_os === "windows" || build_platform === "emscripten" ? [] : ["-fPIC"];
  const static_flags = target_os === "windows" ? [] : ["-fPIC"];
  const compile_args =
    options.library === "static"
      ? [...common_args, ...static_flags, "-c", "-o", object_path]
      : options.library === "shared"
        ? [...common_args, ...pic_flags, target_os === "macos" ? "-dynamiclib" : "-shared", ...profile_flags, ...profile_link_flags, "-o", raw_binary_path, ...spawn_link]
        : android_apk
      ? [...common_args, ...pic_flags, "-shared", "-static-libstdc++", "-landroid", "-llog", "-Wl,-z,max-page-size=16384", "-Wl,--wrap=fopen", "-u", "ANativeActivity_onCreate", ...(android_glue === undefined ? [] : [android_glue]), ...profile_link_flags, "-o", raw_binary_path, ...spawn_link]
      : build_platform === "android"
      ? [...common_args, "-fPIE", "-pie", "-static-libstdc++", ...profile_link_flags, "-o", raw_binary_path, ...spawn_link]
      : build_platform === "emscripten"
        ? [
            ...common_args,
            "-fexceptions",
            "-sALLOW_MEMORY_GROWTH=1",
            "-sFORCE_FILESYSTEM=1",
            "-sEXIT_RUNTIME=1",
            ...(optimized ? ["-sASSERTIONS=0"] : []),
            ...(options.threads === true ? ["-pthread"] : []),
            ...profile_link_flags,
            "-o",
            binary_path,
            ...spawn_link,
          ]
        : [...common_args, ...profile_link_flags, "-o", raw_binary_path, ...spawn_link];
  const compile = spawnSync(compiler, compile_args, {
    encoding: "utf8",
    shell,
    ...(arca_assets === undefined ? {} : { cwd: cache_dir }),
  });
  // La cabecera local se conserva para `--emit-cpp` y para la reutilización;
  // si hay PCH, se escribe después de compilar para no taparla.
  writeFileSync(join(cache_dir, "pengu_rt.hpp"), RUNTIME_HEADER);

  if (compile.status === 0 && options.library === "static") {
    const ar = archive_tool(native_platform, compiler);
    const archive = spawnSync(ar, ["rcs", binary_path, object_path], { encoding: "utf8" });
    if (archive.status !== 0) {
      return {
        ok: false,
        target: "cpp",
        output: [pch_warning, (archive.stderr ?? "").trim()].filter((line) => line !== undefined && line.length > 0).join("\n"),
        diagnostics: [
          make_diagnostic({
            code: CODES.compile_failed,
            message: "no se pudo archivar la biblioteca estática",
            span: span_from(source, 0, 0),
            notes: [(archive.stderr ?? "").trim().slice(-4000)],
          }),
        ],
        source_path,
        cpp_path,
        cache_dir,
        platform: build_platform,
        artifacts,
      };
    }
  }
  if (compile.status !== 0) {
    const stderr = (compile.stderr ?? "").trim();
    const linker = /undefined reference|undefined symbol|collect2|linker command failed|duplicate symbol|cannot find -l|ld:\s/i.test(stderr);
    return {
      ok: false,
      target: "cpp",
      output: [pch_warning, stderr].filter((line) => line !== undefined && line.length > 0).join("\n"),
      diagnostics: [
        make_diagnostic({
          code: linker ? CODES.native_link : CODES.compile_failed,
          message: linker ? "el enlazador rechazó el plan nativo" : "el compilador de C++ rechazó el código generado",
          span: span_from(source, 0, 0),
          notes: [
            ...(pch_warning === undefined ? [] : [pch_warning]),
            ...(stderr.length > 0 ? [stderr.slice(-4000)] : []),
          ],
        }),
      ],
      source_path,
      cpp_path,
      cache_dir,
      platform: build_platform,
      target_os,
      target_arch,
      ...(android_apk && android_config !== undefined ? { android_application_id: android_config.application_id } : {}),
      artifacts,
      ...(wasm_path === undefined ? {} : { wasm_path }),
      ...(js_path === undefined ? {} : { js_path }),
      ...(toolchain_version === "" ? {} : { toolchain_version }),
    };
  }

  if (android_apk && android_config !== undefined && android_toolchain !== undefined) {
    const sdk_tools = resolve_android_sdk_tools({ api: api_choice.value });
    if (!sdk_tools.ok) {
      return {
        ok: false,
        target: "cpp",
        output: "",
        diagnostics: [
          make_diagnostic({
            code: CODES.toolchain_missing,
            message: sdk_tools.message,
            span: span_from(source, 0, 0),
            notes: ["instala Android SDK build-tools y platform; define ANDROID_HOME o ANDROID_SDK_ROOT"],
          }),
        ],
        source_path,
        cpp_path,
        cache_dir,
        platform: build_platform,
        artifacts,
      };
    }
    const assets_dir =
      android_config.assets === ""
        ? undefined
        : resolve(analysis.graph.layout!.root.root, android_config.assets);
    const packaged = package_android_apk({
      toolchain: android_toolchain,
      tools: sdk_tools.value,
      api: api_choice.value,
      package_name: android_config.application_id,
      label: android_config.label,
      orientation: android_config.orientation,
      library_path: raw_binary_path,
      output_path: binary_path,
      ...(assets_dir === undefined ? {} : { assets_dir }),
      work_dir: cache_dir,
    });
    if (!packaged.ok) {
      return {
        ok: false,
        target: "cpp",
        output: "",
        diagnostics: [
          make_diagnostic({
            code: CODES.native_build,
            message: "no se pudo empaquetar el APK de Android",
            span: span_from(source, 0, 0),
            notes: [packaged.message ?? "aapt2/zipalign/apksigner fallaron"],
          }),
        ],
        source_path,
        cpp_path,
        cache_dir,
        platform: build_platform,
        artifacts,
      };
    }
  }
  return {
    ok: true,
    target: "cpp",
    diagnostics: sink.diagnostics,
    output: [pch_warning, (compile.stderr ?? "").trim()].filter((line) => line !== undefined && line.length > 0).join("\n"),
    source_path,
    cpp_path,
    binary_path,
    ...(c_header_path === undefined ? {} : { c_header_path }),
    cache_dir,
    native_plan: native.plan,
    platform: build_platform,
    target_os,
    target_arch,
    ...(android_apk && android_config !== undefined ? { android_application_id: android_config.application_id } : {}),
    artifacts,
    ...(wasm_path === undefined ? {} : { wasm_path }),
    ...(js_path === undefined ? {} : { js_path }),
    ...(toolchain_version === "" ? {} : { toolchain_version }),
    ...(arca_assets === undefined ? {} : { arca_assets }),
  };
}

function compiler_version(compiler: string, shell: boolean): string {
  const result = spawnSync(compiler, ["--version"], { encoding: "utf8", shell });
  return (result.stdout ?? "").trim().split("\n")[0] ?? "";
}

function arca_format_for(platform: BuildPlatform, target_os?: string): ArcaFormat {
  if (platform === "android") return "elf";
  if (platform === "emscripten") return "wasm";
  const os = target_os ?? (process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : "linux");
  if (os === "macos") return "macho";
  if (os === "windows") return "coff";
  return "elf";
}

function absolute_link_args(args: readonly string[]): readonly string[] {
  return args.map((arg) => {
    if (arg.startsWith("-L")) {
      const path = arg.slice(2);
      return path.length === 0 || isAbsolute(path) ? arg : `-L${resolve(path)}`;
    }
    if (arg.startsWith("-") || isAbsolute(arg)) return arg;
    const absolute = resolve(arg);
    return existsSync(absolute) ? absolute : arg;
  });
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

function cross_tool_name(base: "gcc" | "g++" | "clang++", os: TargetOs | NativeOS, arch: TargetArch | NativeArch): string | undefined {
  if (os === "windows" && arch === "x86_64") {
    return base === "clang++" ? "x86_64-w64-mingw32-clang++" : `x86_64-w64-mingw32-${base}`;
  }
  if (os === "windows" && arch === "x86") return base === "clang++" ? "i686-w64-mingw32-clang++" : `i686-w64-mingw32-${base}`;
  if (os === "windows" && arch === "aarch64") return base === "clang++" ? "aarch64-w64-mingw32-clang++" : `aarch64-w64-mingw32-${base}`;
  if (os === "linux" && arch === "aarch64") return `${base === "clang++" ? "aarch64-linux-gnu-clang++" : `aarch64-linux-gnu-${base}`}`;
  return undefined;
}

function archive_tool(platform: NativePlatform | undefined, compiler: string): string {
  const env = process.env.PENGU_AR;
  if (env !== undefined && env.trim() !== "") return env.trim();
  if (platform?.os === "android") {
    return join(dirname(compiler), "llvm-ar");
  }
  if (platform?.os === "emscripten") {
    const name = process.platform === "win32" ? "emar.bat" : "emar";
    return join(dirname(compiler), name);
  }
  if (platform?.os === "windows") {
    const prefix = platform.arch === "x86" ? "i686-w64-mingw32" : platform.arch === "aarch64" ? "aarch64-w64-mingw32" : "x86_64-w64-mingw32";
    const candidate = `${prefix}-ar`;
    if (find_executable(candidate) !== undefined) return candidate;
  }
  return "ar";
}
