// F11.B.1.2c: servidor HTTP/1.1 de `tinta` sobre POSIX.
//
// El servidor se ejecuta como binario `.pengu` separado, imprime un puerto
// efímero y se conecta con el cliente nativo de `tinta` y con sockets crudos
// para comprobar 400/413/431, método desconocido, chunked y un ClientHello TLS.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "tinta");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");

let directory = "";
let server_bin = "";
let client_bin = "";

function run(args: readonly string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: cache },
    timeout: 240000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

interface Captured {
  readonly child: ChildProcessByStdio<null, Readable, Readable>;
  readonly exit: Promise<number | null>;
  stdout: () => string;
  stderr: () => string;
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

async function start_server(args: readonly string[], captured: Captured = capture(server_bin, args)): Promise<{ captured: Captured; port: number }> {
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()),
    15000,
    () => `puerto del servidor (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) throw new Error("el servidor no imprimió un puerto");
  return { captured, port: Number(match[1]) };
}

function raw_exchange(port: number, payload: Buffer, timeout_ms = 10000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port });
    let data = Buffer.alloc(0);
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error("timeout esperando respuesta cruda"));
    }, timeout_ms);
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(data);
    };
    socket.on("connect", () => socket.end(payload));
    socket.on("data", (chunk: Buffer) => {
      data = Buffer.concat([data, chunk]);
    });
    socket.on("end", finish);
    socket.on("close", finish);
    socket.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
  });
}

function status_of(response: Buffer): number {
  const line = response.toString("latin1").split("\r\n")[0] ?? "";
  const parts = line.split(" ");
  if (parts.length < 2) return -1;
  return Number(parts[1]);
}

interface RawResponse {
  readonly status: number;
  readonly version: string;
  readonly headers: Map<string, string>;
  readonly body: Buffer;
  readonly raw: Buffer;
}

function decode_chunked(data: Buffer): Buffer | null {
  const parts: Buffer[] = [];
  let offset = 0;
  while (true) {
    const line_end = data.indexOf("\r\n", offset);
    if (line_end < 0) return null;
    const line = data.subarray(offset, line_end).toString("latin1");
    const size_text = line.split(";")[0]?.trim() ?? "";
    if (!/^[0-9a-fA-F]+$/.test(size_text)) return null;
    const size = Number.parseInt(size_text, 16);
    offset = line_end + 2;
    if (size === 0) {
      // Consume trailers hasta la línea vacía.
      while (true) {
        const trailer_end = data.indexOf("\r\n", offset);
        if (trailer_end < 0) return null;
        const empty = trailer_end === offset;
        offset = trailer_end + 2;
        if (empty) return Buffer.concat(parts);
      }
    }
    if (data.length < offset + size + 2) return null;
    if (data[offset + size] !== 13 || data[offset + size + 1] !== 10) return null;
    parts.push(data.subarray(offset, offset + size));
    offset += size + 2;
  }
}

function parse_raw_response(raw: Buffer): RawResponse | null {
  const end = raw.indexOf("\r\n\r\n");
  if (end < 0) return null;
  const head = raw.subarray(0, end).toString("latin1");
  const lines = head.split("\r\n");
  const status_parts = (lines[0] ?? "").split(" ");
  if (status_parts.length < 2) return null;
  const version = status_parts[0] ?? "";
  const status = Number(status_parts[1]);
  const headers = new Map<string, string>();
  for (const line of lines.slice(1)) {
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    const name = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    const previous = headers.get(name);
    headers.set(name, previous === undefined ? value : `${previous},${value}`);
  }
  const rest = raw.subarray(end + 4);
  if ((headers.get("transfer-encoding") ?? "").toLowerCase().includes("chunked")) {
    const body = decode_chunked(rest);
    if (body === null) return null;
    return { status, version, headers, body, raw };
  }
  const length = Number(headers.get("content-length") ?? "-1");
  if (length >= 0) {
    if (rest.length < length) return null;
    return { status, version, headers, body: rest.subarray(0, length), raw };
  }
  return { status, version, headers, body: rest, raw };
}

class HttpSession {
  private readonly socket: Socket;
  private buffer: Buffer = Buffer.alloc(0);
  private closed = false;
  private waiters: (() => void)[] = [];
  private readonly close_resolvers: (() => void)[] = [];

  private constructor(socket: Socket) {
    this.socket = socket;
    socket.on("data", (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.wake();
    });
    socket.on("close", () => {
      this.closed = true;
      this.wake();
      for (const resolve of this.close_resolvers.splice(0)) resolve();
    });
    socket.on("error", () => {
      this.closed = true;
      this.wake();
      for (const resolve of this.close_resolvers.splice(0)) resolve();
    });
  }

  static connect(port: number): Promise<HttpSession> {
    return new Promise((resolve, reject) => {
      const socket = connect({ host: "127.0.0.1", port });
      const session = new HttpSession(socket);
      socket.once("connect", () => resolve(session));
      socket.once("error", reject);
    });
  }

  private wake(): void {
    for (const resolve of this.waiters.splice(0)) resolve();
  }

  private wait_event(timeout_ms: number): Promise<void> {
    if (this.closed) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let wake: () => void = () => {};
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((entry) => entry !== wake);
        reject(new Error("timeout esperando datos del servidor"));
      }, timeout_ms);
      wake = (): void => {
        clearTimeout(timer);
        resolve();
      };
      this.waiters.push(wake);
    });
  }

  send(text: string | Buffer): void {
    this.socket.write(text);
  }

  // Escribe el mensaje byte a byte para forzar lecturas parciales y cabeceras
  // divididas en el parser del servidor.
  async send_fragmented(text: string | Buffer, delay_ms = 1): Promise<void> {
    const data = typeof text === "string" ? Buffer.from(text, "latin1") : text;
    for (let index = 0; index < data.length; index += 1) {
      this.socket.write(data.subarray(index, index + 1));
      await new Promise((resolve) => setTimeout(resolve, delay_ms));
    }
  }

  async read_response(timeout_ms = 10000): Promise<RawResponse> {
    const deadline = Date.now() + timeout_ms;
    while (true) {
      const parsed = parse_raw_response(this.buffer);
      if (parsed !== null) {
        // El parser solo mira el bloque completo; para Content-Length y
        // chunked ya está entero. Consumimos exactamente lo que ocupa.
        const end = this.buffer.indexOf("\r\n\r\n");
        let consumed = -1;
        if ((parsed.headers.get("transfer-encoding") ?? "").toLowerCase().includes("chunked")) {
          const body_start = end + 4;
          let offset = body_start;
          while (true) {
            const line_end = this.buffer.indexOf("\r\n", offset);
            const size = Number.parseInt(this.buffer.subarray(offset, line_end).toString("latin1").split(";")[0] ?? "0", 16);
            offset = line_end + 2;
            if (size === 0) {
              while (true) {
                const trailer_end = this.buffer.indexOf("\r\n", offset);
                const empty = trailer_end === offset;
                offset = trailer_end + 2;
                if (empty) break;
              }
              consumed = offset;
              break;
            }
            offset += size + 2;
          }
        } else {
          const length = Number(parsed.headers.get("content-length") ?? "-1");
          consumed = end + 4 + (length >= 0 ? length : parsed.body.length);
        }
        this.buffer = this.buffer.subarray(consumed);
        return parsed;
      }
      if (this.closed) throw new Error("el servidor cerró antes de completar la respuesta");
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("timeout esperando una respuesta HTTP");
      await this.wait_event(left);
    }
  }

  async wait_closed(timeout_ms = 5000): Promise<void> {
    if (this.closed) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout esperando el cierre del servidor")), timeout_ms);
      this.close_resolvers.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  is_closed(): boolean {
    return this.closed;
  }

  destroy(): void {
    this.socket.destroy();
  }
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "pengu-tinta-server-"));
  server_bin = join(directory, "server");
  client_bin = join(directory, "client");
  const server = run(["build", "examples/server.pengu", "--out", server_bin], package_root);
  expect(server.stderr).toBe("");
  expect(server.status).toBe(0);
  const client = run(["build", "tests/fixtures/server_client.pengu", "--out", client_bin], package_root);
  expect(client.stderr).toBe("");
  expect(client.status).toBe(0);
}, 300000);

afterAll(() => {
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

describe("servidor HTTP/1.1 de tinta (F11.B.1.2c)", () => {
  test("el cliente nativo verifica método, ruta, query, cabeceras, cuerpo, HEAD, 404 y 405", async () => {
    const { captured, port } = await start_server(["0", "6"]);
    const result = spawnSync(client_bin, [String(port)], { cwd: package_root, encoding: "utf8", timeout: 60000 });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("client_ok");
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("atendidas=6");
  }, 120000);

  test("una petición malformada recibe 400", async () => {
    const { captured, port } = await start_server(["0", "1"]);
    const response = await raw_exchange(port, Buffer.from("NO VALID\r\n\r\n", "latin1"));
    expect(status_of(response)).toBe(400);
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("request_error=invalid_request");
  }, 120000);

  test("byte a byte, cabeceras divididas y cabeceras duplicadas se parsean con llhttp", async () => {
    const { captured, port } = await start_server(["0", "3"]);
    const session = await HttpSession.connect(port);
    try {
      await session.send_fragmented(
        "GET /get HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Dup: uno\r\nX-Dup: dos\r\nConnection: close\r\n\r\n",
      );
      const first = await session.read_response();
      expect(first.status).toBe(200);
      expect(first.body.toString("latin1")).toBe("hola");
      await session.wait_closed();
    } finally {
      session.destroy();
    }

    const duplicated = await HttpSession.connect(port);
    try {
      // Dos Content-Length iguales: llhttp los rechaza y el parser histórico
      // los acepta; el resultado debe seguir siendo 200.
      await duplicated.send_fragmented(
        "GET /get HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 0\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
      );
      const response = await duplicated.read_response();
      expect(response.status).toBe(200);
      expect(response.body.toString("latin1")).toBe("hola");
      await duplicated.wait_closed();
    } finally {
      duplicated.destroy();
    }

    const split = await HttpSession.connect(port);
    try {
      split.send("GET /get HTTP/1.1\r\n");
      await new Promise((resolve) => setTimeout(resolve, 20));
      split.send("Host: 127.0.0.1\r\nX-Split: uno\r\n");
      await new Promise((resolve) => setTimeout(resolve, 20));
      split.send("Connection: close\r\n\r\n");
      const response = await split.read_response();
      expect(response.status).toBe(200);
      expect(response.body.toString("latin1")).toBe("hola");
      await split.wait_closed();
    } finally {
      split.destroy();
    }

    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("atendidas=3");
  }, 120000);

  test("cabeceras grandes reciben 431", async () => {
    const { captured, port } = await start_server(["0", "1", "128"]);
    const payload = Buffer.from(
      ["GET /get HTTP/1.1", "Host: 127.0.0.1", `X-Big: ${"a".repeat(500)}`, "", ""].join("\r\n"),
      "latin1",
    );
    const response = await raw_exchange(port, payload);
    expect(status_of(response)).toBe(431);
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("request_error=header_too_large");
  }, 120000);

  test("un cuerpo declarado demasiado grande recibe 413", async () => {
    const { captured, port } = await start_server(["0", "1", "65536", "10"]);
    const payload = Buffer.from(
      ["POST /echo HTTP/1.1", "Host: 127.0.0.1", "Content-Length: 20", "", ""].join("\r\n"),
      "latin1",
    );
    const response = await raw_exchange(port, payload);
    expect(status_of(response)).toBe(413);
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("request_error=body_too_large");
  }, 120000);

  test("un cuerpo chunked con extensión y trailer se decodifica y se ecoa", async () => {
    const { captured, port } = await start_server(["0", "1"]);
    const payload = Buffer.from(
      [
        "POST /echo HTTP/1.1",
        "Host: 127.0.0.1",
        "Transfer-Encoding: chunked",
        "Connection: close",
        "",
        "",
      ].join("\r\n") + "5;ext=uno\r\nhola \r\n7\r\nchunked\r\n0\r\nX-Trailer: uno\r\n\r\n",
      "latin1",
    );
    const response = await raw_exchange(port, payload);
    const parsed = parse_raw_response(response);
    expect(parsed?.status).toBe(200);
    expect(parsed?.body.toString("latin1")).toBe("hola chunked");
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("atendidas=1");
  }, 120000);

  test("un chunk malformado recibe 400", async () => {
    const { captured, port } = await start_server(["0", "1"]);
    const payload = Buffer.from(
      [
        "POST /echo HTTP/1.1",
        "Host: 127.0.0.1",
        "Transfer-Encoding: chunked",
        "",
        "Z\r\nhola\r\n0\r\n\r\n",
      ].join("\r\n"),
      "latin1",
    );
    const response = await raw_exchange(port, payload);
    expect(status_of(response)).toBe(400);
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("request_error=invalid_request");
  }, 120000);

  test("un chunk por encima de max_body recibe 413", async () => {
    const { captured, port } = await start_server(["0", "1", "65536", "10"]);
    const payload = Buffer.from(
      ["POST /echo HTTP/1.1", "Host: 127.0.0.1", "Transfer-Encoding: chunked", "", "14\r\n01234567890123456789\r\n0\r\n\r\n"].join("\r\n"),
      "latin1",
    );
    const response = await raw_exchange(port, payload);
    expect(status_of(response)).toBe(413);
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("request_error=body_too_large");
  }, 120000);

  test("los trailers chunked por encima de max_header reciben 431", async () => {
    const { captured, port } = await start_server(["0", "1", "256"]);
    const payload = Buffer.from(
      "POST /echo HTTP/1.1\r\nHost: 127.0.0.1\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n" +
        `0\r\nX-Trailer: ${"a".repeat(300)}\r\n\r\n`,
      "latin1",
    );
    const response = await raw_exchange(port, payload);
    expect(status_of(response)).toBe(431);
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("request_error=header_too_large");
  }, 120000);

  test("chunked en HTTP/1.0 recibe un error estable", async () => {
    const { captured, port } = await start_server(["0", "1"]);
    const payload = Buffer.from(
      ["POST /echo HTTP/1.0", "Transfer-Encoding: chunked", "", "0\r\n\r\n"].join("\r\n"),
      "latin1",
    );
    const response = await raw_exchange(port, payload);
    expect(status_of(response)).toBe(501);
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("request_error=chunked_unsupported");
  }, 120000);

  test("una respuesta chunked se codifica y HEAD no escribe cuerpo", async () => {
    const { captured, port } = await start_server(["0", "2"]);
    const get_response = await raw_exchange(
      port,
      Buffer.from(["GET /chunked HTTP/1.1", "Host: 127.0.0.1", "Connection: close", "", ""].join("\r\n"), "latin1"),
    );
    const parsed = parse_raw_response(get_response);
    expect(parsed?.status).toBe(200);
    expect((parsed?.headers.get("transfer-encoding") ?? "").toLowerCase()).toBe("chunked");
    expect(parsed?.body.toString("latin1")).toBe("hola chunked");

    const head_response = await raw_exchange(
      port,
      Buffer.from(["HEAD /chunked HTTP/1.1", "Host: 127.0.0.1", "Connection: close", "", ""].join("\r\n"), "latin1"),
    );
    const head = head_response.toString("latin1");
    expect(head).toContain("HTTP/1.1 200 OK");
    expect(head.toLowerCase()).toContain("transfer-encoding: chunked");
    const body_start = head_response.indexOf("\r\n\r\n") + 4;
    expect(head_response.subarray(body_start).length).toBe(0);
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("atendidas=2");
  }, 120000);

  test("una respuesta chunked grande no se trunca", async () => {
    const { captured, port } = await start_server(["0", "1"]);
    const response = await raw_exchange(
      port,
      Buffer.from(["GET /chunked-big HTTP/1.1", "Host: 127.0.0.1", "Connection: close", "", ""].join("\r\n"), "latin1"),
    );
    const parsed = parse_raw_response(response);
    expect(parsed?.status).toBe(200);
    expect(parsed?.body.length).toBe(40000);
    expect(await captured.exit).toBe(0);
  }, 120000);

  test("dos peticiones secuenciales reutilizan la conexión y Connection: close la cierra", async () => {
    const { captured, port } = await start_server(["0", "2"]);
    const session = await HttpSession.connect(port);
    try {
      session.send("GET /get HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
      const first = await session.read_response();
      expect(first.status).toBe(200);
      expect(first.headers.get("connection")).toBe("keep-alive");
      expect(first.body.toString("latin1")).toBe("hola");

      session.send("GET /get HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
      const second = await session.read_response();
      expect(second.status).toBe(200);
      expect(second.headers.get("connection")).toBe("close");
      await session.wait_closed();
    } finally {
      session.destroy();
    }
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("atendidas=2");
  }, 120000);

  test("dos peticiones encadenadas en el mismo buffer no se pierden", async () => {
    const { captured, port } = await start_server(["0", "2"]);
    const session = await HttpSession.connect(port);
    try {
      session.send(
        "GET /get HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n" +
          "GET /get HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
      );
      const first = await session.read_response();
      const second = await session.read_response();
      expect(first.status).toBe(200);
      expect(first.body.toString("latin1")).toBe("hola");
      expect(second.status).toBe(200);
      expect(second.body.toString("latin1")).toBe("hola");
      expect(second.headers.get("connection")).toBe("close");
      await session.wait_closed();
    } finally {
      session.destroy();
    }
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("atendidas=2");
  }, 120000);

  test("un trailer chunked malformado recibe 400", async () => {
    const { captured, port } = await start_server(["0", "1"]);
    const payload = Buffer.from(
      "POST /echo HTTP/1.1\r\nHost: 127.0.0.1\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n" +
        "0\r\nTrailerSinDosPuntos\r\n\r\n",
      "latin1",
    );
    const response = await raw_exchange(port, payload);
    expect(status_of(response)).toBe(400);
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("request_error=invalid_request");
  }, 120000);

  test("HTTP/1.0 cierra por defecto y permite keep-alive explícito", async () => {
    const closing = await start_server(["0", "1"]);
    const session = await HttpSession.connect(closing.port);
    try {
      session.send("GET /get HTTP/1.0\r\n\r\n");
      const response = await session.read_response();
      expect(response.status).toBe(200);
      expect(response.version).toBe("HTTP/1.0");
      expect(response.headers.get("connection")).toBe("close");
      await session.wait_closed();
    } finally {
      session.destroy();
    }
    expect(await closing.captured.exit).toBe(0);

    const keeping = await start_server(["0", "2"]);
    const session_10 = await HttpSession.connect(keeping.port);
    try {
      session_10.send("GET /get HTTP/1.0\r\nConnection: keep-alive\r\n\r\n");
      const first = await session_10.read_response();
      expect(first.status).toBe(200);
      expect(first.headers.get("connection")).toBe("keep-alive");

      session_10.send("GET /get HTTP/1.0\r\n\r\n");
      const second = await session_10.read_response();
      expect(second.status).toBe(200);
      expect(second.headers.get("connection")).toBe("close");
      await session_10.wait_closed();
    } finally {
      session_10.destroy();
    }
    expect(await keeping.captured.exit).toBe(0);
  }, 120000);

  test("una respuesta chunked a HTTP/1.0 se degrada a Content-Length", async () => {
    const { captured, port } = await start_server(["0", "1"]);
    const response = await raw_exchange(
      port,
      Buffer.from("GET /chunked HTTP/1.0\r\nConnection: close\r\n\r\n", "latin1"),
    );
    const parsed = parse_raw_response(response);
    expect(parsed?.version).toBe("HTTP/1.0");
    expect(parsed?.headers.has("transfer-encoding")).toBe(false);
    expect(parsed?.headers.get("content-length")).toBe("12");
    expect(parsed?.body.toString("latin1")).toBe("hola chunked");
    expect(await captured.exit).toBe(0);
  }, 120000);

  test("el timeout idle cierra una conexión keep-alive ociosa", async () => {
    // `max_peticiones = 2` obliga al servidor a volver a `accept_request` tras
    // la primera respuesta; el plazo que vence es el idle de 200 ms.
    const { captured, port } = await start_server(["0", "2", "65536", "16777216", "5000", "200", "100"]);
    const session = await HttpSession.connect(port);
    try {
      session.send("GET /get HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
      const response = await session.read_response();
      expect(response.status).toBe(200);
      expect(response.headers.get("connection")).toBe("keep-alive");
      await session.wait_closed(5000);
    } finally {
      session.destroy();
    }
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("accept_timeout");
    expect(captured.stdout()).toContain("atendidas=1");
  }, 120000);

  test("el límite de peticiones por conexión cierra en la última", async () => {
    const { captured, port } = await start_server(["0", "2", "65536", "16777216", "5000", "5000", "2"]);
    const session = await HttpSession.connect(port);
    try {
      session.send("GET /get HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
      const first = await session.read_response();
      expect(first.headers.get("connection")).toBe("keep-alive");

      session.send("GET /get HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
      const second = await session.read_response();
      expect(second.headers.get("connection")).toBe("close");
      await session.wait_closed();
    } finally {
      session.destroy();
    }
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("atendidas=2");
  }, 120000);

  test("un método desconocido recibe 501", async () => {
    const { captured, port } = await start_server(["0", "1"]);
    const payload = Buffer.from(["TRACE /get HTTP/1.1", "Host: 127.0.0.1", "", ""].join("\r\n"), "latin1");
    const response = await raw_exchange(port, payload);
    expect(status_of(response)).toBe(501);
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("request_error=unsupported_method");
  }, 120000);

  test("un intento TLS contra el servidor da tls_unsupported", async () => {
    const { captured, port } = await start_server(["0", "1"]);
    const hello = Buffer.from([0x16, 0x03, 0x01, 0x00, 0x05, 0x01, 0x00, 0x00, 0x01, 0x00]);
    const response = await raw_exchange(port, hello);
    expect(status_of(response)).toBe(400);
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("request_error=tls_unsupported");
  }, 120000);

  test("un puerto ocupado devuelve address_in_use", async () => {
    const holder = createServer();
    await new Promise<void>((resolve, reject) => {
      holder.once("error", reject);
      holder.listen(0, "127.0.0.1", () => resolve());
    });
    const address = holder.address();
    if (address === null || typeof address === "string") throw new Error("sin puerto ocupado");
    try {
      const probe = capture(server_bin, [String(address.port), "1"]);
      expect(await probe.exit).toBe(0);
      expect(probe.stdout()).toContain("bind_error=address_in_use");
    } finally {
      await new Promise<void>((resolve) => holder.close(() => resolve()));
    }
  }, 120000);

  test("accept_request agota su plazo sin conexiones", async () => {
    const probe = capture(server_bin, ["0", "1", "65536", "16777216", "100"]);
    await start_server([], probe);
    expect(await probe.exit).toBe(0);
    expect(probe.stdout()).toContain("accept_timeout");
    expect(probe.stdout()).toContain("atendidas=0");
  }, 120000);

  test("las APIs de servidor no fingen paridad JavaScript: E0812", () => {
    const result = run(["check", "--target", "js", "examples/server.pengu"], package_root);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain("E0812");
  }, 120000);
});
