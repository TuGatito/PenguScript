// Huellas SHA-256 del árbol de un paquete y del manifiesto raíz.

import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const EXCLUDED_DIRS = new Set([".git", ".pengu-cache", "node_modules"]);

function hash_file(hash: ReturnType<typeof createHash>, relative: string, absolute: string): void {
  hash.update(Buffer.from(relative, "utf8"));
  hash.update(Buffer.from([0]));
  hash.update(readFileSync(absolute));
  hash.update(Buffer.from([0]));
}

function walk(directory: string, prefix: string, files: string[]): void {
  const entries = readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  for (const entry of entries) {
    if (entry.isDirectory() && EXCLUDED_DIRS.has(entry.name)) continue;
    const relative = prefix === "" ? entry.name : prefix + "/" + entry.name;
    if (relative === "pengu.lock") continue;
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) {
      walk(absolute, relative, files);
    } else if (entry.isFile()) {
      files.push(relative);
    }
  }
}

export function tree_checksum(directory: string): string {
  const files: string[] = [];
  walk(directory, "", files);
  const hash = createHash("sha256");
  for (const relative of files) hash_file(hash, relative, join(directory, relative));
  return "sha256:" + hash.digest("hex");
}

export function sha256_text(text: string): string {
  return "sha256:" + createHash("sha256").update(text, "utf8").digest("hex");
}

export function sha256_file(path: string): string {
  return "sha256:" + createHash("sha256").update(readFileSync(path)).digest("hex");
}
