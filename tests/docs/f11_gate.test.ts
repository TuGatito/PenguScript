// F11.A.0: el contrato de red y observabilidad es deliberadamente documental:
// fija F11.A (núcleo puro sin red), F11.B (transporte y bindings), las firmas
// mínimas, las dependencias y los límites. Los artefactos de cada paquete se
// comprueban en `tests/packages/f11_integration.test.ts` cuando existan.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const packages = join(root, "packages");
const PACKAGES = ["tinta", "umbral", "faro"] as const;

function sources(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...sources(path));
    else if (entry.name.endsWith(".pengu")) found.push(path);
  }
  return found;
}

function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  if (from < 0) throw new Error(`falta la sección: ${start}`);
  const to = text.indexOf(end, from + start.length);
  if (to < 0) throw new Error(`falta la sección de cierre: ${end}`);
  return text.slice(from, to);
}

const libraries = read("../../docs/libraries.md");
const f11 = between(
  libraries,
  "## 10. Fase 11 — red y observabilidad",
  "## 11. Roadmap",
);
const flat = f11.replace(/\s+/g, " ");

describe("docs/libraries.md — contrato F11.A", () => {
  test("separa F11.A sin red de F11.B con transporte", () => {
    expect(f11).toContain("F11.A — núcleo puro sin red");
    expect(f11).toContain("F11.B — transporte y bindings");
    expect(flat).toContain("Sockets, TLS, HTTP/1.1 de wire, HTTP/2");
    expect(flat).toContain("No se crea `tinta-core`");
    expect(flat).toContain("`tinta` siguió siendo una sola librería");
  });

  test("declara las dependencias correctas y la pureza de los tres paquetes", () => {
    expect(f11).toContain("`umbral` depende del núcleo de `tinta`");
    expect(f11).toContain("`faro` no depende de `tinta` ni de `umbral`");
    for (const name of ["tinta", "umbral", "faro"]) {
      expect(f11).toContain(`\`${name}\``);
      expect(f11).toContain("kind = \"pengu\"");
    }
    expect(flat).toContain("sin `[native]`");
    expect(flat).toContain("sin `[binding]`");
    expect(flat).toContain("sin `extern` público");
    expect(flat).toContain("sin `raw<T>` público");
    expect(flat).toContain("sin exigir `unsafe`");
  });

  test("fija las API mínimas de tinta, umbral y faro", () => {
    for (const symbol of ["Method", "Url", "Headers", "Body", "Request", "Response", "HttpErrorKind", "HttpError"]) {
      expect(f11).toContain(`\`${symbol}\``);
    }
    for (const symbol of ["Router", "Route", "Params", "Context", "Handler", "Middleware", "RouteError", "MatchResult"]) {
      expect(f11).toContain(`\`${symbol}\``);
    }
    for (const symbol of ["Attributes", "Counter", "Gauge", "Histogram", "Meter", "Span", "Tracer", "Exporter", "MetricKind", "Unit", "FaroErrorKind"]) {
      expect(f11).toContain(`\`${symbol}\``);
    }
    for (const method of ["url_parse", "url_join", "url_encode", "url_decode", "get_all", "with_header", "with_body"]) {
      expect(f11).toContain(`\`${method}`);
    }
    for (const method of ["group", "use", "mount", "not_found", "method_not_allowed", "error_handler", "match"]) {
      expect(f11).toContain(`\`${method}`);
    }
    for (const method of ["start_span", "end_span", "flush", "shutdown"]) {
      expect(f11).toContain(`\`${method}`);
    }
    expect(f11).toContain("export");
    expect(f11).toContain("record_error");
  });

  test("fija matching, HEAD/OPTIONS, 404/405 y middleware en orden", () => {
    expect(flat).toContain("estático > parámetro > wildcard");
    expect(flat).toContain("`HEAD` cae sobre la ruta `GET`");
    expect(flat).toContain("`OPTIONS` es automático");
    expect(flat).toContain("404 y 405 son estados distintos");
    expect(flat).toContain("middleware se ejecuta **en orden de registro antes del handler**");
  });

  test("fija límites de faro y exportadores sin red", () => {
    expect(flat).toContain("`json_exporter`");
    expect(flat).toContain("`memory_exporter`");
    expect(flat).toContain("32 pares");
    expect(flat).toContain("1024 series");
    expect(flat).toContain("redactan por nombre de clave");
    expect(flat).toContain("No hay Prometheus, OTLP, StatsD");
  });

  test("el contrato conserva su alcance histórico y la fase queda completada", () => {
    expect(f11).toContain("No implementa paquetes");
    expect(f11).toContain("No se empieza un corte si el anterior no ha cerrado su puerta");
    expect(f11).toContain("**Completado**");
    expect(f11).toContain("F11.A.4");
  });
});

describe("puerta F11.A — paquetes puros y dependencias", () => {
  for (const name of PACKAGES) {
    test(`${name} conserva sus artefactos y límites de capa`, () => {
      const directory = join(packages, name);
      const manifest = readFileSync(join(directory, "pengu.toml"), "utf8");
      if (name === "faro") {
        expect(manifest).toContain('kind = "pengu"');
        for (const forbidden of ["[native]", "[binding]", "c_sources", "static_libs", "shared_libs", "[dependencies"]) {
          expect(manifest).not.toContain(forbidden);
        }
      } else if (name === "tinta") {
        expect(manifest).toContain('kind = "hybrid"');
        expect(manifest).toContain("[native]");
        expect(manifest).toContain("c_sources");
        expect(manifest).toContain("[binding]");
        expect(manifest).toContain("[binding.upstreams.openssl]");
      } else {
        expect(manifest).toContain('kind = "hybrid"');
        expect(manifest).toContain("[targets.cpp]");
        expect(manifest).toContain("[targets.js]");
        for (const forbidden of ["[native]", "[binding]", "c_sources", "static_libs", "shared_libs", "[dependencies"]) {
          expect(manifest).not.toContain(forbidden);
        }
      }
      for (const file of sources(join(directory, "src"))) {
        for (const line of readFileSync(file, "utf8").split("\n")) {
          if (line.trimStart().startsWith("--")) continue;
          expect(line).not.toContain("raw<");
          expect(line).not.toContain("extern ");
          if (name !== "tinta") expect(line).not.toContain("unsafe");
        }
      }
      for (const artifact of ["LICENSE", "README.md", "pengu.lock", "docs/api.md", "benchmarks/bench.pengu"]) {
        expect(existsSync(join(directory, artifact))).toBe(true);
      }
      expect(readdirSync(join(directory, "examples")).some((entry) => entry.endsWith(".pengu"))).toBe(true);
    });
  }

  test("el núcleo de tinta no contiene red y umbral/faro respetan la dirección de dependencia", () => {
    // El cliente y el shim viven en la capa C++; el núcleo portable debe seguir
    // sin sockets, TLS ni dependencias de umbral/faro.
    for (const name of ["base", "types", "headers", "url_support", "url", "body", "message", "redirect", "tinta", "js"]) {
      const text = readFileSync(join(packages, "tinta", "src", `${name}.pengu`), "utf8");
      for (const line of text.split("\n")) {
        if (line.trimStart().startsWith("--")) continue;
        for (const forbidden of ["socket", "connect(", "listen(", "accept(", "TlsStream", "../../umbral", "../../faro"]) {
          expect(line).not.toContain(forbidden);
        }
      }
    }
    const umbral_sources = sources(join(packages, "umbral", "src")).map((file) => readFileSync(file, "utf8"));
    expect(umbral_sources.some((text) => text.includes("../../tinta/src/tinta"))).toBe(true);
    expect(umbral_sources.some((text) => text.includes("../../faro"))).toBe(false);
    const faro_sources = sources(join(packages, "faro", "src")).map((file) => readFileSync(file, "utf8"));
    expect(faro_sources.some((text) => text.includes("../../tinta"))).toBe(false);
    expect(faro_sources.some((text) => text.includes("../../umbral"))).toBe(false);
  });

  test("la puerta y el runner agregado existen y son reproducibles", () => {
    expect(f11).toContain("### 10.10 Puerta de librerías F11.A");
    expect(f11).toContain("| Paquete | Tipo | Dependencia | C++ / JS | Auditoría | Benchmark y pruebas | Límite conocido |");
    const script = join(root, "scripts", "bench_f11.sh");
    expect(existsSync(script)).toBe(true);
    expect((statSync(script).mode & 0o111) !== 0).toBe(true);
    const text = readFileSync(script, "utf8");
    for (const name of PACKAGES) expect(text).toContain(`  ${name}`);
    expect(text).toContain("benchmarks/bench.pengu");
  });
});

describe("README y CHANGELOG — contrato F11.A.0", () => {
  test("README enlaza el contrato y no promete transporte", () => {
    const readme = read("../../README.md");
    expect(readme).toContain("F11.A is complete");
    expect(readme).toContain("docs/libraries.md#10-fase-11--red-y-observabilidad");
    expect(readme).toContain("without sockets or TLS");
  });

  test("CHANGELOG registra el contrato sin implementar F11.B", () => {
    const changelog = read("../../CHANGELOG.md");
    expect(changelog).toContain("## Fase 11.A.0: contrato");
    expect(changelog).toContain("No implementa ninguna API en este corte");
    expect(changelog).toContain("transporte y bindings");
  });
});
