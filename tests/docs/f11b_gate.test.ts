// F11.B.6f: la puerta final de F11.B no se acepta por compilar. Este test
// fija las afirmaciones que se pueden comprobar sin red ni toolchain nativo:
// estado de cierre, upstreams y métricas de auditoría, secciones de la puerta,
// decisión sobre c-ares, límites explícitos y ausencia de texto obsoleto o de
// promesas de capacidades que no existen.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  if (from < 0) throw new Error(`falta la sección: ${start}`);
  const to = text.indexOf(end, from + start.length);
  if (to < 0) throw new Error(`falta la sección de cierre: ${end}`);
  return text.slice(from, to);
}

const libraries = read("../../docs/libraries.md");
const f11b = between(libraries, "### 10.11 Fase 11.B — contrato de", "## 11. Roadmap");
const flat = f11b.replace(/\s+/g, " ");
const bindings = read("../../docs/bindings.md");
const javascript = read("../../docs/javascript.md");
const javascript_flat = javascript.replace(/\s+/g, " ");
const readme = read("../../README.md");
const changelog = read("../../CHANGELOG.md");
const tinta_readme = read("../../packages/tinta/README.md");
const tinta_manifest = read("../../packages/tinta/pengu.toml");
const scripts_readme = read("../../scripts/README.md");
const errors = read("../../docs/errors.md");

describe("docs/libraries.md — cierre de F11.B", () => {
  test("declara F11.B completada y la puerta B.6f cerrada", () => {
    expect(libraries).toContain("F11.B completada con la puerta");
    expect(f11b).toContain("F11.B completada; la puerta B.6f está cerrada");
    expect(f11b).toContain("#### 10.11.40 F11.B.6f — puerta final y cierre de F11.B");
    expect(flat).toContain("F11.B queda cerrada con la puerta B.6f");
  });

  test("la auditoría de puerta conserva cada afirmación y su límite de CI", () => {
    const gate = between(f11b, "##### Auditoría de la puerta B.6", "##### Integración local multi-protocolo");
    const gate_lower = gate.toLowerCase();
    for (const claim of [
      "curl --http3-only",
      "límites, timeouts, certificado/hostname y cierre",
      "qvalues",
      "comodín",
      "cabeceras malformadas",
      "head/204/304",
      "hooks desactivados por defecto",
      "desbordamiento",
      "multi-upstream",
      "8/8",
    ]) {
      expect(gate_lower).toContain(claim);
    }
    expect(gate).toContain("OpenSSL >= 3.5");
    expect(gate).toContain("CI de Ubuntu no garantiza");
    expect(gate).toContain("http3_unsupported");
    expect(gate).toContain("no finge interop");
  });

  test("documenta la integración local y el benchmark agregado", () => {
    const integration = between(f11b, "##### Integración local multi-protocolo", "##### Decisión sobre c-ares");
    for (const surface of [
      "HTTP/1.1",
      "HTTP/2",
      "HTTP/3",
      "WebSocket",
      "SSE",
      "multipart",
      "compresión",
      "streaming de petición",
      "hooks",
    ]) {
      expect(integration).toContain(surface);
    }
    expect(integration).toContain("tests/packages/f11b_integration.test.ts");
    expect(integration).toContain("h3_fallback");
    expect(flat).toContain("scripts/bench_f11b.sh");
  });

  test("decide c-ares de forma explícita sin fingir que existe", () => {
    const decision = between(f11b, "##### Decisión sobre c-ares", "##### Cobertura final");
    expect(decision).toContain("c-ares se difiere a F12");
    expect(decision).toContain("getaddrinfo");
    expect(decision).toContain("no existe `DnsOptions`");
    expect(decision).toContain("no se declara `[binding.upstreams.c-ares]`");
    expect(decision).toContain("resolver a medias");
    expect(f11b).not.toContain("c-ares y la puerta final de B.6 siguen fuera de B.6e");
  });

  test("enumera los límites que permanecen y no los presenta como implementados", () => {
    const limits = between(f11b, "##### Límites que F11.B deja explícitos", "##### Handoff a F12");
    for (const limit of [
      "No hay handler concurrente",
      "No hay reactor no bloqueante",
      "multiplexación de peticiones",
      "0-RTT",
      "migración de",
      "push",
      "prioridades",
      "mTLS de servidor",
      "streaming de respuesta o de\n  petición",
      "compresión de servidor es bufferizada",
      "no existen en JavaScript",
    ]) {
      expect(limits).toContain(limit);
    }
    expect(flat).toContain("Ninguna de esas piezas se anuncia como implementada en F11.B");
  });

  test("no conserva texto de B.6 pendiente ni promete HTTP/3 donde no lo hay", () => {
    expect(f11b).not.toContain("F11.B queda pendiente");
    expect(f11b).not.toContain("B.6 pendiente");
    expect(f11b).not.toContain("siguen fuera de B.6e");
    expect(f11b).not.toContain("no hay HTTP/3");
    expect(flat).toContain("No se implementan");
  });

  test("los códigos E0xxx citados existen en docs/errors.md", () => {
    const codes = [...(f11b + bindings).matchAll(/\bE\d{4}\b/g)].map((match) => match[0]);
    for (const code of new Set(codes)) {
      expect(errors).toContain(`| ${code} |`);
    }
  });
});

describe("upstreams y manifiesto — ocho entradas reales", () => {
  test("el manifiesto fija exactamente ocho upstreams y no declara libuv ni c-ares", () => {
    const ids = [...tinta_manifest.matchAll(/^\[binding\.upstreams\.([a-z0-9_-]+)\]$/gm)].map((match) => match[1]);
    expect(ids.sort()).toEqual([
      "brotli",
      "llhttp",
      "nghttp2",
      "nghttp3",
      "ngtcp2",
      "openssl",
      "zlib",
      "zstd",
    ]);
    expect(tinta_manifest).not.toContain("[binding.upstreams.libuv]");
    expect(tinta_manifest).not.toContain("[binding.upstreams.c-ares]");
    const generated = [...tinta_manifest.matchAll(/^"bindings\/tinta\/[^"]+\.d\.pengu" = "sha256:[0-9a-f]{64}"$/gm)];
    expect(generated.length).toBe(8);
  });

  test("la documentación nombra los ocho upstreams y sus métricas", () => {
    for (const upstream of ["openssl", "zlib", "brotli", "zstd", "llhttp", "nghttp2", "ngtcp2", "nghttp3"]) {
      expect(f11b).toContain(`\`${upstream}\``);
    }
    expect(flat.toLowerCase()).toContain("ocho upstreams");
    expect(flat).toContain("8/8");
    expect(flat).toContain("árbol vendorizado íntegro");
    expect(flat).toContain("checksums declarativos");
    expect(bindings).toContain("ocho upstreams");
    expect(bindings).toContain("8/8");
  });

  test("libuv, c-ares e IDNA quedan como no enlazados o no implementados", () => {
    expect(flat).toContain("`libuv` no se enlaza");
    expect(flat).toContain("`c-ares` no se enlaza");
    expect(flat).toContain("IDNA/punycode no está implementado");
    expect(bindings).toContain("`libuv` no se enlaza");
    expect(bindings).toContain("`c-ares` se difiere a F12");
    expect(bindings).toContain("IDNA/punycode no está implementado");
  });
});

describe("README, CHANGELOG, JavaScript y scripts", () => {
  test("README refleja el cierre y el benchmark agregado", () => {
    expect(readme).toContain("F11.B.6f closes the phase.");
    expect(readme).toContain("scripts/bench_f11b.sh");
    expect(readme).toContain("c-ares is deferred to F12.");
    expect(readme).not.toContain("no hay HTTP/3");
  });

  test("CHANGELOG registra B.6f y los límites", () => {
    expect(changelog).toContain("## Fase 11.B.6f: puerta final y cierre de F11.B");
    expect(changelog).toContain("tests/packages/f11b_integration.test.ts");
    expect(changelog).toContain("c-ares");
    expect(changelog).toContain("F12");
  });

  test("docs/javascript.md no promete un cliente fetch de tinta ni paridad falsa", () => {
    expect(javascript_flat).toContain("F11.B.6f");
    expect(javascript_flat).toContain("sin un wrapper de cliente");
    expect(javascript_flat).toContain("c-ares se difiere a F12");
    expect(javascript_flat).not.toContain("llegará en un corte posterior");
  });

  test("el README de tinta declara el cierre y sus límites", () => {
    expect(tinta_readme).toContain("F11.B.6f: F11.B queda cerrada");
    expect(tinta_readme).toContain("c-ares/DNS asíncrono");
    expect(tinta_readme).toContain("scripts/bench_f11b.sh");
  });

  test("existen el runner agregado y la integración local", () => {
    const bench = join(root, "scripts", "bench_f11b.sh");
    expect(existsSync(bench)).toBe(true);
    expect((statSync(bench).mode & 0o111) !== 0).toBe(true);
    const text = readFileSync(bench, "utf8");
    for (const surface of ["HTTP/1.1", "HTTP/2", "HTTP/3", "WebSocket", "SSE", "multipart", "hooks"]) {
      expect(text).toContain(surface);
    }
    expect(existsSync(join(root, "tests", "packages", "f11b_integration.test.ts"))).toBe(true);
    expect(scripts_readme).toContain("bench_f11b.sh");
  });
});
