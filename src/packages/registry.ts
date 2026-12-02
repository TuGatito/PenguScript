// Registro estático de paquetes: índice JSON local, determinista y sin
// scripts. Cada entrada fija un commit, un subpath y el checksum del árbol.
//
// El registro no se consulta por red: `pengu` lee `index.json` de un
// directorio local. Publicar y marcar una versión como yanked reescriben ese
// archivo de forma atómica; instalar solo lo lee.

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CODES } from "../diagnostics/codes.ts";
import { is_package_name } from "../project/manifest.ts";
import { parse_git_spec, normalize_subpath } from "./spec.ts";
import type { SemVer, VersionRequirement } from "../util/semver.ts";
import {
  compare_versions,
  format_version,
  matches,
  parse_version,
} from "../util/semver.ts";

export interface RegistryEntry {
  readonly name: string;
  readonly version: string;
  readonly source: string;
  readonly commit: string;
  /** Tag que apuntaba al commit al publicar; vacío si no había uno exacto. */
  readonly tag: string;
  readonly subpath: string;
  readonly checksum: string;
  readonly yanked: boolean;
}

export interface RegistryIndex {
  readonly schema: 1;
  readonly entries: readonly RegistryEntry[];
}

export interface RegistryFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  readonly notes: readonly string[];
}

export type RegistryLoad =
  | { readonly ok: true; readonly index: RegistryIndex }
  | RegistryFailure;

export type RegistryLocation =
  | { readonly ok: true; readonly directory: string; readonly identifier: string }
  | RegistryFailure;

export type RegistryWrite =
  | { readonly ok: true; readonly changed: boolean }
  | RegistryFailure;

export type RegistrySelection =
  | { readonly ok: true; readonly entry: RegistryEntry }
  | RegistryFailure;

const HEX40 = /^[0-9a-f]{40}$/;
const CHECKSUM = /^sha256:[0-9a-f]{64}$/;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const TAG = /^[A-Za-z0-9._/-]+$/;
const ENTRY_KEYS = new Set(["name", "version", "source", "commit", "tag", "subpath", "checksum", "yanked"]);
const ROOT_KEYS = new Set(["schema", "packages"]);

export function registry_index_path(directory: string): string {
  return join(directory, "index.json");
}

function failure(code: string, message: string, ...notes: string[]): RegistryFailure {
  return { ok: false, code, message, notes };
}

function empty_index(): RegistryIndex {
  return { schema: 1, entries: [] };
}

function as_object(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function read_entry(value: unknown, position: number): RegistryEntry | RegistryFailure {
  const object = as_object(value);
  if (object === undefined) {
    return failure(CODES.registry_invalid, "la entrada " + position + " del índice no es un objeto");
  }
  for (const key of Object.keys(object)) {
    if (!ENTRY_KEYS.has(key)) {
      return failure(
        CODES.registry_invalid,
        "clave desconocida «" + key + "» en la entrada " + position + " del índice",
        "las claves válidas son: " + [...ENTRY_KEYS].join(", "),
      );
    }
  }

  const name = object.name;
  if (typeof name !== "string" || !is_package_name(name)) {
    return failure(CODES.registry_invalid, "nombre de paquete no válido en la entrada " + position);
  }
  const version = object.version;
  if (typeof version !== "string") {
    return failure(CODES.registry_invalid, "falta «version» en la entrada " + position);
  }
  const parsed_version = parse_version(version);
  if (parsed_version === undefined || format_version(parsed_version) !== version) {
    return failure(
      CODES.registry_invalid,
      "versión no válida en «" + name + "»: " + version,
      "el registro solo admite versiones estables en formato «1.2.3»",
    );
  }
  const source_text = object.source;
  if (typeof source_text !== "string") {
    return failure(CODES.registry_invalid, "falta «source» en «" + name + "» " + version);
  }
  const parsed_source = parse_git_spec(source_text);
  if (!parsed_source.ok || parsed_source.spec.ref !== "") {
    return failure(
      CODES.registry_invalid,
      "«source» no es una fuente Git válida en «" + name + "» " + version,
      parsed_source.ok ? "la fuente no puede llevar una ref; usa el campo «tag»" : parsed_source.message,
    );
  }
  const commit = object.commit;
  if (typeof commit !== "string" || !HEX40.test(commit)) {
    return failure(CODES.registry_invalid, "commit inválido en «" + name + "» " + version);
  }
  const tag = object.tag ?? "";
  if (typeof tag !== "string" || (tag !== "" && !TAG.test(tag))) {
    return failure(CODES.registry_invalid, "tag inválido en «" + name + "» " + version);
  }
  const subpath_text = object.subpath ?? ".";
  if (typeof subpath_text !== "string") {
    return failure(CODES.registry_invalid, "subpath inválido en «" + name + "» " + version);
  }
  const subpath = normalize_subpath(subpath_text);
  if (subpath === undefined || subpath !== subpath_text) {
    return failure(CODES.registry_invalid, "subpath inválido en «" + name + "» " + version);
  }
  const checksum = object.checksum;
  if (typeof checksum !== "string" || !CHECKSUM.test(checksum)) {
    return failure(CODES.registry_invalid, "checksum inválido en «" + name + "» " + version);
  }
  const yanked = object.yanked;
  if (typeof yanked !== "boolean") {
    return failure(CODES.registry_invalid, "«yanked» debe ser booleano en «" + name + "» " + version);
  }

  return {
    name,
    version,
    source: parsed_source.spec.source,
    commit,
    tag,
    subpath,
    checksum,
    yanked,
  };
}

function entry_key(entry: RegistryEntry): string {
  return entry.name + "@" + entry.version;
}

function compare_entries(left: RegistryEntry, right: RegistryEntry): number {
  if (left.name !== right.name) return left.name < right.name ? -1 : 1;
  const left_version = parse_version(left.version);
  const right_version = parse_version(right.version);
  if (left_version !== undefined && right_version !== undefined) {
    const order = compare_versions(left_version, right_version);
    if (order !== 0) return order;
  } else if (left.version !== right.version) {
    return left.version < right.version ? -1 : 1;
  }
  if (left.commit !== right.commit) return left.commit < right.commit ? -1 : 1;
  return left.subpath < right.subpath ? -1 : left.subpath > right.subpath ? 1 : 0;
}

export function sort_registry_entries(entries: readonly RegistryEntry[]): RegistryEntry[] {
  return [...entries].sort(compare_entries);
}

function parse_index(text: string): RegistryLoad {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return failure(CODES.registry_invalid, "el índice del registro no es JSON válido");
  }
  const root = as_object(raw);
  if (root === undefined) {
    return failure(CODES.registry_invalid, "la raíz del índice debe ser un objeto");
  }
  for (const key of Object.keys(root)) {
    if (!ROOT_KEYS.has(key)) {
      return failure(CODES.registry_invalid, "clave desconocida «" + key + "» en el índice");
    }
  }
  if (root.schema !== 1) {
    return failure(CODES.registry_invalid, "solo se admite schema = 1 en el índice");
  }
  if (!Array.isArray(root.packages)) {
    return failure(CODES.registry_invalid, "«packages» debe ser un array");
  }

  const entries: RegistryEntry[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < root.packages.length; index += 1) {
    const entry = read_entry(root.packages[index], index);
    if ("ok" in entry) return entry;
    const key = entry_key(entry);
    if (seen.has(key)) {
      return failure(
        CODES.registry_invalid,
        "versión duplicada en el registro: «" + key + "»",
        "deja una sola entrada por nombre y versión",
      );
    }
    seen.add(key);
    entries.push(entry);
  }
  return { ok: true, index: { schema: 1, entries: sort_registry_entries(entries) } };
}

export function load_registry(directory: string, allow_missing = false): RegistryLoad {
  const path = registry_index_path(directory);
  if (!existsSync(path)) {
    if (allow_missing) return { ok: true, index: empty_index() };
    return failure(
      CODES.registry_missing,
      "no existe el índice del registro en «" + directory + "»",
      "publica un paquete con «pengu publish --registry <ruta>» o revisa [registry].url",
    );
  }
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    return failure(CODES.registry_invalid, "no se pudo leer el índice del registro: " + String(error));
  }
  return parse_index(text);
}

export function format_registry_index(index: RegistryIndex): string {
  const packages = sort_registry_entries(index.entries).map((entry) => {
    const object: Record<string, string | boolean> = {
      name: entry.name,
      version: entry.version,
      source: entry.source,
      commit: entry.commit,
    };
    if (entry.tag !== "") object.tag = entry.tag;
    object.subpath = entry.subpath;
    object.checksum = entry.checksum;
    object.yanked = entry.yanked;
    return object;
  });
  return JSON.stringify({ schema: 1, packages }, null, 2) + "\n";
}

export function write_registry_index(directory: string, index: RegistryIndex): RegistryWrite {
  const path = registry_index_path(directory);
  const text = format_registry_index(index);
  try {
    mkdirSync(directory, { recursive: true });
    if (existsSync(path)) {
      try {
        if (readFileSync(path, "utf8") === text) return { ok: true, changed: false };
      } catch {
        // Si no se puede leer, se reescribe de forma atómica.
      }
    }
    const temporary = join(directory, ".index.json.tmp");
    writeFileSync(temporary, text, "utf8");
    renameSync(temporary, path);
    return { ok: true, changed: true };
  } catch (error) {
    try {
      unlinkSync(join(directory, ".index.json.tmp"));
    } catch {
      // El temporal ya no existe.
    }
    return failure(CODES.registry_invalid, "no se pudo escribir el índice del registro: " + String(error));
  }
}

export function registry_location(value: string, base: string): RegistryLocation {
  const raw = value.trim();
  if (raw === "") {
    return failure(CODES.registry_missing, "el registro está vacío", "usa una ruta local o una URL «file://»");
  }
  let directory: string;
  if (raw.startsWith("file://")) {
    try {
      directory = fileURLToPath(raw);
    } catch {
      return failure(CODES.registry_invalid, "URL de registro no válida: «" + raw + "»");
    }
  } else if (SCHEME.test(raw) || raw.startsWith("git@")) {
    return failure(
      CODES.registry_invalid,
      "solo se admite un registro local: «" + raw + "»",
      "usa una ruta o una URL «file://»; los registros remotos y su autenticación no están implementados",
    );
  } else {
    directory = isAbsolute(raw) ? raw : resolve(base, raw);
  }
  const absolute = resolve(directory);
  return { ok: true, directory: absolute, identifier: pathToFileURL(absolute).href };
}

function describe_versions(entries: readonly RegistryEntry[]): string {
  const versions = sort_registry_entries(entries)
    .slice()
    .reverse()
    .map((entry) => entry.version + (entry.yanked ? " (yanked)" : ""));
  if (versions.length === 0) return "";
  return versions.slice(0, 8).join(", ") + (versions.length > 8 ? ", …" : "");
}

export function select_registry_entry(
  index: RegistryIndex,
  name: string,
  requirement: VersionRequirement,
  raw: string,
): RegistrySelection {
  const named = index.entries.filter((entry) => entry.name === name);
  if (named.length === 0) {
    return failure(
      CODES.registry_package,
      "el paquete «" + name + "» no existe en el registro",
      "revisa el alias de la dependencia y el índice de [registry]",
    );
  }
  const matching = named.filter((entry) => {
    const version = parse_version(entry.version);
    return version !== undefined && matches(requirement, version);
  });
  const usable = matching.filter((entry) => !entry.yanked);
  if (usable.length === 0) {
    if (matching.length === 0) {
      return failure(
        CODES.registry_package,
        "ninguna versión de «" + name + "» cumple el rango «" + raw + "»",
        "versiones publicadas: " + describe_versions(named),
      );
    }
    return failure(
      CODES.registry_package,
      "todas las versiones de «" + name + "» que cumplen «" + raw + "» están yanked",
      "versiones: " + describe_versions(matching),
      "publica una versión nueva o ajusta el rango",
    );
  }
  let highest = usable[0]!;
  let highest_version: SemVer = parse_version(highest.version)!;
  for (const entry of usable.slice(1)) {
    const version = parse_version(entry.version)!;
    const order = compare_versions(version, highest_version);
    if (order > 0 || (order === 0 && entry.commit < highest.commit)) {
      highest = entry;
      highest_version = version;
    }
  }
  return { ok: true, entry: highest };
}

export function find_registry_entry(
  index: RegistryIndex,
  name: string,
  version: string,
): RegistryEntry | undefined {
  return index.entries.find((entry) => entry.name === name && entry.version === version);
}
