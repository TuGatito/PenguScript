// Contrato de release: tag contra VERSION, matriz de binarios y jobs de CI.
//
// Sin parser YAML: se leen los archivos como texto y se comprueban bloques
// acotados. Así el test no añade dependencias ni interpreta YAML a medias.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION } from "../../src/version.ts";
import {
  RELEASE_TARGETS,
  artifact_name,
  bun_target,
  validate_release_tag,
} from "../../scripts/release_contract.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), "utf8");

function job_block(workflow: string, job: string): string {
  const marker = `\n  ${job}:\n`;
  const start = workflow.indexOf(marker);
  if (start === -1) throw new Error(`no existe el job «${job}»`);
  const rest = workflow.slice(start + marker.length);
  const next = rest.search(/\n  [A-Za-z0-9_-]+:\n/);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("contrato de tag", () => {
  test("acepta exactamente vX.Y.Z cuando coincide con VERSION", () => {
    const check = validate_release_tag(`v${VERSION}`);
    expect(check).toEqual({ ok: true, tag: `v${VERSION}`, version: VERSION });
  });

  test("rechaza un tag cuya versión no es VERSION", () => {
    const check = validate_release_tag("v999.999.999");
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.message).toContain("no coincide con VERSION");
  });

  test("rechaza tags mal formados o con sufijos", () => {
    for (const tag of ["0.1.0", "v0.1", "v0.1.0.0", "v0.1.0-rc.1", "release-v0.1.0"]) {
      expect(validate_release_tag(tag).ok).toBe(false);
    }
  });

  test("el CLI de validación sale con 0 solo con el tag correcto", () => {
    const valid = spawnSync(
      process.execPath,
      [join(root, "scripts/release_contract.ts"), "--check-tag", `v${VERSION}`],
      { encoding: "utf8" },
    );
    expect(valid.status).toBe(0);
    expect(valid.stdout).toContain(VERSION);

    const invalid = spawnSync(
      process.execPath,
      [join(root, "scripts/release_contract.ts"), "--check-tag", "v999.999.999"],
      { encoding: "utf8" },
    );
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain("no coincide con VERSION");
  });
});

describe("matriz de targets", () => {
  test("publica los cinco targets documentados, sin duplicados", () => {
    expect(RELEASE_TARGETS).toEqual([
      "linux-x64",
      "linux-arm64",
      "darwin-x64",
      "darwin-arm64",
      "windows-x64",
    ]);
    expect(new Set(RELEASE_TARGETS).size).toBe(RELEASE_TARGETS.length);
  });

  test("cada target mapea al prefijo bun- y a un artefacto determinista", () => {
    for (const target of RELEASE_TARGETS) {
      expect(bun_target(target)).toBe(`bun-${target}`);
      const name = artifact_name(target, VERSION);
      expect(name).toBe(`pengu-${VERSION}-${target}${target === "windows-x64" ? ".exe" : ""}`);
    }
  });

  test("el script de build rechaza un target desconocido sin compilar", () => {
    const result = spawnSync(
      process.execPath,
      [join(root, "scripts/build_release.ts"), "--target", "plan9-x64"],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("target desconocido");
  });
});

describe("workflow de release", () => {
  const release = read(".github/workflows/release.yml");

  test("solo se dispara con tags v* y tiene contents: write", () => {
    expect(release).toContain("on:\n  push:\n    tags:\n      - \"v*\"");
    expect(release).not.toContain("pull_request");
    expect(release).not.toMatch(/branches:\s*\[main\]/);
    expect(release).not.toMatch(/branches:\s*\n\s*-\s*main/);
    expect(release).toContain("permissions:\n  contents: write");
  });

  test("valida el tag contra src/version.ts antes de construir", () => {
    const validate = job_block(release, "validate");
    expect(validate).toContain("scripts/release_contract.ts --check-tag");
    expect(validate).toContain("GITHUB_REF_NAME");
    expect(job_block(release, "build")).toContain("needs: validate");
  });

  test("construye cada target con Bun 1.4.5 y sube su artefacto", () => {
    const build = job_block(release, "build");
    for (const target of RELEASE_TARGETS) expect(build).toContain(target);
    expect(build).toContain("scripts/build_release.ts --target ${{ matrix.target }}");
    expect(build).toContain("actions/upload-artifact@v4");
    expect(build).toContain("if: matrix.target == 'linux-x64'");
    expect(release.match(/bun-version:\s*1\.4\.5/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  test("adjunta los artefactos y los checksums al GitHub Release del tag", () => {
    const publish = job_block(release, "publish");
    expect(publish).toContain("needs: build");
    expect(publish).toContain("actions/download-artifact@v4");
    expect(publish).toContain("merge-multiple: true");
    expect(publish).toContain("sha256sum");
    expect(publish).toContain("gh release create");
    expect(publish).toContain("gh release upload");
    expect(publish).toContain("--clobber");
  });
});

describe("CI multiplataforma", () => {
  const ci = read(".github/workflows/ci.yml");

  test("macOS ejecuta typecheck, test:docs y CLI sin suite nativa", () => {
    const macos = job_block(ci, "quality-macos");
    expect(macos).toContain("runs-on: macos-latest");
    expect(macos).toContain("bun run typecheck");
    expect(macos).toContain("bun run test:docs");
    expect(macos).toContain("src/main.ts check examples/010_hello/main.pengu");
    expect(macos).not.toContain("test:shard");
  });

  test("Windows ejecuta typecheck y la parte portable de documentos", () => {
    const windows = job_block(ci, "quality-windows");
    expect(windows).toContain("runs-on: windows-latest");
    expect(windows).toContain("bun run typecheck");
    expect(windows).toContain("bun run test:docs:portable");
    expect(windows).not.toContain("bun run test:docs\n");
    expect(windows).toContain("src/main.ts check examples/010_hello/main.pengu");
    expect(windows).not.toContain("test:shard");
  });

  test("Linux conserva la suite completa y el smoke de C++/JavaScript", () => {
    const shards = job_block(ci, "tests");
    expect(shards).toContain("runs-on: ubuntu-latest");
    expect(shards).toContain("bun run test:shard");
    const smoke = job_block(ci, "smoke");
    expect(smoke).toContain("runs-on: ubuntu-latest");
    expect(smoke).toContain("--target js");
  });
});

describe("documentación de releases", () => {
  test("docs/releases.md describe proceso, artefactos y límites", () => {
    const docs = read("docs/releases.md");
    for (const needle of [
      "vX.Y.Z",
      "src/version.ts",
      "scripts/build_release.ts",
      "linux-x64",
      "linux-arm64",
      "darwin-x64",
      "darwin-arm64",
      "windows-x64",
      "SHA256SUMS",
      "firma",
      "notarización",
      "no crea",
    ]) {
      expect(docs).toContain(needle);
    }
  });

  test("README enlaza la guía de releases", () => {
    expect(read("README.md")).toContain("docs/releases.md");
  });
});
