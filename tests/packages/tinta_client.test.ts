// F11.B.1.2a / F11.B.1.2b / F11.B.2a / F11.B.2b / F11.B.2c / F11.B.2d /
// F11.B.2e / F11.B.2f: `tinta` es híbrida y su capa C++ ofrece un cliente
// HTTP/1.1 nativo con TLS, redirects, compresión, sesiones con cookie jar,
// pool de conexiones, streaming de respuesta y proxy HTTP para `http://`. La
// prueba ejecuta las suites sin red, la integración contra servidores HTTP y
// HTTPS locales y un proxy local, la auditoría, el bindgen y la compilación de
// los shims.

import { describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as create_http_server, request as http_request, type Server as HttpServer } from "node:http";
import { createServer, connect as net_connect, type Server, type Socket } from "node:net";
import { createServer as create_tls_server, type Server as TlsServer, type TLSSocket } from "node:tls";
import { brotliCompressSync, deflateRawSync, deflateSync, gzipSync, zstdCompressSync } from "node:zlib";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run_size } from "../../src/cli/size_command.ts";
import { c_compiler } from "../bindgen/native.ts";
import { cpp_compiler, run_abi_probe } from "../bindgen/abi_probe.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "tinta");
const sello_tls_fixtures = join(root, "packages", "sello-tls", "tests", "fixtures", "tls");
const expired_fixtures = join(package_root, "tests", "fixtures", "tls-expired");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");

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

interface SeenRequest {
  readonly method: string;
  readonly target: string;
  readonly headers: readonly string[];
  readonly body: string;
}

interface FixtureState {
  readonly seen: SeenRequest[];
  readonly redirect_port?: number;
  readonly tls_port?: number;
}

interface FixtureOptions {
  readonly seen?: SeenRequest[];
  readonly redirect_port?: number;
  readonly tls_port?: number;
}

interface Fixture {
  readonly server: Server;
  readonly port: number;
  readonly seen: SeenRequest[];
}

interface PoolFixture {
  readonly server: Server;
  readonly port: number;
  readonly seen: SeenRequest[];
  readonly connections: Map<string, number>;
  readonly active: Set<Socket>;
}

interface PoolFixtureState {
  readonly seen: SeenRequest[];
  readonly connections: Map<string, number>;
  readonly active: Set<Socket>;
}

interface ProxyFixture {
  readonly server: HttpServer;
  readonly port: number;
  readonly seen: SeenRequest[];
  readonly connections: () => number;
  readonly connection_tags: Map<string, number>;
  readonly active: Set<Socket>;
}

interface TlsFixture {
  readonly server: TlsServer;
  readonly port: number;
}

function response(status: string, headers: readonly string[], body: string | Buffer): Buffer {
  const payload = typeof body === "string" ? Buffer.from(body, "utf8") : body;
  const block = [
    `HTTP/1.1 ${status}`,
    ...headers.filter((line) => !line.toLowerCase().startsWith("content-length:")),
    `Content-Length: ${payload.length}`,
    "Connection: close",
    "",
    "",
  ].join("\r\n");
  return Buffer.concat([Buffer.from(block, "latin1"), payload]);
}

function chunked_response(headers: readonly string[], body: Buffer): Buffer {
  const pieces: Buffer[] = [];
  let offset = 0;
  while (offset < body.length) {
    const size = Math.min(16384, body.length - offset);
    pieces.push(Buffer.from(`${size.toString(16)}\r\n`, "latin1"));
    pieces.push(body.subarray(offset, offset + size));
    pieces.push(Buffer.from("\r\n", "latin1"));
    offset += size;
  }
  pieces.push(Buffer.from("0\r\n\r\n", "latin1"));
  const block = [
    "HTTP/1.1 200 OK",
    ...headers,
    "Transfer-Encoding: chunked",
    "Connection: close",
    "",
    "",
  ].join("\r\n");
  return Buffer.concat([Buffer.from(block, "latin1"), ...pieces]);
}

function cookie_header(lines: readonly string[]): string {
  return lines
    .slice(1)
    .filter((line) => line.toLowerCase().startsWith("cookie:"))
    .map((line) => line.slice(line.indexOf(":") + 1).trim())
    .join("; ");
}

function write_fragmented(socket: Socket | TLSSocket, payload: Buffer, step: number, delay_ms: number): void {
  let offset = 0;
  const pump = (): void => {
    if (offset >= payload.length) {
      socket.end();
      return;
    }
    const end = Math.min(offset + step, payload.length);
    socket.write(payload.subarray(offset, end));
    offset = end;
    setTimeout(pump, delay_ms);
  };
  pump();
}

function handle_http(socket: Socket | TLSSocket, sni: string, alpn: string, state?: FixtureState): void {
  socket.on("error", () => {});
  let data = Buffer.alloc(0);
  let handled = false;
  socket.on("data", (chunk: Buffer) => {
    if (handled) return;
    // Un ClientHello TLS contra un servidor en claro no es HTTP: se cierra con
    // un 400 para que el handshake falle rápido en lugar de esperar un plazo.
    if (data.length === 0 && chunk.length > 0 && chunk[0] === 0x16) {
      handled = true;
      socket.end("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
      return;
    }
    data = Buffer.concat([data, chunk]);
    const end = data.indexOf("\r\n\r\n");
    if (end < 0) return;
    const head = data.subarray(0, end).toString("latin1");
    const lines = head.split("\r\n");
    const request_line = lines[0] ?? "";
    const parts = request_line.split(" ");
    const method = parts[0] ?? "GET";
    const target = parts[1] ?? "/";
    let content_length = 0;
    for (const line of lines.slice(1)) {
      const separator = line.indexOf(":");
      if (separator <= 0) continue;
      if (line.slice(0, separator).toLowerCase() === "content-length") {
        content_length = Number(line.slice(separator + 1).trim());
      }
    }
    if (data.length < end + 4 + content_length) return;
    handled = true;
    const body = data.subarray(end + 4, end + 4 + content_length);
    state?.seen.push({
      method,
      target,
      headers: lines.slice(1),
      body: body.toString("latin1"),
    });
    const responder = (): void => {
      if (target === "/get") {
        socket.end(response("200 OK", ["Content-Type: text/plain", "X-Tinta: uno"], "hola"));
        return;
      }
      if (target === "/echo") {
        socket.end(response("200 OK", ["Content-Type: application/octet-stream"], body));
        return;
      }
      if (target === "/headers") {
        socket.end(
          response("200 OK", ["Set-Cookie: a=1", "Set-Cookie: b=2", "X-Repeat: uno", "X-Repeat: dos"], ""),
        );
        return;
      }
      if (target === "/request-headers") {
        const echoed = lines
          .slice(1)
          .map((line) => line.toLowerCase())
          .join("\n");
        socket.end(response("200 OK", ["Content-Type: text/plain"], echoed));
        return;
      }
      if (target === "/cookie/set") {
        socket.end(
          response("200 OK", ["Set-Cookie: session=abc; Path=/; HttpOnly; SameSite=Lax"], ""),
        );
        return;
      }
      if (target === "/cookie/set-path") {
        socket.end(response("200 OK", ["Set-Cookie: scoped=1; Path=/cookie"], ""));
        return;
      }
      if (target === "/cookie/set-secure") {
        socket.end(response("200 OK", ["Set-Cookie: secure=1; Secure; Path=/"], ""));
        return;
      }
      if (target === "/cookie/set-domain") {
        socket.end(response("200 OK", ["Set-Cookie: domain=1; Domain=127.0.0.1; Path=/"], ""));
        return;
      }
      if (target === "/cookie/set-unrelated") {
        socket.end(response("200 OK", ["Set-Cookie: evil=1; Domain=example.com; Path=/"], ""));
        return;
      }
      if (target === "/cookie/set-multiple") {
        socket.end(
          response(
            "200 OK",
            ["Set-Cookie: uno=1; Path=/", "Set-Cookie: dos=2; Path=/"],
            "",
          ),
        );
        return;
      }
      if (target === "/cookie/set-malformed") {
        socket.end(
          response(
            "200 OK",
            ["Set-Cookie: sin_igual", "Set-Cookie: bad name=1; Path=/", "Set-Cookie: ok=1; Path=/"],
            "",
          ),
        );
        return;
      }
      if (target === "/cookie/set-expired") {
        socket.end(
          response(
            "200 OK",
            ["Set-Cookie: gone=1; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/"],
            "",
          ),
        );
        return;
      }
      if (target === "/cookie/delete") {
        socket.end(response("200 OK", ["Set-Cookie: session=; Max-Age=0; Path=/"], ""));
        return;
      }
      if (target === "/cookie/redirect") {
        socket.end(
          response("302 Found", ["Location: /cookie/echo/redirect", "Set-Cookie: redirected=1; Path=/"], ""),
        );
        return;
      }
      if (target === "/cookie/cross") {
        const port = state?.redirect_port ?? 0;
        if (port === 0) {
          socket.end(response("500 Internal Server Error", ["Content-Type: text/plain"], "sin puerto cruzado"));
          return;
        }
        socket.end(
          response(
            "302 Found",
            [
              `Location: http://localhost:${port}/cookie/echo/cross`,
              "Set-Cookie: local=1; Path=/",
            ],
            "",
          ),
        );
        return;
      }
      if (target === "/cookie-check" || target.startsWith("/cookie/echo")) {
        socket.end(response("200 OK", ["Content-Type: text/plain"], cookie_header(lines)));
        return;
      }
      if (target === "/status/404") {
        socket.end(response("404 Not Found", ["Content-Type: text/plain"], "no"));
        return;
      }
      if (target === "/json") {
        socket.end(response("200 OK", ["Content-Type: application/json"], "{\"ok\":true}"));
        return;
      }
      if (target === "/redirect") {
        socket.end(response("302 Found", ["Location: /get"], ""));
        return;
      }
      if (target === "/redirect/301/post") {
        socket.end(response("301 Moved Permanently", ["Location: /redirect/target/301"], ""));
        return;
      }
      if (target === "/redirect/302/get") {
        socket.end(response("302 Found", ["Location: /redirect/target/302"], ""));
        return;
      }
      if (target === "/redirect/302/post") {
        socket.end(response("302 Found", ["Location: /redirect/target/302-post"], ""));
        return;
      }
      if (target === "/redirect/302/put") {
        socket.end(response("302 Found", ["Location: /redirect/target/302-put"], ""));
        return;
      }
      if (target === "/redirect/303/post") {
        socket.end(response("303 See Other", ["Location: /redirect/target/303-post"], ""));
        return;
      }
      if (target === "/redirect/303/put") {
        socket.end(response("303 See Other", ["Location: /redirect/target/303-put"], ""));
        return;
      }
      if (target === "/redirect/307/post") {
        socket.end(response("307 Temporary Redirect", ["Location: /redirect/target/307-post"], ""));
        return;
      }
      if (target === "/redirect/307/put") {
        socket.end(response("307 Temporary Redirect", ["Location: /redirect/target/307-put"], ""));
        return;
      }
      if (target === "/redirect/308/post") {
        socket.end(response("308 Permanent Redirect", ["Location: /redirect/target/308-post"], ""));
        return;
      }
      if (target === "/redirect/relative") {
        socket.end(response("302 Found", ["Location: target/relative"], ""));
        return;
      }
      if (target === "/redirect/absolute") {
        socket.end(response("302 Found", [`Location: http://127.0.0.1:${socket.localPort}/redirect/target/absolute`], ""));
        return;
      }
      if (target === "/redirect/cross") {
        const port = state?.redirect_port ?? 0;
        if (port === 0) {
          socket.end(response("500 Internal Server Error", ["Content-Type: text/plain"], "sin puerto cruzado"));
          return;
        }
        socket.end(response("302 Found", [`Location: http://127.0.0.1:${port}/redirect/target/cross`], ""));
        return;
      }
      if (target === "/redirect/https") {
        const port = state?.tls_port ?? 0;
        if (port === 0) {
          socket.end(response("500 Internal Server Error", ["Content-Type: text/plain"], "sin puerto TLS"));
          return;
        }
        socket.end(response("302 Found", [`Location: https://localhost:${port}/get`], ""));
        return;
      }
      if (target === "/redirect/loop/a") {
        socket.end(response("302 Found", ["Location: /redirect/loop/b"], ""));
        return;
      }
      if (target === "/redirect/loop/b") {
        socket.end(response("302 Found", ["Location: /redirect/loop/a"], ""));
        return;
      }
      if (target === "/redirect/two/1") {
        socket.end(response("302 Found", ["Location: /redirect/two/2"], ""));
        return;
      }
      if (target === "/redirect/two/2") {
        socket.end(response("302 Found", ["Location: /redirect/target/two"], ""));
        return;
      }
      if (target === "/redirect/missing") {
        socket.end(response("302 Found", [], ""));
        return;
      }
      if (target === "/redirect/invalid") {
        socket.end(response("302 Found", ["Location: http://exa mple/"], ""));
        return;
      }
      if (target === "/redirect/head") {
        socket.end(response("302 Found", ["Location: /redirect/target/head"], ""));
        return;
      }
      if (target.startsWith("/redirect/target/")) {
        socket.end(response("200 OK", ["Content-Type: text/plain"], target));
        return;
      }
      if (target === "/head") {
        socket.end("HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\n");
        return;
      }
      if (target === "/options") {
        socket.end("HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n");
        return;
      }
      if (target === "/no-length") {
        socket.end("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\nsin longitud");
        return;
      }
      if (target === "/sni") {
        socket.end(response("200 OK", ["Content-Type: text/plain"], sni));
        return;
      }
      if (target === "/alpn") {
        socket.end(response("200 OK", ["Content-Type: text/plain"], alpn));
        return;
      }
      if (target === "/slow") {
        setTimeout(() => {
          if (!socket.destroyed) socket.end(response("200 OK", ["Content-Type: text/plain"], "tarde"));
        }, 500);
        return;
      }
      if (target === "/large") {
        socket.end("HTTP/1.1 200 OK\r\nContent-Length: 100000\r\nConnection: close\r\n\r\n");
        return;
      }
      if (target === "/bigheader") {
        socket.end(response("200 OK", [`X-Big: ${"a".repeat(1000)}`], ""));
        return;
      }
      if (target === "/malformed") {
        socket.end("HTTP/1.1 nope\r\nContent-Length: 0\r\n\r\n");
        return;
      }
      if (target === "/fragmented") {
        // Un byte por escritura: la línea de estado, las cabeceras y el cuerpo
        // llegan en lecturas separadas.
        write_fragmented(
          socket,
          response("200 OK", ["Content-Type: text/plain", "X-Fragment: uno"], "fragmentado"),
          1,
          0,
        );
        return;
      }
      if (target === "/split-headers") {
        socket.write("HTTP/1.1 200 OK\r\n");
        setTimeout(() => {
          socket.write("Content-Type: text/plain\r\n");
          setTimeout(() => {
            socket.write("Content-Length: 8\r\nConnection: close\r\n\r\n");
            setTimeout(() => socket.end("dividido"), 10);
          }, 10);
        }, 10);
        return;
      }
      if (target === "/duplicate-headers") {
        socket.end(
          "HTTP/1.1 200 OK\r\nX-Dup: uno\r\nX-Dup: dos\r\nContent-Length: 2\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok",
        );
        return;
      }
      if (target === "/extra-bytes") {
        socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nokSOBRANTE");
        return;
      }
      if (target === "/chunked") {
        socket.end(
          "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n" +
            "4;ext=uno\r\nhola\r\n0\r\nX-Trailer: uno\r\n\r\n",
        );
        return;
      }
      if (target === "/chunked-cl") {
        socket.end(
          "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Length: 4\r\nConnection: close\r\n\r\n" +
            "4\r\nhola\r\n0\r\n\r\n",
        );
        return;
      }
      if (target === "/chunked-bad") {
        socket.end("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\nZZ\r\n");
        return;
      }
      if (target === "/chunked-bad-crlf") {
        socket.end("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n4\r\nholaXX");
        return;
      }
      if (target === "/chunked-large") {
        socket.end("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n64\r\n");
        return;
      }
      if (target === "/chunked-big") {
        const pieces: string[] = [];
        const total = 70000;
        let offset = 0;
        while (offset < total) {
          const size = Math.min(16384, total - offset);
          pieces.push(`${size.toString(16)}\r\n${"a".repeat(size)}\r\n`);
          offset += size;
        }
        pieces.push("0\r\n\r\n");
        socket.end("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n" + pieces.join(""));
        return;
      }
      if (target === "/gzip") {
        socket.end(response("200 OK", ["Content-Type: text/plain", "Content-Encoding: gzip"], gzipSync("hola gzip")));
        return;
      }
      if (target === "/deflate") {
        socket.end(response("200 OK", ["Content-Type: text/plain", "Content-Encoding: deflate"], deflateSync("hola deflate")));
        return;
      }
      if (target === "/deflate-raw") {
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: deflate"], deflateRawSync("hola deflate raw")),
        );
        return;
      }
      if (target === "/identity") {
        socket.end(response("200 OK", ["Content-Type: text/plain", "Content-Encoding: identity"], "hola identity"));
        return;
      }
      if (target === "/brotli") {
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: br"], brotliCompressSync("hola brotli")),
        );
        return;
      }
      if (target === "/zstd") {
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: zstd"], zstdCompressSync("hola zstd")),
        );
        return;
      }
      if (target === "/brotli-known") {
        // Vector conocido generado con el CLI Brotli 1.2.1 para "hola brotli".
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: br"], Buffer.from("ISgABGhvbGEgYnJvdGxpAw==", "base64")),
        );
        return;
      }
      if (target === "/zstd-known") {
        // Vector conocido generado con el CLI Zstandard 1.6.0 (frame con
        // checksum) para "hola zstd".
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: zstd"], Buffer.from("KLUv/SQJSQAAaG9sYSB6c3RkdfVaFw==", "base64")),
        );
        return;
      }
      if (target === "/chunked-brotli") {
        socket.end(chunked_response(["Content-Type: text/plain", "Content-Encoding: br"], brotliCompressSync("hola chunked brotli")));
        return;
      }
      if (target === "/chunked-zstd") {
        socket.end(chunked_response(["Content-Type: text/plain", "Content-Encoding: zstd"], zstdCompressSync("hola chunked zstd")));
        return;
      }
      if (target === "/redirect/brotli") {
        socket.end(response("302 Found", ["Location: /brotli"], ""));
        return;
      }
      if (target === "/redirect/zstd") {
        socket.end(response("302 Found", ["Location: /zstd"], ""));
        return;
      }
      if (target === "/brotli-large") {
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: br"], brotliCompressSync(Buffer.alloc(200000, 0x62))),
        );
        return;
      }
      if (target === "/zstd-large") {
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: zstd"], zstdCompressSync(Buffer.alloc(200000, 0x63))),
        );
        return;
      }
      if (target === "/brotli-bomb") {
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: br"], brotliCompressSync(Buffer.alloc(1024 * 1024, 0x61))),
        );
        return;
      }
      if (target === "/zstd-bomb") {
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: zstd"], zstdCompressSync(Buffer.alloc(1024 * 1024, 0x61))),
        );
        return;
      }
      if (target === "/brotli-truncated") {
        const payload = brotliCompressSync("hola brotli truncado");
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: br"], payload.subarray(0, payload.length - 4)),
        );
        return;
      }
      if (target === "/zstd-truncated") {
        const payload = zstdCompressSync("hola zstd truncado");
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: zstd"], payload.subarray(0, payload.length - 4)),
        );
        return;
      }
      if (target === "/brotli-corrupt") {
        socket.end(response("200 OK", ["Content-Type: text/plain", "Content-Encoding: br"], "no es brotli"));
        return;
      }
      if (target === "/zstd-corrupt") {
        socket.end(response("200 OK", ["Content-Type: text/plain", "Content-Encoding: zstd"], "no es zstd"));
        return;
      }
      if (target === "/encoding/br") {
        socket.end(response("200 OK", ["Content-Type: text/plain", "Content-Encoding: br"], "no soportado"));
        return;
      }
      if (target === "/encoding/zstd") {
        socket.end(response("200 OK", ["Content-Type: text/plain", "Content-Encoding: zstd"], "no soportado"));
        return;
      }
      if (target === "/encoding/br-zstd") {
        socket.end(
          response(
            "200 OK",
            ["Content-Type: text/plain", "Content-Encoding: br, zstd"],
            zstdCompressSync(brotliCompressSync("doble brotli zstd")),
          ),
        );
        return;
      }
      if (target === "/encoding/double") {
        socket.end(
          response(
            "200 OK",
            ["Content-Type: text/plain", "Content-Encoding: gzip, deflate"],
            gzipSync(deflateSync("doble codificación")),
          ),
        );
        return;
      }
      if (target === "/gzip-malformed") {
        socket.end(response("200 OK", ["Content-Type: text/plain", "Content-Encoding: gzip"], "no es gzip"));
        return;
      }
      if (target === "/gzip-truncated") {
        const payload = gzipSync("hola truncado");
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: gzip"], payload.subarray(0, payload.length - 8)),
        );
        return;
      }
      if (target === "/gzip-bad-crc") {
        const payload = gzipSync("hola crc");
        payload[payload.length - 8] = payload[payload.length - 8]! ^ 0xff;
        socket.end(response("200 OK", ["Content-Type: text/plain", "Content-Encoding: gzip"], payload));
        return;
      }
      if (target === "/gzip-bomb") {
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: gzip"], gzipSync(Buffer.alloc(1024 * 1024, 0x61))),
        );
        return;
      }
      if (target === "/gzip-large") {
        socket.end(
          response("200 OK", ["Content-Type: text/plain", "Content-Encoding: gzip"], gzipSync(Buffer.alloc(200000, 0x62))),
        );
        return;
      }
      if (target === "/chunked-gzip") {
        socket.end(chunked_response(["Content-Type: text/plain", "Content-Encoding: gzip"], gzipSync("hola chunked gzip")));
        return;
      }
      if (target === "/redirect/gzip") {
        socket.end(response("302 Found", ["Location: /gzip"], ""));
        return;
      }
      if (target === "/no-content-gzip") {
        socket.end("HTTP/1.1 204 No Content\r\nContent-Encoding: gzip\r\nConnection: close\r\n\r\n");
        return;
      }
      if (target === "/no-content-brotli") {
        socket.end("HTTP/1.1 204 No Content\r\nContent-Encoding: br\r\nConnection: close\r\n\r\n");
        return;
      }
      if (target === "/stream/get") {
        socket.end(
          "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nX-Stream: uno\r\nContent-Length: 14\r\nConnection: close\r\n\r\nhola streaming",
        );
        return;
      }
      if (target === "/stream/chunked") {
        socket.end(
          "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n" +
            "6;ext=uno\r\nhola, \r\n7\r\nmundo!!\r\n0\r\nX-Trailer: uno\r\n\r\n",
        );
        return;
      }
      if (target === "/stream/no-length") {
        socket.end("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\nsin longitud stream");
        return;
      }
      if (target === "/stream/large") {
        socket.end(
          Buffer.concat([
            Buffer.from("HTTP/1.1 200 OK\r\nContent-Length: 100000\r\nConnection: close\r\n\r\n", "latin1"),
            Buffer.alloc(100000, 0x61),
          ]),
        );
        return;
      }
      if (target === "/stream/set-cookie") {
        socket.end(
          "HTTP/1.1 200 OK\r\nSet-Cookie: streamed=1; Path=/\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok",
        );
        return;
      }
      if (target === "/stream/redirect") {
        socket.end(response("302 Found", ["Location: /stream/get"], ""));
        return;
      }
      if (target === "/stream/error") {
        socket.end("HTTP/1.1 200 OK\r\nContent-Length: 20\r\nConnection: close\r\n\r\nparcial");
        return;
      }
      if (target === "/stream/reset") {
        socket.write("HTTP/1.1 200 OK\r\nContent-Length: 20\r\nConnection: close\r\n\r\nparcial");
        socket.destroy();
        return;
      }
      if (target === "/stream/304") {
        socket.end("HTTP/1.1 304 Not Modified\r\nConnection: close\r\n\r\n");
        return;
      }
      if (target.startsWith("/base/items")) {
        socket.end(response("200 OK", ["Content-Type: text/plain"], target));
        return;
      }
      socket.end(response("404 Not Found", ["Content-Type: text/plain"], "desconocido"));
    };

    if (method === "HEAD") {
      if (target === "/redirect/head") {
        responder();
        return;
      }
      if (target === "/head-gzip") {
        socket.end("HTTP/1.1 200 OK\r\nContent-Length: 4\r\nContent-Encoding: gzip\r\nConnection: close\r\n\r\n");
        return;
      }
      if (target === "/head-brotli") {
        socket.end("HTTP/1.1 200 OK\r\nContent-Length: 4\r\nContent-Encoding: br\r\nConnection: close\r\n\r\n");
        return;
      }
      socket.end("HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\n");
      return;
    }
    responder();
  });
}

function pool_response(
  status: string,
  headers: readonly string[],
  body: string | Buffer,
  keep_alive: boolean,
): Buffer {
  const payload = typeof body === "string" ? Buffer.from(body, "utf8") : body;
  const block = [
    `HTTP/1.1 ${status}`,
    ...headers.filter((line) => !line.toLowerCase().startsWith("content-length:")),
    `Content-Length: ${payload.length}`,
    keep_alive ? "Connection: keep-alive" : "Connection: close",
    "",
    "",
  ].join("\r\n");
  return Buffer.concat([Buffer.from(block, "latin1"), payload]);
}

function handle_pool_http(socket: Socket, state: PoolFixtureState): void {
  socket.on("error", () => {});
  state.active.add(socket);
  socket.on("close", () => state.active.delete(socket));
  let data = Buffer.alloc(0);
  let tag: string | undefined;
  socket.on("data", (chunk: Buffer) => {
    data = Buffer.concat([data, chunk]);
    for (;;) {
      const end = data.indexOf("\r\n\r\n");
      if (end < 0) return;
      const head = data.subarray(0, end).toString("latin1");
      const lines = head.split("\r\n");
      const request_line = lines[0] ?? "";
      const parts = request_line.split(" ");
      const method = parts[0] ?? "GET";
      const target = parts[1] ?? "/";
      let content_length = 0;
      let request_tag = "";
      for (const line of lines.slice(1)) {
        const separator = line.indexOf(":");
        if (separator <= 0) continue;
        const name = line.slice(0, separator).toLowerCase();
        const value = line.slice(separator + 1).trim();
        if (name === "content-length") content_length = Number(value);
        if (name === "x-pool-tag") request_tag = value;
      }
      if (data.length < end + 4 + content_length) return;
      const body = data.subarray(end + 4, end + 4 + content_length);
      data = data.subarray(end + 4 + content_length);
      if (tag === undefined) {
        tag = request_tag === "" ? "default" : request_tag;
        state.connections.set(tag, (state.connections.get(tag) ?? 0) + 1);
      }
      state.seen.push({
        method,
        target,
        headers: lines.slice(1),
        body: body.toString("latin1"),
      });

      if (target === "/pool/malformed") {
        socket.end("HTTP/1.1 nope\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return;
      }
      if (target === "/pool/close") {
        socket.end(pool_response("200 OK", ["Content-Type: text/plain"], "close", false));
        return;
      }
      if (target === "/pool/get") {
        socket.write(pool_response("200 OK", ["Content-Type: text/plain"], "pool", true));
        continue;
      }
      if (target === "/get") {
        socket.write(pool_response("200 OK", ["Content-Type: text/plain", "X-Tinta: uno"], "hola", true));
        continue;
      }
      if (target === "/pool/redirect") {
        socket.write(
          pool_response(
            "302 Found",
            ["Location: /pool/redirect-target", "Set-Cookie: pooled=1; Path=/"],
            "",
            true,
          ),
        );
        continue;
      }
      if (target === "/pool/redirect-target") {
        socket.write(pool_response("200 OK", ["Content-Type: text/plain"], "redirected", true));
        continue;
      }
      if (target === "/pool/cookie-echo") {
        socket.write(pool_response("200 OK", ["Content-Type: text/plain"], cookie_header(lines), true));
        continue;
      }
      if (target === "/pool/stream") {
        socket.write(pool_response("200 OK", ["Content-Type: text/plain", "X-Stream: pool"], "stream-body", true));
        continue;
      }
      if (target === "/pool/stream-large") {
        socket.write(
          pool_response("200 OK", ["Content-Type: application/octet-stream"], Buffer.alloc(100000, 0x62), true),
        );
        continue;
      }
      if (target === "/pool/stream-chunked") {
        socket.write(
          "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: keep-alive\r\n\r\n" +
            "5;ext=uno\r\nhola,\r\n7\r\n mundo!\r\n0\r\nX-Trailer: uno\r\n\r\n",
        );
        continue;
      }
      if (target === "/pool/stream-close") {
        socket.end(pool_response("200 OK", ["Content-Type: text/plain"], "close-stream", false));
        return;
      }
      if (target === "/pool/stream-error") {
        socket.write("HTTP/1.1 200 OK\r\nContent-Length: 50\r\nConnection: keep-alive\r\n\r\nparcial");
        socket.destroy();
        return;
      }
      if (target === "/pool/stream-set-cookie") {
        socket.write(
          pool_response("200 OK", ["Set-Cookie: streamed=1; Path=/", "Content-Type: text/plain"], "ok", true),
        );
        continue;
      }
      socket.write(pool_response("404 Not Found", ["Content-Type: text/plain"], "desconocido", true));
    }
  });
}

function start_fixture(options: FixtureOptions = {}): Promise<Fixture> {
  const seen = options.seen ?? [];
  const state: FixtureState = { seen, redirect_port: options.redirect_port, tls_port: options.tls_port };
  const server = createServer((socket: Socket) => handle_http(socket, "", "", state));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("el servidor de fixture no tiene puerto"));
        return;
      }
      resolve({ server, port: address.port, seen });
    });
  });
}

function start_pool_fixture(): Promise<PoolFixture> {
  const seen: SeenRequest[] = [];
  const connections = new Map<string, number>();
  const active = new Set<Socket>();
  const state: PoolFixtureState = { seen, connections, active };
  const server = createServer((socket: Socket) => handle_pool_http(socket, state));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("el servidor keep-alive de fixture no tiene puerto"));
        return;
      }
      resolve({ server, port: address.port, seen, connections, active });
    });
  });
}

function start_proxy_fixture(target_port: number): Promise<ProxyFixture> {
  const seen: SeenRequest[] = [];
  const active = new Set<Socket>();
  const connection_tags = new Map<string, number>();
  const socket_tags = new WeakMap<Socket, string>();
  let accepted = 0;
  const server = create_http_server((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks);
      const target = request.url ?? "";
      const tag = request.headers["x-proxy-tag"];
      if (typeof tag === "string" && tag.length > 0 && socket_tags.get(request.socket) !== tag) {
        socket_tags.set(request.socket, tag);
        connection_tags.set(tag, (connection_tags.get(tag) ?? 0) + 1);
      }
      const headers: string[] = [];
      for (let index = 0; index < request.rawHeaders.length; index += 2) {
        headers.push(`${request.rawHeaders[index]}: ${request.rawHeaders[index + 1]}`);
      }
      seen.push({
        method: request.method ?? "GET",
        target,
        headers,
        body: body.toString("latin1"),
      });
      const direct = (status: number, extra: readonly string[], payload: string | Buffer): void => {
        const headers_block: Record<string, string> = { "content-type": "text/plain" };
        for (const line of extra) {
          const separator = line.indexOf(":");
          if (separator > 0) headers_block[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
        }
        const buffer = typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
        headers_block["content-length"] = String(buffer.length);
        response.writeHead(status, headers_block);
        response.end(buffer);
      };
      if (target.endsWith("/proxy/get")) {
        direct(200, [], "hola");
        return;
      }
      if (target.endsWith("/proxy/echo")) {
        direct(200, [], body);
        return;
      }
      if (target.endsWith("/proxy/redirect")) {
        direct(302, ["Location: /proxy/final"], "");
        return;
      }
      if (target.endsWith("/proxy/final")) {
        direct(200, [], "redirected");
        return;
      }
      if (target.endsWith("/proxy/cookie/set")) {
        direct(200, ["Set-Cookie: proxied=1; Path=/"], "");
        return;
      }
      if (target.endsWith("/proxy/cookie/echo")) {
        direct(200, [], request.headers.cookie ?? "");
        return;
      }
      if (target.endsWith("/pool/get")) {
        direct(200, [], "pool");
        return;
      }
      const parsed = new URL(target);
      const upstream = http_request(
        {
          hostname: parsed.hostname,
          port: parsed.port,
          path: `${parsed.pathname}${parsed.search}`,
          method: request.method,
          headers: request.headers,
        },
        (reply) => {
          const reply_headers: Record<string, string | string[]> = {};
          for (const [name, value] of Object.entries(reply.headers)) {
            if (value === undefined) continue;
            const lower = name.toLowerCase();
            if (lower === "connection" || lower === "transfer-encoding") continue;
            reply_headers[name] = value;
          }
          response.writeHead(reply.statusCode ?? 502, reply_headers);
          reply.pipe(response);
        },
      );
      upstream.on("error", (error: Error) => {
        if (!response.headersSent) response.writeHead(502, { "content-type": "text/plain" });
        response.end(`proxy: ${error.message}`);
      });
      upstream.end(body);
    });
  });
  server.on("connection", (socket: Socket) => {
    accepted += 1;
    active.add(socket);
    socket.on("close", () => active.delete(socket));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("el proxy de fixture no tiene puerto"));
        return;
      }
      resolve({ server, port: address.port, seen, connections: () => accepted, connection_tags, active });
    });
  });
}

function start_tls_fixture(cert_file: string, key_file: string): Promise<TlsFixture> {
  const server = create_tls_server(
    {
      key: readFileSync(key_file),
      cert: readFileSync(cert_file),
      ALPNProtocols: ["http/1.1"],
    },
    (socket: TLSSocket) => {
      const sni = typeof socket.servername === "string" ? socket.servername : "";
      handle_http(socket, sni, socket.alpnProtocol || "");
    },
  );
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("el servidor TLS de fixture no tiene puerto"));
        return;
      }
      resolve({ server, port: address.port });
    });
  });
}

function start_tls_pool_fixture(cert_file: string, key_file: string): Promise<TlsFixture> {
  const seen: SeenRequest[] = [];
  const connections = new Map<string, number>();
  const active = new Set<Socket>();
  const state: PoolFixtureState = { seen, connections, active };
  const server = create_tls_server(
    {
      key: readFileSync(key_file),
      cert: readFileSync(cert_file),
      ALPNProtocols: ["http/1.1"],
    },
    (socket: TLSSocket) => handle_pool_http(socket, state),
  );
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("el servidor TLS keep-alive de fixture no tiene puerto"));
        return;
      }
      resolve({ server, port: address.port });
    });
  });
}

interface ConnectProxyFixture {
  readonly server: HttpServer;
  readonly port: number;
  readonly tunnels: string[];
  readonly accepted: () => number;
  readonly active: Set<Socket>;
}

function start_connect_proxy(reject: boolean): Promise<ConnectProxyFixture> {
  const tunnels: string[] = [];
  const active = new Set<Socket>();
  let accepted = 0;
  const server = create_http_server((_request, response) => {
    response.writeHead(405, { "content-type": "text/plain" });
    response.end("solo CONNECT");
  });
  server.on("connection", (socket: Socket) => {
    accepted += 1;
    active.add(socket);
    socket.on("close", () => active.delete(socket));
  });
  server.on("connect", (request, client: Socket, head: Buffer) => {
    const authority = request.url ?? "";
    tunnels.push(authority);
    if (reject) {
      client.end("HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nContent-Length: 2\r\nConnection: close\r\n\r\nno");
      return;
    }
    const separator = authority.lastIndexOf(":");
    if (separator <= 0) {
      client.end("HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const host = authority.slice(0, separator).replace(/^\[|\]$/g, "");
    const port = Number(authority.slice(separator + 1));
    // El fixture TLS escucha en IPv4; `localhost` se resuelve aquí, no en el
    // cliente, para que el CONNECT conserve la autoridad del destino.
    const upstream = net_connect({ host: host === "localhost" ? "127.0.0.1" : host, port });
    client.on("error", () => {});
    upstream.on("error", () => {
      if (!client.destroyed) {
        client.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n");
      }
    });
    client.on("close", () => {
      if (!upstream.destroyed) upstream.destroy();
    });
    upstream.on("connect", () => {
      client.write("HTTP/1.1 200 Connection established\r\n\r\n");
      if (head.length > 0) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("el proxy CONNECT de fixture no tiene puerto"));
        return;
      }
      resolve({ server, port: address.port, tunnels, accepted: () => accepted, active });
    });
  });
}

async function closed_port(): Promise<number> {
  const temporary = createServer();
  await new Promise<void>((resolve, reject) => {
    temporary.once("error", reject);
    temporary.listen(0, "127.0.0.1", () => resolve());
  });
  const address = temporary.address();
  if (address === null || typeof address === "string") throw new Error("no se obtuvo un puerto temporal");
  const port = address.port;
  await new Promise<void>((resolve) => temporary.close(() => resolve()));
  return port;
}

async function stop(server: Server | TlsServer | HttpServer): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

async function wait_for(predicate: () => boolean, timeout_ms = 2000): Promise<void> {
  const deadline = Date.now() + timeout_ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("se agotó la espera del fixture");
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
}

function requests_to(seen: readonly SeenRequest[], target: string): SeenRequest[] {
  return seen.filter((entry) => entry.target === target);
}

function request_to(seen: readonly SeenRequest[], target: string): SeenRequest {
  const matches = requests_to(seen, target);
  if (matches.length !== 1) throw new Error(`se esperaba una petición a ${target}, hay ${matches.length}`);
  const first = matches[0];
  if (first === undefined) throw new Error(`no hay petición a ${target}`);
  return first;
}

function header_value(entry: SeenRequest, name: string): string | undefined {
  const prefix = `${name.toLowerCase()}:`;
  const line = entry.headers.find((header) => header.toLowerCase().startsWith(prefix));
  return line?.slice(prefix.length).trim();
}

describe("tinta cliente HTTP/1.1 (F11.B.1.2a/B.1.2b/B.2a/B.2b/B.2c/B.2d/B.2e/B.2f)", () => {
  test("la suite PenguScript sin red pasa con el cliente nativo y TLS", () => {
    const result = run(["test", "."], package_root);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("11 pass / 0 fail");
    expect(result.status).toBe(0);
  }, 300000);

  test("integración HTTP/1.1, TLS, redirects y pool contra servidores locales", async () => {
    const tls = await start_tls_fixture(join(sello_tls_fixtures, "server.pem"), join(sello_tls_fixtures, "server-key.pem"));
    const expired = await start_tls_fixture(join(expired_fixtures, "server.pem"), join(expired_fixtures, "server-key.pem"));
    const cross = await start_fixture();
    const fixture = await start_fixture({ redirect_port: cross.port, tls_port: tls.port });
    const pool = await start_pool_fixture();
    const pool_b = await start_pool_fixture();
    const refused = await closed_port();
    try {
      const result = await run_async(
        [
          "run",
          "tests/integration.pengu",
          "--",
          String(fixture.port),
          String(refused),
          String(tls.port),
          join(sello_tls_fixtures, "ca.pem"),
          join(sello_tls_fixtures, "wrong-ca.pem"),
          String(expired.port),
          join(expired_fixtures, "ca.pem"),
          String(cross.port),
          String(pool.port),
          String(pool_b.port),
        ],
        package_root,
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);

      // 302 y 301 conservan GET tras convertir un POST.
      expect(request_to(fixture.seen, "/redirect/target/302").method).toBe("GET");
      expect(request_to(fixture.seen, "/redirect/target/302").body).toBe("");
      expect(request_to(fixture.seen, "/redirect/target/301").method).toBe("GET");
      expect(request_to(fixture.seen, "/redirect/target/301").body).toBe("");
      expect(request_to(fixture.seen, "/redirect/target/302-post").method).toBe("GET");
      expect(request_to(fixture.seen, "/redirect/target/302-post").body).toBe("");

      // 303 convierte POST en GET y deja el resto de métodos sin cuerpo.
      expect(request_to(fixture.seen, "/redirect/target/303-post").method).toBe("GET");
      expect(request_to(fixture.seen, "/redirect/target/303-post").body).toBe("");
      expect(request_to(fixture.seen, "/redirect/target/303-put").method).toBe("PUT");
      expect(request_to(fixture.seen, "/redirect/target/303-put").body).toBe("");

      // 307 y 308 conservan método y cuerpo. 302 con PUT también.
      expect(request_to(fixture.seen, "/redirect/target/307-post").method).toBe("POST");
      expect(request_to(fixture.seen, "/redirect/target/307-post").body).toBe("hola 307");
      expect(request_to(fixture.seen, "/redirect/target/308-post").method).toBe("POST");
      expect(request_to(fixture.seen, "/redirect/target/308-post").body).toBe("hola 308");
      expect(request_to(fixture.seen, "/redirect/target/307-put").method).toBe("PUT");
      expect(request_to(fixture.seen, "/redirect/target/307-put").body).toBe("hola 307-put");
      expect(request_to(fixture.seen, "/redirect/target/302-put").method).toBe("PUT");
      expect(request_to(fixture.seen, "/redirect/target/302-put").body).toBe("hola 302-put");

      // Relativo y absoluto llegan al path resuelto.
      expect(request_to(fixture.seen, "/redirect/target/relative").method).toBe("GET");
      expect(request_to(fixture.seen, "/redirect/target/absolute").method).toBe("GET");

      // Cross-origin: se eliminan credenciales y cookies de la petición
      // siguiente; el Host se recalcula para el nuevo origen.
      const original = request_to(fixture.seen, "/redirect/cross");
      expect(header_value(original, "authorization")).toBe("Bearer secreto");
      const cruzada = request_to(cross.seen, "/redirect/target/cross");
      expect(header_value(cruzada, "authorization")).toBeUndefined();
      expect(header_value(cruzada, "proxy-authorization")).toBeUndefined();
      expect(header_value(cruzada, "cookie")).toBeUndefined();
      expect(header_value(cruzada, "host")).toBe(`127.0.0.1:${cross.port}`);

      // Cookies de sesión: el jar envía y guarda sin filtrar entre orígenes.
      const primer_set_cookie = requests_to(fixture.seen, "/cookie/set")[0];
      expect(primer_set_cookie).toBeDefined();
      expect(header_value(primer_set_cookie!, "cookie")).toBeUndefined();
      expect(header_value(request_to(fixture.seen, "/cookie/echo/session"), "cookie")).toBe("session=abc");
      expect(header_value(request_to(fixture.seen, "/cookie/echo/isolation"), "cookie")).toBeUndefined();
      expect(header_value(request_to(fixture.seen, "/cookie/echo/no-jar"), "cookie")).toBeUndefined();
      expect(header_value(request_to(fixture.seen, "/cookie/echo/manual-client"), "cookie")).toBe("manual=1");
      expect(header_value(request_to(fixture.seen, "/cookie/echo/manual"), "cookie")).toBe("manual=1; session=abc");
      expect(header_value(request_to(fixture.seen, "/cookie/echo/manual-dup"), "cookie")).toBe("session=manual");
      expect(header_value(request_to(fixture.seen, "/cookie/echo/path"), "cookie")).toBe("scoped=1");
      expect(header_value(request_to(fixture.seen, "/cookie-check"), "cookie")).toBeUndefined();
      expect(header_value(request_to(fixture.seen, "/cookie/echo/multiple"), "cookie")).toBe("uno=1; dos=2");
      expect(header_value(request_to(fixture.seen, "/cookie/echo/malformed"), "cookie")).toBe("ok=1");
      expect(header_value(request_to(fixture.seen, "/cookie/echo/expired"), "cookie")).toBeUndefined();
      expect(header_value(request_to(fixture.seen, "/cookie/echo/deleted"), "cookie")).toBeUndefined();
      expect(header_value(request_to(fixture.seen, "/cookie/echo/domain"), "cookie")).toBe("domain=1");
      expect(header_value(request_to(fixture.seen, "/cookie/echo/unrelated"), "cookie")).toBe("domain=1");
      expect(header_value(request_to(fixture.seen, "/cookie/echo/redirect"), "cookie")).toBe("redirected=1");
      expect(header_value(request_to(cross.seen, "/cookie/echo/cross"), "cookie")).toBeUndefined();

      // Límite y bucle se detectan sin enviar la petición repetida.
      expect(requests_to(fixture.seen, "/redirect/target/two").length).toBe(0);
      expect(requests_to(fixture.seen, "/redirect/loop/a").length).toBe(1);
      expect(requests_to(fixture.seen, "/redirect/loop/b").length).toBe(1);

      // HEAD conserva método y no envía cuerpo en ningún salto.
      const head_inicio = request_to(fixture.seen, "/redirect/head");
      expect(head_inicio.method).toBe("HEAD");
      expect(head_inicio.body).toBe("");
      const head_fin = request_to(fixture.seen, "/redirect/target/head");
      expect(head_fin.method).toBe("HEAD");
      expect(head_fin.body).toBe("");

      // Pool de conexiones: el fixture cuenta conexiones aceptadas por
      // etiqueta `X-Pool-Tag`, así que cada prueba aísla su propio origen.
      expect(pool.connections.get("reuse")).toBe(1);
      expect(pool.connections.get("server-close")).toBe(2);
      expect(pool.connections.get("per-origin")).toBe(1);
      expect(pool.connections.get("origins")).toBe(1);
      expect(pool_b.connections.get("origins")).toBe(1);
      expect(pool.connections.get("limit")).toBe(1);
      expect(pool_b.connections.get("limit")).toBe(2);
      expect(pool.connections.get("idle")).toBe(2);
      expect(pool.connections.get("off")).toBe(2);
      expect(pool.connections.get("redirect")).toBe(1);
      expect(pool.connections.get("error")).toBe(2);
      expect(pool.connections.get("isolation-a")).toBe(1);
      expect(pool.connections.get("isolation-b")).toBe(1);
      expect(pool.connections.get("shutdown")).toBe(1);
      expect(pool.connections.get("stream-reuse")).toBe(1);
      expect(pool.connections.get("stream-chunked")).toBe(1);
      expect(pool.connections.get("stream-early")).toBe(2);
      expect(pool.connections.get("stream-close")).toBe(2);
      expect(pool.connections.get("stream-error")).toBe(2);
      expect(pool.connections.get("stream-exact")).toBe(1);
      expect(pool.connections.get("stream-closed-pool")).toBe(1);

      const cookie_echo = requests_to(pool.seen, "/pool/cookie-echo")[0];
      expect(cookie_echo).toBeDefined();
      expect(header_value(cookie_echo!, "cookie")).toBe("pooled=1");

      // Todas las sesiones cerraron su pool: no quedan sockets abiertos.
      await wait_for(() => pool.active.size === 0 && pool_b.active.size === 0);
    } finally {
      await stop(fixture.server);
      await stop(cross.server);
      await stop(tls.server);
      await stop(expired.server);
      await stop(pool.server);
      await stop(pool_b.server);
    }
  }, 300000);

  test("proxy HTTP: request-target absoluto, NoProxy, redirects, cookies, pool y streaming", async () => {
    const target = await start_fixture();
    const proxy = await start_proxy_fixture(target.port);
    const down = await closed_port();
    try {
      const result = await run_async(
        [
          "run",
          "tests/proxy_integration.pengu",
          "--",
          String(target.port),
          String(proxy.port),
          String(down),
        ],
        package_root,
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);

      // El proxy recibe la forma absoluta y conserva el Host y las cabeceras
      // del usuario; el destino reenviado ve el mismo Host. Hay dos GET a
      // `/get`: la petición bufferizada y el stream.
      const get_target = `http://127.0.0.1:${target.port}/get`;
      const get_requests = requests_to(proxy.seen, get_target);
      expect(get_requests.length).toBe(2);
      const get = get_requests[0]!;
      expect(get.method).toBe("GET");
      expect(header_value(get, "host")).toBe(`127.0.0.1:${target.port}`);
      const eco = request_to(proxy.seen, `http://127.0.0.1:${target.port}/echo`);
      expect(eco.method).toBe("POST");
      expect(eco.body).toBe("hola proxy");
      const custom = request_to(proxy.seen, `http://127.0.0.1:${target.port}/request-headers`);
      expect(header_value(custom, "host")).toBe(`127.0.0.1:${target.port}`);
      expect(header_value(custom, "x-usuario")).toBe("tinta");
      expect(requests_to(target.seen, "/get")[0]!.method).toBe("GET");

      // NoProxy no pasa por el proxy: solo hay dos GET absolutos (bufferizado
      // y stream), pero el destino directo también recibió `/get` y el stream
      // reenviado suma un tercero.
      expect(get_requests.length).toBe(2);
      expect(requests_to(target.seen, "/get").length).toBe(3);

      // Redirect a través del proxy: dos saltos absolutos y ninguna fuga al
      // servidor de destino (el proxy responde directamente a `/proxy/*`).
      expect(request_to(proxy.seen, `http://127.0.0.1:${target.port}/proxy/redirect`).method).toBe("GET");
      expect(request_to(proxy.seen, `http://127.0.0.1:${target.port}/proxy/final`).method).toBe("GET");
      expect(requests_to(target.seen, "/proxy/final").length).toBe(0);

      // Cookies: la primera petición no lleva Cookie y la segunda envía la
      // cookie guardada por el jar.
      expect(header_value(request_to(proxy.seen, `http://127.0.0.1:${target.port}/proxy/cookie/set`), "cookie")).toBeUndefined();
      expect(header_value(request_to(proxy.seen, `http://127.0.0.1:${target.port}/proxy/cookie/echo`), "cookie")).toBe("proxied=1");

      // Pool: las dos peticiones y el stream comparten una conexión al proxy.
      expect(proxy.connection_tags.get("proxy-pool")).toBe(1);
      expect(proxy.connection_tags.get("proxy-pool-stream")).toBe(1);
      expect(proxy.connection_tags.get("proxy-cookie")).toBe(1);

      // Las rutas directas del proxy no llegan al servidor de destino.
      expect(requests_to(target.seen, "/pool/get").length).toBe(0);

      // El ejemplo público también compila y usa el proxy.
      const example = await run_async(
        [
          "run",
          "examples/client_proxy.pengu",
          "--",
          `http://127.0.0.1:${target.port}`,
          `http://127.0.0.1:${proxy.port}`,
        ],
        package_root,
      );
      expect(example.stderr).toBe("");
      expect(example.status).toBe(0);
      expect(example.stdout).toContain("status=200");
      expect(example.stdout).toContain("body=hola");

      // Todas las sesiones cerraron su pool: no quedan sockets abiertos.
      await wait_for(() => proxy.active.size === 0);
    } finally {
      for (const socket of proxy.active) socket.destroy();
      await stop(proxy.server);
      await stop(target.server);
    }
  }, 300000);

  test("CONNECT y TLS sobre proxy HTTP: GET, POST, errores, pool y streaming", async () => {
    const tls = await start_tls_fixture(join(sello_tls_fixtures, "server.pem"), join(sello_tls_fixtures, "server-key.pem"));
    const tls_pool = await start_tls_pool_fixture(
      join(sello_tls_fixtures, "server.pem"),
      join(sello_tls_fixtures, "server-key.pem"),
    );
    const proxy = await start_connect_proxy(false);
    const proxy_pool = await start_connect_proxy(false);
    const proxy_reject = await start_connect_proxy(true);
    try {
      const result = await run_async(
        [
          "run",
          "tests/proxy_connect_integration.pengu",
          "--",
          String(tls.port),
          String(tls_pool.port),
          String(proxy.port),
          String(proxy_pool.port),
          String(proxy_reject.port),
          join(sello_tls_fixtures, "ca.pem"),
          join(sello_tls_fixtures, "wrong-ca.pem"),
        ],
        package_root,
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);

      // El proxy recibe CONNECT con la autoridad del destino, siempre con
      // puerto, y el túnel lleva TLS de extremo a extremo. El destino HTTPS
      // del certificado es `localhost`; la prueba de hostname usa la IP.
      expect(proxy.tunnels).toContain(`localhost:${tls.port}`);
      expect(proxy.tunnels).toContain(`127.0.0.1:${tls.port}`);
      expect(proxy_reject.tunnels).toContain(`localhost:${tls.port}`);

      // Pool: dos peticiones en una sesión y un stream más una petición en
      // otra reutilizan un único túnel cada una. Si no se reutilizara, el
      // proxy contaría cuatro túneles.
      expect(proxy_pool.tunnels.length).toBe(2);

      // `NoProxy` no abrió túnel en el proxy principal; las peticiones HTTPS
      // directas van por TLS del cliente.
      expect(proxy.tunnels.filter((authority) => authority === `localhost:${tls_pool.port}`).length).toBe(0);

      // El ejemplo público del túnel compila y funciona contra el fixture.
      const example = await run_async(
        [
          "run",
          "examples/client_proxy_connect.pengu",
          "--",
          `https://localhost:${tls.port}`,
          `http://127.0.0.1:${proxy.port}`,
          join(sello_tls_fixtures, "ca.pem"),
        ],
        package_root,
      );
      expect(example.stderr).toBe("");
      expect(example.status).toBe(0);
      expect(example.stdout).toContain("status=200");
      expect(example.stdout).toContain("body=hola");

      // Todas las sesiones cerraron su pool y los errores cerraron el socket:
      // no quedan conexiones activas en ningún proxy.
      await wait_for(() => proxy.active.size === 0 && proxy_pool.active.size === 0 && proxy_reject.active.size === 0);
    } finally {
      for (const fixture of [proxy, proxy_pool, proxy_reject]) {
        for (const socket of fixture.active) socket.destroy();
      }
      await stop(proxy.server);
      await stop(proxy_pool.server);
      await stop(proxy_reject.server);
      await stop(tls.server);
      await stop(tls_pool.server);
    }
  }, 300000);

  test("el ejemplo del cliente funciona contra el servidor local y HTTPS", async () => {
    const fixture = await start_fixture();
    const tls = await start_tls_fixture(join(sello_tls_fixtures, "server.pem"), join(sello_tls_fixtures, "server-key.pem"));
    const pool = await start_pool_fixture();
    try {
      const plain = await run_async(
        ["run", "examples/client.pengu", "--", `http://127.0.0.1:${fixture.port}`],
        package_root,
      );
      expect(plain.stderr).toBe("");
      expect(plain.status).toBe(0);
      expect(plain.stdout).toContain("status=200");
      expect(plain.stdout).toContain("body=hola");

      const streamed = await run_async(
        ["run", "examples/client_stream.pengu", "--", `http://127.0.0.1:${fixture.port}`],
        package_root,
      );
      expect(streamed.stderr).toBe("");
      expect(streamed.status).toBe(0);
      expect(streamed.stdout).toContain("status=200");
      expect(streamed.stdout).toContain("body=hola");

      const pooled = await run_async(
        ["run", "examples/client_pool.pengu", "--", `http://127.0.0.1:${pool.port}`],
        package_root,
      );
      expect(pooled.stderr).toBe("");
      expect(pooled.status).toBe(0);
      expect(pooled.stdout).toContain("status=200");
      expect(pooled.stdout).toContain("body=hola");
      expect(pooled.stdout).toContain("idle=1");

      const secure = await run_async(
        [
          "run",
          "examples/client.pengu",
          "--",
          `https://localhost:${tls.port}`,
          join(sello_tls_fixtures, "ca.pem"),
        ],
        package_root,
      );
      expect(secure.stderr).toBe("");
      expect(secure.status).toBe(0);
      expect(secure.stdout).toContain("status=200");
      expect(secure.stdout).toContain("body=hola");
    } finally {
      await stop(fixture.server);
      await stop(tls.server);
      await stop(pool.server);
    }
  }, 240000);

  test("el manifiesto es híbrido, fija OpenSSL, zlib y llhttp y declara los .d.pengu", () => {
    const manifest = readFileSync(join(package_root, "pengu.toml"), "utf8");
    expect(manifest).toContain('kind = "hybrid"');
    expect(manifest).toContain("[targets.cpp]");
    expect(manifest).toContain("[targets.js]");
    expect(manifest).toContain("[native]");
    expect(manifest).toContain("native/src/tinta_tcp.c");
    expect(manifest).toContain("native/src/tinta_tls.c");
    expect(manifest).toContain("native/src/tinta_server.c");
    expect(manifest).toContain("native/src/tinta_zlib.c");
    expect(manifest).toContain("native/src/tinta_http.c");
    expect(manifest).toContain("third_party/llhttp/src/llhttp.c");
    expect(manifest).toContain("third_party/brotli/c/dec/decode.c");
    expect(manifest).toContain("third_party/zstd/lib/decompress/zstd_decompress.c");
    expect(manifest).toContain("[binding]");
    expect(manifest).toContain("[binding.upstreams.openssl]");
    expect(manifest).toContain("[binding.upstreams.zlib]");
    expect(manifest).toContain("[binding.upstreams.llhttp]");
    expect(manifest).toContain("[binding.upstreams.brotli]");
    expect(manifest).toContain("[binding.upstreams.zstd]");
    expect(manifest).toContain('license = "Apache-2.0"');
    expect(manifest).toContain('license = "Zlib"');
    expect(manifest).toContain('license = "BSD-3-Clause"');
    expect(manifest).toContain('license = "MIT"');
    expect(manifest).toContain("checksum = \"sha256:");
    expect(manifest).toContain("bindings/tinta/tinta_tls.d.pengu");
    expect(manifest).toContain("bindings/tinta/tinta_tcp.d.pengu");
    expect(manifest).toContain("bindings/tinta/tinta_server.d.pengu");
    expect(manifest).toContain("bindings/tinta/tinta_zlib.d.pengu");
    expect(manifest).toContain("bindings/tinta/tinta_http.d.pengu");

    const core = readFileSync(join(package_root, "src", "tinta.pengu"), "utf8");
    for (const line of core.split("\n")) {
      if (line.trimStart().startsWith("--")) continue;
      for (const forbidden of ["extern", "raw<", "unsafe", "socket", "connect("]) {
        expect(line).not.toContain(forbidden);
      }
    }
    for (const name of ["client", "client_stream", "client_support", "client_types", "cookies", "cookie_types", "cookie_support", "transport", "native_ops", "tls_types", "tls_native", "stream", "zlib_native", "server", "server_support", "server_types", "server_native"]) {
      const source = readFileSync(join(package_root, "src", `${name}.pengu`), "utf8");
      for (const line of source.split("\n")) {
        if (line.trimStart().startsWith("--")) continue;
        expect(line).not.toContain("raw<");
        expect(line).not.toContain("unsafe");
        expect(line).not.toContain("insecure");
        expect(line).not.toContain("skip_verify");
      }
    }
    const header = readFileSync(join(package_root, "native", "include", "tinta_tls.h"), "utf8");
    expect(header).not.toContain("VERIFY_NONE");
    expect(header).not.toContain("insecure");
    const tls_source = readFileSync(join(package_root, "native", "src", "tinta_tls.c"), "utf8");
    expect(tls_source).toContain("SSL_VERIFY_PEER");
    expect(tls_source).not.toContain("SSL_VERIFY_NONE");
    for (const artifact of ["LICENSE", "NOTICE", "README.md", "pengu.lock", "docs/api.md", "benchmarks/bench.pengu", "licenses/zlib.txt", "licenses/brotli.txt", "licenses/zstd.txt", "third_party/brotli/TINTA-VENDOR.md", "third_party/zstd/TINTA-VENDOR.md"]) {
      expect(readFileSync(join(package_root, artifact), "utf8").length).toBeGreaterThan(0);
    }
  });

  test("la auditoría y los .d.pengu están al día", () => {
    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain("lock íntegro");
    expect(audit.stdout).toContain("binding multi-upstream: openssl 3.0.0");
    expect(audit.stdout).toContain("zlib 1.4");
    expect(audit.stdout).toContain("llhttp 9.5.0 (árbol vendorizado íntegro)");
    expect(audit.stdout).toContain("brotli 1.2.1 (árbol vendorizado íntegro)");
    expect(audit.stdout).toContain("zstd 1.6.0 (árbol vendorizado íntegro)");

    for (const [header_file, output, realm] of [
      ["native/include/tinta_tcp.h", "bindings/tinta/tinta_tcp.d.pengu", "tinta_native"],
      ["native/include/tinta_tls.h", "bindings/tinta/tinta_tls.d.pengu", "tinta_native"],
      ["native/include/tinta_server.h", "bindings/tinta/tinta_server.d.pengu", "tinta_native"],
      ["native/include/tinta_zlib.h", "bindings/tinta/tinta_zlib.d.pengu", "tinta_native"],
      ["native/include/tinta_http.h", "bindings/tinta/tinta_http.d.pengu", "tinta_native"],
    ] as const) {
      const bindgen = run(["bindgen", header_file, "--out", output, "--realm", realm, "--check"], package_root);
      expect(bindgen.stderr).toBe("");
      expect(bindgen.status).toBe(0);
      expect(bindgen.stdout).toContain("al día");
    }
  }, 120000);

  test("la capa nativa no finge paridad JavaScript", () => {
    const result = run(["check", "--target", "js", "examples/client.pengu"], package_root);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain("E0812");
    const streamed = run(["check", "--target", "js", "examples/client_stream.pengu"], package_root);
    expect(streamed.status).toBe(1);
    expect(streamed.stdout + streamed.stderr).toContain("E0812");
  }, 120000);

  test("los shims compilan sin warnings con -Wall -Wextra -Werror", () => {
    const compiler = c_compiler();
    if (compiler === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu-tinta-cc-"));
    try {
      for (const name of ["tinta_tcp", "tinta_tls", "tinta_server", "tinta_zlib", "tinta_http"]) {
        const object = join(dir, `${name}.o`);
        const built = spawnSync(
          compiler,
          [
            "-std=c11",
            "-Wall",
            "-Wextra",
            "-Werror",
            "-O2",
            "-fPIC",
            "-I",
            join(package_root, "native", "include"),
            "-I",
            join(package_root, "third_party", "llhttp", "include"),
            "-I",
            join(package_root, "third_party", "brotli", "c", "include"),
            "-I",
            join(package_root, "third_party", "zstd", "lib"),
            "-c",
            join(package_root, "native", "src", `${name}.c`),
            "-o",
            object,
          ],
          { encoding: "utf8", timeout: 60000 },
        );
        expect(built.stderr).toBe("");
        expect(built.status).toBe(0);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);

  test("los structs de estado conservan el ABI de las cabeceras", () => {
    const compiler = cpp_compiler();
    if (compiler === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu-tinta-abi-"));
    try {
      const cases = [
        {
          header: "tinta_tcp.h",
          prefix: "tinta_tcp",
          queries: [
            { type: "tinta_tcp_status", fields: ["ok", "kind", "needed"] },
            { type: "tinta_tcp_connect_result", fields: ["ok", "kind", "handle"] },
            { type: "tinta_tcp_read_result", fields: ["ok", "kind", "needed", "eof"] },
            { type: "tinta_tcp_write_result", fields: ["ok", "kind", "written"] },
          ],
          declarations: [
            "rune tinta_tcp_status",
            "  ok: int",
            "  kind: int",
            "  needed: size_t",
            "",
            "rune tinta_tcp_connect_result",
            "  ok: int",
            "  kind: int",
            "  handle: int64_t",
            "",
            "rune tinta_tcp_read_result",
            "  ok: int",
            "  kind: int",
            "  needed: size_t",
            "  eof: int",
            "",
            "rune tinta_tcp_write_result",
            "  ok: int",
            "  kind: int",
            "  written: size_t",
          ],
        },
        {
          header: "tinta_tls.h",
          prefix: "tinta_tls",
          queries: [
            { type: "tinta_tls_status", fields: ["ok", "kind", "needed"] },
            { type: "tinta_tls_connect_result", fields: ["ok", "kind", "handle", "protocol"] },
            { type: "tinta_tls_read_result", fields: ["ok", "kind", "needed", "eof"] },
            { type: "tinta_tls_write_result", fields: ["ok", "kind", "written"] },
          ],
          declarations: [
            "rune tinta_tls_status",
            "  ok: int",
            "  kind: int",
            "  needed: size_t",
            "",
            "rune tinta_tls_connect_result",
            "  ok: int",
            "  kind: int",
            "  handle: int64_t",
            "  protocol: int",
            "",
            "rune tinta_tls_read_result",
            "  ok: int",
            "  kind: int",
            "  needed: size_t",
            "  eof: int",
            "",
            "rune tinta_tls_write_result",
            "  ok: int",
            "  kind: int",
            "  written: size_t",
          ],
        },
        {
          header: "tinta_server.h",
          prefix: "tinta_server",
          queries: [
            { type: "tinta_server_status", fields: ["ok", "kind", "needed"] },
            { type: "tinta_server_bind_result", fields: ["ok", "kind", "handle", "port"] },
            { type: "tinta_server_accept_result", fields: ["ok", "kind", "handle", "timed_out"] },
            { type: "tinta_server_read_result", fields: ["ok", "kind", "needed", "eof"] },
            { type: "tinta_server_write_result", fields: ["ok", "kind", "written"] },
          ],
          declarations: [
            "rune tinta_server_status",
            "  ok: int",
            "  kind: int",
            "  needed: size_t",
            "",
            "rune tinta_server_bind_result",
            "  ok: int",
            "  kind: int",
            "  handle: int64_t",
            "  port: int",
            "",
            "rune tinta_server_accept_result",
            "  ok: int",
            "  kind: int",
            "  handle: int64_t",
            "  timed_out: int",
            "",
            "rune tinta_server_read_result",
            "  ok: int",
            "  kind: int",
            "  needed: size_t",
            "  eof: int",
            "",
            "rune tinta_server_write_result",
            "  ok: int",
            "  kind: int",
            "  written: size_t",
          ],
        },
        {
          header: "tinta_zlib.h",
          prefix: "tinta_zlib",
          queries: [
            { type: "tinta_zlib_status", fields: ["ok", "kind", "needed"] },
            { type: "tinta_zlib_decode_result", fields: ["ok", "kind", "handle", "out_len"] },
            { type: "tinta_zlib_read_result", fields: ["ok", "kind", "needed", "written"] },
          ],
          declarations: [
            "rune tinta_zlib_status",
            "  ok: int",
            "  kind: int",
            "  needed: size_t",
            "",
            "rune tinta_zlib_decode_result",
            "  ok: int",
            "  kind: int",
            "  handle: int64_t",
            "  out_len: size_t",
            "",
            "rune tinta_zlib_read_result",
            "  ok: int",
            "  kind: int",
            "  needed: size_t",
            "  written: size_t",
          ],
        },
      ] as const;
      for (const item of cases) {
        const probe = run_abi_probe({
          compiler,
          dir,
          header: join(package_root, "native", "include", item.header),
          queries: item.queries.map((query) => ({ type: query.type, fields: [...query.fields] })),
        });
        const source = join(dir, `${item.prefix}.pengu`);
        writeFileSync(source, ["realm " + item.prefix + "_abi", "", ...item.declarations, "", "main = -> void", "  pass", ""].join("\n"));
        const sized = run_size([source], { json: true, compiler });
        expect(sized.exit_code).toBe(0);
        const payload = JSON.parse(sized.output) as {
          types: { name: string; size: number; align: number; fields: { name: string; offset?: number }[] }[];
        };
        for (const query of item.queries) {
          const measured = probe.measurements.get(query.type);
          expect(measured).toBeDefined();
          const row = payload.types.find((entry) => entry.name.endsWith(`::${query.type}`));
          expect(row).toBeDefined();
          expect(row?.size).toBe(measured?.size as number);
          expect(row?.align).toBe(measured?.align as number);
          for (const field of query.fields) {
            const actual = row?.fields.find((entry) => entry.name === field)?.offset;
            expect(actual).toBe(measured?.offsets[field] as number);
          }
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);
});
