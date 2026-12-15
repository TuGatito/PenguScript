// Orquestación de §pengu install§: lock, checkouts y verificación.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { find_project_root } from "../project/paths.ts";
import { parse_manifest } from "../project/manifest.ts";
import { CODES } from "../diagnostics/codes.ts";
import { error as make_error } from "../diagnostics/diagnostic.ts";
import type { Diagnostic } from "../diagnostics/diagnostic.ts";
import { render_diagnostics } from "../diagnostics/render.ts";
import { make_source, span_from } from "../util/span.ts";
import { cache_root, checkout_path, remove_checkout, with_cache_lock } from "./cache.ts";
import { ensure_commit, ensure_mirror, extract_checkout } from "./git.ts";
import { parse_lock, write_lock_file } from "./lock.ts";
import type { LockPackage, PackageLock } from "./lock.ts";
import { resolve_graph } from "./resolve.ts";
import { sha256_text, tree_checksum } from "./checksum.ts";
import { audit_binding } from "./binding_audit.ts";

export interface InstallOptions {
  readonly frozen: boolean;
  readonly force: boolean;
  readonly cache?: string;
}

export interface InstallOutcome {
  readonly ok: boolean;
  readonly output: string;
}

function empty_span(file: string): Diagnostic["span"] {
  return span_from(make_source(file, ""), 0, 0);
}

function error_at(file: string, code: string, message: string, ...notes: string[]): string {
  return render_diagnostics([make_error(code, message, empty_span(file), ...notes)], new Map());
}

function package_root(checkout: string, subpath: string): string {
  return subpath === "." ? checkout : join(checkout, subpath);
}

function verify_checkout(pkg: LockPackage, cache: string): Diagnostic | undefined {
  const checkout = checkout_path(pkg.commit, pkg.subpath, cache);
  if (!existsSync(checkout)) {
    return make_error(
      CODES.dependency_lock,
      "falta el checkout de «" + pkg.name + "»",
      empty_span("pengu.lock"),
      "ejecuta pengu install",
    );
  }
  const root = package_root(checkout, pkg.subpath);
  if (!existsSync(join(root, "pengu.toml"))) {
    return make_error(
      CODES.dependency_lock,
      "el checkout de «" + pkg.name + "» no contiene su manifiesto",
      empty_span("pengu.lock"),
      "ejecuta pengu install --force",
    );
  }
  const actual = tree_checksum(root);
  if (actual !== pkg.checksum) {
    return make_error(
      CODES.dependency_lock,
      "el contenido de «" + pkg.name + "» no coincide con el lock",
      empty_span("pengu.lock"),
      "esperado: " + pkg.checksum,
      "actual:   " + actual,
      "ejecuta pengu install --force",
    );
  }
  return undefined;
}

function verify_lock(lock: PackageLock, cache: string, frozen: boolean, force: boolean): Diagnostic | undefined {
  for (const pkg of [...lock.packages.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const checkout = checkout_path(pkg.commit, pkg.subpath, cache);
    if (force || !existsSync(checkout)) {
      if (frozen && !force) {
        return make_error(
          CODES.dependency_lock,
          "falta el checkout de «" + pkg.name + "» y el modo --frozen no descarga",
          empty_span("pengu.lock"),
          "ejecuta pengu install sin --frozen",
        );
      }
      const mirror = ensure_mirror(pkg.source, cache);
      if (!mirror.ok) {
        return make_error(CODES.dependency_fetch, mirror.message, empty_span("pengu.lock"), mirror.stderr ?? "");
      }
      const commit = ensure_commit(mirror.value, pkg.source, pkg.commit);
      if (!commit.ok) {
        return make_error(CODES.dependency_fetch, commit.message, empty_span("pengu.lock"), commit.stderr ?? "");
      }
      remove_checkout(pkg.commit, pkg.subpath, cache);
      const locked = with_cache_lock(pkg.id, cache, () => extract_checkout(mirror.value, pkg.commit, checkout));
      if (!locked.ok) return make_error(CODES.dependency_fetch, locked.message, empty_span("pengu.lock"));
      if (!locked.value.ok) {
        return make_error(CODES.dependency_fetch, locked.value.message, empty_span("pengu.lock"), locked.value.stderr ?? "");
      }
    }
    const invalid = verify_checkout(pkg, cache);
    if (invalid !== undefined) return invalid;
  }
  return undefined;
}

export interface AuditOptions {
  readonly cache?: string;
  /** Enumera cada uso de unsafe/extern/raw en las fuentes del paquete. */
  readonly unsafe?: boolean;
  /** Emite el resultado estructurado en JSON. */
  readonly json?: boolean;
}

interface UnsafeUse {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

function collect_unsafe_uses(root: string): UnsafeUse[] {
  const uses: UnsafeUse[] = [];
  const skip = new Set([".git", ".pengu-cache", "node_modules", "target", "vendor", "native"]);
  const visit = (dir: string, relative: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries.sort()) {
      if (entry.startsWith(".") && entry !== ".") {
        if (skip.has(entry)) continue;
      }
      if (skip.has(entry)) continue;
      const full = join(dir, entry);
      const rel = relative.length === 0 ? entry : `${relative}/${entry}`;
      let stats;
      try {
        stats = statSync(full);
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        visit(full, rel);
        continue;
      }
      if (!entry.endsWith(".pengu")) continue;
      let text: string;
      try {
        text = readFileSync(full, "utf8");
      } catch {
        continue;
      }
      const lines = text.split("\n");
      lines.forEach((raw, index) => {
        const comment = raw.indexOf("--");
        const code = comment >= 0 ? raw.slice(0, comment) : raw;
        if (/\bunsafe\b|\bextern\b|\braw\s*<|\bget_unchecked\b/.test(code)) {
          uses.push({ file: rel, line: index + 1, text: raw.trim() });
        }
      });
    }
  };
  visit(root, "");
  return uses;
}

interface UnsafeAudit {
  readonly ok: boolean;
  readonly lines: string[];
  readonly uses: readonly UnsafeUse[];
  readonly forbidden: boolean;
}

function audit_package_unsafe(root: string, kind: string, requested: boolean): UnsafeAudit {
  const uses = collect_unsafe_uses(root);
  const forbidden = kind === "pengu";
  if (forbidden && uses.length > 0) {
    const first = uses.slice(0, 8).map((use) => `${use.file}:${use.line}: ${use.text}`);
    const extra = uses.length > first.length ? [`… y ${uses.length - first.length} uso(s) más`] : [];
    return {
      ok: false,
      uses,
      forbidden,
      lines: [
        `error: un paquete «pengu» no puede usar unsafe, extern ni raw en sus fuentes (${uses.length} uso(s))`,
        ...first.map((line) => `  ${line}`),
        ...extra,
        "  mueve la parte nativa a un paquete cpp/hybrid o justifica el uso con pengu audit --unsafe",
      ],
    };
  }
  if (!requested) return { ok: true, uses, forbidden, lines: [] };
  if (uses.length === 0) return { ok: true, uses, forbidden, lines: ["✓ unsafe: sin usos de unsafe/extern/raw"] };
  return {
    ok: true,
    uses,
    forbidden,
    lines: [
      `✓ unsafe: ${uses.length} uso(s) inventariado(s)`,
      ...uses.map((use) => `  ${use.file}:${use.line}: ${use.text}`),
    ],
  };
}

export function audit_project(cwd: string, options: AuditOptions = {}): InstallOutcome {
  const root = find_project_root(cwd);
  const manifest_path = join(root, "pengu.toml");
  if (!existsSync(manifest_path)) {
    return { ok: false, output: "error: no hay pengu.toml; ejecuta pengu init" };
  }

  let manifest_text: string;
  try {
    manifest_text = readFileSync(manifest_path, "utf8");
  } catch {
    return { ok: false, output: "error: no se pudo leer pengu.toml" };
  }
  const parsed = parse_manifest(manifest_path, manifest_text);
  if (!parsed.ok) {
    return {
      ok: false,
      output: render_diagnostics(parsed.diagnostics, new Map([[manifest_path, parsed.source]])),
    };
  }

  const lock_path = join(root, "pengu.lock");
  if (!existsSync(lock_path)) {
    return {
      ok: false,
      output: error_at(
        "pengu.lock",
        CODES.dependency_lock,
        "no existe pengu.lock",
        "ejecuta pengu install para generarlo",
      ),
    };
  }

  let lock_text: string;
  try {
    lock_text = readFileSync(lock_path, "utf8");
  } catch {
    return { ok: false, output: "error: no se pudo leer pengu.lock" };
  }
  const parsed_lock = parse_lock(lock_path, lock_text);
  if (!parsed_lock.ok) {
    return {
      ok: false,
      output: render_diagnostics(parsed_lock.diagnostics, new Map()),
    };
  }
  if (parsed_lock.lock.manifest !== sha256_text(manifest_text)) {
    return {
      ok: false,
      output: error_at(
        "pengu.lock",
        CODES.dependency_lock,
        "el lock no coincide con el manifiesto",
        "ejecuta pengu install",
      ),
    };
  }

  const cache = options.cache ?? cache_root();
  for (const pkg of [...parsed_lock.lock.packages.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const invalid = verify_checkout(pkg, cache);
    if (invalid !== undefined) return { ok: false, output: render_diagnostics([invalid], new Map()) };
  }

  let binding_summary: string | undefined;
  if (parsed.manifest.binding !== undefined) {
    const binding = audit_binding(root, parsed.manifest.binding);
    if (binding.diagnostics.length > 0) {
      return {
        ok: false,
        output: render_diagnostics(binding.diagnostics, new Map([[manifest_path, parsed.source]])),
      };
    }
    binding_summary = binding.summary;
  }

  const unsafe_audit = audit_package_unsafe(root, parsed.manifest.package.kind, options.unsafe === true);
  if (options.json === true) {
    const payload = {
      ok: unsafe_audit.ok,
      package: parsed.manifest.package.kind,
      lock: { packages: parsed_lock.lock.packages.size, integrity: true },
      binding: binding_summary ?? null,
      unsafe: {
        forbidden: unsafe_audit.forbidden,
        count: unsafe_audit.uses.length,
        uses: unsafe_audit.uses,
      },
    };
    return { ok: unsafe_audit.ok, output: JSON.stringify(payload, null, 2) };
  }
  if (!unsafe_audit.ok) {
    return { ok: false, output: unsafe_audit.lines.join("\n") };
  }

  const lines = ["✓ lock íntegro (" + parsed_lock.lock.packages.size + " paquete(s))"];
  if (binding_summary !== undefined) lines.push("✓ " + binding_summary);
  lines.push(...unsafe_audit.lines);
  return {
    ok: true,
    output: lines.join("\n"),
  };
}

export function install_project(cwd: string, options: InstallOptions): InstallOutcome {
  const root = find_project_root(cwd);
  const manifest_path = join(root, "pengu.toml");
  if (!existsSync(manifest_path)) {
    return { ok: false, output: "error: no hay pengu.toml; ejecuta pengu init" };
  }

  let manifest_text: string;
  try {
    manifest_text = readFileSync(manifest_path, "utf8");
  } catch {
    return { ok: false, output: "error: no se pudo leer pengu.toml" };
  }
  const parsed = parse_manifest(manifest_path, manifest_text);
  if (!parsed.ok) {
    return {
      ok: false,
      output: render_diagnostics(parsed.diagnostics, new Map([[manifest_path, parsed.source]])),
    };
  }

  const cache = options.cache ?? cache_root();
  const lock_path = join(root, "pengu.lock");
  const manifest_hash = sha256_text(manifest_text);

  if (existsSync(lock_path)) {
    let lock_text: string;
    try {
      lock_text = readFileSync(lock_path, "utf8");
    } catch {
      return { ok: false, output: "error: no se pudo leer pengu.lock" };
    }
    const parsed_lock = parse_lock(lock_path, lock_text);
    if (!parsed_lock.ok) {
      return {
        ok: false,
        output: render_diagnostics(parsed_lock.diagnostics, new Map()),
      };
    }
    if (parsed_lock.lock.manifest !== manifest_hash) {
      if (options.frozen) {
        return {
          ok: false,
          output: error_at(
            "pengu.lock",
            CODES.dependency_lock,
            "el manifiesto cambió; ejecuta pengu install",
            "el lock no se escribe en modo --frozen",
          ),
        };
      }
      for (const pkg of parsed_lock.lock.packages.values()) remove_checkout(pkg.commit, pkg.subpath, cache);
    } else {
      const invalid = verify_lock(parsed_lock.lock, cache, options.frozen, options.force);
      if (invalid !== undefined) {
        return { ok: false, output: render_diagnostics([invalid], new Map()) };
      }
      return {
        ok: true,
        output: "✓ dependencias al día (" + parsed_lock.lock.packages.size + " paquete(s))",
      };
    }
  } else if (options.frozen) {
    return {
      ok: false,
      output: error_at(
        "pengu.lock",
        CODES.dependency_lock,
        "no existe pengu.lock y se pidió --frozen",
        "ejecuta pengu install para generarlo",
      ),
    };
  }

  const resolved = resolve_graph(parsed.manifest, manifest_text, cache);
  if (!resolved.ok) {
    return { ok: false, output: render_diagnostics(resolved.diagnostics, new Map()) };
  }
  const invalid = verify_lock(resolved.result.lock, cache, false, false);
  if (invalid !== undefined) return { ok: false, output: render_diagnostics([invalid], new Map()) };
  write_lock_file(root, resolved.result.lock);
  return {
    ok: true,
    output: "✓ " + resolved.result.lock.packages.size + " paquete(s) instalado(s); pengu.lock actualizado",
  };
}
