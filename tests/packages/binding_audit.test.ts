// F9: la metadata `[binding]` fija el upstream y los `.d.pengu` generados.
// `pengu audit` verifica lo que está en disco y distingue lo declarativo.

import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run_audit } from "../../src/cli/audit_command.ts";
import { parse_args } from "../../src/cli/args.ts";
import { sha256_file, sha256_text, tree_checksum } from "../../src/packages/checksum.ts";
import { write_lock_file } from "../../src/packages/lock.ts";
import type { PackageLock } from "../../src/packages/lock.ts";

const DECLARATIVE_CHECKSUM = "sha256:" + "d".repeat(64);

interface Fixture {
  readonly root: string;
  readonly generated: string;
  readonly vendored_file: string;
}

interface FixtureOptions {
  readonly vendored?: boolean;
}

function manifest(checksum: string, generated: string, vendored: boolean): string {
  return `[package]
name = "bridge"
version = "0.1.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[binding]
upstream = "bridge"
version = "1.2.3"
source = "https://example.com/bridge-1.2.3.tar.gz"
checksum = "${checksum}"${vendored ? '\nvendored = "vendor/bridge"' : ""}

[binding.generated]
"bindings/bridge.d.pengu" = "${generated}"
`;
}

function empty_lock(manifest_text: string): PackageLock {
  return {
    lock_version: 1,
    manifest: sha256_text(manifest_text),
    root_requires: new Map(),
    root_dev_requires: new Map(),
    packages: new Map(),
  };
}

function setup(options: FixtureOptions = {}): Fixture {
  const root = mkdtempSync(join(tmpdir(), "pengu-binding-audit-"));
  mkdirSync(join(root, "bindings"), { recursive: true });
  const generated = join(root, "bindings", "bridge.d.pengu");
  writeFileSync(generated, "-- generado por pengu bindgen\nrealm bridge\n");

  let vendored_file = "";
  let checksum = DECLARATIVE_CHECKSUM;
  if (options.vendored !== false) {
    mkdirSync(join(root, "vendor", "bridge"), { recursive: true });
    vendored_file = join(root, "vendor", "bridge", "bridge.h");
    writeFileSync(vendored_file, "#define BRIDGE_VERSION 1\n");
    checksum = tree_checksum(join(root, "vendor", "bridge"));
  }

  const text = manifest(checksum, sha256_file(generated), options.vendored !== false);
  writeFileSync(join(root, "pengu.toml"), text);
  write_lock_file(root, empty_lock(text));
  return { root, generated, vendored_file };
}

interface MultiFixture {
  readonly root: string;
  readonly generated: string;
  readonly openssl_file: string;
}

interface MultiFixtureOptions {
  readonly openssl_vendored?: boolean;
}

function multi_manifest(
  openssl_checksum: string,
  openssl_vendored: boolean,
  libuv_checksum: string,
  generated: string,
): string {
  return `[package]
name = "tinta"
version = "0.2.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"
license = "Apache-2.0 AND MIT"

[binding]

[binding.upstreams.openssl]
upstream = "openssl"
version = "3.6.5"
source = "https://github.com/openssl/openssl/releases/tag/openssl-3.6.5"
checksum = "${openssl_checksum}"
license = "Apache-2.0"${openssl_vendored ? '\nvendored = "vendor/openssl"' : ""}

[binding.upstreams.libuv]
upstream = "libuv"
version = "1.53.0"
source = "https://github.com/libuv/libuv/releases/tag/v1.53.0"
checksum = "${libuv_checksum}"
license = "MIT"

[binding.generated]
"bindings/tinta.d.pengu" = "${generated}"
`;
}

function setup_multi(options: MultiFixtureOptions = {}): MultiFixture {
  const root = mkdtempSync(join(tmpdir(), "pengu-binding-multi-"));
  mkdirSync(join(root, "bindings"), { recursive: true });
  const generated = join(root, "bindings", "tinta.d.pengu");
  writeFileSync(generated, "-- generado por pengu bindgen\nrealm tinta\n");

  let openssl_checksum = DECLARATIVE_CHECKSUM;
  let openssl_file = "";
  if (options.openssl_vendored !== false) {
    mkdirSync(join(root, "vendor", "openssl"), { recursive: true });
    openssl_file = join(root, "vendor", "openssl", "openssl.h");
    writeFileSync(openssl_file, "#define OPENSSL_VERSION \"3.6.5\"\n");
    openssl_checksum = tree_checksum(join(root, "vendor", "openssl"));
  }

  const text = multi_manifest(openssl_checksum, options.openssl_vendored !== false, DECLARATIVE_CHECKSUM, sha256_file(generated));
  writeFileSync(join(root, "pengu.toml"), text);
  write_lock_file(root, empty_lock(text));
  return { root, generated, openssl_file };
}

function audit(root: string): ReturnType<typeof run_audit> {
  return run_audit(parse_args(["audit"]), root);
}

function cleanup(fixture: { readonly root: string }): void {
  rmSync(fixture.root, { recursive: true, force: true });
}

describe("auditoría de bindings nativos", () => {
  test("acepta metadata íntegra, árbol vendorizado y archivo generado", () => {
    const fixture = setup();
    try {
      const result = audit(fixture.root);
      expect(result.exit_code).toBe(0);
      expect(result.output).toContain("lock íntegro (0 paquete(s))");
      expect(result.output).toContain("binding «bridge» 1.2.3");
      expect(result.output).toContain("árbol vendorizado íntegro");
      expect(result.output).toContain("1/1 archivo(s) generado(s) íntegro(s)");
    } finally {
      cleanup(fixture);
    }
  });

  test("detecta un .d.pengu generado manipulado sin reescribirlo", () => {
    const fixture = setup();
    try {
      appendFileSync(fixture.generated, "-- manipulado\n");
      const result = audit(fixture.root);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("E0326");
      expect(result.output).toContain("no coincide con su checksum");
      expect(result.output).toContain("bindings/bridge.d.pengu");
      expect(result.output).toContain("esperado:");
      expect(result.output).toContain("actual:");
    } finally {
      cleanup(fixture);
    }
  });

  test("detecta un cambio en el árbol upstream vendorizado", () => {
    const fixture = setup();
    try {
      appendFileSync(fixture.vendored_file, "// cambiado\n");
      const result = audit(fixture.root);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("E0326");
      expect(result.output).toContain("árbol vendorizado");
      expect(result.output).toContain("no coincide con el checksum");
    } finally {
      cleanup(fixture);
    }
  });

  test("falla si el checksum declarado del upstream ya no coincide con el árbol", () => {
    const fixture = setup();
    try {
      const manifest_path = join(fixture.root, "pengu.toml");
      const original = readFileSync(manifest_path, "utf8");
      const changed = original.replace(/checksum = "sha256:[0-9a-f]+"/, `checksum = "sha256:${"e".repeat(64)}"`);
      expect(changed).not.toBe(original);
      writeFileSync(manifest_path, changed);
      write_lock_file(fixture.root, empty_lock(changed));
      const result = audit(fixture.root);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("E0326");
      expect(result.output).toContain("no coincide con el checksum");
    } finally {
      cleanup(fixture);
    }
  });

  test("falla si falta el archivo generado", () => {
    const fixture = setup();
    try {
      unlinkSync(fixture.generated);
      const result = audit(fixture.root);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("E0326");
      expect(result.output).toContain("falta el archivo generado");
      expect(result.output).toContain("bindings/bridge.d.pengu");
    } finally {
      cleanup(fixture);
    }
  });

  test("falla si falta el árbol vendorizado", () => {
    const fixture = setup();
    try {
      rmSync(join(fixture.root, "vendor"), { recursive: true, force: true });
      const result = audit(fixture.root);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("E0326");
      expect(result.output).toContain("falta el árbol vendorizado");
    } finally {
      cleanup(fixture);
    }
  });

  test("una metadata incompleta falla al parsear el manifiesto", () => {
    const fixture = setup();
    try {
      const text = manifest(DECLARATIVE_CHECKSUM, sha256_file(fixture.generated), true).replace(
        'upstream = "bridge"\n',
        "",
      );
      writeFileSync(join(fixture.root, "pengu.toml"), text);
      const result = audit(fixture.root);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("E0310");
      expect(result.output).toContain("falta la clave «upstream»");
    } finally {
      cleanup(fixture);
    }
  });

  test("sin fuente vendorizada el checksum del upstream es declarativo", () => {
    const fixture = setup({ vendored: false });
    try {
      const result = audit(fixture.root);
      expect(result.exit_code).toBe(0);
      expect(result.output).toContain("checksum de upstream declarativo");
      expect(result.output).toContain("1/1 archivo(s) generado(s) íntegro(s)");
    } finally {
      cleanup(fixture);
    }
  });

  test("audita cada upstream de un binding agregado sin ocultar el declarativo", () => {
    const fixture = setup_multi();
    try {
      const result = audit(fixture.root);
      expect(result.exit_code).toBe(0);
      expect(result.output).toContain("binding multi-upstream");
      expect(result.output).toContain("openssl 3.6.5 (árbol vendorizado íntegro)");
      expect(result.output).toContain(
        "libuv 1.53.0 (checksum de upstream declarativo (no se descarga))",
      );
      expect(result.output).toContain("1/1 archivo(s) generado(s) íntegro(s)");
    } finally {
      cleanup(fixture);
    }
  });

  test("detecta la manipulación del árbol de un upstream concreto", () => {
    const fixture = setup_multi();
    try {
      appendFileSync(fixture.openssl_file, "// cambiado\n");
      const result = audit(fixture.root);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("E0326");
      expect(result.output).toContain("árbol vendorizado");
      expect(result.output).toContain("id «openssl»");
      expect(result.output).toContain("no coincide con el checksum");
    } finally {
      cleanup(fixture);
    }
  });

  test("falla si falta el árbol de un upstream concreto", () => {
    const fixture = setup_multi();
    try {
      rmSync(join(fixture.root, "vendor", "openssl"), { recursive: true, force: true });
      const result = audit(fixture.root);
      expect(result.exit_code).toBe(1);
      expect(result.output).toContain("E0326");
      expect(result.output).toContain("falta el árbol vendorizado");
      expect(result.output).toContain("id «openssl»");
    } finally {
      cleanup(fixture);
    }
  });

  test("un binding agregado completamente declarativo se informa como tal", () => {
    const fixture = setup_multi({ openssl_vendored: false });
    try {
      const result = audit(fixture.root);
      expect(result.exit_code).toBe(0);
      expect(result.output).toContain("openssl 3.6.5 (checksum de upstream declarativo (no se descarga))");
      expect(result.output).toContain("libuv 1.53.0 (checksum de upstream declarativo (no se descarga))");
    } finally {
      cleanup(fixture);
    }
  });

  test("un proyecto sin [binding] conserva la auditoría de paquetes", () => {
    const root = mkdtempSync(join(tmpdir(), "pengu-package-audit-"));
    try {
      const text = `[package]
name = "plain"
version = "0.1.0"
entry = "src/main.pengu"
`;
      writeFileSync(join(root, "pengu.toml"), text);
      write_lock_file(root, empty_lock(text));
      const result = audit(root);
      expect(result.exit_code).toBe(0);
      expect(result.output).toBe("✓ lock íntegro (0 paquete(s))");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
