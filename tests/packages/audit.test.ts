import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { audit_project } from "../../src/packages/install.ts";
import { checkout_path } from "../../src/packages/cache.ts";
import { sha256_text, tree_checksum } from "../../src/packages/checksum.ts";
import { write_lock_file } from "../../src/packages/lock.ts";
import type { LockPackage, PackageLock } from "../../src/packages/lock.ts";

const COMMIT = "a".repeat(40);
const MANIFEST = `[package]
name = "audit-demo"
version = "0.1.0"
entry = "main.pengu"
`;

interface Fixture {
  readonly root: string;
  readonly cache: string;
  readonly checkout: string;
}

function setup(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "pengu-audit-root-"));
  const cache = mkdtempSync(join(tmpdir(), "pengu-audit-cache-"));
  writeFileSync(join(root, "pengu.toml"), MANIFEST);

  const checkout = checkout_path(COMMIT, ".", cache);
  mkdirSync(checkout, { recursive: true });
  writeFileSync(join(checkout, "pengu.toml"), MANIFEST);
  writeFileSync(join(checkout, "main.pengu"), 'invoke "std/io"\n');

  const pkg: LockPackage = {
    id: `file://${checkout}#${COMMIT}:.`,
    name: "dep",
    source: `file://${checkout}`,
    ref: COMMIT,
    version: "",
    commit: COMMIT,
    subpath: ".",
    checksum: tree_checksum(checkout),
    kind: "pengu",
    registry: "",
    requires: new Map(),
  };
  const lock: PackageLock = {
    lock_version: 1,
    manifest: sha256_text(MANIFEST),
    root_requires: new Map([["dep", pkg.id]]),
    root_dev_requires: new Map(),
    packages: new Map([[pkg.id, pkg]]),
  };
  write_lock_file(root, lock);
  return { root, cache, checkout };
}

function cleanup(fixture: Fixture): void {
  rmSync(fixture.root, { recursive: true, force: true });
  rmSync(fixture.cache, { recursive: true, force: true });
}

describe("pengu audit", () => {
  test("acepta un lock íntegro y su checkout", () => {
    const fixture = setup();
    try {
      const result = audit_project(fixture.root, { cache: fixture.cache });
      expect(result.ok).toBe(true);
      expect(result.output).toContain("lock íntegro (1 paquete(s))");
    } finally {
      cleanup(fixture);
    }
  });

  test("detecta un archivo modificado en el checkout", () => {
    const fixture = setup();
    try {
      appendFileSync(join(fixture.checkout, "main.pengu"), "// modificado\n");
      const result = audit_project(fixture.root, { cache: fixture.cache });
      expect(result.ok).toBe(false);
      expect(result.output).toContain("E0312");
      expect(result.output).toContain("no coincide con el lock");
    } finally {
      cleanup(fixture);
    }
  });

  test("detecta un checkout ausente", () => {
    const fixture = setup();
    try {
      rmSync(fixture.checkout, { recursive: true, force: true });
      const result = audit_project(fixture.root, { cache: fixture.cache });
      expect(result.ok).toBe(false);
      expect(result.output).toContain("falta el checkout");
    } finally {
      cleanup(fixture);
    }
  });

  test("detecta un lock ausente", () => {
    const fixture = setup();
    try {
      unlinkSync(join(fixture.root, "pengu.lock"));
      const result = audit_project(fixture.root, { cache: fixture.cache });
      expect(result.ok).toBe(false);
      expect(result.output).toContain("no existe pengu.lock");
    } finally {
      cleanup(fixture);
    }
  });

  test("detecta un manifiesto cambiado después del lock", () => {
    const fixture = setup();
    try {
      writeFileSync(
        join(fixture.root, "pengu.toml"),
        `[package]
name = "audit-demo"
version = "0.2.0"
entry = "main.pengu"
`,
      );
      const result = audit_project(fixture.root, { cache: fixture.cache });
      expect(result.ok).toBe(false);
      expect(result.output).toContain("el lock no coincide con el manifiesto");
    } finally {
      cleanup(fixture);
    }
  });

  test("rechaza unsafe/extern/raw en un paquete puro y los enumera", () => {
    const fixture = setup();
    try {
      mkdirSync(join(fixture.root, "src"), { recursive: true });
      writeFileSync(
        join(fixture.root, "src", "extra.pengu"),
        'extern "C"\n  crudo = (n: int) -> int\n\nmain = ->\n  unsafe\n    crudo(1)\n',
      );
      const result = audit_project(fixture.root, { cache: fixture.cache });
      expect(result.ok).toBe(false);
      expect(result.output).toContain("no puede usar unsafe, extern ni raw");
      expect(result.output).toContain("src/extra.pengu:1:");
      expect(result.output).toContain("src/extra.pengu:5:");
    } finally {
      cleanup(fixture);
    }
  });

  test("--unsafe confirma la ausencia de usos en un paquete puro", () => {
    const fixture = setup();
    try {
      const result = audit_project(fixture.root, { cache: fixture.cache, unsafe: true });
      expect(result.ok).toBe(true);
      expect(result.output).toContain("✓ unsafe: sin usos");
    } finally {
      cleanup(fixture);
    }
  });

  test("--json emite un inventario unsafe estructurado", () => {
    const fixture = setup();
    try {
      const vacio = audit_project(fixture.root, { cache: fixture.cache, unsafe: true, json: true });
      expect(vacio.ok).toBe(true);
      const empty = JSON.parse(vacio.output) as {
        ok: boolean;
        package: string;
        lock: { packages: number; integrity: boolean };
        unsafe: { forbidden: boolean; count: number; uses: unknown[] };
      };
      expect(empty.ok).toBe(true);
      expect(empty.package).toBe("pengu");
      expect(empty.lock).toEqual({ packages: 1, integrity: true });
      expect(empty.unsafe).toEqual({ forbidden: true, count: 0, uses: [] });

      mkdirSync(join(fixture.root, "src"), { recursive: true });
      writeFileSync(
        join(fixture.root, "src", "extra.pengu"),
        'extern "C"\n  crudo = (n: int) -> int\n\nmain = ->\n  unsafe\n    crudo(1)\n',
      );
      const conUso = audit_project(fixture.root, { cache: fixture.cache, unsafe: true, json: true });
      expect(conUso.ok).toBe(false);
      const parsed = JSON.parse(conUso.output) as {
        ok: boolean;
        unsafe: { forbidden: boolean; count: number; uses: { file: string; line: number; text: string }[] };
      };
      expect(parsed.ok).toBe(false);
      expect(parsed.unsafe.forbidden).toBe(true);
      expect(parsed.unsafe.count).toBe(2);
      expect(parsed.unsafe.uses.map((use) => `${use.file}:${use.line}`)).toEqual([
        "src/extra.pengu:1",
        "src/extra.pengu:5",
      ]);
    } finally {
      cleanup(fixture);
    }
  });
});
