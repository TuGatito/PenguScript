// Manifiesto de PenguScript (pengu.toml).
//
// El parser TOML entrega tablas y valores con spans; este módulo los convierte
// en un manifiesto tipado y valida el esquema. Un manifiesto con solo
// [package] name/version/entry sigue siendo válido: se asume bin/pengu.

import { isAbsolute } from "node:path";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import { CODES } from "../diagnostics/codes.ts";
import type { Source, Span } from "../util/span.ts";
import type { TomlTable } from "./toml.ts";
import { is_table, parse_toml } from "./toml.ts";
import { parse_requirement } from "../util/semver.ts";

export type PackageType = "bin" | "lib";
export type PackageKind = "pengu" | "cpp" | "js" | "hybrid";
export type ManifestTarget = "cpp" | "js";

export interface PackageInfo {
  readonly name: string;
  readonly version: string;
  readonly type: PackageType;
  readonly kind: PackageKind;
  readonly entry: string;
  readonly description: string | undefined;
  readonly license: string | undefined;
}

export interface TargetInfo {
  readonly entry: string;
  readonly span: Span;
}

export type ArcaCompression = "none" | "auto" | "max";

/**
 * Recursos embebidos del proyecto raíz. `dir` es relativo al `pengu.toml` y
 * `exclude` usa globs lógicos con `/`; no existe modo disco.
 */
export interface ArcaInfo {
  readonly dir: string;
  readonly exclude: readonly string[];
  readonly compress: ArcaCompression;
  readonly span: Span;
}

export interface NativePaths {
  readonly include_dirs: readonly string[];
  readonly lib_dirs: readonly string[];
  readonly static_libs: readonly string[];
  readonly shared_libs: readonly string[];
  readonly links: readonly string[];
  readonly c_sources: readonly string[];
  readonly objc_sources: readonly string[];
  readonly defines: readonly string[];
  readonly cflags: readonly string[];
  readonly frameworks: readonly string[];
  readonly link_args: readonly string[];
}

export type AndroidPackage = "executable" | "apk";
export type AndroidOrientation = "landscape" | "portrait" | "sensor" | "unspecified";

export interface AndroidInfo {
  readonly package: AndroidPackage;
  readonly application_id: string;
  readonly label: string;
  readonly assets: string;
  readonly orientation: AndroidOrientation;
  readonly span: Span;
}

export type NativeLinkage = "system" | "static-runtime" | "static";

export interface NativeInfo extends NativePaths {
  readonly linkage?: NativeLinkage;
  readonly span: Span;
  readonly platforms: ReadonlyMap<string, NativeInfo>;
  readonly architectures: ReadonlyMap<string, NativeInfo>;
}

export interface DependencyInfo {
  /** Vacío cuando la dependencia se resuelve por nombre y versión desde [registry]. */
  readonly git: string;
  readonly ref: string;
  readonly version: string;
  readonly subpath: string;
  readonly span: Span;
}

export interface RegistryInfo {
  readonly url: string;
  readonly span: Span;
}

export interface GeneratedBindingFile {
  /** Ruta relativa al `pengu.toml`, siempre terminada en `.d.pengu`. */
  readonly path: string;
  readonly checksum: string;
  readonly span: Span;
}

export interface UpstreamInfo {
  /**
   * Clave de `[binding.upstreams.<id>]`. Vacía en la forma simple `[binding]`.
   */
  readonly id: string;
  readonly upstream: string;
  readonly version: string;
  readonly source: string;
  /**
   * Con `vendored`, checksum del árbol vendorizado (mismo algoritmo que
   * `pengu.lock`). Sin `vendored`, checksum declarativo del artefacto upstream:
   * `pengu audit` no lo descarga y por tanto no puede verificarlo.
   */
  readonly checksum: string;
  /** SPDX permitido en la forma agregada; vacío en la forma simple. */
  readonly license: string;
  /** Directorio relativo con la fuente upstream vendorizada, si existe. */
  readonly vendored: string;
  readonly span: Span;
}

export interface BindingInfo {
  /** Campos heredados de la forma simple; vacíos en un binding agregado. */
  readonly upstream: string;
  readonly version: string;
  readonly source: string;
  readonly checksum: string;
  readonly vendored: string;
  readonly generated: readonly GeneratedBindingFile[];
  /**
   * Upstreams efectivos. La forma simple contiene una entrada con `id = ""`;
   * la forma agregada contiene una entrada por `[binding.upstreams.<id>]`.
   */
  readonly upstreams: readonly UpstreamInfo[];
  readonly span: Span;
}

export interface Manifest {
  readonly file: string;
  readonly package: PackageInfo;
  readonly targets: ReadonlyMap<ManifestTarget, TargetInfo>;
  readonly native: NativeInfo;
  readonly android: AndroidInfo | undefined;
  readonly arca: ArcaInfo | undefined;
  readonly registry: RegistryInfo | undefined;
  readonly binding: BindingInfo | undefined;
  readonly dependencies: ReadonlyMap<string, DependencyInfo>;
  readonly dev_dependencies: ReadonlyMap<string, DependencyInfo>;
}

export type ManifestParse =
  | { readonly ok: true; readonly manifest: Manifest; readonly source: Source }
  | { readonly ok: false; readonly source: Source; readonly diagnostics: readonly Diagnostic[] };

const TOP_LEVEL = new Set(["package", "targets", "native", "android", "arca", "registry", "binding", "dependencies", "dev-dependencies"]);
const PACKAGE_KEYS = new Set(["name", "version", "type", "kind", "entry", "description", "license"]);
const TARGET_KEYS = new Set(["entry"]);
const ARCA_KEYS = new Set(["dir", "exclude", "compress"]);
const DEPENDENCY_KEYS = new Set(["git", "ref", "version", "subpath"]);
const REGISTRY_KEYS = new Set(["url"]);
const BINDING_KEYS = new Set([
  "upstream",
  "version",
  "source",
  "checksum",
  "vendored",
  "generated",
  "upstreams",
]);
const UPSTREAM_KEYS = new Set(["upstream", "version", "source", "checksum", "license", "vendored"]);
const BINDING_UPSTREAM_KEYS = new Set(["upstream", "version", "source", "checksum", "vendored"]);
const ALLOWED_LICENSES = new Set(["MIT", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "ISC", "Zlib"]);
const NATIVE_ARRAY_KEYS = new Set([
  "include_dirs",
  "lib_dirs",
  "static_libs",
  "shared_libs",
  "links",
  "c_sources",
  "objc_sources",
  "defines",
  "cflags",
  "frameworks",
  "link_args",
]);
const NATIVE_LINKAGES = new Set<NativeLinkage>(["system", "static-runtime", "static"]);
const OS_NAMES = new Set(["linux", "windows", "macos", "android", "emscripten", "freebsd", "openbsd", "netbsd", "dragonfly"]);
const ANDROID_KEYS = new Set(["package", "application_id", "label", "assets", "orientation"]);
const ANDROID_PACKAGES = new Set<AndroidPackage>(["executable", "apk"]);
const ANDROID_ORIENTATIONS = new Set<AndroidOrientation>(["landscape", "portrait", "sensor", "unspecified"]);
const ARCH_NAMES = new Set([
  "x86_64",
  "x64",
  "amd64",
  "aarch64",
  "arm64",
  "arm64-v8a",
  "armv7",
  "armeabi-v7a",
  "arm",
  "x86",
  "i686",
  "i386",
  "wasm32",
  "wasm",
]);

const PACKAGE_NAME = /^[a-z][a-z0-9_-]*$/;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$/;
const SHA256_CHECKSUM = /^sha256:[0-9a-f]{64}$/;
const UPSTREAM_ID = /^[a-z0-9][a-z0-9_-]*$/;

export function is_package_name(value: string): boolean {
  return PACKAGE_NAME.test(value);
}

interface ManifestState {
  readonly source: Source;
  readonly diagnostics: Diagnostic[];
}

function report(state: ManifestState, message: string, span: Span, ...notes: string[]): void {
  state.diagnostics.push(make_error(CODES.manifest_invalid, message, span, ...notes));
}

function check_unknown(state: ManifestState, table: TomlTable, allowed: ReadonlySet<string>, context: string): void {
  for (const [key, node] of table.entries) {
    if (allowed.has(key)) continue;
    report(
      state,
      "clave desconocida «" + key + "» en " + context,
      node.span,
      "las claves válidas son: " + [...allowed].join(", "),
    );
  }
}

function read_table(
  state: ManifestState,
  parent: TomlTable,
  key: string,
  required: boolean,
  context: string,
): TomlTable | undefined {
  const node = parent.entries.get(key);
  if (node === undefined) {
    if (required) report(state, "falta la tabla «" + key + "» en " + context, parent.span);
    return undefined;
  }
  if (!is_table(node)) {
    report(state, "«" + key + "» debe ser una tabla", node.span);
    return undefined;
  }
  return node;
}

function read_string(
  state: ManifestState,
  table: TomlTable,
  key: string,
  required: boolean,
  context: string,
): { readonly value: string; readonly span: Span } | undefined {
  const node = table.entries.get(key);
  if (node === undefined) {
    if (required) report(state, "falta la clave «" + key + "» en " + context, table.span);
    return undefined;
  }
  if (is_table(node) || node.kind !== "string") {
    report(state, "«" + key + "» debe ser una cadena", node.span);
    return undefined;
  }
  return { value: node.value, span: node.span };
}

function read_string_array(state: ManifestState, table: TomlTable, key: string): readonly string[] {
  const node = table.entries.get(key);
  if (node === undefined) return [];
  if (is_table(node) || node.kind !== "array") {
    report(state, "«" + key + "» debe ser un array de cadenas", node.span);
    return [];
  }
  const values: string[] = [];
  for (const item of node.value) {
    if (item.kind !== "string") {
      report(state, "«" + key + "» solo admite cadenas", item.span);
      continue;
    }
    if (item.value.length === 0) {
      report(state, "«" + key + "» no admite cadenas vacías", item.span);
      continue;
    }
    values.push(item.value);
  }
  return values;
}

function safe_relative(value: string): boolean {
  if (value.length === 0 || value.includes("\\")) return false;
  if (isAbsolute(value) || /^[A-Za-z]:/.test(value)) return false;
  return value.split("/").every((part) => part.length > 0 && part !== "." && part !== "..");
}

function safe_subpath(value: string): boolean {
  return value === "." || safe_relative(value);
}

function parse_arca(state: ManifestState, root: TomlTable): ArcaInfo | undefined {
  const table = read_table(state, root, "arca", false, "la raíz");
  if (table === undefined) return undefined;
  check_unknown(state, table, ARCA_KEYS, "[arca]");
  const dir_node = read_string(state, table, "dir", false, "[arca]");
  const dir = dir_node?.value ?? "resources";
  if (!safe_relative(dir)) {
    state.diagnostics.push(
      make_error(
        CODES.arca_invalid,
        "«dir» de [arca] debe ser una ruta relativa segura",
        dir_node?.span ?? table.span,
        "usa una carpeta dentro del proyecto, sin «..», rutas absolutas ni barras invertidas",
      ),
    );
  }
  const exclude = read_string_array(state, table, "exclude");
  const compress_node = read_string(state, table, "compress", false, "[arca]");
  let compress: ArcaCompression = "none";
  if (compress_node !== undefined) {
    if (compress_node.value === "none" || compress_node.value === "auto" || compress_node.value === "max") {
      compress = compress_node.value;
    } else {
      state.diagnostics.push(
        make_error(
          CODES.arca_invalid,
          "«compress» de [arca] debe ser «none», «auto» o «max»",
          compress_node.span,
          `se recibió «${compress_node.value}»`,
          "usa «auto» para LZ4 y «max» para DEFLATE",
        ),
      );
    }
  }
  return { dir, exclude, compress, span: table.span };
}

function parse_package(state: ManifestState, table: TomlTable): PackageInfo | undefined {
  check_unknown(state, table, PACKAGE_KEYS, "la tabla [package]");
  const name = read_string(state, table, "name", true, "[package]");
  const version = read_string(state, table, "version", true, "[package]");
  const entry = read_string(state, table, "entry", true, "[package]");
  const type_value = read_string(state, table, "type", false, "[package]");
  const kind_value = read_string(state, table, "kind", false, "[package]");
  const description = read_string(state, table, "description", false, "[package]");
  const license = read_string(state, table, "license", false, "[package]");

  let type: PackageType = "bin";
  if (type_value !== undefined) {
    if (type_value.value === "bin" || type_value.value === "lib") type = type_value.value;
    else report(state, "«type» debe ser «bin» o «lib»", type_value.span, "se recibió «" + type_value.value + "»");
  }

  let kind: PackageKind = "pengu";
  if (kind_value !== undefined) {
    if (
      kind_value.value === "pengu" ||
      kind_value.value === "cpp" ||
      kind_value.value === "js" ||
      kind_value.value === "hybrid"
    ) {
      kind = kind_value.value;
    } else {
      report(
        state,
        "«kind» debe ser «pengu», «cpp», «js» o «hybrid»",
        kind_value.span,
        "se recibió «" + kind_value.value + "»",
      );
    }
  }

  if (name === undefined || version === undefined || entry === undefined) return undefined;

  if (!is_package_name(name.value)) {
    report(state, "nombre de paquete no válido", name.span, "usa minúsculas, números, «-» o «_» y empieza por letra");
  }
  if (!VERSION.test(version.value)) {
    report(state, "versión no válida", version.span, "usa el formato «1.2.3» o «1.2.3-beta.1»");
  }
  if (!safe_relative(entry.value)) {
    report(state, "«entry» debe ser una ruta relativa dentro del paquete", entry.span, "no uses rutas absolutas ni «..»");
  }

  return {
    name: name.value,
    version: version.value,
    type,
    kind,
    entry: entry.value,
    description: description?.value,
    license: license?.value,
  };
}

function parse_targets(state: ManifestState, table: TomlTable): Map<ManifestTarget, TargetInfo> {
  const targets = new Map<ManifestTarget, TargetInfo>();
  for (const [name, node] of table.entries) {
    if (name !== "cpp" && name !== "js") {
      report(state, "target desconocido «" + name + "»", node.span, "los disponibles son «cpp» y «js»");
      continue;
    }
    if (!is_table(node)) {
      report(state, "«targets." + name + "» debe ser una tabla", node.span);
      continue;
    }
    check_unknown(state, node, TARGET_KEYS, "la tabla [targets." + name + "]");
    const entry = read_string(state, node, "entry", true, "[targets." + name + "]");
    if (entry === undefined) continue;
    if (!safe_relative(entry.value)) {
      report(state, "«targets." + name + ".entry» debe ser una ruta relativa", entry.span);
      continue;
    }
    targets.set(name, { entry: entry.value, span: entry.span });
  }
  return targets;
}

function empty_native(span: Span): NativeInfo {
  return {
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
    span,
    platforms: new Map(),
    architectures: new Map(),
  };
}

function set_native_array(
  paths: {
    include_dirs: string[];
    lib_dirs: string[];
    static_libs: string[];
    shared_libs: string[];
    links: string[];
    c_sources: string[];
    objc_sources: string[];
    defines: string[];
    cflags: string[];
    frameworks: string[];
    link_args: string[];
  },
  key: string,
  values: readonly string[],
): void {
  switch (key) {
    case "include_dirs":
      paths.include_dirs = [...values];
      return;
    case "lib_dirs":
      paths.lib_dirs = [...values];
      return;
    case "static_libs":
      paths.static_libs = [...values];
      return;
    case "shared_libs":
      paths.shared_libs = [...values];
      return;
    case "links":
      paths.links = [...values];
      return;
    case "c_sources":
      paths.c_sources = [...values];
      return;
    case "objc_sources":
      paths.objc_sources = [...values];
      return;
    case "defines":
      paths.defines = [...values];
      return;
    case "cflags":
      paths.cflags = [...values];
      return;
    case "frameworks":
      paths.frameworks = [...values];
      return;
    case "link_args":
      paths.link_args = [...values];
      return;
  }
}

function parse_native_layer(
  state: ManifestState,
  table: TomlTable,
  allow_platforms: boolean,
  allow_architectures: boolean,
): NativeInfo {
  const paths = {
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
  const platforms = new Map<string, NativeInfo>();
  const architectures = new Map<string, NativeInfo>();
  let linkage: NativeLinkage | undefined;
  for (const [key, node] of table.entries) {
    if (NATIVE_ARRAY_KEYS.has(key)) {
      set_native_array(paths, key, read_string_array(state, table, key));
      continue;
    }
    if (key === "linkage") {
      const value = read_string(state, table, "linkage", true, "[native]");
      if (value !== undefined) {
        if (!NATIVE_LINKAGES.has(value.value as NativeLinkage)) {
          report(
            state,
            "«linkage» inválido: «" + value.value + "»",
            value.span,
            "valores válidos: system, static-runtime o static",
          );
        } else {
          linkage = value.value as NativeLinkage;
        }
      }
      continue;
    }
    if (allow_platforms && is_table(node) && OS_NAMES.has(key)) {
      platforms.set(key, parse_native_layer(state, node, false, true));
      continue;
    }
    if (allow_architectures && is_table(node) && ARCH_NAMES.has(key)) {
      architectures.set(key, parse_native_layer(state, node, false, false));
      continue;
    }
    if (allow_platforms && is_table(node)) {
      report(state, "sistema operativo desconocido «" + key + "»", node.span, "usa «linux», «windows», «macos», «android», «emscripten», «freebsd», «openbsd», «netbsd» o «dragonfly»");
      continue;
    }
    if (allow_architectures && is_table(node)) {
      report(state, "arquitectura desconocida «" + key + "»", node.span, "usa «x86_64», «aarch64», «armv7», «x86» o «wasm32»");
      continue;
    }
    report(state, "clave desconocida «" + key + "» en [native]", node.span);
  }
  return {
    include_dirs: paths.include_dirs,
    lib_dirs: paths.lib_dirs,
    static_libs: paths.static_libs,
    shared_libs: paths.shared_libs,
    links: paths.links,
    c_sources: paths.c_sources,
    objc_sources: paths.objc_sources,
    defines: paths.defines,
    cflags: paths.cflags,
    frameworks: paths.frameworks,
    link_args: paths.link_args,
    ...(linkage === undefined ? {} : { linkage }),
    span: table.span,
    platforms,
    architectures,
  };
}

function parse_native(state: ManifestState, root: TomlTable, kind: PackageKind): NativeInfo {
  const node = root.entries.get("native");
  if (node === undefined) return empty_native(root.span);
  if (kind !== "cpp" && kind !== "hybrid") {
    report(
      state,
      "«[native]» solo se admite en paquetes «cpp» o «hybrid»",
      node.span,
      "un paquete «" + kind + "» no puede declarar artefactos nativos",
    );
    return empty_native(node.span);
  }
  if (!is_table(node)) {
    report(state, "«native» debe ser una tabla", node.span);
    return empty_native(node.span);
  }
  return parse_native_layer(state, node, true, false);
}

function parse_android(state: ManifestState, root: TomlTable): AndroidInfo | undefined {
  const node = root.entries.get("android");
  if (node === undefined) return undefined;
  if (!is_table(node)) {
    report(state, "«android» debe ser una tabla", node.span);
    return undefined;
  }
  check_unknown(state, node, ANDROID_KEYS, "la tabla [android]");
  const package_value = read_string(state, node, "package", false, "[android]");
  const application_id = read_string(state, node, "application_id", false, "[android]");
  const label = read_string(state, node, "label", false, "[android]");
  const assets = read_string(state, node, "assets", false, "[android]");
  const orientation = read_string(state, node, "orientation", false, "[android]");
  const pkg = (package_value?.value ?? "executable").trim().toLowerCase();
  if (!ANDROID_PACKAGES.has(pkg as AndroidPackage)) {
    report(state, "«package» inválido en [android]: «" + pkg + "»", package_value?.span ?? node.span, "usa «executable» o «apk»");
  }
  const ori = (orientation?.value ?? "unspecified").trim().toLowerCase();
  if (!ANDROID_ORIENTATIONS.has(ori as AndroidOrientation)) {
    report(state, "«orientation» inválido en [android]: «" + ori + "»", orientation?.span ?? node.span, "usa landscape, portrait, sensor o unspecified");
  }
  const id = (application_id?.value ?? "org.pengu.app").trim();
  if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(id)) {
    report(state, "application_id inválido «" + id + "»", application_id?.span ?? node.span, "usa un identificador de paquete Android, por ejemplo org.example.juego");
  }
  return {
    package: ANDROID_PACKAGES.has(pkg as AndroidPackage) ? (pkg as AndroidPackage) : "executable",
    application_id: id,
    label: (label?.value ?? "PenguScript").trim() || "PenguScript",
    assets: (assets?.value ?? "").trim(),
    orientation: ANDROID_ORIENTATIONS.has(ori as AndroidOrientation) ? (ori as AndroidOrientation) : "unspecified",
    span: node.span,
  };
}

function parse_registry(state: ManifestState, root: TomlTable): RegistryInfo | undefined {
  const node = root.entries.get("registry");
  if (node === undefined) return undefined;
  if (!is_table(node)) {
    report(state, "«registry» debe ser una tabla", node.span);
    return undefined;
  }
  check_unknown(state, node, REGISTRY_KEYS, "la tabla [registry]");
  const url = read_string(state, node, "url", true, "[registry]");
  if (url === undefined) return undefined;
  if (url.value.trim() === "") {
    report(state, "«registry.url» no puede estar vacío", url.span, "usa una ruta local o una URL «file://»");
    return undefined;
  }
  return { url: url.value, span: url.span };
}

function parse_binding_generated(state: ManifestState, table: TomlTable): readonly GeneratedBindingFile[] {
  const generated: GeneratedBindingFile[] = [];
  if (table.entries.size === 0) {
    report(
      state,
      "«[binding.generated]» no declara ningún archivo",
      table.span,
      "un binding debe fijar al menos un .d.pengu generado y su checksum",
    );
    return generated;
  }
  for (const [path, node] of table.entries) {
    if (!safe_relative(path) || !path.endsWith(".d.pengu")) {
      report(
        state,
        "ruta generada no válida «" + path + "»",
        node.span,
        "usa una ruta relativa dentro del paquete y terminada en «.d.pengu»",
      );
      continue;
    }
    if (is_table(node) || node.kind !== "string") {
      report(state, "el checksum de «" + path + "» debe ser una cadena", node.span);
      continue;
    }
    if (!SHA256_CHECKSUM.test(node.value)) {
      report(
        state,
        "checksum no válido para «" + path + "»",
        node.span,
        "usa «sha256:» seguido de 64 dígitos hexadecimales en minúscula",
      );
      continue;
    }
    generated.push({ path, checksum: node.value, span: node.span });
  }
  return generated;
}

function parse_binding_upstream(
  state: ManifestState,
  id: string,
  table: TomlTable,
): UpstreamInfo | undefined {
  const context = "[binding.upstreams." + id + "]";
  if (!UPSTREAM_ID.test(id)) {
    report(
      state,
      "id de upstream no válido «" + id + "»",
      table.span,
      "usa minúsculas, números, «-» o «_», y empieza por letra o número",
    );
  }
  check_unknown(state, table, UPSTREAM_KEYS, "la tabla " + context);
  const upstream = read_string(state, table, "upstream", true, context);
  const version = read_string(state, table, "version", true, context);
  const source = read_string(state, table, "source", true, context);
  const checksum = read_string(state, table, "checksum", true, context);
  const license = read_string(state, table, "license", true, context);
  const vendored = read_string(state, table, "vendored", false, context);

  for (const [label, field] of [
    ["upstream", upstream],
    ["version", version],
    ["source", source],
    ["license", license],
  ] as const) {
    if (field !== undefined && field.value.trim() === "") {
      report(state, "«" + label + "» no puede estar vacío", field.span, "upstream «" + id + "»");
    }
  }
  if (checksum !== undefined && !SHA256_CHECKSUM.test(checksum.value)) {
    report(
      state,
      "«checksum» no es un SHA-256 válido",
      checksum.span,
      "upstream «" + id + "»: usa «sha256:» seguido de 64 dígitos hexadecimales en minúscula",
    );
  }
  if (license !== undefined && license.value.trim() !== "" && !ALLOWED_LICENSES.has(license.value)) {
    report(
      state,
      "licencia no permitida «" + license.value + "»",
      license.span,
      "las licencias admitidas son: " + [...ALLOWED_LICENSES].join(", "),
      "Zstandard se declara solo como «BSD-3-Clause», nunca como GPL-2.0",
    );
  }
  if (vendored !== undefined) {
    if (vendored.value.trim() === "" || !safe_relative(vendored.value)) {
      report(
        state,
        "«vendored» debe ser un directorio relativo dentro del paquete",
        vendored.span,
        "upstream «" + id + "»: no uses rutas absolutas, «..» ni un directorio vacío",
      );
    }
  }
  if (
    upstream === undefined ||
    version === undefined ||
    source === undefined ||
    checksum === undefined ||
    license === undefined
  ) {
    return undefined;
  }
  return {
    id,
    upstream: upstream.value,
    version: version.value,
    source: source.value,
    checksum: checksum.value,
    license: license.value,
    vendored: vendored?.value ?? "",
    span: table.span,
  };
}

function parse_binding_upstreams(
  state: ManifestState,
  table: TomlTable,
): readonly UpstreamInfo[] {
  const upstreams: UpstreamInfo[] = [];
  for (const [id, node] of table.entries) {
    if (!is_table(node)) {
      report(
        state,
        "«binding.upstreams." + id + "» debe ser una tabla",
        node.span,
        "declara el upstream con [binding.upstreams." + id + "]",
      );
      continue;
    }
    const upstream = parse_binding_upstream(state, id, node);
    if (upstream !== undefined) upstreams.push(upstream);
  }
  return upstreams;
}

function parse_binding(state: ManifestState, root: TomlTable, kind: PackageKind): BindingInfo | undefined {
  const node = root.entries.get("binding");
  if (node === undefined) return undefined;
  if (kind === "pengu") {
    report(
      state,
      "«[binding]» no se admite en un paquete «pengu»",
      node.span,
      "un binding conserva el upstream y usa «kind = \"cpp\"», «\"js\"» o «\"hybrid\"»",
    );
    return undefined;
  }
  if (!is_table(node)) {
    report(state, "«binding» debe ser una tabla", node.span);
    return undefined;
  }
  check_unknown(state, node, BINDING_KEYS, "la tabla [binding]");

  const upstreams_node = node.entries.get("upstreams");
  const simple_fields = [...BINDING_UPSTREAM_KEYS].some((key) => node.entries.has(key));
  const generated_table = read_table(state, node, "generated", true, "[binding]");
  const generated = generated_table === undefined ? [] : parse_binding_generated(state, generated_table);

  if (upstreams_node !== undefined) {
    if (simple_fields) {
      report(
        state,
        "no se pueden mezclar «[binding]» simple y «[binding.upstreams.*]»",
        upstreams_node.span,
        "usa la forma simple con upstream/version/source/checksum o la forma agregada con una subtabla por upstream",
      );
      return undefined;
    }
    if (!is_table(upstreams_node)) {
      report(state, "«binding.upstreams» debe ser una tabla", upstreams_node.span);
      return undefined;
    }
    if (upstreams_node.entries.size === 0) {
      report(
        state,
        "«[binding.upstreams]» no declara ningún upstream",
        upstreams_node.span,
        "un binding agregado necesita al menos una tabla [binding.upstreams.<id>]",
      );
      return undefined;
    }
    const upstreams = parse_binding_upstreams(state, upstreams_node);
    return {
      upstream: "",
      version: "",
      source: "",
      checksum: "",
      vendored: "",
      generated,
      upstreams,
      span: node.span,
    };
  }

  const upstream = read_string(state, node, "upstream", true, "[binding]");
  const version = read_string(state, node, "version", true, "[binding]");
  const source = read_string(state, node, "source", true, "[binding]");
  const checksum = read_string(state, node, "checksum", true, "[binding]");
  const vendored = read_string(state, node, "vendored", false, "[binding]");

  for (const [label, field] of [
    ["upstream", upstream],
    ["version", version],
    ["source", source],
  ] as const) {
    if (field !== undefined && field.value.trim() === "") {
      report(state, "«" + label + "» no puede estar vacío", field.span);
    }
  }
  if (checksum !== undefined && !SHA256_CHECKSUM.test(checksum.value)) {
    report(
      state,
      "«checksum» no es un SHA-256 válido",
      checksum.span,
      "usa «sha256:» seguido de 64 dígitos hexadecimales en minúscula",
    );
  }
  if (vendored !== undefined) {
    if (vendored.value.trim() === "" || !safe_relative(vendored.value)) {
      report(
        state,
        "«vendored» debe ser un directorio relativo dentro del paquete",
        vendored.span,
        "no uses rutas absolutas, «..» ni un directorio vacío",
      );
    }
  }
  if (upstream === undefined || version === undefined || source === undefined || checksum === undefined) {
    return undefined;
  }
  const info: UpstreamInfo = {
    id: "",
    upstream: upstream.value,
    version: version.value,
    source: source.value,
    checksum: checksum.value,
    license: "",
    vendored: vendored?.value ?? "",
    span: node.span,
  };
  return {
    upstream: upstream.value,
    version: version.value,
    source: source.value,
    checksum: checksum.value,
    vendored: vendored?.value ?? "",
    generated,
    upstreams: [info],
    span: node.span,
  };
}

function parse_dependency_table(
  state: ManifestState,
  alias: string,
  table: TomlTable,
): DependencyInfo | undefined {
  if (!is_package_name(alias)) {
    report(state, "alias de dependencia no válido «" + alias + "»", table.span, "usa minúsculas, números, «-» o «_»");
    return undefined;
  }
  check_unknown(state, table, DEPENDENCY_KEYS, "la dependencia «" + alias + "»");
  const git = read_string(state, table, "git", false, "[" + alias + "]");
  const ref = read_string(state, table, "ref", false, "[" + alias + "]");
  const version = read_string(state, table, "version", false, "[" + alias + "]");
  const subpath = read_string(state, table, "subpath", false, "[" + alias + "]");
  if (ref !== undefined && git === undefined) {
    report(state, "«ref» exige «git» en la dependencia «" + alias + "»", ref.span, "el registro resuelve por rango «version»");
    return undefined;
  }
  if (git === undefined && version === undefined) {
    report(
      state,
      "la dependencia «" + alias + "» necesita «git» o «version»",
      table.span,
      "usa «git» para un repositorio o «version» para resolverla desde [registry]",
    );
    return undefined;
  }
  if (ref !== undefined && version !== undefined) {
    report(
      state,
      "«ref» y «version» son exclusivas en la dependencia «" + alias + "»",
      version.span,
      "usa «ref» para un commit, rama o tag exacto, o «version» para un rango semver",
    );
  }
  if (version !== undefined) {
    const parsed_range = parse_requirement(version.value);
    if (!parsed_range.ok) {
      report(state, parsed_range.message, version.span, ...parsed_range.notes);
    }
  }
  if (subpath !== undefined && !safe_subpath(subpath.value)) {
    report(
      state,
      "«subpath» debe ser una ruta relativa dentro del repositorio",
      subpath.span,
      "no uses rutas absolutas ni «..»",
    );
    return undefined;
  }
  return {
    git: git?.value ?? "",
    ref: ref?.value ?? "",
    version: version?.value ?? "",
    subpath: subpath?.value ?? ".",
    span: table.span,
  };
}

function parse_dependencies(
  state: ManifestState,
  root: TomlTable,
  key: "dependencies" | "dev-dependencies",
): Map<string, DependencyInfo> {
  const result = new Map<string, DependencyInfo>();
  const table = read_table(state, root, key, false, "la raíz");
  if (table === undefined) return result;
  for (const [alias, node] of table.entries) {
    if (!is_table(node)) {
      report(state, "«" + key + "." + alias + "» debe ser una tabla", node.span, "usa [dependencies.<alias>]");
      continue;
    }
    const dependency = parse_dependency_table(state, alias, node);
    if (dependency !== undefined) result.set(alias, dependency);
  }
  return result;
}

function validate_combinations(
  state: ManifestState,
  root: TomlTable,
  pkg: PackageInfo,
  targets: ReadonlyMap<ManifestTarget, TargetInfo>,
  dependencies: ReadonlyMap<string, DependencyInfo>,
  dev_dependencies: ReadonlyMap<string, DependencyInfo>,
): void {
  if (pkg.type === "bin" && pkg.kind === "hybrid") {
    report(state, "un bin no puede ser «hybrid»", root.span, "«hybrid» describe una librería con capas por target");
  }
  if (pkg.kind === "hybrid" && pkg.type !== "lib") {
    report(state, "«hybrid» exige «type = \"lib\"»", root.span);
  }
  if (pkg.kind === "hybrid" && (!targets.has("cpp") || !targets.has("js"))) {
    report(
      state,
      "un paquete «hybrid» necesita [targets.cpp].entry y [targets.js].entry",
      root.span,
      "las dos capas son obligatorias para no mezclar símbolos entre backends",
    );
  }
  if (pkg.type === "lib" && pkg.kind === "pengu" && targets.size > 0) {
    report(state, "un paquete «pengu» es portable y no declara [targets.*]", root.span);
  }
  if (pkg.kind === "cpp" && targets.has("js")) {
    report(state, "un paquete «cpp» no declara [targets.js]", root.span, "usa «kind = \"hybrid\"» si necesitas las dos capas");
  }
  if (pkg.kind === "js" && targets.has("cpp")) {
    report(state, "un paquete «js» no declara [targets.cpp]", root.span, "usa «kind = \"hybrid\"» si necesitas las dos capas");
  }
  for (const alias of dependencies.keys()) {
    if (alias === pkg.name) {
      report(state, "el paquete no puede depender de sí mismo", dependencies.get(alias)?.span ?? root.span);
    }
  }
  for (const [alias, dependency] of dev_dependencies) {
    if (dependencies.has(alias)) {
      report(state, "la dependencia «" + alias + "» está en [dependencies] y [dev-dependencies]", dependency.span);
    }
    if (alias === pkg.name) {
      report(state, "el paquete no puede depender de sí mismo", dependency.span);
    }
  }
}

export function parse_manifest(file: string, text: string): ManifestParse {
  const parsed = parse_toml(file, text);
  if (!parsed.ok) return { ok: false, source: parsed.source, diagnostics: parsed.diagnostics };

  const state: ManifestState = { source: parsed.document.source, diagnostics: [] };
  const root = parsed.document.root;
  check_unknown(state, root, TOP_LEVEL, "la raíz");

  const package_table = read_table(state, root, "package", true, "la raíz");
  if (package_table === undefined) {
    return { ok: false, source: state.source, diagnostics: state.diagnostics };
  }
  const pkg = parse_package(state, package_table);
  if (pkg === undefined) {
    return { ok: false, source: state.source, diagnostics: state.diagnostics };
  }

  const targets_table = read_table(state, root, "targets", false, "la raíz");
  const targets =
    targets_table === undefined ? new Map<ManifestTarget, TargetInfo>() : parse_targets(state, targets_table);
  const native = parse_native(state, root, pkg.kind);
  const android = parse_android(state, root);
  const arca = parse_arca(state, root);
  const registry = parse_registry(state, root);
  const binding = parse_binding(state, root, pkg.kind);
  const dependencies = parse_dependencies(state, root, "dependencies");
  const dev_dependencies = parse_dependencies(state, root, "dev-dependencies");
  validate_combinations(state, root, pkg, targets, dependencies, dev_dependencies);

  if (state.diagnostics.length > 0) {
    return { ok: false, source: state.source, diagnostics: state.diagnostics };
  }

  return {
    ok: true,
    source: state.source,
    manifest: {
      file,
      package: pkg,
      targets,
      native,
      android,
      arca,
      registry,
      binding,
      dependencies,
      dev_dependencies,
    },
  };
}
