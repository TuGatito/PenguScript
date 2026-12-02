// Comando `pengu doc`: genera una referencia Markdown determinista de la API
// pública de un proyecto o directorio PenguScript.
//
// La fuente es el AST del parser real, no expresiones regulares. El parser
// descarta los comentarios `--`; la única descripción disponible es el bloque
// de comentarios al inicio de cada archivo, que se usa como resumen del módulo
// (la misma convención que `scripts/gen_stdlib_docs.ts`).
//
// La salida va a stdout por defecto. `--out` escribe un archivo y nunca
// sobrescribe uno existente salvo con `--force`. No se imprimen timestamps ni
// rutas absolutas: los módulos se identifican por su ruta relativa al
// directorio documentado.

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import type { ParsedArgs } from "./args.ts";
import { parse } from "../frontend/parser.ts";
import type { Program } from "../frontend/ast.ts";
import type {
  ConstDecl,
  DeclNode,
  EchoDecl,
  EnchantingDecl,
  FunctionDecl,
  IntrinsicDecl,
  MethodDecl,
  OmenDecl,
  RealmDecl,
  RuneDecl,
  SealDecl,
} from "../frontend/ast_decl.ts";
import { make_source } from "../util/span.ts";
import type { Source } from "../util/span.ts";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { render_diagnostics } from "../diagnostics/render.ts";
import type { PackageInfo } from "../project/manifest.ts";
import { parse_manifest } from "../project/manifest.ts";
import { find_project_root } from "../project/paths.ts";
import { params_text, sigils_text, type_text } from "../docs/signatures.ts";

export interface DocCommandResult {
  readonly exit_code: number;
  readonly output: string;
}

export interface ApiModuleDoc {
  readonly path: string;
  readonly summary: string;
  readonly program: Program;
}

const IGNORED_DIRECTORIES = new Set([".git", ".pengu-cache", "node_modules", "dist"]);
const TEST_SUFFIX = ".test.pengu";
const SOURCE_SUFFIX = ".pengu";

function compare_paths(left: string, right: string): number {
  // Comparación por unidades UTF-16: no depende del locale del sistema.
  return left < right ? -1 : left > right ? 1 : 0;
}

function display_path(root: string, file: string): string {
  return relative(root, file).split(sep).join("/");
}

function relative_label(cwd: string, path: string): string {
  const shown = display_path(cwd, path);
  return shown === "" ? "." : shown;
}

function collect_sources(directory: string, found: string[]): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    // No se siguen enlaces simbólicos: evita ciclos y mantiene el recorrido
    // determinista.
    if (entry.isSymbolicLink()) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (IGNORED_DIRECTORIES.has(entry.name)) continue;
      collect_sources(path, found);
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith(SOURCE_SUFFIX)) continue;
    // Las pruebas son programas completos, no API de la librería.
    if (entry.name.endsWith(TEST_SUFFIX)) continue;
    found.push(path);
  }
}

// Bloque de comentarios `--` al inicio del archivo. Un archivo sin ese bloque
// no tiene resumen; no se inventan descripciones por símbolo.
function summarize(source: string): string {
  const lines = source.split("\n");
  const collected: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "") {
      if (collected.length > 0) break;
      continue;
    }
    if (!trimmed.startsWith("--")) break;
    collected.push(trimmed.slice(2).trim());
  }
  return collected.filter((line) => line !== "").join(" ").trim();
}

function function_text(decl: FunctionDecl): string {
  const modifiers = [
    decl.is_unsafe ? "unsafe" : "",
    decl.is_async ? "async" : "",
  ].filter((item) => item !== "").join(" ");
  const prefix = modifiers === "" ? "" : `${modifiers} `;
  const name = decl.operator === undefined ? decl.name : `operator ${decl.operator}`;
  return `${prefix}${name}${sigils_text(decl.sigils)}(${params_text(decl.params)}) -> ${type_text(decl.result)}`;
}

function method_text(method: MethodDecl): string {
  const modifiers = [
    method.is_unsafe ? "unsafe" : "",
    method.is_async ? "async" : "",
  ].filter((item) => item !== "").join(" ");
  const prefix = modifiers === "" ? "" : `${modifiers} `;
  const mutable = method.mutable ? "mut " : "";
  const name = method.operator === undefined ? method.name : `operator ${method.operator}`;
  return `${prefix}${mutable}${name}${sigils_text(method.sigils)}(${params_text(method.params)}) -> ${type_text(method.result)}`;
}

function const_text(decl: ConstDecl): string {
  const type = decl.declared_type === undefined ? "" : `: ${type_text(decl.declared_type)}`;
  if (decl.is_define) return `define ${decl.name}${type}`;
  if (decl.is_static) return `static ${decl.mutable ? "mut " : ""}${decl.name}${type}`;
  return `const ${decl.name}${type}`;
}

function rune_text(decl: RuneDecl): string {
  const parent = decl.parent === undefined ? "" : ` heir ${decl.parent}`;
  const fields =
    decl.fields.length === 0
      ? "ninguno"
      : decl.fields
          .map((field) => {
            const bits = field.bits === undefined ? "" : `bits ${field.bits} `;
            return `\`${bits}${field.name}: ${type_text(field.type)}\``;
          })
          .join(", ");
  const constructor =
    decl.constructor === undefined
      ? ""
      : `; constructor \`${decl.name}(${params_text(decl.constructor.params)})\``;
  const destructor = decl.destructor === undefined ? "" : "; destructor propio";
  return `\`rune ${decl.name}${sigils_text(decl.sigils)}${parent}\` — campos: ${fields}${constructor}${destructor}`;
}

function omen_text(decl: OmenDecl): string {
  const flags = decl.is_flags ? "flags " : "";
  const underlying = decl.underlying === undefined ? "" : `: ${type_text(decl.underlying)}`;
  const variants =
    decl.variants.length === 0
      ? "sin variantes"
      : decl.variants
          .map((variant) =>
            variant.payload.length === 0
              ? variant.name
              : `${variant.name}(${variant.payload.map(type_text).join(", ")})`,
          )
          .join("; ");
  return `\`${flags}omen ${decl.name}${sigils_text(decl.sigils)}${underlying}\` — ${variants}`;
}

function echo_text(decl: EchoDecl): string {
  return `\`echo ${decl.name}${sigils_text(decl.sigils)} = ${type_text(decl.target)}\``;
}

function seal_text(decl: SealDecl): string {
  return `\`seal ${decl.name}${sigils_text(decl.sigils)} = ${type_text(decl.target)}\``;
}

function enchanting_text(decl: EnchantingDecl): string {
  const methods = decl.methods.map((method) => `\`${method_text(method)}\``).join(", ");
  return `\`enchanting ${type_text(decl.target_type)}\` — ${methods === "" ? "sin métodos" : methods}`;
}

function intrinsic_text(decl: IntrinsicDecl): string {
  return decl.declares
    .map((item) => `\`declare ${item.name}(${params_text(item.params)}) -> ${type_text(item.result)}\``)
    .join("; ");
}

interface SymbolGroups {
  readonly consts: readonly string[];
  readonly functions: readonly string[];
  readonly runes: readonly string[];
  readonly omens: readonly string[];
  readonly echoes: readonly string[];
  readonly seals: readonly string[];
  readonly enchantings: readonly string[];
  readonly intrinsics: readonly string[];
}

function collect_symbols(decls: readonly DeclNode[]): SymbolGroups {
  const consts: string[] = [];
  const functions: string[] = [];
  const runes: string[] = [];
  const omens: string[] = [];
  const echoes: string[] = [];
  const seals: string[] = [];
  const enchantings: string[] = [];
  const intrinsics: string[] = [];

  for (const decl of decls) {
    switch (decl.kind) {
      case "const_decl":
        consts.push(const_text(decl));
        break;
      case "function_decl":
        functions.push(function_text(decl));
        break;
      case "rune_decl":
        runes.push(rune_text(decl));
        break;
      case "omen_decl":
        omens.push(omen_text(decl));
        break;
      case "echo_decl":
        echoes.push(echo_text(decl));
        break;
      case "seal_decl":
        seals.push(seal_text(decl));
        break;
      case "enchanting_decl":
        enchantings.push(enchanting_text(decl));
        break;
      case "intrinsic_decl": {
        const text = intrinsic_text(decl);
        if (text !== "") intrinsics.push(text);
        break;
      }
      default:
        break;
    }
  }

  return { consts, functions, runes, omens, echoes, seals, enchantings, intrinsics };
}

function push_section(lines: string[], title: string, items: readonly string[]): void {
  if (items.length === 0) return;
  lines.push(`### ${title}`, "");
  for (const item of items) lines.push(`- ${item}`);
  lines.push("");
}

function render_module(module: ApiModuleDoc): string[] {
  const lines: string[] = [`## \`${module.path}\``, ""];
  if (module.summary !== "") lines.push(module.summary, "");

  const realm = module.program.decls.find((decl): decl is RealmDecl => decl.kind === "realm_decl");
  if (realm !== undefined) lines.push(`Realm: \`${realm.name}\`.`, "");

  const symbols = collect_symbols(module.program.decls);
  push_section(lines, "Constantes y estado", symbols.consts);
  push_section(lines, "Funciones", symbols.functions);
  push_section(lines, "Runes", symbols.runes);
  push_section(lines, "Omens", symbols.omens);
  push_section(lines, "Echoes", symbols.echoes);
  push_section(lines, "Seals", symbols.seals);
  push_section(lines, "Métodos (enchantings)", symbols.enchantings);
  push_section(lines, "Intrínsecos (`declare`)", symbols.intrinsics);

  const has_symbols =
    symbols.consts.length > 0 ||
    symbols.functions.length > 0 ||
    symbols.runes.length > 0 ||
    symbols.omens.length > 0 ||
    symbols.echoes.length > 0 ||
    symbols.seals.length > 0 ||
    symbols.enchantings.length > 0 ||
    symbols.intrinsics.length > 0;
  if (!has_symbols) lines.push("Sin símbolos públicos.", "");

  return lines;
}

export function render_api_document(
  package_info: PackageInfo | undefined,
  modules: readonly ApiModuleDoc[],
): string {
  const lines: string[] = [
    "<!-- Generado por pengu doc. No editar a mano. -->",
    "",
  ];
  if (package_info === undefined) {
    lines.push("# API del proyecto", "");
    lines.push("No se encontró `pengu.toml`: la referencia no incluye metadatos del paquete.", "");
  } else {
    lines.push(`# API de \`${package_info.name}\``, "");
    if (package_info.description !== undefined && package_info.description !== "") {
      lines.push(package_info.description, "");
    }
    lines.push(`- **Versión:** \`${package_info.version}\``);
    lines.push(`- **Tipo:** \`${package_info.type}\``);
    lines.push(`- **Kind:** \`${package_info.kind}\``);
    lines.push(`- **Entrada:** \`${package_info.entry}\``);
    if (package_info.license !== undefined && package_info.license !== "") {
      lines.push(`- **Licencia:** \`${package_info.license}\``);
    }
    lines.push("");
  }

  lines.push(
    "Esta referencia se genera a partir del AST. El parser descarta los",
    "comentarios `--`, así que no hay descripciones por símbolo: el bloque de",
    "comentarios al inicio de cada archivo se usa como resumen del módulo.",
    "Todo símbolo de nivel superior es público; el prefijo `_` es solo una",
    "convención.",
    "",
  );

  for (const module of modules) lines.push(...render_module(module));

  return `${lines.join("\n").trimEnd()}\n`;
}

function io_failure(error: unknown): string {
  const code = error instanceof Error && "code" in error ? String(error.code) : "";
  if (code === "EACCES" || code === "EPERM") return "permiso denegado";
  if (code === "ENOENT") return "no existe";
  if (code === "ENOTDIR") return "no es un directorio";
  if (code === "EISDIR") return "es un directorio";
  return code === "" ? "error de E/S" : `error de E/S (${code})`;
}

interface LoadedSources {
  readonly files: readonly { readonly path: string; readonly text: string }[];
}

type CollectResult =
  | { readonly ok: true; readonly sources: LoadedSources }
  | { readonly ok: false; readonly output: string };

function collect_project_sources(root: string, target: string): CollectResult {
  const found: string[] = [];
  try {
    collect_sources(root, found);
  } catch (error) {
    return { ok: false, output: `error: no se pudo leer el directorio «${target}»: ${io_failure(error)}` };
  }
  found.sort((left, right) => compare_paths(display_path(root, left), display_path(root, right)));

  const files: { path: string; text: string }[] = [];
  for (const file of found) {
    const path = display_path(root, file);
    try {
      files.push({ path, text: readFileSync(file, "utf8") });
    } catch (error) {
      return { ok: false, output: `error: no se pudo leer «${path}»: ${io_failure(error)}` };
    }
  }
  return { ok: true, sources: { files } };
}

type ManifestResult =
  | { readonly ok: true; readonly package_info: PackageInfo | undefined }
  | { readonly ok: false; readonly output: string };

function read_package_info(root: string): ManifestResult {
  const file = join(root, "pengu.toml");
  if (!existsSync(file)) return { ok: true, package_info: undefined };
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return { ok: false, output: `error: no se pudo leer pengu.toml: ${io_failure(error)}` };
  }
  // El nombre relativo mantiene los diagnósticos libres de rutas absolutas.
  const parsed = parse_manifest("pengu.toml", text);
  if (!parsed.ok) {
    const sources = new Map<string, Source>([["pengu.toml", parsed.source]]);
    return { ok: false, output: render_diagnostics(parsed.diagnostics, sources) };
  }
  return { ok: true, package_info: parsed.manifest.package };
}

function parse_modules(
  files: readonly { readonly path: string; readonly text: string }[],
): { readonly ok: true; readonly modules: readonly ApiModuleDoc[] } | { readonly ok: false; readonly output: string } {
  const modules: ApiModuleDoc[] = [];
  const diagnostics: Diagnostic[] = [];
  const sources = new Map<string, Source>();

  for (const file of files) {
    const source = make_source(file.path, file.text);
    sources.set(file.path, source);
    const parsed = parse(source);
    for (const diagnostic of parsed.diagnostics) {
      if (diagnostic.severity === "error") diagnostics.push(diagnostic);
    }
    modules.push({ path: file.path, summary: summarize(file.text), program: parsed.program });
  }

  if (diagnostics.length > 0) {
    return { ok: false, output: render_diagnostics(diagnostics, sources) };
  }
  return { ok: true, modules };
}

function write_document(cwd: string, requested: string, markdown: string, force: boolean): DocCommandResult {
  const out = resolve(cwd, requested);
  const shown = relative_label(cwd, out);
  try {
    writeFileSync(out, markdown, { encoding: "utf8", flag: force ? "w" : "wx" });
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "";
    if (code === "EEXIST") {
      return {
        exit_code: 1,
        output: `error: «${shown}» ya existe; usa --force para sobrescribirlo`,
      };
    }
    if (code === "ENOENT") {
      return { exit_code: 1, output: `error: no se pudo escribir «${shown}»: el directorio de salida no existe` };
    }
    if (code === "EACCES") {
      return { exit_code: 1, output: `error: no se pudo escribir «${shown}»: permiso denegado` };
    }
    if (code === "EISDIR") {
      return { exit_code: 1, output: `error: no se pudo escribir «${shown}»: la ruta es un directorio` };
    }
    const detail = code === "" ? "error de escritura" : `error de escritura (${code})`;
    return { exit_code: 1, output: `error: no se pudo escribir «${shown}»: ${detail}` };
  }
  return { exit_code: 0, output: `API escrita en «${shown}» (${markdown.split("\n").length - 1} líneas)` };
}

export function run_doc(args: ParsedArgs, cwd: string): DocCommandResult {
  if (args.positionals.length > 1) {
    return { exit_code: 1, output: "error: `doc` acepta como máximo un directorio" };
  }
  const out = args.flags.out;
  if (out !== undefined && typeof out !== "string") {
    return { exit_code: 1, output: "error: `--out` necesita una ruta de archivo" };
  }
  if (args.flags.force === true && out === undefined) {
    return { exit_code: 1, output: "error: `--force` solo tiene sentido con `--out`" };
  }

  const requested = args.positionals[0];
  const root = requested === undefined ? find_project_root(cwd) : resolve(cwd, requested);
  const shown = relative_label(cwd, root);
  if (!existsSync(root)) {
    return { exit_code: 1, output: `error: no existe el directorio «${shown}»` };
  }
  try {
    if (!statSync(root).isDirectory()) {
      return { exit_code: 1, output: `error: «${shown}» no es un directorio` };
    }
  } catch (error) {
    return { exit_code: 1, output: `error: no se pudo leer el directorio «${shown}»: ${io_failure(error)}` };
  }

  const collected = collect_project_sources(root, shown);
  if (!collected.ok) return { exit_code: 1, output: collected.output };
  if (collected.sources.files.length === 0) {
    return {
      exit_code: 1,
      output: `error: no se encontraron archivos .pengu en «${shown}»`,
    };
  }

  const manifest = read_package_info(root);
  if (!manifest.ok) return { exit_code: 1, output: manifest.output };

  const parsed = parse_modules(collected.sources.files);
  if (!parsed.ok) return { exit_code: 1, output: parsed.output };

  const markdown = render_api_document(manifest.package_info, parsed.modules);
  if (out === undefined) return { exit_code: 0, output: markdown };
  return write_document(cwd, out, markdown, args.flags.force === true);
}
