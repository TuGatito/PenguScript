// Precompiled header del runtime.
//
// El runtime incluye una cantidad importante de cabeceras estándar. Compilarlo
// en cada programa domina el coste de los builds pequeños, así que se cachea
// una PCH por compilador, plataforma y perfil. La PCH contiene exactamente
// `RUNTIME_HEADER`; el programa la encuentra mediante `-I` (GCC) o
// `-include-pch` (Clang).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { cache_root } from "../packages/cache.ts";
import { RUNTIME_HEADER } from "../codegen/runtime_source.ts";
import type { BuildPlatform } from "./platform.ts";

export interface PchRequest {
  readonly compiler: string;
  readonly shell: boolean;
  readonly platform: BuildPlatform;
  readonly profile_args: readonly string[];
  readonly target_args: readonly string[];
  readonly compiler_version: string;
}

export interface PchReady {
  readonly ok: true;
  readonly header: string;
  readonly args: readonly string[];
  readonly warning?: string;
}

export interface PchFailed {
  readonly ok: false;
  readonly warning: string;
}

export type PchResult = PchReady | PchFailed;

function is_clang(version: string): boolean {
  return /clang/i.test(version);
}

function digest(request: PchRequest, clang: boolean): string {
  const hash = createHash("sha256");
  hash.update(RUNTIME_HEADER);
  hash.update("\0");
  hash.update(request.compiler);
  hash.update("\0");
  hash.update(request.compiler_version);
  hash.update("\0");
  hash.update(request.platform);
  hash.update("\0");
  hash.update(clang ? "clang" : "gcc");
  for (const arg of [...request.target_args, ...request.profile_args]) {
    hash.update("\0");
    hash.update(arg);
  }
  return hash.digest("hex").slice(0, 32);
}

export function prepare_pch(request: PchRequest): PchResult {
  const clang = is_clang(request.compiler_version);
  const dir = join(cache_root(), "pch", digest(request, clang));
  const header = join(dir, "pengu_rt.hpp");
  const pch = join(dir, clang ? "pengu_rt.pch" : "pengu_rt.hpp.gch");
  if (existsSync(pch) && existsSync(header)) {
    return {
      ok: true,
      header,
      args: clang ? ["-include-pch", pch, "-I", dir] : ["-I", dir],
    };
  }

  try {
    mkdirSync(dir, { recursive: true });
  } catch (error) {
    return { ok: false, warning: `aviso: no se pudo preparar la PCH del runtime (${String(error)})` };
  }

  // Se compila en archivos temporales y se renombra al final: dos builds
  // concurrentes pueden compartir la misma PCH y nunca deben leer un archivo
  // a medio escribir.
  const header_tmp = `${header}.${process.pid}.tmp`;
  const pch_tmp = `${pch}.${process.pid}.tmp`;
  try {
    writeFileSync(header_tmp, RUNTIME_HEADER);
  } catch (error) {
    return { ok: false, warning: `aviso: no se pudo preparar la PCH del runtime (${String(error)})` };
  }

  const build = spawnSync(
    request.compiler,
    [
      ...request.target_args,
      "-std=c++20",
      ...request.profile_args,
      "-x",
      "c++-header",
      header_tmp,
      "-o",
      pch_tmp,
    ],
    { encoding: "utf8", shell: request.shell },
  );
  if (build.status !== 0) {
    rmSync(header_tmp, { force: true });
    rmSync(pch_tmp, { force: true });
    const stderr = (build.stderr ?? "").trim();
    return {
      ok: false,
      warning: `aviso: la PCH del runtime no se pudo compilar; se usa la cabecera normal${stderr.length === 0 ? "" : `: ${stderr.slice(-1000)}`}`,
    };
  }

  try {
    renameSync(header_tmp, header);
    renameSync(pch_tmp, pch);
  } catch (error) {
    rmSync(header_tmp, { force: true });
    rmSync(pch_tmp, { force: true });
    // Otra compilación concurrente puede haber publicado la pareja primero.
    if (existsSync(header) && existsSync(pch)) {
      return {
        ok: true,
        header,
        args: clang ? ["-include-pch", pch, "-I", dir] : ["-I", dir],
      };
    }
    return { ok: false, warning: `aviso: no se pudo publicar la PCH del runtime (${String(error)})` };
  }

  return {
    ok: true,
    header,
    args: clang ? ["-include-pch", pch, "-I", dir] : ["-I", dir],
  };
}
