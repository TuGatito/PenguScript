// Specs Git aceptadas por el gestor de dependencias.
//
// El parser es puro: no toca la red ni el disco. Devuelve el source
// canónico, la ref solicitada, el subpath normalizado y el alias por defecto.

import { is_package_name } from "../project/manifest.ts";

export interface GitSpec {
  readonly raw: string;
  readonly source: string;
  readonly ref: string;
  readonly subpath: string;
  readonly alias: string;
}

export interface SpecOptions {
  readonly subpath?: string;
  readonly name?: string;
}

export type SpecResult =
  | { readonly ok: true; readonly spec: GitSpec }
  | { readonly ok: false; readonly message: string };

const REF = /^[A-Za-z0-9._\/-]+$/;
const SCP = /^(?:([^@/:]+)@)?([^/:]+):(.+)$/;
const TWO_SEGMENTS = /^[^/\s]+\/[^/\s]+$/;

function fail(message: string): SpecResult {
  return { ok: false, message };
}

export function normalize_subpath(raw: string | undefined): string | undefined {
  if (raw === undefined || raw === "" || raw === ".") return ".";
  if (raw.startsWith("/") || /^[A-Za-z]:[\\/]/.test(raw)) return undefined;
  if (raw.includes("\\")) return undefined;
  const parts: string[] = [];
  for (const part of raw.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") return undefined;
    parts.push(part);
  }
  return parts.length === 0 ? "." : parts.join("/");
}

export function canonical_id(source: string, commit: string, subpath: string): string {
  return source + "#" + commit + ":" + subpath;
}

function strip_git(path: string): string {
  return path.endsWith(".git") ? path.slice(0, -4) : path;
}

function normalize_https(raw: string): SpecResult {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail("URL https inválida");
  }
  if (url.username !== "" || url.password !== "") {
    return fail("la URL no puede llevar usuario ni contraseña embebidos");
  }
  if (url.hostname === "") return fail("la URL https no tiene host");
  const path = strip_git(url.pathname.replace(/\/+$/, ""));
  if (path === "" || path === "/") return fail("la URL https no tiene ruta de repositorio");
  return {
    ok: true,
    spec: {
      raw,
      source: "https://" + url.hostname.toLowerCase() + path,
      ref: "",
      subpath: ".",
      alias: "",
    },
  };
}

function normalize_ssh(raw: string): SpecResult {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail("URL ssh inválida");
  }
  if (url.username !== "git" || url.password !== "") {
    return fail("ssh solo admite el usuario «git» y no acepta contraseñas");
  }
  if (url.hostname === "") return fail("la URL ssh no tiene host");
  const path = strip_git(url.pathname.replace(/\/+$/, ""));
  if (path === "" || path === "/") return fail("la URL ssh no tiene ruta de repositorio");
  return {
    ok: true,
    spec: {
      raw,
      source: "ssh://git@" + url.hostname.toLowerCase() + path,
      ref: "",
      subpath: ".",
      alias: "",
    },
  };
}

function normalize_file(raw: string): SpecResult {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail("URL file:// inválida");
  }
  const path = url.pathname.replace(/\/+$/, "");
  if (path === "") return fail("la URL file:// no tiene ruta");
  return {
    ok: true,
    spec: {
      raw,
      source: "file://" + path,
      ref: "",
      subpath: ".",
      alias: "",
    },
  };
}

function source_of(base: string): SpecResult {
  if (base.startsWith("https://")) return normalize_https(base);
  if (base.startsWith("ssh://")) return normalize_ssh(base);
  if (base.startsWith("file://")) return normalize_file(base);
  if (base.startsWith("http://")) return fail("http:// no está permitido; usa https://");
  if (base.startsWith("git://")) return fail("git:// no está permitido; usa https:// o ssh://");
  if (base.startsWith("ext::")) return fail("ext:: no está permitido");
  if (base.includes("://")) return fail("esquema no soportado; usa https://, ssh:// o file://");
  if (base.startsWith("github:")) {
    const rest = base.slice("github:".length);
    if (!TWO_SEGMENTS.test(rest)) return fail("github: espera usuario/repo");
    return normalize_https("https://github.com/" + rest);
  }
  if (SCP.test(base)) {
    const match = SCP.exec(base);
    if (match === null) return fail("spec ssh inválido");
    const user = match[1] ?? "git";
    if (user !== "git") return fail("ssh solo admite el usuario «git»");
    const host = match[2] ?? "";
    const path = match[3] ?? "";
    if (host === "" || path === "") return fail("spec ssh inválido");
    return normalize_ssh("ssh://git@" + host + "/" + path);
  }
  if (TWO_SEGMENTS.test(base)) {
    return normalize_https("https://github.com/" + base);
  }
  return fail("spec no reconocido; usa usuario/repo, https://, ssh:// o file://");
}

function default_alias(source: string): string | undefined {
  const path = new URL(source).pathname.replace(/\/+$/, "");
  const last = path.slice(path.lastIndexOf("/") + 1);
  const name = last.toLowerCase().replace(/-/g, "_");
  return is_package_name(name) ? name : undefined;
}

export function parse_git_spec(raw_input: string, options: SpecOptions = {}): SpecResult {
  const raw = raw_input.trim();
  if (raw === "") return fail("el spec está vacío");

  let base = raw;
  let ref = "";
  const hash = raw.indexOf("#");
  if (hash >= 0) {
    base = raw.slice(0, hash);
    ref = raw.slice(hash + 1);
  } else if (!base.includes("://") && !base.startsWith("github:") && SCP.test(base)) {
    // git@host:ruta: el @ pertenece al usuario, no a una ref.
  } else {
    const at = raw.lastIndexOf("@");
    if (at > raw.lastIndexOf("/")) {
      base = raw.slice(0, at);
      ref = raw.slice(at + 1);
    }
  }

  if (base === "") return fail("el spec no tiene repositorio");
  if (ref !== "" && (!REF.test(ref) || ref.startsWith("-") || ref.includes(".."))) {
    return fail("ref inválida «" + ref + "»");
  }

  const source_result = source_of(base);
  if (!source_result.ok) return source_result;
  const source = source_result.spec.source;

  const subpath = normalize_subpath(options.subpath);
  if (subpath === undefined) {
    return fail("subpath inválido: debe ser relativo, sin «..» ni barras invertidas");
  }

  const alias = options.name ?? default_alias(source);
  if (alias === undefined) {
    return fail("no se pudo derivar un alias del repo; usa --name");
  }
  if (!is_package_name(alias)) {
    return fail("alias inválido «" + alias + "»: usa minúsculas, números, «-» o «_»");
  }

  return { ok: true, spec: { raw, source, ref, subpath, alias } };
}
