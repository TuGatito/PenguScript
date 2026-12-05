// F11.B.1.2a / F11.B.1.2b: `tinta` es híbrida y su capa C++ ofrece un cliente
// HTTP/1.1 nativo con TLS cliente. La prueba ejecuta las suites sin red, la
// integración contra servidores HTTP y HTTPS locales, la auditoría, el bindgen
// y la compilación de los shims.

import { describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { createServer as create_tls_server, type Server as TlsServer, type TLSSocket } from "node:tls";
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

interface Fixture {
  readonly server: Server;
  readonly port: number;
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

function handle_http(socket: Socket | TLSSocket, sni: string, alpn: string): void {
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
      if (target.startsWith("/base/items")) {
        socket.end(response("200 OK", ["Content-Type: text/plain"], target));
        return;
      }
      socket.end(response("404 Not Found", ["Content-Type: text/plain"], "desconocido"));
    };

    if (method === "HEAD") {
      socket.end("HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\n");
      return;
    }
    responder();
  });
}

function start_fixture(): Promise<Fixture> {
  const server = createServer((socket: Socket) => handle_http(socket, "", ""));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("el servidor de fixture no tiene puerto"));
        return;
      }
      resolve({ server, port: address.port });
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

async function stop(server: Server | TlsServer): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

describe("tinta cliente HTTP/1.1 (F11.B.1.2a/B.1.2b)", () => {
  test("la suite PenguScript sin red pasa con el cliente nativo y TLS", () => {
    const result = run(["test", "."], package_root);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("3 pass / 0 fail");
    expect(result.status).toBe(0);
  }, 300000);

  test("integración HTTP/1.1 y TLS contra servidores locales", async () => {
    const fixture = await start_fixture();
    const tls = await start_tls_fixture(join(sello_tls_fixtures, "server.pem"), join(sello_tls_fixtures, "server-key.pem"));
    const expired = await start_tls_fixture(join(expired_fixtures, "server.pem"), join(expired_fixtures, "server-key.pem"));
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
        ],
        package_root,
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    } finally {
      await stop(fixture.server);
      await stop(tls.server);
      await stop(expired.server);
    }
  }, 300000);

  test("el ejemplo del cliente funciona contra el servidor local y HTTPS", async () => {
    const fixture = await start_fixture();
    const tls = await start_tls_fixture(join(sello_tls_fixtures, "server.pem"), join(sello_tls_fixtures, "server-key.pem"));
    try {
      const plain = await run_async(
        ["run", "examples/client.pengu", "--", `http://127.0.0.1:${fixture.port}`],
        package_root,
      );
      expect(plain.stderr).toBe("");
      expect(plain.status).toBe(0);
      expect(plain.stdout).toContain("status=200");
      expect(plain.stdout).toContain("body=hola");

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
    }
  }, 240000);

  test("el manifiesto es híbrido, fija OpenSSL y declara los .d.pengu", () => {
    const manifest = readFileSync(join(package_root, "pengu.toml"), "utf8");
    expect(manifest).toContain('kind = "hybrid"');
    expect(manifest).toContain("[targets.cpp]");
    expect(manifest).toContain("[targets.js]");
    expect(manifest).toContain("[native]");
    expect(manifest).toContain("native/src/tinta_tcp.c");
    expect(manifest).toContain("native/src/tinta_tls.c");
    expect(manifest).toContain("native/src/tinta_server.c");
    expect(manifest).toContain("[binding]");
    expect(manifest).toContain("[binding.upstreams.openssl]");
    expect(manifest).toContain('license = "Apache-2.0"');
    expect(manifest).toContain("checksum = \"sha256:");
    expect(manifest).toContain("bindings/tinta/tinta_tls.d.pengu");
    expect(manifest).toContain("bindings/tinta/tinta_tcp.d.pengu");
    expect(manifest).toContain("bindings/tinta/tinta_server.d.pengu");

    const core = readFileSync(join(package_root, "src", "tinta.pengu"), "utf8");
    for (const line of core.split("\n")) {
      if (line.trimStart().startsWith("--")) continue;
      for (const forbidden of ["extern", "raw<", "unsafe", "socket", "connect("]) {
        expect(line).not.toContain(forbidden);
      }
    }
    for (const name of ["client", "client_support", "client_types", "transport", "native_ops", "tls_types", "tls_native", "stream", "server", "server_support", "server_types", "server_native"]) {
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
    for (const artifact of ["LICENSE", "NOTICE", "README.md", "pengu.lock", "docs/api.md", "benchmarks/bench.pengu"]) {
      expect(readFileSync(join(package_root, artifact), "utf8").length).toBeGreaterThan(0);
    }
  });

  test("la auditoría y los .d.pengu están al día", () => {
    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain("lock íntegro");
    expect(audit.stdout).toContain("binding multi-upstream: openssl 3.0.0");

    for (const [header_file, output, realm] of [
      ["native/include/tinta_tcp.h", "bindings/tinta/tinta_tcp.d.pengu", "tinta_native"],
      ["native/include/tinta_tls.h", "bindings/tinta/tinta_tls.d.pengu", "tinta_native"],
      ["native/include/tinta_server.h", "bindings/tinta/tinta_server.d.pengu", "tinta_native"],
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
  }, 120000);

  test("los shims compilan sin warnings con -Wall -Wextra -Werror", () => {
    const compiler = c_compiler();
    if (compiler === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu-tinta-cc-"));
    try {
      for (const name of ["tinta_tcp", "tinta_tls", "tinta_server"]) {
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
            { type: "tinta_tls_connect_result", fields: ["ok", "kind", "handle"] },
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
