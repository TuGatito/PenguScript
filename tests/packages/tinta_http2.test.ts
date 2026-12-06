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
import { gzipSync } from "node:zlib";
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

interface H2Fixture {
  readonly server: H2ServerLike;
  readonly port: number;
  readonly seen: SeenH2[];
  readonly alpn: string[];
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

function track_alpn(server: H2ServerLike, alpn: string[]): void {
  server.on("session", (session: ServerHttp2Session) => {
    if (session.socket instanceof TLSSocket && typeof session.socket.alpnProtocol === "string") alpn.push(session.socket.alpnProtocol);
  });
}

function handle_stream(stream: ServerHttp2Stream, headers: IncomingHttpHeaders, seen: SeenH2[], label: string): void {
  stream.on("error", () => {});
  const method = headers[":method"] ?? "";
  const path = headers[":path"] ?? "";
  const entry: SeenH2 = { method, path, headers, body: Buffer.alloc(0) };
  seen.push(entry);
  if (path === "/goaway") {
    stream.session?.goaway(0, 0);
    return;
  }
  if (path === "/slow") {
    return;
  }
  const chunks: Buffer[] = [];
  stream.on("data", (chunk: Buffer) => chunks.push(chunk));
  stream.on("end", () => {
    entry.body = Buffer.concat(chunks);
    if (path === "/get") {
      stream.respond({ ":status": 200, "x-tinta": "h2", "content-type": "text/plain" });
      stream.end(label);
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

async function start_h2_tls(label: string): Promise<H2Fixture> {
  const seen: SeenH2[] = [];
  const alpn: string[] = [];
  const server = createSecureServer({
    key: readFileSync(join(tls_fixtures, "server-key.pem")),
    cert: readFileSync(join(tls_fixtures, "server.pem")),
  });
  track_alpn(server, alpn);
  server.on("stream", (stream, headers) => handle_stream(stream as ServerHttp2Stream, headers, seen, label));
  const port = await h2_port(server);
  return { server, port, seen, alpn };
}

async function start_h2c(label: string): Promise<H2Fixture> {
  const seen: SeenH2[] = [];
  const server = createServer();
  server.on("stream", (stream, headers) => handle_stream(stream as ServerHttp2Stream, headers, seen, label));
  const port = await h2_port(server);
  return { server, port, seen, alpn: [] };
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

interface NodeFixture {
  readonly child: ChildProcess;
  readonly port: number;
}

// Bun implementa `node:http2` con su propio servidor; para un RST_STREAM real
// se usa un proceso Node aparte con `node:http2`.
function start_reset_node(): Promise<NodeFixture> {
  return new Promise((resolve, reject) => {
    const child = spawn("node", ["-e", reset_server_script], { stdio: ["ignore", "pipe", "inherit"] });
    let output = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      const match = /PORT (\d+)/.exec(output);
      if (match !== null) resolve({ child, port: Number(match[1]) });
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
    expect(audit.stdout).toContain("6/6 archivo(s) generado(s) íntegro(s)");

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
      const built = run(["build", "examples/client_http2.pengu", "--out", binary], package_root);
      expect(built.status).toBe(0);
      const nm = spawnSync("nm", [binary], { encoding: "utf8" });
      expect(nm.status).toBe(0);
      expect(nm.stdout).toContain("nghttp2_session_client_new");
      expect(nm.stdout).toContain("nghttp2_submit_request2");
      expect(nm.stdout).toContain("tinta_h2_request");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240000);

  test("integración HTTP/2 TLS, h2c, fallback, GOAWAY, RST_STREAM y límites", async () => {
    const h2 = await start_h2_tls("hola h2 tls");
    const h2c = await start_h2c("hola h2c");
    const h1 = await start_h1_tls();
    try {
      const result = await run_async(
        [
          "run",
          "tests/http2_integration.pengu",
          "--",
          String(h2.port),
          String(h2c.port),
          String(h1.port),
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
      expect(requests_to(h2.seen, "/slow").length).toBe(1);
      expect(h2.alpn).toContain("h2");

      expect(requests_to(h2c.seen, "/get").length).toBe(1);
      expect(requests_to(h2c.seen, "/echo").length).toBe(1);
      expect(h1.paths.filter((path) => path === "/get").length).toBeGreaterThanOrEqual(2);
    } finally {
      await close_h2(h2.server);
      await close_h2(h2c.server);
      await close_h1(h1.server);
    }
  }, 300000);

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
