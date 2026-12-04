// F10.7: puerta de librerías 1.0. Verifica la separación puro/binding, la
// fijación de upstreams, los artefactos mínimos y que la documentación no
// anuncie la fase sin sus límites. No ejecuta benchmarks ni audits: eso lo
// hacen las suites de cada paquete y `scripts/bench_f10.sh`.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const packages = join(root, "packages");
const read = (path: string): string => readFileSync(path, "utf8");

const PURE = ["bruma", "sello", "eco", "vela"] as const;
const BINDINGS = ["bruma-yaml", "sello-aes", "sello-sign", "sello-tls"] as const;

function sources(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...sources(path));
    else if (entry.name.endsWith(".pengu")) found.push(path);
  }
  return found;
}

describe("puerta F10.7 — paquetes puros", () => {
  for (const name of PURE) {
    test(`${name} no declara ni expone código nativo`, () => {
      const directory = join(packages, name);
      const manifest = read(join(directory, "pengu.toml"));
      expect(manifest).toContain('kind = "pengu"');
      for (const forbidden of ["[native]", "[binding]", "c_sources", "static_libs", "shared_libs", "[dependencies"]) {
        expect(manifest).not.toContain(forbidden);
      }
      for (const file of sources(join(directory, "src"))) {
        for (const line of read(file).split("\n")) {
          if (line.trimStart().startsWith("--")) continue;
          expect(line).not.toContain("raw<");
          expect(line).not.toContain("extern ");
          expect(line).not.toContain("unsafe");
        }
      }
      for (const artifact of ["LICENSE", "README.md", "pengu.lock", "docs/api.md", "benchmarks/bench.pengu"]) {
        expect(existsSync(join(directory, artifact))).toBe(true);
      }
      expect(readdirSync(join(directory, "examples")).some((entry) => entry.endsWith(".pengu"))).toBe(true);
    });
  }
});

describe("puerta F10.7 — bindings opcionales", () => {
  for (const name of BINDINGS) {
    test(`${name} fija su upstream y conserva su licencia`, () => {
      const directory = join(packages, name);
      const manifest = read(join(directory, "pengu.toml"));
      expect(manifest).toContain('kind = "cpp"');
      expect(manifest).toContain("[binding]");
      expect(manifest).toMatch(/upstream = "[^"]+"/);
      expect(manifest).toMatch(/version = "\d+\.\d+\.\d+"/);
      expect(manifest).toMatch(/source = "https?:\/\//);
      expect(manifest).toMatch(/checksum = "sha256:[0-9a-f]{64}"/);
      expect(manifest).toContain("[binding.generated]");
      expect(manifest).toMatch(/\.d\.pengu" = "sha256:[0-9a-f]{64}"/);
      if (name === "bruma-yaml") expect(manifest).toContain('vendored = "vendor/libyaml"');
      else expect(manifest).not.toContain("vendored =");

      for (const artifact of ["LICENSE", "NOTICE", "README.md", "pengu.lock", "docs/api.md", "benchmarks/bench.pengu"]) {
        expect(existsSync(join(directory, artifact))).toBe(true);
      }
      expect(readdirSync(join(directory, "examples")).some((entry) => entry.endsWith(".pengu"))).toBe(true);
      expect(readdirSync(join(directory, "bindings")).length).toBeGreaterThan(0);
    });
  }
});

describe("puerta F10.7 — documentación y runner", () => {
  test("docs/libraries.md publica estado, matriz, límites y comandos", () => {
    const text = read(join(root, "docs", "libraries.md"));
    expect(text).toContain("F10.7 completado");
    expect(text).toContain("Implementación F10.7");
    expect(text).toContain("### 9.10 Puerta de librerías 1.0 para F10");
    expect(text).toContain("| Paquete | Tipo | Licencia | Fijación | C++ / JS | Auditoría | Benchmark y pruebas | Límite conocido |");
    for (const name of [...PURE, ...BINDINGS]) expect(text).toContain(`| \`${name}\` |`);
    expect(text).toContain("Los benchmarks no publican cifras universales");
    expect(text).toContain("E0812");
  });

  test("README y CHANGELOG anuncian F10.7 sin prometer el servidor TLS", () => {
    const readme = read(join(root, "README.md"));
    expect(readme).toContain("F10.7");
    expect(readme).toContain("scripts/bench_f10.sh");
    const changelog = read(join(root, "CHANGELOG.md"));
    expect(changelog).toContain("F10.7");
    expect(changelog).toContain("servidor TLS");
  });

  test("el runner agregado existe y es ejecutable", () => {
    const script = join(root, "scripts", "bench_f10.sh");
    expect(existsSync(script)).toBe(true);
    expect((statSync(script).mode & 0o111) !== 0).toBe(true);
    const text = read(script);
    for (const name of [...PURE, ...BINDINGS]) expect(text).toContain(`  ${name}`);
    expect(text).toContain("packages/$paquete");
    expect(text).toContain("benchmarks/bench.pengu");
  });
});
