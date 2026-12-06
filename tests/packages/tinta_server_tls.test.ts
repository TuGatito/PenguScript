// F11.B.4b: TLS servidor en `tinta` sobre OpenSSL 3.
//
// Levanta el servidor TLS real (fixture `serve_tls.pengu`), comprueba
// verificación de CA y hostname, mTLS, rechazo de un cliente en claro,
// handshake timeout, keep-alive, cuerpo grande, parada ordenada y la
// interoperabilidad con el cliente nativo de `tinta`. También compila el shim
// con `-Wall -Wextra -Werror` y verifica bindgen/auditoría.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request as https_request, Agent as HttpsAgent } from "node:https";
import { connect, type Socket } from "node:net";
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
const wrong_ca = readFileSync(join(tls_fixtures, "wrong-ca.pem"));
const server_cert = join(tls_fixtures, "server.pem");
const server_key = join(tls_fixtures, "server-key.pem");
const client_cert = readFileSync(join(tls_fixtures, "client.pem"));
const client_key = readFileSync(join(tls_fixtures, "client-key.pem"));
const client_ca = join(tls_fixtures, "ca.pem");

let directory = "";
let server_bin = "";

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

interface Running {
  readonly captured: Captured;
  readonly port: number;
}

async function start(mutual: boolean, max_requests: number, handshake_timeout_ms = 10000): Promise<Running> {
  const captured = capture(server_bin, [server_cert, server_key, mutual ? client_ca : "-", String(max_requests), String(handshake_timeout_ms)]);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()),
    20000,
    () => `puerto (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) throw new Error("el servidor TLS no imprimió un puerto");
  return { captured, port: Number(match[1]) };
}

interface Reply {
  readonly status: number;
  readonly body: Buffer;
  readonly alpn: string | false;
}

interface CallOptions {
  readonly method?: string;
  readonly host?: string;
  readonly ca_file?: Buffer;
  readonly cert?: Buffer;
  readonly key?: Buffer;
  readonly agent?: HttpsAgent | false;
  readonly body?: Buffer;
}

function call(port: number, path: string, options: CallOptions = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = options.body;
    const request = https_request(
      {
        host: options.host ?? "localhost",
        port,
        path,
        method: options.method ?? "GET",
        ca: options.ca_file ?? ca,
        cert: options.cert,
        key: options.key,
        agent: options.agent ?? false,
        headers: payload === undefined ? {} : { "content-length": payload.length },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          const socket = response.socket as import("node:tls").TLSSocket | null;
          resolve({
            status: response.statusCode ?? -1,
            body: Buffer.concat(chunks),
            alpn: socket?.alpnProtocol ?? false,
          });
        });
      },
    );
    request.on("error", reject);
    if (payload !== undefined) request.write(payload);
    request.end();
  });
}

function raw_probe(port: number, payload: string): Promise<string> {
  return new Promise((resolve) => {
    const socket = connect({ host: "127.0.0.1", port });
    let settled = false;
    const done = (reason: string): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(reason);
    };
    socket.once("connect", () => {
      socket.write(payload);
    });
    socket.once("close", () => done("close"));
    socket.once("error", (error: Error) => done(`error:${error.name}`));
    setTimeout(() => done("timeout"), 5000);
  });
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

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "pengu-tinta-tls-"));
  server_bin = join(directory, "serve_tls");
  const build = spawnSync(process.execPath, [cli, "build", "tests/fixtures/serve_tls.pengu", "--out", server_bin], {
    cwd: package_root,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: cache },
    timeout: 300000,
  });
  expect(build.stderr).toBe("");
  expect(build.status).toBe(0);
}, 320000);

afterAll(() => {
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

describe("servidor TLS F11.B.4b", () => {
  test("CA correcta funciona; CA incorrecta y hostname distinto fallan sin tumbar el servidor", async () => {
    const { captured, port } = await start(false, 1);
    const h2_agent = new HttpsAgent({ ca, ALPNProtocols: ["h2"] });
    const h1_agent = new HttpsAgent({ ca, ALPNProtocols: ["http/1.1"] });
    try {
      await expect(call(port, "/salud", { ca_file: wrong_ca })).rejects.toThrow();
      await expect(call(port, "/salud", { host: "127.0.0.1" })).rejects.toThrow();
      await expect(call(port, "/salud", { agent: h2_agent })).rejects.toThrow();
      const reply = await call(port, "/salud", { agent: h1_agent });
      expect(reply.status).toBe(200);
      expect(reply.body.toString()).toBe("ok");
      expect(reply.alpn).toBe("http/1.1");
    } finally {
      h2_agent.destroy();
      h1_agent.destroy();
    }
    expect(await captured.exit).toBe(0);
    expect(captured.stderr()).toBe("");
    expect(captured.stdout()).toContain("atendidas=1");
  }, 120000);

  test("un cliente en claro contra el puerto TLS falla y el servidor sigue atendiendo", async () => {
    const { captured, port } = await start(false, 1);
    const result = await raw_probe(port, "GET /salud HTTP/1.1\r\nHost: localhost\r\n\r\n");
    expect(result).toMatch(/^(close|error)/);
    const reply = await call(port, "/salud");
    expect(reply.status).toBe(200);
    expect(reply.body.toString()).toBe("ok");
    expect(await captured.exit).toBe(0);
    expect(captured.stderr()).toBe("");
  }, 120000);

  test("un handshake que no progresa vence y cierra la conexión sin bloquear al servidor", async () => {
    const { captured, port } = await start(false, 1, 200);
    const result = await raw_probe(port, "");
    expect(result).toMatch(/^(close|error)/);
    const reply = await call(port, "/salud");
    expect(reply.status).toBe(200);
    expect(await captured.exit).toBe(0);
    expect(captured.stderr()).toBe("");
  }, 120000);

  test("mTLS: acepta un cliente firmado por la CA y rechaza uno sin certificado", async () => {
    const { captured, port } = await start(true, 1);
    await expect(call(port, "/salud")).rejects.toThrow();
    const reply = await call(port, "/salud", { cert: client_cert, key: client_key });
    expect(reply.status).toBe(200);
    expect(reply.body.toString()).toBe("ok");
    expect(await captured.exit).toBe(0);
    expect(captured.stderr()).toBe("");
  }, 120000);

  test("keep-alive TLS y cuerpo grande con eco", async () => {
    const { captured, port } = await start(false, 3);
    const agent = new HttpsAgent({ keepAlive: true, maxSockets: 1, ca });
    try {
      const first = await call(port, "/salud", { agent });
      const second = await call(port, "/salud", { agent });
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(first.body.toString()).toBe("ok");
      expect(second.body.toString()).toBe("ok");
      const big = Buffer.alloc(300 * 1024, 0x61);
      const echoed = await call(port, "/eco", { method: "POST", agent, body: big });
      expect(echoed.status).toBe(200);
      expect(echoed.body.equals(big)).toBe(true);
    } finally {
      agent.destroy();
    }
    expect(await captured.exit).toBe(0);
    expect(captured.stderr()).toBe("");
    expect(captured.stdout()).toContain("atendidas=3");
    expect(captured.stdout()).toContain("activas=0");
  }, 180000);

  test("el cliente nativo de tinta habla HTTP/1.1 con el servidor TLS", async () => {
    const { captured, port } = await start(false, 2);
    const result = run(["run", "examples/client.pengu", "--", `https://localhost:${port}`, client_ca], package_root);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("status=200");
    expect(result.stdout).toContain("body=hola");
    expect(result.stdout).toContain("x-tinta=uno");
    expect(result.stdout).toContain("echo=hola desde tinta");
    expect(await captured.exit).toBe(0);
    expect(captured.stderr()).toBe("");
  }, 180000);

  test("SIGTERM drena una conexión keep-alive TLS ociosa y el puerto queda cerrado", async () => {
    const { captured, port } = await start(false, 0);
    const agent = new HttpsAgent({ keepAlive: true, maxSockets: 1, ca });
    try {
      const reply = await call(port, "/salud", { agent });
      expect(reply.status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 200));
      captured.child.kill("SIGTERM");
      const code = await Promise.race([
        captured.exit,
        new Promise<number | null>((resolve) => setTimeout(() => resolve(-999), 10000)),
      ]);
      expect(code).toBe(0);
      expect(captured.stderr()).toBe("");
      expect(captured.stdout()).toContain("atendidas=1");
    } finally {
      agent.destroy();
    }
    await expect(call(port, "/salud")).rejects.toThrow();
  }, 120000);

  test("el shim compila con -Wall -Wextra -Werror y bindgen/audit están al día", () => {
    const compiler = c_compiler();
    if (compiler !== undefined) {
      const object = join(directory, "tinta_server.o");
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
          join(package_root, "native", "src", "tinta_server.c"),
          "-o",
          object,
        ],
        { encoding: "utf8", timeout: 60000 },
      );
      expect(built.stderr).toBe("");
      expect(built.status).toBe(0);
    }
    const bindgen = run(
      ["bindgen", "native/include/tinta_server.h", "--realm", "tinta_native", "--out", "bindings/tinta/tinta_server.d.pengu", "--check"],
      package_root,
    );
    expect(bindgen.stderr).toBe("");
    expect(bindgen.status).toBe(0);
    expect(bindgen.stdout).toContain("al día");

    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain("lock íntegro");

    const js = run(["check", "--target", "js", "examples/server_tls.pengu"], package_root);
    expect(js.status).toBe(1);
    expect(js.stdout + js.stderr).toContain("E0812");
  }, 120000);
});
