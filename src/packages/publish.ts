// §pengu publish§ y §pengu yank§ sobre un registro estático local.
//
// Publicar no crea tags, no hace push y no ejecuta nada del paquete: solo lee
// el remoto y HEAD, materializa el árbol de HEAD para calcular el checksum
// reproducible y reescribe index.json de forma atómica.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { CODES } from "../diagnostics/codes.ts";
import { find_project_root } from "../project/paths.ts";
import { parse_manifest } from "../project/manifest.ts";
import { parse_git_spec } from "./spec.ts";
import { tree_checksum } from "./checksum.ts";
import { run_git } from "./git.ts";
import type { RegistryEntry, RegistryFailure, RegistryIndex } from "./registry.ts";
import {
  find_registry_entry,
  load_registry,
  registry_location,
  sort_registry_entries,
  write_registry_index,
} from "./registry.ts";
import { format_version, parse_version } from "../util/semver.ts";

export interface PublishOutcome {
  readonly ok: boolean;
  readonly output: string;
}

function fail(code: string, message: string, ...notes: string[]): PublishOutcome {
  return { ok: false, output: render_failure({ ok: false, code, message, notes }) };
}

function render_failure(failure: RegistryFailure): string {
  const lines = ["error[" + failure.code + "]: " + failure.message];
  for (const note of failure.notes) {
    if (note !== "") lines.push("  nota: " + note);
  }
  return lines.join("\n");
}

function git_failure(action: string, stderr: string): PublishOutcome {
  const detail = stderr.trim();
  return fail(
    CODES.package_publish,
    "no se pudo " + action,
    detail === "" ? "revisa que git esté instalado y el proyecto sea un repositorio" : detail,
  );
}

function normalize_remote(remote: string, top: string): { readonly ok: true; readonly source: string } | RegistryFailure {
  const raw = remote.trim();
  if (raw === "") {
    return { ok: false, code: CODES.package_publish, message: "el remoto «origin» está vacío", notes: [] };
  }
  const direct = parse_git_spec(raw);
  if (direct.ok && direct.spec.ref === "") return { ok: true, source: direct.spec.source };

  const windows_drive = /^[A-Za-z]:[\\/]/.test(raw);
  const has_scheme = !windows_drive && /^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw);
  const looks_ssh = !windows_drive && /^(?:[^@/:]+@)?[^/:]+:.+$/.test(raw) && !isAbsolute(raw);
  if (has_scheme || raw.startsWith("github:") || looks_ssh) {
    return {
      ok: false,
      code: CODES.package_publish,
      message: "el remoto «origin» no es una fuente Git válida: «" + raw + "»",
      notes: direct.ok ? [] : [direct.message],
    };
  }

  const absolute = isAbsolute(raw) ? raw : resolve(top, raw);
  const from_path = parse_git_spec(pathToFileURL(absolute).href);
  if (!from_path.ok || from_path.spec.ref !== "") {
    return {
      ok: false,
      code: CODES.package_publish,
      message: "el remoto «origin» no es una ruta Git válida: «" + raw + "»",
      notes: from_path.ok ? [] : [from_path.message],
    };
  }
  return { ok: true, source: from_path.spec.source };
}

function checksum_head_tree(root: string, subpath: string): { readonly ok: true; readonly value: string } | RegistryFailure {
  const parent = mkdtempSync(join(tmpdir(), "pengu-publish-"));
  const tree = join(parent, "tree");
  const index = join(parent, "index");
  try {
    mkdirSync(tree, { recursive: true });
    const read = run_git(["--work-tree", tree, "read-tree", "HEAD"], root, { GIT_INDEX_FILE: index });
    if (!read.ok) {
      return {
        ok: false,
        code: CODES.package_publish,
        message: "no se pudo leer el árbol de HEAD",
        notes: [read.stderr.trim()],
      };
    }
    const checkout = run_git(
      ["--work-tree", tree, "checkout-index", "-a", "-f"],
      root,
      { GIT_INDEX_FILE: index },
    );
    if (!checkout.ok) {
      return {
        ok: false,
        code: CODES.package_publish,
        message: "no se pudo materializar el árbol de HEAD",
        notes: [checkout.stderr.trim()],
      };
    }
    const package_root = subpath === "." ? tree : join(tree, ...subpath.split("/"));
    if (!existsSync(join(package_root, "pengu.toml"))) {
      return {
        ok: false,
        code: CODES.package_publish,
        message: "el subpath «" + subpath + "» no contiene pengu.toml en HEAD",
        notes: [],
      };
    }
    return { ok: true, value: tree_checksum(package_root) };
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}

function tag_for_head(root: string, version: string): string {
  const tags = run_git(["tag", "--points-at", "HEAD"], root);
  if (!tags.ok) return "";
  const names = tags.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .sort();
  for (const candidate of ["v" + version, version]) {
    if (names.includes(candidate)) return candidate;
  }
  return "";
}

function project_root(cwd: string): { readonly ok: true; readonly root: string } | PublishOutcome {
  const root = find_project_root(cwd);
  if (!existsSync(join(root, "pengu.toml"))) {
    return fail(CODES.package_publish, "no hay pengu.toml; ejecuta pengu init");
  }
  return { ok: true, root };
}

function is_publish_outcome(value: { readonly ok: true } | PublishOutcome): value is PublishOutcome {
  return "output" in value;
}

export function publish_project(cwd: string, registry_value: string): PublishOutcome {
  const located = project_root(cwd);
  if (is_publish_outcome(located)) return located;
  const root = located.root;

  let manifest_text: string;
  try {
    manifest_text = readFileSync(join(root, "pengu.toml"), "utf8");
  } catch {
    return fail(CODES.package_publish, "no se pudo leer pengu.toml");
  }
  const parsed = parse_manifest(join(root, "pengu.toml"), manifest_text);
  if (!parsed.ok) {
    return fail(
      CODES.package_publish,
      "pengu.toml no es válido",
      ...parsed.diagnostics.map((item) => item.code + ": " + item.message),
    );
  }
  const pkg = parsed.manifest.package;
  const stable = parse_version(pkg.version);
  if (stable === undefined || format_version(stable) !== pkg.version) {
    return fail(
      CODES.package_publish,
      "el registro solo publica versiones estables: «" + pkg.version + "»",
      "usa «1.2.3»; las pre-releases no se resuelven desde el índice",
    );
  }

  const inside = run_git(["rev-parse", "--is-inside-work-tree"], root);
  if (!inside.ok || inside.stdout.trim() !== "true") {
    return fail(
      CODES.package_publish,
      "el proyecto no está dentro de un repositorio Git",
      "inicializa el repositorio y haz un commit antes de publicar",
    );
  }
  const status = run_git(["status", "--porcelain"], root);
  if (!status.ok) return git_failure("comprobar el estado de Git", status.stderr);
  if (status.stdout.trim() !== "") {
    const lines = status.stdout
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter((line) => line.length > 0);
    return fail(
      CODES.package_publish,
      "el repositorio Git no está limpio",
      lines.slice(0, 8).join(", ") + (lines.length > 8 ? ", …" : ""),
      "haz commit o guarda los cambios antes de publicar",
    );
  }

  const top_result = run_git(["rev-parse", "--show-toplevel"], root);
  if (!top_result.ok) return git_failure("resolver la raíz del repositorio", top_result.stderr);
  const top = resolve(top_result.stdout.trim());
  const relative_root = relative(top, resolve(root));
  if (relative_root.startsWith("..") || isAbsolute(relative_root)) {
    return fail(CODES.package_publish, "el pengu.toml no está dentro del repositorio Git");
  }
  const subpath = relative_root === "" ? "." : relative_root.split(sep).join("/");

  const remote = run_git(["remote", "get-url", "origin"], root);
  if (!remote.ok || remote.stdout.trim() === "") {
    return fail(
      CODES.package_publish,
      "el repositorio no tiene remoto «origin»",
      "añade uno con «git remote add origin <url>»",
    );
  }
  const normalized = normalize_remote(remote.stdout, top);
  if (!normalized.ok) {
    return fail(normalized.code, normalized.message, ...normalized.notes);
  }

  const head = run_git(["rev-parse", "HEAD"], root);
  const commit = head.stdout.trim();
  if (!head.ok || !/^[0-9a-f]{40}$/.test(commit)) {
    return git_failure("resolver HEAD", head.stderr);
  }

  const checksum = checksum_head_tree(root, subpath);
  if (!checksum.ok) {
    return fail(checksum.code, checksum.message, ...checksum.notes);
  }

  const location = registry_location(registry_value, cwd);
  if (!location.ok) return fail(location.code, location.message, ...location.notes);
  const loaded = load_registry(location.directory, true);
  if (!loaded.ok) return fail(loaded.code, loaded.message, ...loaded.notes);

  const entry: RegistryEntry = {
    name: pkg.name,
    version: pkg.version,
    source: normalized.source,
    commit,
    tag: tag_for_head(root, pkg.version),
    subpath,
    checksum: checksum.value,
    yanked: false,
  };

  const previous = find_registry_entry(loaded.index, entry.name, entry.version);
  if (previous !== undefined && previous.checksum === entry.checksum) {
    return {
      ok: true,
      output:
        "✓ " + entry.name + " " + entry.version + " ya estaba publicado con el mismo checksum (" +
        entry.checksum.slice(0, 19) + "…)",
    };
  }
  if (previous !== undefined) {
    return fail(
      CODES.package_publish,
      "la versión «" + entry.name + "@" + entry.version + "» ya existe con otro checksum",
      "publicado: " + previous.checksum,
      "nuevo:     " + entry.checksum,
      "sube la versión en pengu.toml; una versión publicada no se puede reemplazar",
    );
  }

  const next: RegistryIndex = {
    schema: 1,
    entries: sort_registry_entries([...loaded.index.entries, entry]),
  };
  const written = write_registry_index(location.directory, next);
  if (!written.ok) return fail(written.code, written.message, ...written.notes);
  return {
    ok: true,
    output:
      "✓ " + entry.name + " " + entry.version + " publicado en " + location.directory +
      " (" + entry.checksum.slice(0, 19) + "…)",
  };
}

export function yank_project(
  cwd: string,
  registry_value: string,
  name: string,
  version: string,
): PublishOutcome {
  const location = registry_location(registry_value, cwd);
  if (!location.ok) return fail(location.code, location.message, ...location.notes);
  const loaded = load_registry(location.directory);
  if (!loaded.ok) return fail(loaded.code, loaded.message, ...loaded.notes);
  const entry = find_registry_entry(loaded.index, name, version);
  if (entry === undefined) {
    return fail(
      CODES.package_yank,
      "no existe «" + name + "@" + version + "» en el registro",
      "revisa el nombre y la versión publicados",
    );
  }
  if (entry.yanked) {
    return { ok: true, output: "✓ " + name + " " + version + " ya estaba marcada como yanked" };
  }
  const next: RegistryIndex = {
    schema: 1,
    entries: loaded.index.entries.map((item) =>
      item.name === name && item.version === version ? { ...item, yanked: true } : item,
    ),
  };
  const written = write_registry_index(location.directory, next);
  if (!written.ok) return fail(written.code, written.message, ...written.notes);
  return { ok: true, output: "✓ " + name + " " + version + " marcada como yanked" };
}
