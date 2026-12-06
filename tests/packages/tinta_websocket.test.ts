// F11.B.5a: WebSocket RFC 6455 cliente y servidor en `tinta`.
//
// La prueba usa sockets crudos (`node:net` y `node:tls`) como fixture: no
// añade una dependencia npm de WebSocket. Cubre handshake, texto, binario,
// fragmentación, ping/pong, close, UTF-8 inválido, límites, frames truncados,
// timeout, wss, conexiones secuenciales y el rechazo de extensiones y
// subprotocolos. También comprueba que el parser nativo `tinta_ws_*` está
// enlazado en los binarios.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect as net_connect, createServer as net_createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { connect as tls_connect, createServer as tls_createServer, type TLSSocket } from "node:tls";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { c_compiler } from "../bindgen/native.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "tinta");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");
const tls_fixtures = join(root, "packages", "sello-tls", "tests", "fixtures", "tls");

let directory = "";
let integration_bin = "";
let server_bin = "";

function run(args: readonly string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: cache },
    timeout: 240000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function run_bin(binary: string, args: readonly string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { cwd: package_root, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`timeout ejecutando ${binary}`));
    }, 60000);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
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

function accept_key(key: string): string {
  return createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
}

interface FrameOptions {
  readonly fin?: boolean;
  readonly mask?: boolean;
  readonly mask_key?: Buffer;
}

function encode_frame(opcode: number, payload: Buffer | string, options: FrameOptions = {}): Buffer {
  const data = typeof payload === "string" ? Buffer.from(payload) : payload;
  const fin = options.fin ?? true;
  const mask = options.mask ?? false;
  const first = (fin ? 0x80 : 0) | (opcode & 0x0f);
  let header: Buffer;
  if (data.length >= 65536) {
    header = Buffer.alloc(10);
    header[0] = first;
    header[1] = (mask ? 0x80 : 0) | 127;
    header.writeBigUInt64BE(BigInt(data.length), 2);
  } else if (data.length >= 126) {
    header = Buffer.alloc(4);
    header[0] = first;
    header[1] = (mask ? 0x80 : 0) | 126;
    header.writeUInt16BE(data.length, 2);
  } else {
    header = Buffer.from([first, (mask ? 0x80 : 0) | data.length]);
  }
  if (!mask) return Buffer.concat([header, data]);
  const key = options.mask_key ?? Buffer.from([0x12, 0x34, 0x56, 0x78]);
  const masked = Buffer.from(data);
  for (let index = 0; index < masked.length; index += 1) masked[index]! ^= key[index % 4]!;
  return Buffer.concat([header, key, masked]);
}

interface Frame {
  readonly opcode: number;
  readonly fin: boolean;
  readonly payload: Buffer;
}

function decode_frame(buffer: Buffer): { frame: Frame; consumed: number } | null {
  if (buffer.length < 2) return null;
  const first = buffer[0]!;
  const second = buffer[1]!;
  const fin = (first & 0x80) !== 0;
  const opcode = first & 0x0f;
  const masked = (second & 0x80) !== 0;
  let length = second & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buffer.length < 10) return null;
    const wide = buffer.readBigUInt64BE(2);
    if (wide > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("frame gigante");
    length = Number(wide);
    offset = 10;
  }
  let key: Buffer | null = null;
  if (masked) {
    if (buffer.length < offset + 4) return null;
    key = buffer.subarray(offset, offset + 4);
    offset += 4;
  }
  if (buffer.length < offset + length) return null;
  const payload = Buffer.from(buffer.subarray(offset, offset + length));
  if (key !== null) {
    for (let index = 0; index < payload.length; index += 1) payload[index]! ^= key[index % 4]!;
  }
  return { frame: { opcode, fin, payload }, consumed: offset + length };
}

function close_payload(code: number, reason: string): Buffer {
  const data = Buffer.from(reason, "utf8");
  const payload = Buffer.alloc(2 + data.length);
  payload.writeUInt16BE(code, 0);
  data.copy(payload, 2);
  return payload;
}

interface HandshakeResponse {
  readonly status: number;
  readonly headers: Map<string, string>;
  readonly rest: Buffer;
}

function parse_http_response(buffer: Buffer): HandshakeResponse | null {
  const end = buffer.indexOf("\r\n\r\n");
  if (end < 0) return null;
  const lines = buffer.subarray(0, end).toString("latin1").split("\r\n");
  const parts = (lines[0] ?? "").split(" ");
  const status = Number(parts[1] ?? "-1");
  const headers = new Map<string, string>();
  for (const line of lines.slice(1)) {
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    const name = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    const previous = headers.get(name);
    headers.set(name, previous === undefined ? value : `${previous},${value}`);
  }
  return { status, headers, rest: buffer.subarray(end + 4) };
}

class RawWebSocketClient {
  private readonly socket: Socket | TLSSocket;
  private buffer = Buffer.alloc(0);
  private closed = false;
  private waiters: (() => void)[] = [];
  private close_waiters: (() => void)[] = [];

  private constructor(socket: Socket | TLSSocket) {
    this.socket = socket;
    socket.on("data", (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.wake();
    });
    socket.on("close", () => {
      this.closed = true;
      this.wake();
      for (const resolve of this.close_waiters.splice(0)) resolve();
    });
    socket.on("error", () => {
      this.closed = true;
      this.wake();
      for (const resolve of this.close_waiters.splice(0)) resolve();
    });
  }

  static async connect(port: number, options: { tls?: boolean; ca?: string } = {}): Promise<RawWebSocketClient> {
    const socket = options.tls
      ? tls_connect({ host: "localhost", port, ca: options.ca, servername: "localhost" })
      : net_connect({ host: "127.0.0.1", port });
    const client = new RawWebSocketClient(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once(options.tls ? "secureConnect" : "connect", () => resolve());
      socket.once("error", reject);
    });
    return client;
  }

  private wake(): void {
    for (const resolve of this.waiters.splice(0)) resolve();
  }

  private wait_data(timeout_ms: number): Promise<void> {
    if (this.closed) return Promise.resolve();
    return new Promise((resolve, reject) => {
      let wake: () => void = () => {};
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((entry) => entry !== wake);
        reject(new Error("timeout esperando datos WebSocket"));
      }, timeout_ms);
      wake = (): void => {
        clearTimeout(timer);
        resolve();
      };
      this.waiters.push(wake);
    });
  }

  async handshake(path: string, headers: Readonly<Record<string, string>> = {}, validate = true): Promise<HandshakeResponse> {
    const key = randomBytes(16).toString("base64");
    const lines = [
      `GET ${path} HTTP/1.1`,
      "Host: localhost",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Key: ${key}`,
      "Sec-WebSocket-Version: 13",
    ];
    for (const [name, value] of Object.entries(headers)) lines.push(`${name}: ${value}`);
    this.socket.write(lines.join("\r\n") + "\r\n\r\n");
    const deadline = Date.now() + 5000;
    while (true) {
      const parsed = parse_http_response(this.buffer);
      if (parsed !== null) {
        this.buffer = Buffer.from(parsed.rest);
        if (validate) {
          expect(parsed.status).toBe(101);
          expect((parsed.headers.get("upgrade") ?? "").toLowerCase()).toContain("websocket");
          expect((parsed.headers.get("connection") ?? "").toLowerCase()).toContain("upgrade");
          expect(parsed.headers.get("sec-websocket-accept")).toBe(accept_key(key));
        }
        return parsed;
      }
      if (this.closed) throw new Error("el servidor cerró durante el handshake");
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("timeout esperando el handshake");
      await this.wait_data(left);
    }
  }

  write_raw(data: Buffer): void {
    this.socket.write(data);
  }

  async raw_exchange(request: string, timeout_ms = 5000): Promise<HandshakeResponse> {
    this.socket.write(request);
    const deadline = Date.now() + timeout_ms;
    while (true) {
      const parsed = parse_http_response(this.buffer);
      if (parsed !== null) {
        this.buffer = Buffer.from(parsed.rest);
        return parsed;
      }
      if (this.closed) throw new Error("el servidor cerró antes de la respuesta cruda");
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("timeout esperando la respuesta cruda");
      await this.wait_data(left);
    }
  }

  send(opcode: number, payload: Buffer | string, options: FrameOptions = {}): void {
    this.socket.write(encode_frame(opcode, payload, { ...options, mask: true }));
  }

  async read_frame(timeout_ms = 5000): Promise<Frame> {
    const deadline = Date.now() + timeout_ms;
    while (true) {
      const decoded = decode_frame(this.buffer);
      if (decoded !== null) {
        this.buffer = this.buffer.subarray(decoded.consumed);
        return decoded.frame;
      }
      if (this.closed) throw new Error("el servidor cerró antes de un frame");
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("timeout esperando un frame WebSocket");
      await this.wait_data(left);
    }
  }

  async wait_closed(timeout_ms = 5000): Promise<void> {
    if (this.closed) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout esperando cierre")), timeout_ms);
      this.close_waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  destroy(): void {
    this.socket.destroy();
  }
}

interface Fixture {
  readonly port: number;
  readonly connections: () => number;
  readonly pongs: () => number;
  readonly close: () => Promise<void>;
}

function start_fixture(tls: boolean): Promise<Fixture> {
  let connections = 0;
  let pongs = 0;
  const sockets = new Set<Socket | TLSSocket>();
  const on_connection = (socket: Socket | TLSSocket): void => {
    connections += 1;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    let buffer = Buffer.alloc(0);
    let handshaken = false;
    let route = "";
    const send = (opcode: number, payload: Buffer | string, fin = true): void => {
      socket.write(encode_frame(opcode, payload, { fin }));
    };
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!handshaken) {
        const request = parse_http_response(buffer);
        if (request === null) return;
        const request_line = buffer.subarray(0, buffer.indexOf("\r\n")).toString("latin1");
        route = request_line.split(" ")[1] ?? "/";
        buffer = Buffer.from(request.rest);
        const key = request.headers.get("sec-websocket-key") ?? "";
        if (route === "/redirect") {
          socket.write("HTTP/1.1 302 Found\r\nLocation: /echo\r\nContent-Length: 0\r\n\r\n");
          return;
        }
        if (route === "/bad-accept") {
          socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: malo\r\n\r\n");
          return;
        }
        if (route === "/no-upgrade") {
          socket.write(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept_key(key)}\r\n\r\n`);
          return;
        }
        if (route === "/no-connection") {
          socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ${accept_key(key)}\r\n\r\n`);
          return;
        }
        if (route === "/version") {
          socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept_key(key)}\r\nSec-WebSocket-Version: 12\r\n\r\n`);
          return;
        }
        let extra = "";
        if (route === "/extension") extra = "Sec-WebSocket-Extensions: permessage-deflate\r\n";
        if (route === "/subprotocol") extra = "Sec-WebSocket-Protocol: chat\r\n";
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept_key(key)}\r\n${extra}\r\n`);
        handshaken = true;
        if (route === "/fragment") {
          send(1, "hola", false);
          send(9, "ping");
          send(0, " mundo", true);
        } else if (route === "/close") {
          send(8, close_payload(4000, "adios"));
        } else if (route === "/invalid-utf8") {
          send(1, Buffer.from([0xff]));
        } else if (route === "/masked-server") {
          socket.write(encode_frame(1, "mascara", { mask: true }));
        } else if (route === "/oversize") {
          send(2, Buffer.alloc(9, 0x61));
        } else if (route === "/truncated") {
          const header = Buffer.from([0x81, 10]);
          socket.write(Buffer.concat([header, Buffer.from("abc")]));
          socket.end();
        }
        return;
      }
      while (true) {
        const decoded = decode_frame(buffer);
        if (decoded === null) break;
        buffer = buffer.subarray(decoded.consumed);
        const { opcode, payload } = decoded.frame;
        if (opcode === 1 || opcode === 2) {
          send(opcode, payload);
        } else if (opcode === 9) {
          send(10, payload);
          if (route === "/echo") send(1, "pong-ok");
        } else if (opcode === 10) {
          pongs += 1;
        } else if (opcode === 8) {
          send(8, payload);
          socket.end();
          return;
        }
      }
    });
  };
  const server = tls
    ? tls_createServer({ key: readFileSync(join(tls_fixtures, "server-key.pem")), cert: readFileSync(join(tls_fixtures, "server.pem")) }, on_connection)
    : net_createServer(on_connection);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("puerto fixture inválido");
      resolve({
        port: address.port,
        connections: () => connections,
        pongs: () => pongs,
        close: () => new Promise<void>((done) => {
          for (const socket of sockets) socket.destroy();
          server.close(() => done());
        }),
      });
    });
  });
}

interface PenguServer {
  readonly captured: Captured;
  readonly port: number;
  readonly tls: boolean;
}

async function start_pengu_server(args: readonly string[]): Promise<PenguServer> {
  const captured = capture(server_bin, args);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()),
    20000,
    () => `puerto del servidor WebSocket (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+) tls=(\d)/);
  if (match === null) throw new Error("el servidor WebSocket no imprimió un puerto");
  return { captured, port: Number(match[1]), tls: match[2] === "1" };
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "pengu-tinta-ws-"));
  integration_bin = join(directory, "websocket_integration");
  server_bin = join(directory, "server_websocket");
  const integration = run(["build", "tests/websocket_integration.pengu", "--out", integration_bin], package_root);
  expect(integration.stderr).toBe("");
  expect(integration.status).toBe(0);
  const server = run(["build", "examples/server_websocket.pengu", "--out", server_bin], package_root);
  expect(server.stderr).toBe("");
  expect(server.status).toBe(0);
}, 300000);

afterAll(() => {
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

describe("WebSocket RFC 6455 (F11.B.5a)", () => {
  test("el shim nativo compila con -Wall -Wextra -Werror y el binding está al día", () => {
    const compiler = c_compiler();
    if (compiler !== undefined) {
      const object = join(directory, "tinta_ws.o");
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
          join(package_root, "native", "src", "tinta_ws.c"),
          "-o",
          object,
        ],
        { encoding: "utf8", timeout: 60000 },
      );
      expect(built.stderr).toBe("");
      expect(built.status).toBe(0);
    }
    const bindgen = run(
      ["bindgen", "native/include/tinta_ws.h", "--realm", "tinta_native", "--out", "bindings/tinta/tinta_ws.d.pengu", "--check"],
      package_root,
    );
    expect(bindgen.stderr).toBe("");
    expect(bindgen.status).toBe(0);
    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain("lock íntegro");
  }, 120000);

  test("WebSocket nativo no finge paridad JavaScript: --target js responde E0812", () => {
    const js = run(["build", "examples/client_websocket.pengu", "--target", "js"], package_root);
    expect(js.status).not.toBe(0);
    expect(js.stdout + js.stderr).toContain("E0812");
  }, 120000);

  test("los binarios enlazan el parser nativo, no solo una declaración", () => {
    const nm = spawnSync("nm", [integration_bin], { encoding: "utf8" });
    expect(nm.status).toBe(0);
    for (const symbol of ["tinta_ws_parser_new", "tinta_ws_next", "tinta_ws_encode", "tinta_ws_accept_key", "tinta_ws_random_key"]) {
      expect(nm.stdout).toContain(symbol);
    }
  }, 30000);

  test("cliente ws: texto, binario, ping/pong, límite de 64 bits y conexiones secuenciales", async () => {
    const fixture = await start_fixture(false);
    try {
      for (const mode of ["echo", "large-echo", "multi"]) {
        const result = await run_bin(integration_bin, [mode, String(fixture.port)]);
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
      }
      expect(fixture.connections()).toBeGreaterThanOrEqual(5);
    } finally {
      await fixture.close();
    }
  }, 120000);

  test("cliente ws: fragmentación, close, UTF-8 inválido, límites, truncado y timeout", async () => {
    const fixture = await start_fixture(false);
    try {
      for (const mode of ["fragment", "close", "invalid-utf8", "masked-server", "oversize", "truncated", "timeout"]) {
        const result = await run_bin(integration_bin, [mode, String(fixture.port)]);
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
      }
      expect(fixture.pongs()).toBeGreaterThanOrEqual(1);
    } finally {
      await fixture.close();
    }
  }, 120000);

  test("cliente rechaza handshakes inválidos, extensiones, subprotocolos y redirects", async () => {
    const fixture = await start_fixture(false);
    try {
      for (const mode of ["bad-accept", "extension", "subprotocol", "redirect", "no-upgrade", "no-connection", "version"]) {
        const result = await run_bin(integration_bin, [mode, String(fixture.port)]);
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
      }
    } finally {
      await fixture.close();
    }
  }, 120000);

  test("cliente wss verifica CA, nombre y SNI con el TLS existente", async () => {
    const fixture = await start_fixture(true);
    try {
      const result = await run_bin(integration_bin, ["wss-echo", String(fixture.port), join(tls_fixtures, "ca.pem")]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    } finally {
      await fixture.close();
    }
  }, 120000);

  test("servidor ws: handshake, texto, binario, fragmentación, ping y close", async () => {
    const server = await start_pengu_server(["0", "1"]);
    const client = await RawWebSocketClient.connect(server.port);
    try {
      await client.handshake("/ws");
      client.send(1, "hola");
      const text = await client.read_frame();
      expect(text.opcode).toBe(1);
      expect(text.payload.toString()).toBe("hola");

      client.send(2, Buffer.from([0, 1, 255]));
      const binary = await client.read_frame();
      expect(binary.opcode).toBe(2);
      expect([...binary.payload]).toEqual([0, 1, 255]);

      client.send(1, "hola", { fin: false });
      client.send(9, "ping");
      client.send(0, " mundo", { fin: true });
      const pong = await client.read_frame();
      expect(pong.opcode).toBe(10);
      expect(pong.payload.toString()).toBe("ping");
      const fragmented = await client.read_frame();
      expect(fragmented.opcode).toBe(1);
      expect(fragmented.payload.toString()).toBe("hola mundo");

      client.send(8, close_payload(4000, "adios"));
      const close = await client.read_frame();
      expect(close.opcode).toBe(8);
      expect(close.payload.readUInt16BE(0)).toBe(4000);
      expect(close.payload.subarray(2).toString()).toBe("adios");
      await client.wait_closed();
    } finally {
      client.destroy();
    }
    expect(await server.captured.exit).toBe(0);
    expect(server.captured.stdout()).toContain("atendidas=1");
    expect(server.captured.stdout()).toContain("websocket_close=4000");
  }, 120000);

  test("servidor rechaza handshakes inválidos con 400", async () => {
    const key = randomBytes(16).toString("base64");
    const base = [
      "GET /ws HTTP/1.1",
      "Host: localhost",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Key: ${key}`,
      "Sec-WebSocket-Version: 13",
    ];
    const cases: string[] = [
      base.filter((line) => !line.startsWith("Upgrade:")).join("\r\n") + "\r\n\r\n",
      base.filter((line) => !line.startsWith("Connection:")).join("\r\n") + "\r\n\r\n",
      base.map((line) => line.startsWith("Sec-WebSocket-Key:") ? "Sec-WebSocket-Key: no-base64" : line).join("\r\n") + "\r\n\r\n",
      base.map((line) => line.startsWith("Sec-WebSocket-Version:") ? "Sec-WebSocket-Version: 12" : line).join("\r\n") + "\r\n\r\n",
      [...base, "Sec-WebSocket-Extensions: permessage-deflate"].join("\r\n") + "\r\n\r\n",
      [...base, "Sec-WebSocket-Protocol: chat"].join("\r\n") + "\r\n\r\n",
      base.filter((line) => !line.startsWith("Host:")).join("\r\n") + "\r\n\r\n",
      [...base, "Content-Length: 1"].join("\r\n") + "\r\n\r\nx",
    ];
    for (const request of cases) {
      const server = await start_pengu_server(["0", "1"]);
      const client = await RawWebSocketClient.connect(server.port);
      try {
        const response = await client.raw_exchange(request);
        expect(response.status).toBe(400);
        await client.wait_closed();
      } finally {
        client.destroy();
      }
      expect(await server.captured.exit).toBe(0);
    }
  }, 180000);

  test("servidor rechaza un frame de cliente sin máscara y cierra con 1002", async () => {
    const server = await start_pengu_server(["0", "1"]);
    const client = await RawWebSocketClient.connect(server.port);
    try {
      await client.handshake("/ws");
      const unmasked = encode_frame(1, "sin mascara", { mask: false });
      client.write_raw(unmasked);
      const close = await client.read_frame();
      expect(close.opcode).toBe(8);
      expect(close.payload.readUInt16BE(0)).toBe(1002);
      await client.wait_closed();
    } finally {
      client.destroy();
    }
    expect(await server.captured.exit).toBe(0);
    expect(server.captured.stdout()).toContain("websocket_error=invalid_response");
  }, 120000);

  test("servidor aplica max_frame y cierra con 1009", async () => {
    const server = await start_pengu_server(["0", "1", "-", "-", "8", "16777216"]);
    const client = await RawWebSocketClient.connect(server.port);
    try {
      await client.handshake("/ws");
      client.send(2, Buffer.alloc(9, 0x61));
      const close = await client.read_frame();
      expect(close.opcode).toBe(8);
      expect(close.payload.readUInt16BE(0)).toBe(1009);
      await client.wait_closed();
    } finally {
      client.destroy();
    }
    expect(await server.captured.exit).toBe(0);
    expect(server.captured.stdout()).toContain("websocket_error=body_too_large");
  }, 120000);

  test("servidor detecta un frame truncado y no lo trunca en silencio", async () => {
    const server = await start_pengu_server(["0", "1"]);
    const client = await RawWebSocketClient.connect(server.port);
    try {
      await client.handshake("/ws");
      const partial = Buffer.concat([Buffer.from([0x81, 10]), Buffer.from("abc")]);
      client.write_raw(partial);
      client.destroy();
      await client.wait_closed();
    } finally {
      client.destroy();
    }
    expect(await server.captured.exit).toBe(0);
    expect(server.captured.stdout()).toContain("websocket_error=invalid_response");
  }, 120000);

  test("servidor wss reutiliza TLS, CA y SNI y atiende conexiones secuenciales", async () => {
    const server = await start_pengu_server([
      "0",
      "3",
      join(tls_fixtures, "server.pem"),
      join(tls_fixtures, "server-key.pem"),
    ]);
    expect(server.tls).toBe(true);
    try {
      for (let index = 0; index < 3; index += 1) {
        const client = await RawWebSocketClient.connect(server.port, { tls: true, ca: readFileSync(join(tls_fixtures, "ca.pem")).toString() });
        try {
          await client.handshake("/ws");
          client.send(1, `wss-${index}`);
          const echo = await client.read_frame();
          expect(echo.opcode).toBe(1);
          expect(echo.payload.toString()).toBe(`wss-${index}`);
          client.send(8, close_payload(1000, ""));
          const close = await client.read_frame();
          expect(close.opcode).toBe(8);
          await client.wait_closed();
        } finally {
          client.destroy();
        }
      }
    } finally {
      // El servidor sale por sí solo al alcanzar max_conexiones.
    }
    expect(await server.captured.exit).toBe(0);
    expect(server.captured.stdout()).toContain("atendidas=3");
  }, 180000);
});
