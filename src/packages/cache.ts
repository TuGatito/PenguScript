// Rutas y exclusión de la caché compartida de paquetes.
//
// PENGU_CACHE_DIR permite aislar las pruebas; si no, se usa el directorio
// estándar de caché del sistema.

import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, rmSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function hash16(value: string): string {
  return hash(value).slice(0, 16);
}

export function hash8(value: string): string {
  return hash(value).slice(0, 8);
}

export function cache_root(): string {
  const configured = process.env.PENGU_CACHE_DIR;
  if (configured !== undefined && configured !== "") return resolve(configured);
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
    return join(local, "pengu", "cache");
  }
  if (process.platform === "darwin") return join(homedir(), "Library", "Caches", "pengu");
  const xdg = process.env.XDG_CACHE_HOME;
  return join(xdg !== undefined && xdg !== "" ? xdg : join(homedir(), ".cache"), "pengu");
}

export function mirror_path(source: string, root = cache_root()): string {
  return join(root, "git", hash16(source) + ".git");
}

export function checkout_path(commit: string, subpath: string, root = cache_root()): string {
  return join(root, "checkouts", commit, hash8(subpath));
}

export function lock_path(id: string, root = cache_root()): string {
  return join(root, "locks", hash16(id) + ".lock");
}

export function remove_checkout(commit: string, subpath: string, root = cache_root()): void {
  rmSync(checkout_path(commit, subpath, root), { recursive: true, force: true });
}

function sleep(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    // Si el runtime no permite Atomics.wait, el reintento sigue siendo corto.
  }
}

export type LockResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

export function with_cache_lock<T>(id: string, root: string, fn: () => T): LockResult<T> {
  const path = lock_path(id, root);
  mkdirSync(dirname(path), { recursive: true });
  let fd: number | undefined;
  for (let attempt = 0; attempt < 300; attempt += 1) {
    try {
      fd = openSync(path, "wx");
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") {
        return { ok: false, message: "no se pudo crear el lock de la caché: " + String(error) };
      }
      sleep(100);
    }
  }
  if (fd === undefined) {
    return { ok: false, message: "otro proceso mantiene el lock de «" + id + "»" };
  }
  try {
    return { ok: true, value: fn() };
  } finally {
    closeSync(fd);
    try {
      unlinkSync(path);
    } catch {
      // El lock ya desapareció: no hay nada que limpiar.
    }
  }
}
