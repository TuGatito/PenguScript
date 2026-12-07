// F11.B.4a: cliente HTTP/2 nativo de `tinta` sobre nghttp2 1.71.0.
//
// La prueba compila el shim `tinta_h2.c` y el árbol vendorizado de nghttp2 con
// `-Wall -Wextra -Werror`, comprueba la versión y los símbolos enlazados en un
// binario real, ejecuta la integración PenguScript contra servidores HTTP/2
// locales (TLS con ALPN y h2c) y verifica manifiesto, bindgen y auditoría.

import { describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createSecureServer, createServer, constants as h2_constants, type Http2SecureServer, type Http2Server, type IncomingHttpHeaders, type ServerHttp2Session, type ServerHttp2Stream } from "node:http2";
import type { OutgoingHttpHeaders } from "node:http";
import { createServer as create_https_server, type Server as HttpsServer } from "node:https";
import { TLSSocket } from "node:tls";
import { brotliCompressSync, gzipSync, zstdCompressSync } from "node:zlib";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { c_compiler } from "../bindgen/native.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "tinta");
const tls_fixtures = join(root, "packages", "sello-tls", "tests", "fixtures", "tls");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");

interface SeenH2 {
  readonly method: string;
  readonly path: string;
  readonly headers: IncomingHttpHeaders;
  body: Buffer;
}

type H2ServerLike = Http2Server | Http2SecureServer;

interface MuxState {
  pending: ServerHttp2Stream[];
  active: number;
  max_active: number;
  threshold: number;
  label: string;
}

interface H2Fixture {
  readonly server: H2ServerLike;
  readonly port: number;
  readonly seen: SeenH2[];
  readonly alpn: string[];
  sessions: number;
  max_active: number;
}

interface H1Fixture {
  readonly server: HttpsServer;
  readonly port: number;
  readonly paths: string[];
  readonly alpn: string[];
}

function run(args: readonly string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: cache },
    timeout: 240000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function run_async(args: readonly string[], cwd: string): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd,
      env: { ...process.env, PENGU_CACHE_DIR: cache },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("exit", (status) => {
      resolve({ status, stdout, stderr });
    });
  });
}

function h2_port(server: H2ServerLike): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("puerto HTTP/2 inválido");
      resolve(address.port);
    });
  });
}

function h1_port(server: HttpsServer): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("puerto HTTP/1.1 inválido");
      resolve(address.port);
    });
  });
}

function close_h2(server: H2ServerLike): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function close_h1(server: HttpsServer): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function track_alpn(server: H2ServerLike, fixture: H2Fixture): void {
  server.on("session", (session: ServerHttp2Session) => {
    fixture.sessions += 1;
    if (session.socket instanceof TLSSocket && typeof session.socket.alpnProtocol === "string") fixture.alpn.push(session.socket.alpnProtocol);
  });
}

function handle_stream(stream: ServerHttp2Stream, headers: IncomingHttpHeaders, seen: SeenH2[], fixture: H2Fixture, mux: MuxState): void {
  stream.on("error", () => {});
  const method = headers[":method"] ?? "";
  const path = headers[":path"] ?? "";
  const entry: SeenH2 = { method, path, headers, body: Buffer.alloc(0) };
  seen.push(entry);
  if (path === "/goaway" || path === "/goaway-post") {
    stream.session?.goaway(0, 0);
    return;
  }
  if (path === "/slow") {
    return;
  }
  if (path === "/multiplex") {
    stream.on("data", () => {});
    stream.on("end", () => {
      mux.active += 1;
      if (mux.active > mux.max_active) mux.max_active = mux.active;
      if (mux.active > fixture.max_active) fixture.max_active = mux.active;
      mux.pending.push(stream);
      stream.on("close", () => {
        mux.active -= 1;
      });
      if (mux.pending.length >= mux.threshold) {
        const ready = mux.pending.splice(0, mux.pending.length);
        for (const item of ready) {
          item.respond({ ":status": 200, "x-tinta": "multiplex" });
          item.end(mux.label);
        }
      }
    });
    return;
  }
  if (path === "/sessions") {
    stream.respond({ ":status": 200 });
    stream.end(String(fixture.sessions));
    return;
  }
  if (path === "/stream") {
    stream.respond({ ":status": 200, "x-tinta": "stream" }, { waitForTrailers: true });
    stream.on("wantTrailers", () => stream.sendTrailers({ "x-trailer": "fin" }));
    stream.write("bloque1-");
    setTimeout(() => stream.end("bloque2"), 10);
    return;
  }
  if (path === "/stream-large") {
    const body = Buffer.alloc(300000, "s");
    stream.respond({ ":status": 200, "content-length": String(body.length) });
    let offset = 0;
    const write_more = (): void => {
      while (offset < body.length) {
        const chunk = body.subarray(offset, Math.min(offset + 8192, body.length));
        offset += chunk.length;
        if (!stream.write(chunk)) {
          stream.once("drain", write_more);
          return;
        }
      }
      stream.end();
    };
    write_more();
    return;
  }
  const chunks: Buffer[] = [];
  stream.on("data", (chunk: Buffer) => chunks.push(chunk));
  stream.on("end", () => {
    entry.body = Buffer.concat(chunks);
    if (path === "/get") {
      stream.respond({ ":status": 200, "x-tinta": "h2", "content-type": "text/plain" });
      stream.end(mux.label);
    } else if (path === "/echo") {
      stream.respond({ ":status": 200 });
      stream.end(entry.body);
    } else if (path === "/trailers") {
      stream.respond({ ":status": 200, "x-tinta": "trailers" }, { waitForTrailers: true });
      stream.on("wantTrailers", () => stream.sendTrailers({ "x-trailer": "si" }));
      stream.end("cuerpo con trailer");
    } else if (path === "/large") {
      const body = Buffer.alloc(300000, "a");
      stream.respond({ ":status": 200, "content-length": String(body.length) });
      stream.end(body);
    } else if (path === "/headers") {
      const response: OutgoingHttpHeaders = { ":status": 200 };
      for (let index = 0; index < 200; index += 1) response["x-h" + index] = "v".repeat(100);
      stream.respond(response);
      stream.end("headers");
    } else if (path === "/gzip") {
      const body = gzipSync(Buffer.from("contenido comprimido h2", "utf8"));
      stream.respond({ ":status": 200, "content-encoding": "gzip", "content-length": String(body.length) });
      stream.end(body);
    } else if (path === "/brotli") {
      const body = brotliCompressSync(Buffer.from("contenido brotli h2", "utf8"));
      stream.respond({ ":status": 200, "content-encoding": "br", "content-length": String(body.length) });
      stream.end(body);
    } else if (path === "/zstd") {
      const body = zstdCompressSync(Buffer.from("contenido zstd h2", "utf8"));
      stream.respond({ ":status": 200, "content-encoding": "zstd", "content-length": String(body.length) });
      stream.end(body);
    } else if (path === "/brotli-bomb") {
      const body = brotliCompressSync(Buffer.alloc(1024 * 1024, 0x61));
      stream.respond({ ":status": 200, "content-encoding": "br", "content-length": String(body.length) });
      stream.end(body);
    } else if (path === "/zstd-bomb") {
      const body = zstdCompressSync(Buffer.alloc(1024 * 1024, 0x61));
      stream.respond({ ":status": 200, "content-encoding": "zstd", "content-length": String(body.length) });
      stream.end(body);
    } else if (path === "/brotli-truncated") {
      const full = brotliCompressSync(Buffer.from("contenido brotli h2 truncado", "utf8"));
      const body = full.subarray(0, full.length - 4);
      stream.respond({ ":status": 200, "content-encoding": "br", "content-length": String(body.length) });
      stream.end(body);
    } else if (path === "/zstd-truncated") {
      const full = zstdCompressSync(Buffer.from("contenido zstd h2 truncado", "utf8"));
      const body = full.subarray(0, full.length - 4);
      stream.respond({ ":status": 200, "content-encoding": "zstd", "content-length": String(body.length) });
      stream.end(body);
    } else if (path === "/encoding/br-zstd") {
      const body = zstdCompressSync(brotliCompressSync(Buffer.from("doble h2", "utf8")));
      stream.respond({ ":status": 200, "content-encoding": "br, zstd", "content-length": String(body.length) });
      stream.end(body);
    } else if (path === "/encoding-echo") {
      stream.respond({ ":status": 200 });
      stream.end(headers["accept-encoding"] ?? "");
    } else if (path === "/cookie/set") {
      stream.respond({ ":status": 200, "set-cookie": "h2=1; Path=/" });
      stream.end("set");
    } else if (path === "/cookie/echo") {
      stream.respond({ ":status": 200 });
      stream.end(headers.cookie ?? "");
    } else if (path === "/redirect") {
      stream.respond({ ":status": 302, location: "/get" });
      stream.end();
    } else {
      stream.respond({ ":status": 404 });
      stream.end();
    }
  });
}

async function start_h2_tls(label: string, options: { readonly max_concurrent?: number; readonly threshold?: number } = {}): Promise<H2Fixture> {
  const seen: SeenH2[] = [];
  const fixture: H2Fixture = { server: undefined as unknown as H2ServerLike, port: 0, seen, alpn: [], sessions: 0, max_active: 0 };
  const mux: MuxState = { pending: [], active: 0, max_active: 0, threshold: options.threshold ?? 4, label };
  const settings = options.max_concurrent === undefined ? {} : { settings: { maxConcurrentStreams: options.max_concurrent } };
  const server = createSecureServer({
    key: readFileSync(join(tls_fixtures, "server-key.pem")),
    cert: readFileSync(join(tls_fixtures, "server.pem")),
    ...settings,
  });
  (fixture as { server: H2ServerLike }).server = server;
  track_alpn(server, fixture);
  server.on("stream", (stream, headers) => handle_stream(stream as ServerHttp2Stream, headers, seen, fixture, mux));
  const port = await h2_port(server);
  (fixture as { port: number }).port = port;
  return fixture;
}

async function start_h2c(label: string): Promise<H2Fixture> {
  const seen: SeenH2[] = [];
  const fixture: H2Fixture = { server: undefined as unknown as H2ServerLike, port: 0, seen, alpn: [], sessions: 0, max_active: 0 };
  const mux: MuxState = { pending: [], active: 0, max_active: 0, threshold: 4, label };
  const server = createServer();
  (fixture as { server: H2ServerLike }).server = server;
  server.on("session", () => { fixture.sessions += 1; });
  server.on("stream", (stream, headers) => handle_stream(stream as ServerHttp2Stream, headers, seen, fixture, mux));
  const port = await h2_port(server);
  (fixture as { port: number }).port = port;
  return fixture;
}

async function start_h1_tls(): Promise<H1Fixture> {
  const paths: string[] = [];
  const alpn: string[] = [];
  const server = create_https_server(
    {
      key: readFileSync(join(tls_fixtures, "server-key.pem")),
      cert: readFileSync(join(tls_fixtures, "server.pem")),
      ALPNProtocols: ["http/1.1"],
    },
    (request, response) => {
      paths.push(request.url ?? "");
      const protocol = (request.socket as TLSSocket).alpnProtocol;
      if (typeof protocol === "string") alpn.push(protocol);
      response.writeHead(200, { "content-type": "text/plain", "x-tinta": "h1" });
      response.end("hola h1 tls");
    },
  );
  const port = await h1_port(server);
  return { server, port, paths, alpn };
}

const reset_server_script = String.raw`
const { createServer, constants } = require("node:http2");
const server = createServer();
server.on("stream", (stream) => {
  stream.on("error", () => {});
  setTimeout(() => stream.close(constants.NGHTTP2_INTERNAL_ERROR), 20);
});
server.listen(0, "127.0.0.1", () => {
  console.log("PORT " + server.address().port);
});
`;

const goaway_server_script = String.raw`
const { createServer, constants } = require("node:http2");
const server = createServer();
let gets = 0;
let posts = 0;
server.on("stream", (stream, headers) => {
  stream.on("error", () => {});
  const path = headers[":path"];
  if (path === "/refuse-get") { gets += 1; console.log("GET " + gets); stream.close(constants.NGHTTP2_REFUSED_STREAM); return; }
  if (path === "/refuse-post") { posts += 1; console.log("POST " + posts); stream.close(constants.NGHTTP2_REFUSED_STREAM); return; }
  stream.respond({ ":status": 200 });
  stream.end("ok");
});
server.listen(0, "127.0.0.1", () => {
  console.log("PORT " + server.address().port);
});
`;

function start_goaway_node(): Promise<NodeFixture> {
  return new Promise((resolve, reject) => {
    const child = spawn("node", ["-e", goaway_server_script], { stdio: ["ignore", "pipe", "inherit"] });
    let output = "";
    const read_output = (): string => output;
    child.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      const match = /PORT (\d+)/.exec(output);
      if (match !== null) resolve({ child, port: Number(match[1]), output: read_output });
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (!/PORT \d+/.test(output)) reject(new Error("el fixture HTTP/2 de GOAWAY terminó con " + String(code)));
    });
  });
}

interface NodeFixture {
  readonly child: ChildProcess;
  readonly port: number;
  readonly output: () => string;
}

// Bun implementa `node:http2` con su propio servidor; para un RST_STREAM real
// se usa un proceso Node aparte con `node:http2`.
function start_reset_node(): Promise<NodeFixture> {
  return new Promise((resolve, reject) => {
    const child = spawn("node", ["-e", reset_server_script], { stdio: ["ignore", "pipe", "inherit"] });
    let output = "";
    const read_output = (): string => output;
    child.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      const match = /PORT (\d+)/.exec(output);
      if (match !== null) resolve({ child, port: Number(match[1]), output: read_output });
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (!/PORT \d+/.test(output)) reject(new Error("el fixture HTTP/2 de reset terminó con " + String(code)));
    });
  });
}

function requests_to(seen: readonly SeenH2[], path: string): SeenH2[] {
  return seen.filter((entry) => entry.path === path);
}

const probe_source = String.raw`
#include <stdio.h>
#include <string.h>
#include "nghttp2/nghttp2.h"
#include "tinta_h2.h"

int main(void) {
  const nghttp2_info *info = nghttp2_version(0);
  if (info == NULL) {
    fprintf(stderr, "nghttp2_version devolvió NULL\n");
    return 1;
  }
  if (info->version_num != NGHTTP2_VERSION_NUM) {
    fprintf(stderr, "version_num inesperado\n");
    return 1;
  }
  if (info->version_num != 0x014700) {
    fprintf(stderr, "no es 1.71.0: %s\n", info->version_str);
    return 1;
  }
  tinta_h2_result invalid = tinta_h2_request(
      TINTA_H2_TRANSPORT_TCP, 0, "GET", 3, "http", 4, "a", 1, "/", 1, "", 0,
      NULL, 0, 1024, 1024, 100, 10, 65535);
  if (invalid.ok != 0 || invalid.kind != TINTA_H2_INVALID_ARGUMENT) {
    fprintf(stderr, "argumento inválido no detectado\n");
    return 1;
  }
  printf("nghttp2=%s ok\n", info->version_str);
  return 0;
}
`;

describe("tinta HTTP/2 cliente F11.B.4a", () => {
  test("manifiesto, auditoría y bindings fijan nghttp2 1.71.0", () => {
    const manifest = readFileSync(join(package_root, "pengu.toml"), "utf8");
    expect(manifest).toContain("[binding.upstreams.nghttp2]");
    expect(manifest).toContain('version = "1.71.0"');
    expect(manifest).toContain('license = "MIT"');
    expect(manifest).toContain('vendored = "third_party/nghttp2"');
    expect(manifest).toContain("native/src/tinta_h2.c");
    expect(manifest).toContain("third_party/nghttp2/nghttp2_posix.c");
    expect(manifest).toContain("bindings/tinta/tinta_h2.d.pengu");

    const license = readFileSync(join(package_root, "third_party", "nghttp2", "COPYING"), "utf8");
    expect(license).toContain("The MIT License");

    const audit = run(["audit"], package_root);
    expect(audit.status).toBe(0);
    expect(audit.stderr).toBe("");
    expect(audit.stdout).toContain("nghttp2 1.71.0 (árbol vendorizado íntegro)");
    expect(audit.stdout).toContain("7/7 archivo(s) generado(s) íntegro(s)");

    const h2_check = run(
      ["bindgen", "native/include/tinta_h2.h", "--realm", "tinta_native", "--out", "bindings/tinta/tinta_h2.d.pengu", "--check"],
      package_root,
    );
    expect(h2_check.status).toBe(0);
    const tls_check = run(
      ["bindgen", "native/include/tinta_tls.h", "--realm", "tinta_native", "--out", "bindings/tinta/tinta_tls.d.pengu", "--check"],
      package_root,
    );
    expect(tls_check.status).toBe(0);
  }, 120000);

  test("el shim compila con -Werror y enlaza nghttp2 1.71.0", () => {
    const compiler = c_compiler();
    if (compiler === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "tinta-h2-"));
    try {
      const probe = join(dir, "probe.c");
      const binary = join(dir, "probe");
      writeFileSync(probe, probe_source);
      const nghttp2_lib = join(package_root, "third_party", "nghttp2");
      const sources = readdirSync(join(nghttp2_lib, "lib"))
        .filter((name) => name.endsWith(".c") && name !== "nghttp2_helper.c" && name !== "nghttp2_hd_huffman.c")
        .map((name) => join(nghttp2_lib, "lib", name));
      sources.push(join(nghttp2_lib, "nghttp2_posix.c"));
      const build = spawnSync(
        compiler,
        [
          "-std=c11",
          "-Wall",
          "-Wextra",
          "-Werror",
          "-O1",
          "-I",
          join(package_root, "native", "include"),
          "-I",
          join(nghttp2_lib, "lib", "includes"),
          "-o",
          binary,
          probe,
          join(package_root, "native", "src", "tinta_h2.c"),
          join(package_root, "native", "src", "tinta_tcp.c"),
          join(package_root, "native", "src", "tinta_tls.c"),
          join(package_root, "native", "src", "tinta_server.c"),
          ...sources,
          "-lpthread",
          "-lssl",
          "-lcrypto",
        ],
        { encoding: "utf8" },
      );
      expect(build.status).toBe(0);
      const executed = spawnSync(binary, [], { encoding: "utf8" });
      expect(executed.stderr).toBe("");
      expect(executed.status).toBe(0);
      expect(executed.stdout).toContain("nghttp2=1.71.0");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180000);

  test("los binarios enlazan nghttp2 y el shim, no solo una declaración", () => {
    const compiler = c_compiler();
    if (compiler === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "tinta-h2-link-"));
    try {
      const binary = join(dir, "client_http2");
      const built = run(["build", "examples/client_http2_multiplex.pengu", "--out", binary], package_root);
      expect(built.status).toBe(0);
      const nm = spawnSync("nm", [binary], { encoding: "utf8" });
      expect(nm.status).toBe(0);
      expect(nm.stdout).toContain("nghttp2_session_client_new");
      expect(nm.stdout).toContain("nghttp2_submit_request2");
      expect(nm.stdout).toContain("nghttp2_session_consume");
      expect(nm.stdout).toContain("nghttp2_option_set_no_auto_window_update");
      expect(nm.stdout).toContain("tinta_h2_client_new");
      expect(nm.stdout).toContain("tinta_h2_client_submit");
      expect(nm.stdout).toContain("tinta_h2_client_wait");
      expect(nm.stdout).toContain("tinta_h2_client_read");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240000);

  test("integración HTTP/2 TLS, h2c, fallback, GOAWAY, RST_STREAM y límites", async () => {
    const h2 = await start_h2_tls("hola h2 tls");
    const h2c = await start_h2c("hola h2c");
    const h1 = await start_h1_tls();
    const reuse = await start_h2_tls("reuse");
    const limited = await start_h2_tls("limited", { max_concurrent: 2, threshold: 2 });
    try {
      const result = await run_async(
        [
          "run",
          "tests/http2_integration.pengu",
          "--",
          String(h2.port),
          String(h2c.port),
          String(h1.port),
          String(reuse.port),
          String(limited.port),
          join(tls_fixtures, "ca.pem"),
          join(tls_fixtures, "wrong-ca.pem"),
        ],
        package_root,
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);

      expect(requests_to(h2.seen, "/get").length).toBeGreaterThanOrEqual(1);
      expect(requests_to(h2.seen, "/get")[0]?.method).toBe("GET");
      const echo = requests_to(h2.seen, "/echo");
      expect(echo.some((entry) => entry.body.toString() === "eco h2")).toBe(true);
      expect(echo.some((entry) => entry.body.length === 300000)).toBe(true);
      expect(requests_to(h2.seen, "/large").length).toBeGreaterThanOrEqual(1);
      expect(requests_to(h2.seen, "/trailers").length).toBe(1);
      expect(requests_to(h2.seen, "/goaway").length).toBe(1);
      expect(requests_to(h2.seen, "/goaway-post").length).toBe(1);
      expect(requests_to(h2.seen, "/slow").length).toBe(1);
      expect(requests_to(h2.seen, "/stream").length).toBe(1);
      expect(requests_to(h2.seen, "/stream-large").length).toBe(1);
      expect(h2.alpn).toContain("h2");

      expect(requests_to(h2c.seen, "/get").length).toBe(1);
      expect(requests_to(h2c.seen, "/echo").length).toBe(1);
      expect(requests_to(h2c.seen, "/multiplex").length).toBe(4);
      expect(h1.paths.filter((path) => path === "/get").length).toBeGreaterThanOrEqual(2);

      // Una sola conexión TLS/nghttp2 para todas las peticiones secuenciales,
      // el lote multiplexado y el stream del cliente de reutilización. El
      // último cliente fuerza otra conexión tras vencer el idle timeout.
      expect(reuse.sessions).toBeGreaterThanOrEqual(2);
      expect(reuse.max_active).toBeGreaterThanOrEqual(2);
      expect(requests_to(reuse.seen, "/multiplex").length).toBe(4);
      expect(requests_to(reuse.seen, "/stream").length).toBe(1);

      // SETTINGS_MAX_CONCURRENT_STREAMS=2 limita los streams abiertos a la vez.
      expect(limited.max_active).toBe(2);
      expect(requests_to(limited.seen, "/multiplex").length).toBe(6);
    } finally {
      await close_h2(h2.server);
      await close_h2(h2c.server);
      await close_h1(h1.server);
      await close_h2(reuse.server);
      await close_h2(limited.server);
    }
  }, 300000);

  test("REFUSED_STREAM reintenta solo peticiones idempotentes y nunca duplica POST", async () => {
    const server = await start_goaway_node();
    try {
      const result = await run_async(
        ["run", "tests/http2_goaway_retry.pengu", "--", String(server.port)],
        package_root,
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      const output = server.output();
      expect(output).toContain("GET 1");
      expect(output).toContain("GET 2");
      expect(output).toContain("POST 1");
      expect(output).not.toContain("POST 2");
    } finally {
      server.child.kill();
    }
  }, 120000);

  test("RST_STREAM se mapea a http2_stream_reset y no se finge una respuesta", async () => {
    const reset = await start_reset_node();
    try {
      const result = await run_async(
        ["run", "tests/http2_reset.pengu", "--", String(reset.port)],
        package_root,
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    } finally {
      reset.child.kill();
    }
  }, 120000);
});
