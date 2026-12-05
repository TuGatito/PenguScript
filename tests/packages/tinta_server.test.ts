// F11.B.1.2c: servidor HTTP/1.1 de `tinta` sobre POSIX.
//
// El servidor se ejecuta como binario `.pengu` separado, imprime un puerto
// efímero y se conecta con el cliente nativo de `tinta` y con sockets crudos
// para comprobar 400/413/431, método desconocido, chunked y un ClientHello TLS.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, connect } from "node:net";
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

  test("chunked se rechaza con error estable y 501", async () => {
    const { captured, port } = await start_server(["0", "1"]);
    const payload = Buffer.from(
      [
        "POST /echo HTTP/1.1",
        "Host: 127.0.0.1",
        "Transfer-Encoding: chunked",
        "",
        "0",
        "",
        "",
      ].join("\r\n"),
      "latin1",
    );
    const response = await raw_exchange(port, payload);
    expect(status_of(response)).toBe(501);
    expect(await captured.exit).toBe(0);
    expect(captured.stdout()).toContain("request_error=chunked_unsupported");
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
