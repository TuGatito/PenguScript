// Plan nativo: [native] de la app y sus dependencias, fuentes C y enlace.
//
// El plan solo se construye para el target C++. El target JS ignora [native]
// por completo y no exige compilador de C.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, relative, resolve } from "node:path";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import { CODES } from "../diagnostics/codes.ts";
import type { NativeInfo, NativeLinkage, NativePaths } from "../project/manifest.ts";
import type { PackageRecord, ProjectLayout } from "../project/layout.ts";
import type { Target } from "./target.ts";
import { find_cc } from "./toolchain.ts";
import { link_flag } from "./link.ts";

export type NativeOS = "linux" | "windows" | "macos" | "android" | "emscripten" | "freebsd" | "openbsd" | "netbsd" | "dragonfly";
export type NativeArch = "x86_64" | "aarch64" | "armv7" | "x86" | "wasm32";

export interface NativePlatform {
  readonly os: NativeOS;
  readonly arch: NativeArch;
  // Etiqueta estable para la caché de objetos cruzados. En host se omite para
  // conservar las rutas históricas de `.pengu-cache/native`.
  readonly abi?: string;
  readonly api?: number;
  // Un target distinto del host ignora [native] raíz. Se marca explícitamente
  // para que los tests que planifican otro SO sin cruzado conserven la semántica.
  readonly cross?: boolean;
}

function is_cross(platform: NativePlatform): boolean {
  return platform.cross === true || platform.os === "android" || platform.os === "emscripten";
}

export function native_platform_tag(platform: NativePlatform): string {
  if (!is_cross(platform)) return "";
  const parts: string[] = [platform.os, platform.arch];
  if (platform.abi !== undefined) parts.push(platform.abi);
  if (platform.api !== undefined) parts.push(String(platform.api));
  return parts.join("-");
}


export interface NativePlan {
  readonly paths: NativePaths;
  readonly objects: readonly string[];
  readonly link_args: readonly string[];
  readonly runtime_dirs: readonly string[];
  readonly linkage: NativeLinkage;
  readonly fingerprint: string;
}

export type NativeResult =
  | { readonly ok: true; readonly plan: NativePlan }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

export interface NativeOptions {
  readonly release?: boolean;
  readonly cc?: string;
  readonly ar?: string;
  readonly include_dirs?: readonly string[];
  readonly platform?: NativePlatform;
  // Paquetes realmente alcanzados por el grafo de módulos. Si se indica, las
  // dependencias declaradas pero no importadas no aportan rutas ni librerías.
  readonly used_packages?: ReadonlySet<string>;
  // Una biblioteca no fija la política de enlace de un ejecutable final.
  readonly library?: "static" | "shared";
}

interface NativeSource {
  readonly pkg: PackageRecord;
  readonly source: string;
  readonly objc: boolean;
  readonly defines: readonly string[];
  readonly cflags: readonly string[];
}

interface ResolvedNative {
  readonly include_dirs: string[];
  readonly lib_dirs: string[];
  readonly static_args: string[];
  readonly shared_args: string[];
  readonly links: string[];
  readonly c_sources: NativeSource[];
  readonly frameworks: string[];
  readonly link_args: string[];
}

const EMPTY_PATHS: NativePaths = {
  include_dirs: [],
  lib_dirs: [],
  static_libs: [],
  shared_libs: [],
  links: [],
  c_sources: [],
  objc_sources: [],
  defines: [],
  cflags: [],
  frameworks: [],
  link_args: [],
};

export function empty_native_plan(): NativePlan {
  return { paths: EMPTY_PATHS, objects: [], link_args: [], runtime_dirs: [], linkage: "system", fingerprint: "" };
}

export function default_platform(): NativePlatform {
  const raw: string = process.platform;
  const os: NativeOS =
    raw === "win32"
      ? "windows"
      : raw === "darwin"
        ? "macos"
        : raw === "freebsd"
          ? "freebsd"
          : raw === "openbsd"
            ? "openbsd"
            : raw === "netbsd"
              ? "netbsd"
              : raw === "dragonfly"
                ? "dragonfly"
                : "linux";
  const arch: NativeArch =
    process.arch === "arm64" || String(process.arch) === "aarch64"
      ? "aarch64"
      : process.arch === "ia32" || String(process.arch) === "x86"
        ? "x86"
        : "x86_64";
  return { os, arch };
}

function arch_keys(arch: NativeArch): readonly string[] {
  switch (arch) {
    case "aarch64":
      return ["aarch64", "arm64", "arm64-v8a"];
    case "armv7":
      return ["armv7", "armeabi-v7a", "arm"];
    case "x86":
      return ["x86", "i686", "i386"];
    case "wasm32":
      return ["wasm32", "wasm"];
    default:
      return ["x86_64", "x64", "amd64"];
  }
}

function combine_layers(layers: readonly NativeInfo[]): NativePaths {
  const out = {
    include_dirs: [] as string[],
    lib_dirs: [] as string[],
    static_libs: [] as string[],
    shared_libs: [] as string[],
    links: [] as string[],
    c_sources: [] as string[],
    objc_sources: [] as string[],
    defines: [] as string[],
    cflags: [] as string[],
    frameworks: [] as string[],
    link_args: [] as string[],
  };
  for (const layer of layers) {
    out.include_dirs.push(...layer.include_dirs);
    out.lib_dirs.push(...layer.lib_dirs);
    out.static_libs.push(...layer.static_libs);
    out.shared_libs.push(...layer.shared_libs);
    out.links.push(...layer.links);
    out.c_sources.push(...layer.c_sources);
    out.objc_sources.push(...layer.objc_sources);
    out.defines.push(...layer.defines);
    out.cflags.push(...layer.cflags);
    out.frameworks.push(...layer.frameworks);
    out.link_args.push(...layer.link_args);
  }
  out.links = [...new Set(out.links)];
  out.frameworks = [...new Set(out.frameworks)];
  return out;
}

function merged_layers(pkg: PackageRecord, platform: NativePlatform): NativeInfo[] {
  const native = pkg.manifest.native;
  // En un build cruzado, [native] es la capa del host y no debe filtrarse:
  // solo aplican [native.android] / [native.emscripten] y sus arquitecturas.
  const layers: NativeInfo[] = is_cross(platform) ? [] : [native];
  const os_layer = native.platforms.get(platform.os);
  if (os_layer !== undefined) {
    layers.push(os_layer);
    for (const key of arch_keys(platform.arch)) {
      const arch_layer = os_layer.architectures.get(key);
      if (arch_layer !== undefined) {
        layers.push(arch_layer);
        break;
      }
    }
  }
  return layers;
}

function merged_native(pkg: PackageRecord, platform: NativePlatform): NativePaths {
  return combine_layers(merged_layers(pkg, platform));
}

function effective_linkage(layers: readonly NativeInfo[]): NativeLinkage {
  let value: NativeLinkage = "system";
  for (const layer of layers) {
    if (layer.linkage !== undefined) value = layer.linkage;
  }
  return value;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function is_bare_library(value: string): boolean {
  return !value.includes("/") && !value.includes("\\") && !value.includes(".");
}

function truncate(text: string): string {
  return text.trim().slice(-4000);
}

function path_error(pkg: PackageRecord, message: string, note: string): Diagnostic {
  return make_error(CODES.native_path, message, pkg.manifest.native.span, note);
}

function resolve_package_paths(
  pkg: PackageRecord,
  platform: NativePlatform,
  diagnostics: Diagnostic[],
): ResolvedNative {
  const merged = merged_native(pkg, platform);
  if (platform.os === "emscripten" && merged.shared_libs.length > 0) {
    diagnostics.push(
      make_error(
        CODES.native_build,
        "Emscripten no admite shared_libs en [native.emscripten]",
        pkg.manifest.native.span,
        "usa bibliotecas estáticas .a en static_libs",
      ),
    );
  }
  const include_dirs: string[] = [];
  const lib_dirs: string[] = [];
  const static_args: string[] = [];
  const shared_args: string[] = [];
  const c_sources: NativeSource[] = [];

  for (const value of merged.include_dirs) {
    const path = resolve(pkg.root, value);
    let is_dir = false;
    try {
      is_dir = statSync(path).isDirectory();
    } catch {
      is_dir = false;
    }
    if (!is_dir) diagnostics.push(path_error(pkg, "directorio de include inexistente «" + value + "»", "revisa include_dirs en [native]"));
    else include_dirs.push(path);
  }
  for (const value of merged.lib_dirs) {
    const path = resolve(pkg.root, value);
    let is_dir = false;
    try {
      is_dir = statSync(path).isDirectory();
    } catch {
      is_dir = false;
    }
    if (!is_dir) diagnostics.push(path_error(pkg, "directorio de librerías inexistente «" + value + "»", "revisa lib_dirs en [native]"));
    else lib_dirs.push(path);
  }
  for (const [value, target] of [...merged.static_libs.map((item) => [item, static_args] as const), ...merged.shared_libs.map((item) => [item, shared_args] as const)]) {
    if (is_bare_library(value)) {
      target.push("-l" + value);
      continue;
    }
    const path = resolve(pkg.root, value);
    let is_file = false;
    try {
      is_file = statSync(path).isFile();
    } catch {
      is_file = false;
    }
    if (!is_file) diagnostics.push(path_error(pkg, "biblioteca inexistente «" + value + "»", "revisa static_libs/shared_libs en [native]"));
    else target.push(path);
  }
  for (const value of merged.c_sources) {
    const path = resolve(pkg.root, value);
    let is_file = false;
    try {
      is_file = statSync(path).isFile();
    } catch {
      is_file = false;
    }
    if (!is_file || !/\.(c|cc|cpp|cxx)$/i.test(path)) {
      diagnostics.push(path_error(pkg, "fuente C/C++ no válida «" + value + "»", "usa .c, .cc, .cpp o .cxx"));
    } else {
      c_sources.push({ pkg, source: path, objc: false, defines: [...merged.defines], cflags: [...merged.cflags] });
    }
  }
  for (const value of merged.objc_sources) {
    const path = resolve(pkg.root, value);
    let is_file = false;
    try {
      is_file = statSync(path).isFile();
    } catch {
      is_file = false;
    }
    if (!is_file || !/\.(c|m|mm)$/i.test(path)) {
      diagnostics.push(path_error(pkg, "fuente Objective-C no válida «" + value + "»", "usa .c, .m o .mm en objc_sources"));
    } else {
      c_sources.push({ pkg, source: path, objc: true, defines: [...merged.defines], cflags: [...merged.cflags] });
    }
  }
  return {
    include_dirs,
    lib_dirs,
    static_args,
    shared_args,
    links: [...merged.links],
    c_sources,
    frameworks: [...merged.frameworks],
    link_args: [...merged.link_args],
  };
}
function collect_order(layout: ProjectLayout, used: ReadonlySet<string> | undefined): PackageRecord[] {
  const seen = new Set<string>();
  const order: PackageRecord[] = [];
  // Un paquete usado puede necesitar los artefactos nativos de sus
  // dependencias aunque su módulo no se importe (por ejemplo, un `.a` que
  // referencia un objeto de B). Por eso solo se filtra el primer nivel: las
  // dependencias directas no usadas se omiten, pero las de un paquete usado
  // se incluyen siempre.
  const visit = (pkg: PackageRecord, required: boolean): void => {
    if (seen.has(pkg.id)) return;
    if (!required && used !== undefined && !used.has(pkg.id)) return;
    seen.add(pkg.id);
    for (const dependency of pkg.requires.values()) visit(dependency, pkg.id === layout.root.id ? false : true);
    order.push(pkg);
  };
  visit(layout.root, true);
  // Un paquete del workspace no aparece en `root.requires`, así que se visita
  // explícitamente cuando el programa lo usa. Sus dependencias nativas siguen
  // la misma regla transitiva que las de un paquete instalado.
  if (used !== undefined) {
    for (const pkg of layout.workspace) {
      if (used.has(pkg.id)) visit(pkg, true);
    }
  }
  return order;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function object_path(layout: ProjectLayout, pkg: PackageRecord, source: string, platform: NativePlatform): string {
  const rel = relative(pkg.root, source);
  const safe = (rel === "" ? "source" : rel).replace(/[\\/]+/g, "__").replace(/\.\./g, "up");
  const tag = native_platform_tag(platform);
  return join(
    layout.root.root,
    ".pengu-cache",
    "native",
    ...(tag === "" ? [] : [tag]),
    sha256(pkg.id).slice(0, 12),
    safe + ".o",
  );
}

function compile_c_sources(
  layout: ProjectLayout,
  sources: readonly NativeSource[],
  include_dirs: readonly string[],
  options: NativeOptions,
  platform: NativePlatform,
): { ok: true; objects: string[] } | { ok: false; diagnostics: readonly Diagnostic[] } {
  if (sources.length === 0) return { ok: true, objects: [] };
  const cc = find_cc(options.cc);
  if (cc === undefined) {
    const first = sources[0]!;
    const cross = is_cross(platform);
    return {
      ok: false,
      diagnostics: [
        make_error(
          CODES.native_build,
          "no se encontró un compilador de C para las fuentes de [native]",
          first.pkg.manifest.native.span,
          cross
            ? "el compilador C lo elige el NDK/emsdk; revisa --ndk o --emsdk"
            : "instala cc, gcc o clang, o define PENGU_CC/--cc",
        ),
      ],
    };
  }
  const optimization = options.release === true ? "-O2" : "-O1";
  const raw = process.env.PENGU_CFLAGS?.trim() ?? "";
  const userFlags = raw === "" ? [] : raw.split(/\s+/);
  const includeArgs = unique(include_dirs).map((dir) => "-I" + dir);
  const pic = platform.os === "emscripten" || platform.os === "windows" ? [] : ["-fPIC"];
  const tag = native_platform_tag(platform);
  const objects: string[] = [];
  for (const item of sources) {
    const object = object_path(layout, item.pkg, item.source, platform);
    const key_file = object + ".key";
    const content = readFileSync(item.source, "utf8");
    const defines = item.defines.map((value) => "-D" + value);
    const lang = item.objc
      ? /\.mm$/i.test(item.source)
        ? ["-x", "objective-c++"]
        : ["-x", "objective-c"]
      : [];
    const key = sha256(
      [item.source, content, cc, optimization, tag, ...userFlags, ...pic, ...defines, ...item.cflags, ...lang, ...includeArgs].join("\u0000"),
    );
    if (existsSync(object) && existsSync(key_file) && readFileSync(key_file, "utf8") === key) {
      objects.push(object);
      continue;
    }
    mkdirSync(dirname(object), { recursive: true });
    const result = spawnSync(
      cc,
      ["-c", ...lang, optimization, ...userFlags, ...pic, ...defines, ...item.cflags, ...includeArgs, "-o", object, item.source],
      { encoding: "utf8" },
    );
    if (result.status !== 0) {
      try {
        rmSync(object, { force: true });
        rmSync(key_file, { force: true });
      } catch {
        // El objeto parcial no siempre existe.
      }
      return {
        ok: false,
        diagnostics: [
          make_error(
            CODES.native_build,
            "el compilador de C rechazó «" + relative(item.pkg.root, item.source) + "»",
            item.pkg.manifest.native.span,
            ...(truncate(result.stderr ?? "") === "" ? [] : [truncate(result.stderr ?? "")]),
          ),
        ],
      };
    }
    writeFileSync(key_file, key, "utf8");
    objects.push(object);
  }
  return { ok: true, objects };
}

function shared_runtime_dirs(lib_dirs: readonly string[], shared_args: readonly string[]): string[] {
  const dirs = new Set<string>();
  for (const arg of shared_args) {
    if (!arg.startsWith("-l")) dirs.add(dirname(arg));
  }
  for (const dir of lib_dirs) {
    try {
      for (const entry of readdirSync(dir)) {
        if (/\.(so|dylib|dll)(\.[0-9]+)*$/i.test(entry)) {
          dirs.add(dir);
          break;
        }
      }
    } catch {
      // El directorio ya se validó; si desapareció, el enlace fallará.
    }
  }
  return [...dirs].sort();
}

export function plan_native(layout: ProjectLayout | undefined, target: Target, options: NativeOptions = {}): NativeResult {
  if (target !== "cpp" || layout === undefined) {
    return {
      ok: true,
      plan: { paths: EMPTY_PATHS, objects: [], link_args: [], runtime_dirs: [], linkage: "system", fingerprint: sha256("") },
    };
  }
  const platform = options.platform ?? default_platform();
  const cross = is_cross(platform);
  const packages = collect_order(layout, options.used_packages);
  const diagnostics: Diagnostic[] = [];
  const linkage = effective_linkage(merged_layers(layout.root, platform));
  if (linkage !== "system") {
    if (options.library !== undefined) {
      diagnostics.push(
        make_error(
          CODES.native_build,
          "linkage = \"" + linkage + "\" solo se admite en el ejecutable final",
          layout.root.manifest.native.span,
          "--lib/--cdylib generan una biblioteca; el enlace lo decide el ejecutable que la consume",
        ),
      );
    } else if (platform.os !== "linux" || cross) {
      diagnostics.push(
        make_error(
          CODES.native_build,
          "linkage = \"" + linkage + "\" solo se admite en host Linux",
          layout.root.manifest.native.span,
          'usa linkage = "system" o compila para host Linux',
        ),
      );
    }
  }
  const include_dirs: string[] = [];
  const lib_dirs: string[] = [];
  const static_args: string[] = [];
  const shared_args: string[] = [];
  const links: string[] = [];
  const frameworks: string[] = [];
  const raw_link_args: string[] = [];
  const c_sources: NativeSource[] = [];

  for (const pkg of packages) {
    const resolved = resolve_package_paths(pkg, platform, diagnostics);
    include_dirs.push(...resolved.include_dirs);
    lib_dirs.push(...resolved.lib_dirs);
    static_args.push(...resolved.static_args);
    shared_args.push(...resolved.shared_args);
    links.push(...resolved.links);
    frameworks.push(...resolved.frameworks);
    raw_link_args.push(...resolved.link_args);
    c_sources.push(...resolved.c_sources);
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };

  const dirs = unique([...include_dirs, ...(options.include_dirs ?? [])]);
  const libs = unique(lib_dirs);
  const static_libs = unique(static_args);
  const shared_libs = unique(shared_args);
  if (linkage === "static" && shared_libs.length > 0) {
    diagnostics.push(
      make_error(
        CODES.native_build,
        'linkage = "static" no admite shared_libs',
        layout.root.manifest.native.span,
        "usa static_libs o cambia linkage a system/static-runtime",
      ),
    );
    return { ok: false, diagnostics };
  }
  const compiled = compile_c_sources(layout, c_sources, dirs, options, platform);
  if (!compiled.ok) return compiled;

  const runtime_dirs = cross ? [] : shared_runtime_dirs(libs, shared_libs);
  const link_args: string[] = [];
  if (linkage === "static-runtime") {
    link_args.push("-static-libstdc++", "-static-libgcc");
  } else if (linkage === "static") {
    link_args.push("-static");
  }
  for (const dir of [...libs].sort()) link_args.push("-L" + dir);
  link_args.push(...compiled.objects);
  link_args.push(...static_libs);
  link_args.push(...shared_libs);
  for (const value of links) link_args.push(link_flag(value));
  for (const framework of unique(frameworks)) link_args.push("-framework", framework);
  link_args.push(...raw_link_args);
  const linux_like = platform.os === "linux" || platform.os === "freebsd" || platform.os === "openbsd" || platform.os === "netbsd" || platform.os === "dragonfly";
  if (!cross && linux_like) {
    for (const dir of runtime_dirs) {
      link_args.push("-Wl,-rpath," + dir);
    }
  } else if (!cross && platform.os === "macos") {
    for (const dir of runtime_dirs) link_args.push("-Wl,-rpath," + dir);
  }
  const final_link_args = unique(link_args);

  const fingerprint_parts = [
    ...dirs,
    ...libs,
    ...final_link_args,
    ...unique(frameworks),
    ...raw_link_args,
    ...runtime_dirs,
    linkage,
    options.release === true ? "release" : "debug",
    native_platform_tag(platform),
    c_sources.length > 0 ? (find_cc(options.cc) ?? "sin-cc") : "sin-c",
  ];
  for (const source of c_sources) {
    fingerprint_parts.push(source.source, sha256(readFileSync(source.source, "utf8")), ...source.defines, ...source.cflags);
  }
  for (const lib of [...static_libs, ...shared_libs]) {
    if (lib.startsWith("-")) continue;
    try {
      const stat = statSync(lib);
      fingerprint_parts.push(lib, String(stat.size), String(stat.mtimeMs));
    } catch {
      // El enlace reportará el problema si desapareció.
    }
  }
  const paths: NativePaths = {
    include_dirs: dirs,
    lib_dirs: libs,
    static_libs,
    shared_libs,
    links,
    c_sources: c_sources.filter((item) => !item.objc).map((item) => item.source),
    objc_sources: c_sources.filter((item) => item.objc).map((item) => item.source),
    defines: unique(c_sources.flatMap((item) => [...item.defines])),
    cflags: unique(c_sources.flatMap((item) => [...item.cflags])),
    frameworks: unique(frameworks),
    link_args: raw_link_args,
  };
  return {
    ok: true,
    plan: {
      paths,
      objects: compiled.objects,
      link_args: final_link_args,
      runtime_dirs,
      linkage,
      fingerprint: sha256(fingerprint_parts.join("\u0000")),
    },
  };
}

export function runtime_env(plan: NativePlan, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (plan.runtime_dirs.length === 0) return env;
  const name = process.platform === "win32" ? "PATH" : process.platform === "darwin" ? "DYLD_LIBRARY_PATH" : "LD_LIBRARY_PATH";
  const current = (env[name] ?? "").split(delimiter).filter((value) => value.length > 0);
  return { ...env, [name]: unique([...plan.runtime_dirs, ...current]).join(delimiter) };
}
