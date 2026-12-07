// F11.B.5d4: streaming de petición HTTP/2 en la capa C++ de `tinta`.
//
// La prueba levanta servidores HTTP/2 locales reales con `node:http2`: un
// servidor h2c principal que decodifica cuerpos de longitud desconocida y fija,
// frena con flow control, responde 3xx/204/cuerpos grandes y gestiona cookies;
// otro servidor h2c para contar sesiones reutilizadas; dos procesos Node para
// RST_STREAM y GOAWAY; y un servidor TLS con ALPN `h2`. Después ejecuta la
// integración PenguScript y comprueba framing, backpressure, END_STREAM,
// WINDOW_UPDATE, errores de stream, abort, timeout, cookies, pool, ausencia de
// replay y ausencia de fugas. También verifica los símbolos nativos con `nm`,
// `-Wall -Wextra -Werror`, bindgen, auditoría y que JavaScript siga en E0812.

import { describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, createSecureServer, type Http2Server, type Http2SecureServer, type IncomingHttpHeaders, type ServerHttp2Session, type ServerHttp2Stream } from "node:http2";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TLSSocket } from "node:tls";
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
  aborted: boolean;
  ended: boolean;
}

type H2ServerLike = Http2Server | Http2SecureServer;

interface H2Fixture {
  readonly server: H2ServerLike;
  readonly port: number;
  readonly seen: SeenH2[];
  readonly active: Set<ServerHttp2Session>;
  readonly alpn: string[];
  sessions: number;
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

function close_h2(server: H2ServerLike): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function track(server: H2ServerLike, fixture: H2Fixture): void {
  server.on("session", (session: ServerHttp2Session) => {
    fixture.sessions += 1;
    fixture.active.add(session);
    session.on("error", () => {});
    session.on("close", () => fixture.active.delete(session));
    if (session.socket instanceof TLSSocket && typeof session.socket.alpnProtocol === "string") {
      fixture.alpn.push(session.socket.alpnProtocol);
    }
  });
}

function handle_stream(stream: ServerHttp2Stream, headers: IncomingHttpHeaders, fixture: H2Fixture): void {
  stream.on("error", () => {});
  const path = headers[":path"] ?? "";
  const entry: SeenH2 = { method: headers[":method"] ?? "", path, headers, body: Buffer.alloc(0), aborted: false, ended: false };
  fixture.seen.push(entry);
  if (path === "/upload/never") {
    stream.pause();
    const timer = setTimeout(() => stream.session?.destroy(), 2000);
    stream.on("close", () => clearTimeout(timer));
    return;
  }
  if (path === "/upload/abort") {
    stream.pause();
    stream.on("aborted", () => {
      entry.aborted = true;
    });
    stream.on("close", () => {
      entry.aborted = true;
    });
    const timer = setTimeout(() => stream.session?.destroy(), 2000);
    stream.on("close", () => clearTimeout(timer));
    return;
  }
  const chunks: Buffer[] = [];
  stream.on("data", (chunk: Buffer) => chunks.push(chunk));
  if (path === "/upload/slow") {
    stream.pause();
    setTimeout(() => stream.resume(), 800);
  }
  stream.on("end", () => {
    const body = Buffer.concat(chunks);
    entry.body = body;
    entry.ended = true;
    // Un abort/RST puede cerrar el stream mientras el servidor aún encola el
    // `end`; no se responde sobre un stream destruido.
    if (stream.destroyed || stream.closed) return;
    if (path === "/upload/echo") {
      stream.respond({ ":status": 200, "content-type": "text/plain" });
      stream.end(body);
      return;
    }
    if (path === "/upload/count") {
      stream.respond({ ":status": 200, "content-type": "text/plain" });
      stream.end(`bytes=${body.length}`);
      return;
    }
    if (path === "/upload/slow") {
      stream.respond({ ":status": 200, "content-type": "text/plain" });
      stream.end(`bytes=${body.length}`);
      return;
    }
    if (path === "/upload/fixed") {
      const ok = headers["content-length"] === "11" && body.length === 11 && body.toString("utf8") === "hola exacto";
      stream.respond({ ":status": ok ? 200 : 400, "content-type": "text/plain" });
      stream.end(ok ? "exact:11" : `bad:${body.length}`);
      return;
    }
    if (path === "/upload/unknown") {
      const has_length = headers["content-length"] !== undefined;
      stream.respond({ ":status": has_length ? 400 : 200, "content-type": "text/plain" });
      stream.end(has_length ? "content-length inesperado" : `unknown:${body.length}`);
      return;
    }
    if (path === "/upload/redirect") {
      stream.respond({ ":status": 302, location: "/upload/redirect-target" });
      stream.end();
      return;
    }
    if (path === "/upload/redirect-target") {
      stream.respond({ ":status": 200, "content-type": "text/plain" });
      stream.end("no debería llegar");
      return;
    }
    if (path === "/upload/cookie") {
      stream.respond({ ":status": 200, "content-type": "text/plain", "set-cookie": "session=h2streamed; Path=/" });
      stream.end(body);
      return;
    }
    if (path === "/upload/cookie-check") {
      stream.respond({ ":status": 200, "content-type": "text/plain" });
      stream.end(headers.cookie ?? "");
      return;
    }
    if (path === "/upload/no-content") {
      stream.respond({ ":status": 204 });
      stream.end();
      return;
    }
    if (path === "/upload/large-response") {
      const payload = Buffer.alloc(300000, "a");
      stream.respond({ ":status": 200, "content-length": String(payload.length) });
      stream.end(payload);
      return;
    }
    if (path === "/upload/pool") {
      stream.respond({ ":status": 200, "content-type": "text/plain" });
      stream.end("pool");
      return;
    }
    stream.respond({ ":status": 400, "content-type": "text/plain" });
    stream.end("incompleto");
  });
}

async function start_h2c(): Promise<H2Fixture> {
  const fixture: H2Fixture = { server: undefined as unknown as H2ServerLike, port: 0, seen: [], active: new Set(), alpn: [], sessions: 0 };
  const server = createServer();
  (fixture as { server: H2ServerLike }).server = server;
  track(server, fixture);
  server.on("stream", (stream, headers) => handle_stream(stream as ServerHttp2Stream, headers, fixture));
  (fixture as { port: number }).port = await h2_port(server);
  return fixture;
}

async function start_h2_tls(): Promise<H2Fixture> {
  const fixture: H2Fixture = { server: undefined as unknown as H2ServerLike, port: 0, seen: [], active: new Set(), alpn: [], sessions: 0 };
  const server = createSecureServer({
    key: readFileSync(join(tls_fixtures, "server-key.pem")),
    cert: readFileSync(join(tls_fixtures, "server.pem")),
  });
  (fixture as { server: H2ServerLike }).server = server;
  track(server, fixture);
  server.on("stream", (stream, headers) => handle_stream(stream as ServerHttp2Stream, headers, fixture));
  (fixture as { port: number }).port = await h2_port(server);
  return fixture;
}

interface NodeFixture {
  readonly child: ChildProcess;
  readonly port: number;
  readonly output: () => string;
  readonly stop: () => void;
}

const reset_script = String.raw`
const { createServer, constants } = require("node:http2");
const server = createServer();
server.on("stream", (stream, headers) => {
  stream.on("error", () => {});
  console.log("STREAM " + headers[":path"]);
  stream.on("data", () => {
    if (!stream.closed && !stream.destroyed) stream.close(constants.NGHTTP2_INTERNAL_ERROR);
  });
});
server.listen(0, "127.0.0.1", () => console.log("PORT " + server.address().port));
`;

const goaway_script = String.raw`
const { createServer } = require("node:http2");
const server = createServer();
server.on("stream", (stream, headers) => {
  stream.on("error", () => {});
  console.log("STREAM " + headers[":path"]);
  stream.on("data", () => {
    if (stream.session !== undefined) stream.session.goaway(0, 0);
  });
});
server.listen(0, "127.0.0.1", () => console.log("PORT " + server.address().port));
`;

function start_node(script: string): Promise<NodeFixture> {
  return new Promise((resolve, reject) => {
    const child = spawn("node", ["-e", script], { stdio: ["ignore", "pipe", "inherit"] });
    let output = "";
    const stop = (): void => {
      if (!child.killed) child.kill();
    };
    child.stdout?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      const match = /PORT (\d+)/.exec(output);
      if (match !== null) resolve({ child, port: Number(match[1]), output: () => output, stop });
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (!/PORT \d+/.test(output)) reject(new Error("el fixture HTTP/2 terminó con " + String(code)));
    });
  });
}

function find(fixture: H2Fixture, path: string): SeenH2 | undefined {
  return fixture.seen.find((entry) => entry.path === path);
}

async function wait_for(predicate: () => boolean, timeout_ms = 5000): Promise<void> {
  const deadline = Date.now() + timeout_ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("se agotó la espera del fixture");
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
}

describe("tinta streaming de petición HTTP/2 (F11.B.5d4)", () => {
  test("integración local: chunked, fijo, flow control, END_STREAM, RST, GOAWAY, timeout, abort, cookies y pool", async () => {
    const main = await start_h2c();
    const reuse = await start_h2c();
    const tls = await start_h2_tls();
    const reset = await start_node(reset_script);
    const goaway = await start_node(goaway_script);
    try {
      const result = await run_async(
        [
          "run",
          "tests/client_request_h2_integration.pengu",
          "--",
          String(main.port),
          String(reuse.port),
          String(reset.port),
          String(goaway.port),
          String(tls.port),
          join(tls_fixtures, "ca.pem"),
        ],
        package_root,
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);

      // Longitud desconocida: DATA sin Content-Length y END_STREAM real.
      const echo = find(main, "/upload/echo");
      expect(echo).toBeDefined();
      expect(echo?.method).toBe("POST");
      expect(echo?.headers["content-length"]).toBeUndefined();
      expect(echo?.headers["transfer-encoding"]).toBeUndefined();
      expect(echo?.body.toString()).toBe("hola h2");
      expect(echo?.ended).toBe(true);
      expect(main.seen.filter((entry) => entry.path === "/upload/echo").length).toBe(1);

      // Longitud fija honesta.
      const fixed = find(main, "/upload/fixed");
      expect(fixed).toBeDefined();
      expect(fixed?.headers["content-length"]).toBe("11");
      expect(fixed?.body.toString()).toBe("hola exacto");

      // Cuerpo grande y lector lento: ambos llegan completos por flow control.
      expect(find(main, "/upload/count")?.body.length).toBe(8 * 1024 * 1024);
      expect(find(main, "/upload/slow")?.body.length).toBe(8 * 1024 * 1024);

      // Redirect entregado como 3xx, sin replay.
      expect(main.seen.filter((entry) => entry.path === "/upload/redirect").length).toBe(1);
      expect(find(main, "/upload/redirect-target")).toBeUndefined();

      // Cookies de sesión y respuestas sin cuerpo/grandes.
      expect(find(main, "/upload/cookie")?.body.toString()).toBe("cookie");
      expect(find(main, "/upload/cookie-check")?.headers.cookie).toBe("session=h2streamed");
      expect(find(main, "/upload/no-content")).toBeDefined();
      expect(find(main, "/upload/large-response")).toBeDefined();

      // Abort: el stream se corta; el servidor no recibe un END_STREAM válido.
      const aborted = find(main, "/upload/abort");
      expect(aborted).toBeDefined();
      expect(aborted?.ended).toBe(false);

      // RST_STREAM y GOAWAY: un solo stream, sin reintento.
      expect(reset.output().match(/STREAM \/reset/g)?.length).toBe(1);
      expect(goaway.output().match(/STREAM \/goaway/g)?.length).toBe(1);

      // TLS/ALPN h2 comparte el mismo camino de escritura.
      const tls_echo = find(tls, "/upload/echo");
      expect(tls_echo?.body.toString()).toBe("hola t");
      expect(tls_echo?.headers["content-length"]).toBe("6");
      expect(tls.alpn).toContain("h2");

      // Una sola sesión para dos peticiones streamed reutilizadas.
      expect(reuse.sessions).toBe(1);
      expect(reuse.seen.filter((entry) => entry.path === "/upload/pool").length).toBe(2);

      // Sin fugas: las sesiones de un solo uso se cerraron.
      await wait_for(() => main.active.size === 0 && reuse.active.size === 0 && tls.active.size === 0);
    } finally {
      for (const fixture of [main, reuse, tls]) {
        for (const session of fixture.active) session.destroy();
      }
      reset.stop();
      goaway.stop();
      await close_h2(main.server);
      await close_h2(reuse.server);
      await close_h2(tls.server);
    }
  }, 420000);

  test("el binario enlaza el camino nativo de escritura y END_STREAM HTTP/2", () => {
    const compiler = c_compiler();
    if (compiler === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "tinta-h2-upload-link-"));
    try {
      const binary = join(dir, "client_request_h2");
      const built = run(["build", "examples/client_request_h2_stream.pengu", "--out", binary], package_root);
      expect(built.status).toBe(0);
      const nm = spawnSync("nm", [binary], { encoding: "utf8" });
      expect(nm.status).toBe(0);
      expect(nm.stdout).toContain("tinta_h2_client_submit_stream");
      expect(nm.stdout).toContain("tinta_h2_client_write_stream");
      expect(nm.stdout).toContain("tinta_h2_client_end_stream");
      expect(nm.stdout).toContain("nghttp2_submit_request2");
      expect(nm.stdout).toContain("nghttp2_session_resume_data");
      expect(nm.stdout).toContain("nghttp2_session_consume");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240000);

  test("shims -Wall -Wextra -Werror, bindgen, auditoría y JS en E0812", () => {
    const compiler = c_compiler();
    if (compiler !== undefined) {
      const dir = mkdtempSync(join(tmpdir(), "pengu-tinta-h2-upload-cc-"));
      try {
        for (const name of ["tinta_tcp", "tinta_tls", "tinta_h2", "tinta_http", "tinta_server", "tinta_zlib"]) {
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
              join(package_root, "third_party", "nghttp2", "lib", "includes"),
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
    }

    const h2_check = run(
      ["bindgen", "native/include/tinta_h2.h", "--realm", "tinta_native", "--out", "bindings/tinta/tinta_h2.d.pengu", "--check"],
      package_root,
    );
    expect(h2_check.status).toBe(0);
    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain("lock íntegro");
    expect(audit.stdout).toContain("8/8 archivo(s) generado(s) íntegro(s)");

    const js = run(["check", "--target", "js", "tests/client_request_h2_integration.pengu"], package_root);
    expect(js.status).toBe(1);
    expect(js.stdout + js.stderr).toContain("E0812");
  }, 180000);
});
