// F11.B.5b: Server-Sent Events en `tinta`.
//
// La prueba usa sockets HTTP/1.1 crudos (`node:net` y `node:tls`) como
// fixture, sin dependencia npm de SSE, y cubre el parser/formateador portable
// en C++ y JavaScript, el cliente nativo bloqueante, reconexión acotada con
// Last-Event-ID, EOF, UTF-8 inválido, límites, content-type, estado, redirect,
// timeout, close y TLS. También comprueba que el transporte nativo está
// enlazado en el binario.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as h2_createServer, type ServerHttp2Stream } from "node:http2";
import { connect as net_connect, createServer as net_createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { connect as tls_connect, createServer as tls_createServer, type TLSSocket } from "node:tls";
import { fileURLToPath } from "node:url";
import { c_compiler } from "../bindgen/native.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "tinta");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");
const tls_fixtures = join(root, "packages", "sello-tls", "tests", "fixtures", "tls");

let directory = "";
let integration_bin = "";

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
      reject(new Error(`timeout ejecutando ${binary} ${args.join(" ")}`));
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parse_head(buffer: Buffer): { path: string; headers: Map<string, string> } | null {
  const end = buffer.indexOf("\r\n\r\n");
  if (end < 0) return null;
  const lines = buffer.subarray(0, end).toString("latin1").split("\r\n");
  const request = (lines[0] ?? "").split(" ");
  const path = request[1] ?? "/";
  const headers = new Map<string, string>();
  for (const line of lines.slice(1)) {
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    const name = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    const previous = headers.get(name);
    headers.set(name, previous === undefined ? value : `${previous},${value}`);
  }
  return { path, headers };
}

interface Fixture {
  readonly port: number;
  readonly connections: () => number;
  readonly paths: () => string[];
  readonly last_ids: () => string[];
  readonly close: () => Promise<void>;
}

function start_fixture(tls: boolean): Promise<Fixture> {
  let connections = 0;
  let reconnect_count = 0;
  const paths: string[] = [];
  const last_ids: string[] = [];
  const sockets = new Set<Socket | TLSSocket>();

  const write_head = (socket: Socket | TLSSocket, status: number, content_type: string, length: number | null, extra = ""): void => {
    const reason = status === 200 ? "OK" : status === 302 ? "Found" : status === 500 ? "Internal Server Error" : "Error";
    let head = `HTTP/1.1 ${status} ${reason}\r\nContent-Type: ${content_type}\r\nConnection: close\r\n`;
    if (length !== null) head += `Content-Length: ${length}\r\n`;
    else head += "Transfer-Encoding: chunked\r\n";
    head += `${extra}\r\n`;
    socket.write(head);
  };

  const write_body = (socket: Socket | TLSSocket, body: Buffer | string): void => {
    const data = typeof body === "string" ? Buffer.from(body) : body;
    socket.write(`HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nConnection: close\r\nContent-Length: ${data.length}\r\n\r\n`);
    socket.write(data);
    socket.end();
  };

  const write_chunk = (socket: Socket | TLSSocket, body: Buffer | string): void => {
    const data = typeof body === "string" ? Buffer.from(body) : body;
    socket.write(`${data.length.toString(16)}\r\n`);
    socket.write(data);
    socket.write("\r\n");
  };

  const handle = async (socket: Socket | TLSSocket, path: string): Promise<void> => {
    if (path === "/basic") {
      write_head(socket, 200, "text/event-stream; charset=utf-8", null);
      const pieces = [
        ": comentario\r\n\r\n",
        "event: saludo\r\nid: 1\r\nret",
        "ry: 20\r\ndata: hola\r\n",
        "data: mundo\r\n\r\n",
        "data: siguiente\r\n\r\n",
      ];
      for (const piece of pieces) {
        write_chunk(socket, piece);
        await sleep(5);
      }
      socket.write("0\r\n\r\n");
      socket.end();
      return;
    }
    if (path === "/plain") {
      write_body(socket, ": comentario\n\nevent: saludo\nid: 1\nretry: 20\ndata: hola\ndata: mundo\n\ndata: siguiente\n\n");
      return;
    }
    if (path === "/reconnect") {
      reconnect_count += 1;
      if (reconnect_count === 1) write_body(socket, "id: 7\ndata: antes\n\n");
      else write_body(socket, "data: despues\n\n");
      return;
    }
    if (path === "/initial-id") {
      write_body(socket, "data: inicial\n\n");
      return;
    }
    if (path === "/trailing") {
      write_body(socket, "data: completo\n\ndata: incompleto\n");
      return;
    }
    if (path === "/comments") {
      write_body(socket, ": uno\n\n: dos\n\n");
      return;
    }
    if (path === "/invalid-utf8") {
      write_head(socket, 200, "text/event-stream", null);
      write_chunk(socket, Buffer.concat([Buffer.from("data: "), Buffer.from([0xff]), Buffer.from("\n\n")]));
      socket.write("0\r\n\r\n");
      socket.end();
      return;
    }
    if (path === "/oversize-line") {
      write_body(socket, "data: 01234567890123456789\n\n");
      return;
    }
    if (path === "/oversize-event") {
      write_body(socket, "data: 12345\ndata: 67890\n\n");
      return;
    }
    if (path === "/wrong-content-type") {
      write_head(socket, 200, "text/plain", 0);
      socket.end();
      return;
    }
    if (path === "/status") {
      write_head(socket, 500, "text/event-stream", 0);
      socket.end();
      return;
    }
    if (path === "/redirect") {
      write_head(socket, 302, "text/event-stream", 0, "Location: /basic\r\n");
      socket.end();
      return;
    }
    if (path === "/timeout") {
      write_head(socket, 200, "text/event-stream", null);
      write_chunk(socket, ": keep-alive\n\n");
      // No se cierra: el cliente debe vencer por timeout.
      return;
    }
    if (path === "/close") {
      write_head(socket, 200, "text/event-stream", null);
      write_chunk(socket, "data: lento\n\n");
      // No se cierra: el cliente cierra antes de consumir el evento.
      return;
    }
    write_head(socket, 404, "text/plain", 0);
    socket.end();
  };

  const on_connection = (socket: Socket | TLSSocket): void => {
    connections += 1;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    let buffer = Buffer.alloc(0);
    let handled = false;
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (handled) return;
      const head = parse_head(buffer);
      if (head === null) return;
      handled = true;
      paths.push(head.path);
      last_ids.push(head.headers.get("last-event-id") ?? "");
      void handle(socket, head.path).catch(() => socket.destroy());
    });
  };

  const server = tls
    ? tls_createServer(
        { key: readFileSync(join(tls_fixtures, "server-key.pem")), cert: readFileSync(join(tls_fixtures, "server.pem")) },
        on_connection,
      )
    : net_createServer(on_connection);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("puerto fixture inválido");
      resolve({
        port: address.port,
        connections: () => connections,
        paths: () => paths,
        last_ids: () => last_ids,
        close: () => new Promise<void>((done) => {
          for (const socket of sockets) socket.destroy();
          server.close(() => done());
        }),
      });
    });
  });
}


function start_h2_fixture(): Promise<Fixture> {
  let connections = 0;
  const server = h2_createServer();
  server.on("stream", (stream: ServerHttp2Stream) => {
    connections += 1;
    stream.respond({ ":status": 200, "content-type": "text/event-stream; charset=utf-8" });
    stream.write(": comentario\n\nevent: saludo\nid: 1\nretry: 20\ndata: hola\n");
    setTimeout(() => {
      stream.write("data: mundo\n\ndata: siguiente\n\n");
      stream.end();
    }, 5);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("puerto h2 fixture inválido");
      resolve({
        port: address.port,
        connections: () => connections,
        paths: () => [],
        last_ids: () => [],
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

async function with_fixture(tls: boolean, body: (fixture: Fixture) => Promise<void>): Promise<void> {
  const fixture = await start_fixture(tls);
  try {
    await body(fixture);
  } finally {
    await fixture.close();
  }
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "pengu-tinta-sse-"));
  integration_bin = join(directory, "sse_integration");
  const built = run(["build", "tests/sse_integration.pengu", "--out", integration_bin], package_root);
  expect(built.stderr).toBe("");
  expect(built.status).toBe(0);
}, 300000);

afterAll(() => {
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

describe("SSE en tinta (F11.B.5b)", () => {
  test("el parser y el formateador portables coinciden en C++ y JavaScript", () => {
    const cpp = run(["run", "tests/sse.test.pengu"], package_root);
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    const js = run(["run", "tests/sse.test.pengu", "--target", "js"], package_root);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
    expect(js.stdout).toBe(cpp.stdout);
  }, 180000);

  test("el cliente nativo no finge paridad JavaScript: --target js responde E0812", () => {
    const js = run(["build", "examples/client_sse.pengu", "--target", "js"], package_root);
    expect(js.status).not.toBe(0);
    expect(js.stdout + js.stderr).toContain("E0812");
  }, 120000);

  test("el binario enlaza el transporte TCP/TLS nativo, no solo una declaración", () => {
    const nm = spawnSync("nm", [integration_bin], { encoding: "utf8" });
    expect(nm.status).toBe(0);
    for (const symbol of ["tinta_tcp_connect", "tinta_tcp_read", "tinta_tls_connect"]) {
      expect(nm.stdout).toContain(symbol);
    }
  }, 30000);

  test("cliente: chunked fragmentado, multilínea, CRLF, comentarios, retry e id", async () => {
    await with_fixture(false, async (fixture) => {
      const result = await run_bin(integration_bin, ["basic", String(fixture.port)]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(fixture.connections()).toBe(1);
    });
  }, 120000);

  test("cliente: Content-Length y cuerpo terminado sin chunked", async () => {
    await with_fixture(false, async (fixture) => {
      const result = await run_bin(integration_bin, ["plain", String(fixture.port)]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    });
  }, 120000);

  test("cliente: reconexión acotada envía Last-Event-ID", async () => {
    await with_fixture(false, async (fixture) => {
      const result = await run_bin(integration_bin, ["reconnect", String(fixture.port)]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(fixture.connections()).toBe(2);
      expect(fixture.last_ids()).toEqual(["", "7"]);
    });
  }, 120000);

  test("cliente: Last-Event-ID inicial y política de redirect no seguido", async () => {
    await with_fixture(false, async (fixture) => {
      const initial = await run_bin(integration_bin, ["initial-id", String(fixture.port)]);
      expect(initial.stderr).toBe("");
      expect(initial.status).toBe(0);
      expect(fixture.last_ids()).toContain("99");

      const redirect = await run_bin(integration_bin, ["redirect", String(fixture.port)]);
      expect(redirect.stderr).toBe("");
      expect(redirect.status).toBe(0);
      expect(fixture.paths()).toEqual(["/initial-id", "/redirect"]);
    });
  }, 120000);

  test("cliente: EOF descarta el evento incompleto y los comentarios no despachan", async () => {
    await with_fixture(false, async (fixture) => {
      for (const mode of ["trailing", "comments"]) {
        const result = await run_bin(integration_bin, [mode, String(fixture.port)]);
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
      }
    });
  }, 120000);

  test("cliente: UTF-8 inválido, límites, content-type y estado", async () => {
    await with_fixture(false, async (fixture) => {
      for (const mode of ["invalid-utf8", "oversize-line", "oversize-event", "wrong-content-type", "status"]) {
        const result = await run_bin(integration_bin, [mode, String(fixture.port)]);
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
      }
    });
  }, 120000);

  test("cliente: timeout y close anticipado", async () => {
    await with_fixture(false, async (fixture) => {
      for (const mode of ["timeout", "close"]) {
        const result = await run_bin(integration_bin, [mode, String(fixture.port)]);
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
      }
    });
  }, 120000);


  test("cliente SSE sobre h2c con conocimiento previo", async () => {
    const fixture = await start_h2_fixture();
    try {
      const result = await run_bin(integration_bin, ["h2-plain", String(fixture.port)]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(fixture.connections()).toBe(1);
    } finally {
      await fixture.close();
    }
  }, 120000);

  test("cliente wss reutiliza TLS, CA, nombre y SNI", async () => {
    await with_fixture(true, async (fixture) => {
      const result = await run_bin(integration_bin, ["wss-plain", String(fixture.port), join(tls_fixtures, "ca.pem")]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    });
  }, 120000);

  test("la capa nativa compila con -Wall -Wextra -Werror y la auditoría sigue limpia", () => {
    const compiler = c_compiler();
    expect(compiler).toBeDefined();
    if (compiler !== undefined) {
      for (const source of ["tinta_tcp.c", "tinta_tls.c", "tinta_http.c"]) {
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
            "-c",
            join(package_root, "native", "src", source),
            "-o",
            object,
          ],
          { encoding: "utf8", timeout: 60000 },
        );
        expect(built.stderr).toBe("");
        expect(built.status).toBe(0);
      }
    }
    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
  }, 120000);
});
