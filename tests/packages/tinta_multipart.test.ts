// F11.B.5c: `multipart/form-data` en `tinta`.
//
// Cubre el parser y el constructor portables en C++ y JavaScript, el helper de
// servidor `multipart_from_request` sobre peticiones HTTP reales y el envío de
// un formulario con `multipart_request` por el cliente nativo. Los fixtures de
// red son sockets `node:net` crudos, igual que en las pruebas de SSE/WebSocket.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { connect as net_connect, type Socket } from "node:net";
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

interface ServerHandle {
  readonly port: number;
  readonly child: ChildProcess;
  readonly stdout: () => string;
  readonly stderr: () => string;
  readonly wait: () => Promise<number | null>;
}

function start_server(max_requests: number): Promise<ServerHandle> {
  return new Promise((resolve, reject) => {
    const child = spawn(server_bin, [String(max_requests)], {
      cwd: package_root,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill("SIGKILL");
        reject(new Error(`timeout esperando el puerto del servidor multipart: ${stderr}`));
      }
    }, 30000);
    const finish = (port: number): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const wait = (): Promise<number | null> =>
        new Promise((done) => {
          if (child.exitCode !== null) {
            done(child.exitCode);
            return;
          }
          child.once("exit", (code) => done(code));
        });
      resolve({ port, child, stdout: () => stdout, stderr: () => stderr, wait });
    };
    const inspect = (): void => {
      const match = /^puerto=(\d+)$/m.exec(stdout);
      if (match !== null) finish(Number(match[1]));
    };
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
      inspect();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.once("error", (error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    });
    child.once("exit", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`el servidor multipart terminó antes de ligar (${code}): ${stderr}`));
      }
    });
  });
}

async function with_server(max_requests: number, body: (server: ServerHandle) => Promise<void>): Promise<void> {
  const server = await start_server(max_requests);
  try {
    await body(server);
  } finally {
    if (server.child.exitCode === null) server.child.kill("SIGKILL");
    await server.wait();
  }
}

interface RawResponse {
  readonly status: number;
  readonly body: string;
}

function parse_response(buffer: Buffer): RawResponse {
  const end = buffer.indexOf("\r\n\r\n");
  if (end < 0) throw new Error("respuesta HTTP sin cabeceras completas");
  const head = buffer.subarray(0, end).toString("latin1").split("\r\n");
  const status = Number((head[0] ?? "").split(" ")[1]);
  const body = buffer.subarray(end + 4).toString("utf8");
  return { status, body };
}

function raw_request(port: number, content_type: string, body: Buffer): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const socket: Socket = net_connect(port, "127.0.0.1", () => {
      const head = [
        "POST /form HTTP/1.1",
        `Host: 127.0.0.1:${port}`,
        `Content-Type: ${content_type}`,
        `Content-Length: ${body.length}`,
        "Connection: close",
        "",
        "",
      ].join("\r\n");
      socket.write(head);
      socket.write(body);
    });
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("timeout esperando la respuesta multipart"));
    }, 30000);
    socket.on("data", (chunk: Buffer) => chunks.push(chunk));
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.once("end", () => {
      clearTimeout(timer);
      try {
        resolve(parse_response(Buffer.concat(chunks)));
      } catch (error) {
        reject(error);
      }
    });
  });
}

function multipart_body(boundary: string, entries: readonly { head: string; body: Buffer }[], close: boolean): Buffer {
  const pieces: Buffer[] = [];
  for (const entry of entries) {
    pieces.push(Buffer.from(`--${boundary}\r\n${entry.head}\r\n\r\n`, "latin1"));
    pieces.push(entry.body);
    pieces.push(Buffer.from("\r\n", "latin1"));
  }
  if (close) pieces.push(Buffer.from(`--${boundary}--\r\n`, "latin1"));
  return Buffer.concat(pieces);
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "pengu-tinta-multipart-"));
  server_bin = join(directory, "multipart_server");
  client_bin = join(directory, "multipart_integration");
  const server = run(["build", "tests/fixtures/multipart_server.pengu", "--out", server_bin], package_root);
  expect(server.stderr).toBe("");
  expect(server.status).toBe(0);
  const client = run(["build", "tests/multipart_integration.pengu", "--out", client_bin], package_root);
  expect(client.stderr).toBe("");
  expect(client.status).toBe(0);
}, 300000);

afterAll(() => {
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

describe("multipart/form-data en tinta (F11.B.5c)", () => {
  test("parser y constructor portables coinciden en C++ y JavaScript", () => {
    const cpp = run(["run", "tests/multipart.test.pengu"], package_root);
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    const js = run(["run", "tests/multipart.test.pengu", "--target", "js"], package_root);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
    expect(js.stdout).toBe(cpp.stdout);
  }, 240000);

  test("el cliente envía un formulario y el servidor lo parsea con multipart_from_request", async () => {
    await with_server(1, async (server) => {
      const result = await run_bin(client_bin, [String(server.port)]);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("multipart_ok");
      expect(await server.wait()).toBe(0);
      expect(server.stdout()).toContain("atendidas=1");
    });
  }, 120000);

  test("el servidor parsea una petición cruda con duplicados, binario y CRLF", async () => {
    await with_server(1, async (server) => {
      const boundary = "node-boundary";
      const body = multipart_body(
        boundary,
        [
          { head: 'Content-Disposition: form-data; name="dup"', body: Buffer.from("uno") },
          { head: 'Content-Disposition: form-data; name="dup"', body: Buffer.from("dos") },
          {
            head: 'Content-Disposition: form-data; name="file"; filename="x.bin"\r\nContent-Type: application/octet-stream',
            body: Buffer.from([0, 13, 10, 255, 65]),
          },
        ],
        true,
      );
      const response = await raw_request(server.port, `multipart/form-data; boundary=${boundary}`, body);
      expect(response.status).toBe(200);
      expect(response.body).toContain("parts=3");
      expect(response.body).toContain("field name=dup value=uno");
      expect(response.body).toContain("field name=dup value=dos");
      expect(response.body).toContain("file name=file filename=x.bin size=5 type=application/octet-stream");
      expect(await server.wait()).toBe(0);
    });
  }, 120000);

  test("un cuerpo truncado devuelve 400 invalid_request sin tumbar el servidor", async () => {
    await with_server(1, async (server) => {
      const boundary = "node-boundary";
      const body = multipart_body(boundary, [{ head: 'Content-Disposition: form-data; name="x"', body: Buffer.from("truncado") }], false);
      const response = await raw_request(server.port, `multipart/form-data; boundary=${boundary}`, body);
      expect(response.status).toBe(400);
      expect(response.body).toContain("error=invalid_request");
      expect(await server.wait()).toBe(0);
    });
  }, 120000);

  test("un Content-Transfer-Encoding no soportado devuelve error estable", async () => {
    await with_server(1, async (server) => {
      const boundary = "node-boundary";
      const body = multipart_body(
        boundary,
        [
          {
            head: 'Content-Disposition: form-data; name="x"\r\nContent-Transfer-Encoding: base64',
            body: Buffer.from("dg=="),
          },
        ],
        true,
      );
      const response = await raw_request(server.port, `multipart/form-data; boundary=${boundary}`, body);
      expect(response.status).toBe(400);
      expect(response.body).toContain("error=unsupported_encoding");
      expect(await server.wait()).toBe(0);
    });
  }, 120000);

  test("la auditoría del paquete sigue limpia", () => {
    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
  }, 120000);
});
