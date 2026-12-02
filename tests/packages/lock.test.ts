// Lockfile: ida y vuelta byte a byte, orden y validación.

import { describe, expect, test } from "bun:test";
import { emit_lock, parse_lock } from "../../src/packages/lock.ts";
import type { PackageLock } from "../../src/packages/lock.ts";

const COMMIT_A = "a".repeat(40);
const COMMIT_B = "b".repeat(40);
const ID_A = "https://github.com/u/a#" + COMMIT_A + ":.";
const ID_B = "file:///tmp/b#" + COMMIT_B + ":paquetes/b";
const CHECKSUM_A = "sha256:" + "1".repeat(64);
const CHECKSUM_B = "sha256:" + "2".repeat(64);

function sample(): PackageLock {
  return {
    lock_version: 1,
    manifest: "sha256:" + "3".repeat(64),
    root_requires: new Map([
      ["zeta", ID_B],
      ["alfa", ID_A],
    ]),
    root_dev_requires: new Map([["dev", ID_B]]),
    packages: new Map([
      [
        ID_B,
        {
          id: ID_B,
          name: "b",
          source: "file:///tmp/b",
          ref: "main",
          version: "",
          commit: COMMIT_B,
          subpath: "paquetes/b",
          checksum: CHECKSUM_B,
          kind: "pengu",
          registry: "",
          requires: new Map([["a", ID_A]]),
        },
      ],
      [
        ID_A,
        {
          id: ID_A,
          name: "a",
          source: "https://github.com/u/a",
          ref: "v1.0.0",
          version: "1.0.0",
          commit: COMMIT_A,
          subpath: ".",
          checksum: CHECKSUM_A,
          kind: "cpp",
          registry: "file:///tmp/registry",
          requires: new Map(),
        },
      ],
    ]),
  };
}

describe("pengu.lock", () => {
  test("emite y parsea el mismo lock byte a byte", () => {
    const text = emit_lock(sample());
    const parsed = parse_lock("pengu.lock", text);
    if (!parsed.ok) throw new Error(parsed.diagnostics.map((item) => item.message).join("\n"));
    expect(emit_lock(parsed.lock)).toBe(text);
    expect(parsed.lock.packages.size).toBe(2);
    expect(parsed.lock.root_requires.get("alfa")).toBe(ID_A);
    expect(parsed.lock.packages.get(ID_B)?.requires.get("a")).toBe(ID_A);
    expect(parsed.lock.packages.get(ID_A)?.version).toBe("1.0.0");
    expect(parsed.lock.packages.get(ID_A)?.registry).toBe("file:///tmp/registry");
    expect(parsed.lock.packages.get(ID_B)?.registry).toBe("");
    expect(text).toContain('version = "1.0.0"');
    expect(text).toContain('registry = "file:///tmp/registry"');
  });

  test("un lock anterior sin version sigue siendo válido y se reemite igual", () => {
    const text = emit_lock(sample()).replace('version = "1.0.0"\n', "");
    const parsed = parse_lock("pengu.lock", text);
    if (!parsed.ok) throw new Error(parsed.diagnostics.map((item) => item.message).join("\n"));
    expect(parsed.lock.packages.get(ID_A)?.version).toBe("");
    expect(emit_lock(parsed.lock)).toBe(text);
  });

  test("ordena requerimientos y paquetes por clave", () => {
    const text = emit_lock(sample());
    expect(text.indexOf("alfa =")).toBeLessThan(text.indexOf("zeta ="));
    expect(text.indexOf("[packages.\"" + ID_B + "\"]")).toBeLessThan(
      text.indexOf("[packages.\"" + ID_A + "\"]"),
    );
  });

  test("rechaza versiones, checksums y claves desconocidas", () => {
    const text = emit_lock(sample());
    const wrong_version = text.replace("lock_version = 1", "lock_version = 2");
    const bad_checksum = text.replace(CHECKSUM_A, "sha256:1234");
    const bad_release = text.replace('version = "1.0.0"', 'version = "1.0"');
    const unknown = text.replace("kind = \"cpp\"", "kind = \"cpp\"\nextra = true");

    for (const broken of [wrong_version, bad_checksum, bad_release, unknown]) {
      const parsed = parse_lock("pengu.lock", broken);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.diagnostics[0]?.code).toBe("E0312");
    }
  });

  test("un TOML roto se reporta como E0312, no E0309", () => {
    const parsed = parse_lock("pengu.lock", "lock_version = \n");
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.diagnostics[0]?.code).toBe("E0312");
  });

  test("un lock vacío de paquetes sigue siendo válido", () => {
    const empty: PackageLock = {
      lock_version: 1,
      manifest: "sha256:" + "4".repeat(64),
      root_requires: new Map(),
      root_dev_requires: new Map(),
      packages: new Map(),
    };
    const text = emit_lock(empty);
    const parsed = parse_lock("pengu.lock", text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(emit_lock(parsed.lock)).toBe(text);
  });
});
