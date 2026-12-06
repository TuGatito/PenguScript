// F11.B.5d1: respuesta de servidor en vivo, backpressure acotada y SSE real.
//
// Levanta `tests/fixtures/serve_stream.pengu` y comprueba framing chunked y de
// longitud fija, HEAD/204/304, keep-alive tras el stream, TLS, desconexión a
// mitad de flujo, timeout de escritura, productor frenado por un lector lento,
// errores de longitud sin truncación y que h2 responde 501 sin fingir DATA
// incremental. El SSE en vivo se consume con el `EventStream` real de B.5b.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { Agent as HttpAgent, request as http_request } from "node:http";
import { request as https_request } from "node:https";
import http2, { type ClientHttp2Session } from "node:http2";
import { connect as net_connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { c_compiler } from "../bindgen/native.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "tinta");
const tls_fixtures = join(root, "tests", "fixtures", "tls");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");

const ca = readFileSync(join(tls_fixtures, "ca.pem"));
const server_cert = join(tls_fixtures, "server.pem");
const server_key = join(tls_fixtures, "server-key.pem");

let directory = "";
let server_bin = "";
let sse_bin = "";

interface Captured {
  readonly child: ChildProcessByStdio<null, Readable, Readable>;
  readonly exit: Promise<number | null>;
  stdout: () => string;
  stderr: () => string;
}

function run(args: readonly string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: cache },
    timeout: 300000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function capture(command: string, args: readonly string[]): Captured {
  const child = spawn(command, args, { cwd: package_root, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  const exit = new Promise<number | null>((resolve) => {
    child.once("exit", (code) => resolve(code));
    child.once("error", () => resolve(-1));
  });
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  return { child, exit, stdout: () => stdout, stderr: () => stderr };
}

async function wait_for(predicate: () => boolean, timeout_ms: number, describe: () => string): Promise<void> {
  const deadline = Date.now() + timeout_ms;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timeout esperando: ${describe()}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface Running {
  readonly captured: Captured;
  readonly port: number;
}

async function start(mode: "plain" | "tls" | "h2c", timeout_ms = 30000, max_requests = 0): Promise<Running> {
  const args = [
    mode,
    mode === "tls" ? server_cert : "-",
    mode === "tls" ? server_key : "-",
    String(timeout_ms),
    String(max_requests),
  ];
  const captured = capture(server_bin, args);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()),
    20000,
    () => `puerto (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) throw new Error("el servidor de streaming no imprimió un puerto");
  return { captured, port: Number(match[1]) };
}

async function stop(running: Running): Promise<number | null> {
  running.captured.child.kill("SIGTERM");
  const code = await Promise.race([
    running.captured.exit,
    new Promise<number | null>((resolve) => setTimeout(() => resolve(-999), 10000)),
  ]);
  return code;
}

interface Reply {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: Buffer;
  readonly socket: Socket | null;
}

interface CallOptions {
  readonly tls?: boolean;
  readonly method?: string;
  readonly agent?: HttpAgent;
  readonly collect?: boolean;
}

function call(port: number, path: string, options: CallOptions = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const tls = options.tls === true;
    const request_options = {
      host: tls ? "localhost" : "127.0.0.1",
      port,
      path,
      method: options.method ?? "GET",
      agent: options.agent ?? false,
      ...(tls ? { ca, servername: "localhost" } : {}),
    };
    const make = tls ? https_request : http_request;
    const request = make(request_options, (response) => {
      const chunks: Buffer[] = [];
      const response_socket = response.socket as Socket | null;
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        resolve({
          status: response.statusCode ?? -1,
          headers: response.headers,
          body: Buffer.concat(chunks),
          socket: response_socket,
        });
      });
      response.on("aborted", () => reject(new Error("respuesta abortada")));
      response.on("error", reject);
    });
    request.on("error", reject);
    request.end();
  });
}

function read_head(port: number, path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net_connect({ host: "127.0.0.1", port });
    let buffer = "";
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("timeout leyendo cabeceras"));
    }, 5000);
    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("latin1");
      if (!buffer.includes("\r\n\r\n")) return;
      clearTimeout(timer);
      socket.destroy();
      resolve(buffer.slice(0, buffer.indexOf("\r\n\r\n") + 4));
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n`);
  });
}

function connect_h2(port: number): Promise<ClientHttp2Session> {
  return new Promise((resolve, reject) => {
    const client = http2.connect(`http://127.0.0.1:${port}`);
    client.once("remoteSettings", () => resolve(client));
    client.once("error", reject);
  });
}

function h2_call(client: ClientHttp2Session, path: string): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const request = client.request({ ":method": "GET", ":path": path });
    let status = -1;
    const chunks: Buffer[] = [];
    request.on("response", (headers) => {
      status = Number(headers[":status"] ?? -1);
    });
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve({ status, body: Buffer.concat(chunks) }));
    request.on("error", reject);
  });
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "pengu-tinta-stream-"));
  server_bin = join(directory, "serve_stream");
  sse_bin = join(directory, "sse_integration");
  const built = run(["build", "tests/fixtures/serve_stream.pengu", "--out", server_bin], package_root);
  expect(built.stderr).toBe("");
  expect(built.status).toBe(0);
  const sse = run(["build", "tests/sse_integration.pengu", "--out", sse_bin], package_root);
  expect(sse.stderr).toBe("");
  expect(sse.status).toBe(0);
}, 600000);

afterAll(() => {
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

describe("streaming de servidor en tinta (F11.B.5d1)", () => {
  test("chunked en vivo, longitud fija y HEAD/204/304", async () => {
    const running = await start("plain", 30000, 8);
    try {
      const chunked = await call(running.port, "/chunked");
      expect(chunked.status).toBe(200);
      expect(String(chunked.headers["transfer-encoding"])).toBe("chunked");
      expect(chunked.headers["content-length"]).toBeUndefined();
      expect(chunked.body.toString()).toBe("unodostres");

      const fixed = await call(running.port, "/fixed");
      expect(fixed.status).toBe(200);
      expect(fixed.headers["content-length"]).toBe("10");
      expect(fixed.headers["transfer-encoding"]).toBeUndefined();
      expect(fixed.body.toString()).toBe("1234567890");

      const head = await call(running.port, "/head", { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(head.body.length).toBe(0);
      expect(head.headers["transfer-encoding"]).toBeUndefined();

      const head_length = await call(running.port, "/head-length", { method: "HEAD" });
      expect(head_length.status).toBe(200);
      expect(head_length.body.length).toBe(0);
      expect(head_length.headers["content-length"]).toBe("11");

      const empty = await call(running.port, "/empty204");
      expect(empty.status).toBe(204);
      expect(empty.body.length).toBe(0);
      expect(empty.headers["transfer-encoding"]).toBeUndefined();
      expect(empty.headers["content-length"]).toBeUndefined();

      const not_modified = await call(running.port, "/notmod");
      expect(not_modified.status).toBe(304);
      expect(not_modified.body.length).toBe(0);
      expect(not_modified.headers["transfer-encoding"]).toBeUndefined();
      expect(not_modified.headers["content-length"]).toBeUndefined();

      const keep = await call(running.port, "/keepalive");
      expect(keep.status).toBe(200);
      expect(keep.body.toString()).toBe("ka");
    } finally {
      const code = await stop(running);
      expect(code).toBe(0);
      expect(running.captured.stderr()).toBe("");
    }
  }, 180000);

  test("keep-alive reutiliza la conexión después de un stream chunked", async () => {
    const running = await start("plain", 30000, 4);
    try {
      const agent = new HttpAgent({ keepAlive: true, maxSockets: 1 });
      try {
        const first = await call(running.port, "/keepalive", { agent });
        expect(first.status).toBe(200);
        expect(first.body.toString()).toBe("ka");
        const socket = first.socket;
        expect(socket).not.toBeNull();
        const second = await call(running.port, "/keepalive", { agent });
        expect(second.status).toBe(200);
        expect(second.body.toString()).toBe("ka");
        expect(second.socket).toBe(socket);
      } finally {
        agent.destroy();
      }
    } finally {
      const code = await stop(running);
      expect(code).toBe(0);
      expect(running.captured.stderr()).toBe("");
    }
  }, 180000);

  test("TLS sirve chunked y longitud fija con el mismo escritor", async () => {
    const running = await start("tls", 30000, 4);
    try {
      const chunked = await call(running.port, "/chunked", { tls: true });
      expect(chunked.status).toBe(200);
      expect(String(chunked.headers["transfer-encoding"])).toBe("chunked");
      expect(chunked.body.toString()).toBe("unodostres");

      const fixed = await call(running.port, "/fixed", { tls: true });
      expect(fixed.status).toBe(200);
      expect(fixed.headers["content-length"]).toBe("10");
      expect(fixed.body.toString()).toBe("1234567890");
    } finally {
      const code = await stop(running);
      expect(code).toBe(0);
      expect(running.captured.stderr()).toBe("");
    }
  }, 180000);

  test("SSE en vivo lo consume el EventStream real por HTTP/1.1 y TLS", async () => {
    const plain = await start("plain", 30000, 2);
    try {
      const head = await read_head(plain.port, "/events");
      expect(head.toLowerCase()).toContain("content-type: text/event-stream");
      expect(head.toLowerCase()).toContain("cache-control: no-cache");
      expect(head.toLowerCase()).toContain("transfer-encoding: chunked");
      const result = spawnSync(sse_bin, ["live", String(plain.port)], {
        cwd: package_root,
        encoding: "utf8",
        timeout: 30000,
      });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    } finally {
      const code = await stop(plain);
      expect(code).toBe(0);
      expect(plain.captured.stderr()).toBe("");
    }

    const tls = await start("tls", 30000, 2);
    try {
      const result = spawnSync(sse_bin, ["live", String(tls.port), join(tls_fixtures, "ca.pem")], {
        cwd: package_root,
        encoding: "utf8",
        timeout: 30000,
      });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    } finally {
      const code = await stop(tls);
      expect(code).toBe(0);
      expect(tls.captured.stderr()).toBe("");
    }
  }, 240000);

  test("una desconexión a mitad de stream se detecta y el servidor sigue vivo", async () => {
    const running = await start("plain", 30000, 2);
    try {
      const socket = net_connect({ host: "127.0.0.1", port: running.port });
      await new Promise<void>((resolve, reject) => {
        socket.once("connect", () => resolve());
        socket.once("error", reject);
      });
      let received = false;
      socket.on("data", () => {
        if (received) return;
        received = true;
        setTimeout(() => socket.destroy(), 30);
      });
      socket.write("GET /disconnect HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
      await wait_for(
        () => running.captured.stdout().includes("disconnect_error=closed"),
        5000,
        () => `desconexión detectada (stdout=${JSON.stringify(running.captured.stdout())})`,
      );
      socket.destroy();

      const after = await call(running.port, "/chunked");
      expect(after.status).toBe(200);
      expect(after.body.toString()).toBe("unodostres");
    } finally {
      const code = await stop(running);
      expect(code).toBe(0);
      expect(running.captured.stderr()).toBe("");
    }
  }, 120000);

  test("un cliente que no lee frena al productor y el cierre libera la conexión", async () => {
    const running = await start("plain", 30000, 0);
    try {
      const socket = net_connect({ host: "127.0.0.1", port: running.port });
      await new Promise<void>((resolve, reject) => {
        socket.once("connect", () => resolve());
        socket.once("error", reject);
      });
      socket.pause();
      socket.write("GET /slow-read HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
      await sleep(600);
      const output = running.captured.stdout();
      expect(output).toContain("progress=");
      expect(output).not.toContain("progress=done");
      expect(output).not.toContain("progress=2048");
      socket.destroy();
      await wait_for(
        () => running.captured.stdout().includes("slow_read_error=closed"),
        5000,
        () => `productor liberado (stdout=${JSON.stringify(running.captured.stdout())})`,
      );
      expect(running.captured.stdout()).not.toContain("progress=done");
    } finally {
      const code = await stop(running);
      expect(code).toBe(0);
      expect(running.captured.stderr()).toBe("");
    }
  }, 120000);

  test("el timeout de escritura corta un cliente que no lee", async () => {
    const running = await start("plain", 200, 0);
    try {
      const socket = net_connect({ host: "127.0.0.1", port: running.port });
      await new Promise<void>((resolve, reject) => {
        socket.once("connect", () => resolve());
        socket.once("error", reject);
      });
      let head = "";
      socket.on("data", (chunk: Buffer) => {
        head += chunk.toString("latin1");
        if (head.includes("\r\n\r\n")) socket.pause();
      });
      socket.write("GET /slow-write HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
      await wait_for(
        () => running.captured.stdout().includes("slow_write_error=timeout"),
        5000,
        () => `timeout de escritura (stdout=${JSON.stringify(running.captured.stdout())})`,
      );
      socket.destroy();

      const after = await call(running.port, "/chunked");
      expect(after.status).toBe(200);
      expect(after.body.toString()).toBe("unodostres");
    } finally {
      const code = await stop(running);
      expect(code).toBe(0);
      expect(running.captured.stderr()).toBe("");
    }
  }, 120000);

  test("una longitud fija incorrecta falla; no se trunca en silencio", async () => {
    const running = await start("plain", 30000, 4);
    try {
      await expect(call(running.port, "/fixed-short")).rejects.toThrow();
      await wait_for(
        () => running.captured.stdout().includes("fixed_short_error=invalid_response"),
        5000,
        () => `longitud corta (stdout=${JSON.stringify(running.captured.stdout())})`,
      );

      await expect(call(running.port, "/fixed-long")).rejects.toThrow();
      await wait_for(
        () => running.captured.stdout().includes("fixed_long_error=invalid_response"),
        5000,
        () => `longitud larga (stdout=${JSON.stringify(running.captured.stdout())})`,
      );

      const after = await call(running.port, "/fixed");
      expect(after.status).toBe(200);
      expect(after.body.toString()).toBe("1234567890");
    } finally {
      const code = await stop(running);
      expect(code).toBe(0);
      expect(running.captured.stderr()).toBe("");
    }
  }, 180000);

  test("h2 no finge streaming: responde 501 explícito y cierra el stream", async () => {
    const running = await start("h2c", 30000, 1);
    let client: ClientHttp2Session | null = null;
    try {
      client = await connect_h2(running.port);
      const reply = await h2_call(client, "/chunked");
      expect(reply.status).toBe(501);
      expect(reply.body.toString()).toContain("HTTP2_UNSUPPORTED");
    } finally {
      if (client !== null) {
        client.removeAllListeners("error");
        client.destroy();
      }
      const code = await stop(running);
      expect(code).toBe(0);
      expect(running.captured.stderr()).toBe("");
    }
  }, 120000);

  test("el shim nativo compila con -Wall -Wextra -Werror y la auditoría sigue limpia", () => {
    const compiler = c_compiler();
    expect(compiler).toBeDefined();
    if (compiler !== undefined) {
      for (const source of ["tinta_server.c", "tinta_http.c", "tinta_h2.c", "tinta_tcp.c", "tinta_tls.c", "tinta_ws.c"]) {
        const object = join(directory, source.replace(/\.c$/, ".o"));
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
            "-c",
            join(package_root, "native", "src", source),
            "-o",
            object,
          ],
          { encoding: "utf8", timeout: 120000 },
        );
        expect(built.stderr).toBe("");
        expect(built.status).toBe(0);
      }
    }
    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
  }, 180000);
});
