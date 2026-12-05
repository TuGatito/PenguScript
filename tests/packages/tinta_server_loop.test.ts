// F11.B.3a/B.3b: servidor con acceptor poll, pool acotado de workers,
// routing de `umbral`, límites y parada ordenada.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { request as http_request } from "node:http";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Readable } from "node:stream";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "tinta");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");

let directory = "";
let router_bin = "";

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

async function start(args: readonly string[] = []): Promise<{ captured: Captured; port: number }> {
  const captured = capture(router_bin, args);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()),
    15000,
    () => `puerto (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) throw new Error("el servidor no imprimió un puerto");
  return { captured, port: Number(match[1]) };
}

interface HttpReply {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
}

function call(port: number, method: string, path: string, body?: string): Promise<HttpReply> {
  return new Promise((resolve, reject) => {
    const request = http_request(
      { host: "127.0.0.1", port, method, path, agent: false, headers: body === undefined ? {} : { "content-length": Buffer.byteLength(body) } },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          resolve({ status: response.statusCode ?? -1, headers: response.headers, body: Buffer.concat(chunks).toString("latin1") });
        });
      },
    );
    request.on("error", reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

function slow_connection(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port });
    socket.once("connect", () => resolve(socket));
    socket.once("error", reject);
  });
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "pengu-tinta-loop-"));
  router_bin = join(directory, "serve_router");
  const build = spawnSync(process.execPath, [cli, "build", "tests/fixtures/serve_router.pengu", "--out", router_bin], {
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

describe("servidor F11.B.3 con umbral", () => {
  test("routing real: GET, POST, HEAD, OPTIONS, 404 y 405", async () => {
    const { captured, port } = await start(["6"]);
    const salud = await call(port, "GET", "/salud");
    expect(salud.status).toBe(200);
    expect(salud.body).toBe("ok");

    const eco = await call(port, "POST", "/eco", "hola cuerpo");
    expect(eco.status).toBe(200);
    expect(eco.body).toBe("eco:hola cuerpo");

    const head = await call(port, "HEAD", "/salud");
    expect(head.status).toBe(200);
    expect(head.body).toBe("");
    expect(head.headers["content-length"]).toBe("2");

    const options = await call(port, "OPTIONS", "/salud");
    expect(options.status).toBe(204);
    expect(String(options.headers["allow"])).toContain("GET");

    const missing = await call(port, "GET", "/no-existe");
    expect(missing.status).toBe(404);

    const denied = await call(port, "DELETE", "/salud");
    expect(denied.status).toBe(405);
    expect(String(denied.headers["allow"])).toContain("GET");

    expect(await captured.exit).toBe(0);
    expect(captured.stderr()).toBe("");
    expect(captured.stdout()).toContain("atendidas=6");
  }, 120000);

  test("carga concurrente: 64 conexiones no se pierden ni se cruzan", async () => {
    const { captured, port } = await start(["64"]);
    const replies = await Promise.all(
      Array.from({ length: 64 }, (_, index) => call(port, "GET", `/salud?i=${index}`)),
    );
    expect(replies.every((reply) => reply.status === 200 && reply.body === "ok")).toBe(true);
    expect(await captured.exit).toBe(0);
    expect(captured.stderr()).toBe("");
    expect(captured.stdout()).toContain("atendidas=64");
  }, 180000);

  test("una cabecera lenta no impide atender otra conexión y una cancelación no rompe el servidor", async () => {
    const { captured, port } = await start(["2"]);
    const slow = await slow_connection(port);
    try {
      slow.write("GET /salud HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Lento: ");
      await new Promise((resolve) => setTimeout(resolve, 50));
      const quick = await call(port, "GET", "/salud");
      expect(quick.status).toBe(200);
      expect(quick.body).toBe("ok");
      slow.destroy();

      const cancelled = await slow_connection(port);
      cancelled.write("POST /eco HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 10\r\n\r\nhola");
      cancelled.destroy();
      await new Promise((resolve) => setTimeout(resolve, 100));

      const after = await call(port, "GET", "/salud");
      expect(after.status).toBe(200);
      expect(after.body).toBe("ok");
    } finally {
      slow.destroy();
    }
    expect(await captured.exit).toBe(0);
    expect(captured.stderr()).toBe("");
    expect(captured.stdout()).toContain("atendidas=2");
  }, 120000);

  test("SIGTERM drena sin forzar cuando no quedan conexiones vivas", async () => {
    const { captured, port } = await start();
    const reply = await call(port, "GET", "/salud");
    expect(reply.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    captured.child.kill("SIGTERM");
    const code = await Promise.race([
      captured.exit,
      new Promise<number | null>((resolve) => setTimeout(() => resolve(-999), 10000)),
    ]);
    expect(code).toBe(0);
    expect(captured.stderr()).toBe("");
    expect(captured.stdout()).toContain("atendidas=1");
    expect(captured.stdout()).toContain("forzadas=0");
  }, 60000);

  test("SIGTERM fuerza una conexión keep-alive ociosa tras el plazo", async () => {
    const { captured, port } = await start();
    const reply = await call(port, "GET", "/salud");
    expect(reply.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const idle = await slow_connection(port);
    try {
      // Deja una conexión keep-alive viva y ociosa, ya aceptada y reencolada.
      idle.write("GET /salud HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
      await new Promise<void>((resolve, reject) => {
        let data = "";
        const timer = setTimeout(() => reject(new Error("sin respuesta keep-alive")), 5000);
        idle.on("data", (chunk: Buffer) => {
          data += chunk.toString("latin1");
          if (data.includes("\r\n\r\n")) {
            clearTimeout(timer);
            resolve();
          }
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      captured.child.kill("SIGTERM");
      const code = await Promise.race([
        captured.exit,
        new Promise<number | null>((resolve) => setTimeout(() => resolve(-999), 10000)),
      ]);
      expect(code).toBe(0);
      expect(captured.stdout()).toContain("forzadas=1");
    } finally {
      idle.destroy();
    }
  }, 60000);

  test("el puerto queda cerrado después de la parada", async () => {
    const { captured, port } = await start(["1"]);
    const reply = await call(port, "GET", "/salud");
    expect(reply.status).toBe(200);
    expect(await captured.exit).toBe(0);
    await expect(call(port, "GET", "/salud")).rejects.toThrow();
  }, 60000);
});
