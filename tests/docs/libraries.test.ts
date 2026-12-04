// F10.0: el contrato de las familias oficiales no puede contradecir sus
// decisiones. Este test es deliberadamente documental: no exige que bruma,
// sello, eco o vela existan todavía, pero sí que la fase, las licencias, la
// separación puro/binding y el orden de entrega estén escritos.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  if (from < 0) throw new Error(`falta la sección: ${start}`);
  const to = text.indexOf(end, from + start.length);
  if (to < 0) throw new Error(`falta la sección de cierre: ${end}`);
  return text.slice(from, to);
}

const libraries = read("../../docs/libraries.md");
const f10 = between(
  libraries,
  "## 9. Fase 10 — familias de paquetes oficiales",
  "## 10. Fase 11 — red y observabilidad",
);
const families = between(f10, "### 9.4 Familias y decisiones de F10", "`tinta` (HTTP)");
const flat = f10.replace(/\s+/g, " ");

describe("docs/libraries.md — contrato F10.0", () => {
  test("declara las cuatro familias de F10 y deja tinta/umbral/faro para F11", () => {
    for (const family of ["bruma", "sello", "eco", "vela"]) {
      expect(families).toContain(`| \`${family}\` |`);
    }
    for (const future of ["tinta", "umbral", "faro"]) {
      expect(families).not.toContain(`| \`${future}\` |`);
    }
    expect(flat).toContain("`tinta`, `umbral` y `faro` no forman parte de F10");
    expect(flat).toContain("pasan a F11");
  });

  test("separa núcleo estándar, paquetes puros y bindings opcionales", () => {
    expect(f10).toContain("núcleo estándar");
    expect(f10).toContain("Paquete oficial puro");
    expect(f10).toContain("Binding oficial");
    expect(f10).toContain("no tiene *tree-shaking*");
    expect(f10).toContain("si el paquete de binding no está en el grafo, no");
    expect(f10).toContain("hay código nativo suyo");
  });

  test("fija la lista cerrada de licencias y rechaza copyleft fuerte", () => {
    for (const license of ["MIT", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "ISC"]) {
      expect(f10).toContain(license);
    }
    for (const rejected of ["GPL", "AGPL", "LGPL", "MPL", "SSPL"]) {
      expect(f10).toContain(rejected);
    }
    expect(flat).toContain("La lista anterior es cerrada");
    expect(f10).toContain("LICENSE");
    expect(f10).toContain("NOTICE");
    expect(f10).toContain("`pengu audit`");
  });

  test("bruma cubre JSON/TOML/CSV en puro y YAML solo como binding opcional", () => {
    expect(f10).toContain("JSON, TOML y CSV");
    expect(f10).toContain("`bruma-yaml`");
    expect(f10).toContain("libyaml");
    expect(f10).toContain("YAML no se implementa como parser puro en F10");
    expect(f10).toContain("binding opcional");
  });

  test("sello separa el núcleo puro de sus bindings", () => {
    expect(f10).toContain("El paquete `sello` es puro");
    expect(f10).toContain("SHA-256/512/SHA3-256");
    expect(f10).toContain("HMAC");
    expect(f10).toContain("HKDF");
    expect(f10).toContain("PBKDF2");
    expect(f10).toContain("UUID v4/v7");
    for (const binding of ["sello-tls", "sello-aes", "sello-sign"]) {
      expect(f10).toContain(`\`${binding}\``);
    }
    expect(f10).toContain("nunca puros");
  });

  test("existen las secciones de API y de completez por librería", () => {
    expect(f10).toContain("### 9.6 Contrato de API por librería");
    expect(f10).toContain("#### 9.6.1 `bruma` — serialización");
    expect(f10).toContain("#### 9.6.2 `sello` — criptografía");
    expect(f10).toContain("#### 9.6.3 `eco` — logs y eventos");
    expect(f10).toContain("#### 9.6.4 `vela` — configuración");
    expect(f10).toContain("### 9.7 Criterios de completez y aceptación");
    expect(f10).toContain("### 9.9 No objetivos de F10");
  });

  test("el orden F10.0–F10.7 es explícito y creciente", () => {
    const positions = Array.from({ length: 8 }, (_, index) => {
      const marker = `| F10.${index} |`;
      const position = f10.indexOf(marker);
      expect(position).toBeGreaterThan(-1);
      return position;
    });
    for (let index = 1; index < positions.length; index += 1) {
      expect(positions[index]).toBeGreaterThan(positions[index - 1] ?? -1);
    }
  });

  test("no inventa códigos de diagnóstico", () => {
    const catalog = read("../../docs/errors.md");
    const codes = [...f10.matchAll(/\bE\d{4}\b/g)].map((match) => match[0]);
    for (const code of codes) {
      expect(catalog).toContain(`| ${code} |`);
    }
  });
});

describe("README y CHANGELOG — enlaces de F10.0", () => {
  test("README describe las familias oficiales y enlaza el contrato", () => {
    const readme = read("../../README.md");
    expect(readme).toContain("docs/libraries.md");
    expect(readme).toContain("familias oficiales");
  });

  test("CHANGELOG registra F10.0 sin anunciar implementaciones", () => {
    const changelog = read("../../CHANGELOG.md");
    expect(changelog).toContain("## Fase 10: familias de paquetes oficiales");
    expect(changelog).toContain("F10.0");
    expect(changelog).toContain("no implementa");
  });
});
