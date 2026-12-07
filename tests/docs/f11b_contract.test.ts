// F11.B.0: el contrato de `tinta` completa es documental. Este test fija las
// decisiones que B.1 no puede cambiar sin actualizar la documentación: paridad
// funcional, no objetivos, fases, licencias, metadata multi-upstream y la
// frontera híbrida (servidor solo C++, cliente JS con fetch, sin async/await).

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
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
const f11b = between(
  libraries,
  "### 10.11 Fase 11.B — contrato de",
  "## 11. Roadmap",
);
const flat = f11b.replace(/\s+/g, " ");
const bindings = read("../../docs/bindings.md");
const bindings_flat = bindings.replace(/\s+/g, " ");
const errors = read("../../docs/errors.md");
const javascript = read("../../docs/javascript.md");
const javascript_flat = javascript.replace(/\s+/g, " ");
const readme = read("../../README.md");
const agents = read("../../AGENTS.md");
const changelog = read("../../CHANGELOG.md");

describe("docs/libraries.md — contrato F11.B.0", () => {
  test("fija la matriz de paridad frente a Node, Python y Go", () => {
    for (const capability of [
      "HTTP/1.1",
      "HTTP/2",
      "HTTP/3",
      "TLS 1.2/1.3",
      "mTLS",
      "WebSocket",
      "SSE",
      "Streaming",
      "Backpressure",
      "Cookies",
      "Redirects",
      "Proxy",
      "Compresión",
      "Multipart",
      "Pooling",
      "Límites",
      "Graceful shutdown",
      "Observabilidad",
    ]) {
      expect(f11b).toContain(`| ${capability} |`);
    }
    expect(flat).toContain("Node.js / undici");
    expect(flat).toContain("Python (stdlib / httpx)");
    expect(flat).toContain("Go (`net/http`)");
    expect(flat).toContain("paridad es funcional, no de API ni de rendimiento");
  });

  test("declara los no objetivos sin ambigüedad", () => {
    expect(f11b).toContain("HTTP/2 push");
    expect(f11b).toContain("FTP, SMTP, WebDAV");
    expect(f11b).toContain("Servidor HTTP en JavaScript");
    expect(f11b).toContain("`async/await` en C++");
    expect(flat).toContain("no existe");
    expect(flat).toContain("responde `E0812`");
    expect(flat).toContain("ni sintaxis asíncrona");
  });

  test("ordena las fases B.0–B.6 con puertas de salida", () => {
    const phase_table = between(f11b, "#### 10.11.4", "#### 10.11.5");
    const positions = Array.from({ length: 7 }, (_, index) => {
      const marker = `| B.${index} |`;
      const position = phase_table.indexOf(marker);
      expect(position).toBeGreaterThan(-1);
      return position;
    });
    for (let index = 1; index < positions.length; index += 1) {
      expect(positions[index]).toBeGreaterThan(positions[index - 1] ?? -1);
    }
    for (const phase of ["B.0", "B.1", "B.2", "B.3", "B.4", "B.5", "B.6"]) {
      expect(f11b).toContain(phase);
    }
    expect(flat).toContain("No se empieza un corte si el anterior no ha cerrado su puerta");
  });

  test("fija la API de alto nivel sin prometer implementación", () => {
    for (const symbol of [
      "Client",
      "ClientConfig",
      "RequestOptions",
      "ResponseStream",
      "Server",
      "ServerConfig",
      "ConnectionInfo",
      "TlsOptions",
      "ServerTlsOptions",
      "Cookie",
      "CookieJar",
      "Proxy",
      "RedirectPolicy",
      "Compression",
      "Multipart",
      "WebSocket",
      "SseEvent",
      "SseReader",
      "Limits",
      "TransportErrorKind",
      "TransportError",
    ]) {
      expect(f11b).toContain(`\`${symbol}\``);
    }
    expect(flat).toContain("no hay cliente, servidor, pool ni cookie jar globales");
    expect(flat).toContain("no tiene un flag “inseguro”");
  });

  test("fija concurrencia, backpressure y límites explícitos", () => {
    expect(flat).toContain("cliente C++ es bloqueante");
    expect(flat).toContain("event loop basado en libuv");
    expect(flat).toContain("pool de workers");
    expect(flat).toContain("Nunca se crean hilos por conexión");
    expect(flat).toContain("`WouldBlock`");
    expect(flat).toContain("Running → Draining → Stopped");
    for (const limit of ["8 KiB", "64 KiB", "16 MiB", "1024", "128", "10 s", "60 s", "90 s"]) {
      expect(f11b).toContain(limit);
    }
    expect(flat).toContain("superarlos devuelve");
    expect(flat).toContain("nunca trunca en silencio");
  });

  test("declara tinta y umbral híbridos y faro puro", () => {
    expect(flat).toContain("`tinta` sigue siendo **una sola librería**");
    expect(flat).toContain("`kind = \"hybrid\"`");
    expect(flat).toContain("`umbral` también pasa a `kind = \"hybrid\"`");
    expect(flat).toContain("`faro` sigue siendo `kind = \"pengu\"`");
    expect(flat).toContain("el código nativo vive en `tinta`");
    expect(flat).toContain("No se crea `tinta-core`");
  });

  test("el servidor JS y async/await C++ quedan fuera", () => {
    expect(flat).toContain("servidor HTTP es solo C++");
    expect(flat).toContain("No hay capa de transporte propia en F11.B");
    expect(flat).toContain("el host usa su `fetch` directamente");
    expect(flat).toContain("no se añade `async/await` a C++");
    expect(flat).toContain("Las APIs de servidor son solo C++");
    expect(javascript_flat).toContain("F11.B: `tinta` híbrida en JavaScript");
    expect(javascript_flat).toContain("el cliente HTTP/1.1 nativo es exclusivo de C++");
    expect(javascript_flat).toContain("solo expone ese núcleo");
    expect(javascript_flat).toContain("responderán `E0812`");
  });

  test("documenta la tabla de upstreams con licencias y sin checksums inventados", () => {
    for (const upstream of [
      "OpenSSL 3",
      "libuv",
      "llhttp",
      "nghttp2",
      "nghttp3",
      "ngtcp2",
      "zlib",
      "Brotli",
      "Zstandard",
      "c-ares",
      "IDNA/punycode",
    ]) {
      expect(f11b).toContain(upstream);
    }
    expect(f11b).toContain("`Apache-2.0`");
    expect(f11b).toContain("`MIT`");
    expect(f11b).toContain("`Zlib`");
    expect(f11b).toContain("`BSD-3-Clause`");
    expect(flat).toContain("B.1 debe fijar el tag/commit exacto");
    expect(flat).toContain("no inventa checksums");
    expect(flat).toContain("Linux es la plataforma con suite nativa completa");
  });
});

describe("docs/libraries.md — licencias F11.B", () => {
  test("añade Zlib y mantiene la lista cerrada y los rechazos", () => {
    expect(libraries).toContain("| zlib | `Zlib` | Permitida desde F11.B.0 |");
    for (const license of ["MIT", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "ISC", "Zlib"]) {
      expect(f11b + libraries).toContain(license);
    }
    for (const rejected of ["GPL", "AGPL", "LGPL", "MPL", "SSPL"]) {
      expect(f11b).toContain(rejected);
    }
    expect(libraries).toContain("Zstandard se usa únicamente bajo");
    expect(libraries).toContain("nunca bajo su alternativa GPL-2.0");
  });
});

describe("docs/bindings.md — metadata multi-upstream", () => {
  test("define una entrada por upstream con checksum y licencia", () => {
    expect(bindings).toContain("[binding.upstreams.<id>]");
    expect(bindings).toContain("[binding.upstreams.openssl]");
    expect(bindings).toContain("[binding.upstreams.libuv]");
    expect(bindings).toContain("[binding.upstreams.llhttp]");
    expect(bindings).toContain("checksum = \"sha256:");
    expect(bindings).toContain("license = \"Apache-2.0\"");
    expect(bindings).toContain("license = \"MIT\"");
    expect(bindings).toContain("Los valores entre `<>` son marcadores de esquema");
  });

  test("no oculta varios upstreams en un único checksum", () => {
    expect(bindings).toContain("No existe un campo `checksum` agregado");
    expect(bindings).toContain("Cada `checksum` es independiente");
    expect(bindings).toContain("checksum que cubra varios upstreams");
    expect(bindings_flat).toContain("La metadata multi-upstream ya es válida en el manifiesto");
    expect(bindings_flat).toContain("cada entrada tenga su tag/commit y su SHA-256 real");
  });

  test("diseña compatibilidad, ambigüedad y auditoría por upstream", () => {
    expect(bindings).toContain("Binding simple (compatibilidad)");
    expect(bindings).toContain("Binding agregado");
    expect(bindings).toContain("Es `E0310` (manifiesto inválido) mezclar las dos formas");
    expect(bindings).toContain("`E0326` (integridad del binding)");
    expect(bindings).toContain("por separado");
    expect(bindings_flat).toContain("checksum de upstream declarativo (no se descarga)");
    expect(bindings).toContain("No se añaden códigos nuevos");
  });

  test("exige LICENSE/NOTICE/SPDX y prohíbe install scripts", () => {
    expect(bindings).toContain("`LICENSE`");
    expect(bindings).toContain("`NOTICE`");
    expect(bindings).toContain("SPDX");
    expect(bindings).toContain("no se ejecutan scripts de instalación");
    expect(bindings).toContain("F11.B.1.1 implementa el parseo");
  });
});

describe("códigos, paquetes y documentos de cierre", () => {
  test("no inventa códigos de diagnóstico", () => {
    const codes = [...(f11b + bindings).matchAll(/\bE\d{4}\b/g)].map((match) => match[0]);
    for (const code of new Set(codes)) {
      expect(errors).toContain(`| ${code} |`);
    }
  });

  test("B.1.2a/B.1.2b cambian el manifiesto de packages/tinta a híbrido con OpenSSL", () => {
    const manifest = readFileSync(join(root, "packages", "tinta", "pengu.toml"), "utf8");
    expect(manifest).toContain('kind = "hybrid"');
    expect(manifest).toContain("[targets.cpp]");
    expect(manifest).toContain("[targets.js]");
    expect(manifest).toContain("[native]");
    expect(manifest).toContain("c_sources");
    expect(manifest).toContain("[binding.upstreams.openssl]");
    expect(existsSync(join(root, "packages", "tinta", "src"))).toBe(true);
  });

  test("README, AGENTS y CHANGELOG reflejan el corte", () => {
    expect(readme).toContain("F11.B.0");
    expect(readme).toContain("F11.A está completada");
    expect(readme).toContain("sin sockets ni TLS");
    expect(readme).toContain("E0812");
    expect(readme).toContain("async/await");
    expect(agents).toContain("Fase 11.B.0");
    expect(agents).toContain("No se añade `async/await` a C++");
    expect(agents).toContain("[binding.upstreams.<id>]");
    expect(changelog).toContain("## Fase 11.B.0: contrato de tinta completa");
    expect(changelog).toContain("No implementa ninguna API en este corte");
    expect(changelog).toContain("transporte");
  });
});
