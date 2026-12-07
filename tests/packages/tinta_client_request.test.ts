// F11.B.5d3: streaming de petición HTTP/1.1 en la capa C++ de `tinta`.
//
// La prueba levanta servidores HTTP/1.1 locales reales con `node:http`: uno
// objetivo que decodifica cuerpos chunked y de longitud fija, un proxy HTTP que
// recibe el request-target absoluto y un servidor keep-alive que cuenta
// conexiones. Después ejecuta la integración PenguScript y comprueba framing,
// backpressure, desconexión, timeout, abort, cookies, pool y la ausencia de
// replay en redirects. No se prueba HTTP/2 request streaming porque este corte
// lo rechaza explícitamente (`http2_unsupported`) y queda para B.5d4.

import { describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { brotliCompressSync } from "node:zlib";
import { type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { c_compiler } from "../bindgen/native.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "tinta");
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

interface Seen {
  readonly method: string;
  readonly url: string;
  readonly body_bytes: number;
  readonly body_text: string;
  readonly transfer_encoding: string | undefined;
  readonly content_length: string | undefined;
  readonly cookie: string | undefined;
  readonly host: string | undefined;
}

interface Fixture {
  readonly server: Server;
  readonly port: number;
  readonly seen: Seen[];
  readonly connections: () => number;
  readonly active: Set<Socket>;
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  if (Array.isArray(value)) return value.join(", ");
  return value;
}

async function start_server(handler: (req: IncomingMessage, res: ServerResponse, fixture: { seen: Seen[] }) => void): Promise<Fixture> {
  const seen: Seen[] = [];
  const active = new Set<Socket>();
  let connections = 0;
  const server = createServer((req, res) => handler(req, res, { seen }));
  server.on("connection", (socket) => {
    connections += 1;
    active.add(socket);
    socket.on("close", () => active.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("el fixture no tiene puerto");
  return { server, port: address.port, seen, connections: () => connections, active };
}

function collect(req: IncomingMessage, on_done: (body: Buffer) => void): void {
  const chunks: Buffer[] = [];
  req.on("data", (chunk: Buffer) => chunks.push(chunk));
  req.on("end", () => on_done(Buffer.concat(chunks)));
}

function record(fixture: { seen: Seen[] }, req: IncomingMessage, body: Buffer): void {
  fixture.seen.push({
    method: req.method ?? "",
    url: req.url ?? "",
    body_bytes: body.length,
    body_text: body.toString("latin1"),
    transfer_encoding: header(req, "transfer-encoding"),
    content_length: header(req, "content-length"),
    cookie: header(req, "cookie"),
    host: header(req, "host"),
  });
}

async function start_target(): Promise<Fixture> {
  return start_server((req, res, fixture) => {
    const target = req.url ?? "/";
    if (target === "/stream/slow") {
      req.pause();
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        record(fixture, req, Buffer.concat(chunks));
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end(`bytes=${chunks.reduce((total, chunk) => total + chunk.length, 0)}`);
      });
      setTimeout(() => req.resume(), 800);
      return;
    }
    if (target === "/stream/never") {
      req.pause();
      let recorded = false;
      const remember = (): void => {
        if (!recorded) {
          recorded = true;
          record(fixture, req, Buffer.alloc(0));
        }
      };
      req.on("aborted", remember);
      req.on("close", remember);
      // El cliente vence su timeout de escritura y cierra. El servidor no lee
      // nunca; se destruye el socket pasado un margen para que la prueba pueda
      // comprobar que no quedan handles abiertos.
      const timer = setTimeout(() => req.socket.destroy(), 1500);
      req.on("close", () => clearTimeout(timer));
      return;
    }
    if (target === "/stream/disconnect") {
      let recorded = false;
      req.on("data", () => {
        if (!recorded) {
          recorded = true;
          record(fixture, req, Buffer.alloc(0));
        }
        req.socket.destroy();
      });
      req.on("aborted", () => {
        if (!recorded) {
          recorded = true;
          record(fixture, req, Buffer.alloc(0));
        }
      });
      return;
    }
    if (target === "/stream/redirect") {
      collect(req, (body) => {
        record(fixture, req, body);
        res.writeHead(302, { Location: "/stream/redirect-target" });
        res.end();
      });
      return;
    }
    if (target === "/stream/redirect-target") {
      collect(req, (body) => {
        record(fixture, req, body);
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("no debería llegar");
      });
      return;
    }
    if (target === "/stream/cookie") {
      collect(req, (body) => {
        record(fixture, req, body);
        res.writeHead(200, { "Content-Type": "text/plain", "Set-Cookie": "session=streamed; Path=/" });
        res.end(body);
      });
      return;
    }
    if (target === "/stream/cookie-check") {
      collect(req, (body) => {
        record(fixture, req, body);
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end(header(req, "cookie") ?? "");
      });
      return;
    }
    if (target === "/stream/pool") {
      collect(req, (body) => {
        record(fixture, req, body);
        res.writeHead(200, { "Content-Type": "text/plain", Connection: "keep-alive" });
        res.end("pool");
      });
      return;
    }
    collect(req, (body) => {
      record(fixture, req, body);
      if (target === "/stream/echo") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end(body);
        return;
      }
      if (target === "/stream/count") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end(`bytes=${body.length}`);
        return;
      }
      if (target === "/stream/compressed-brotli") {
        const payload = brotliCompressSync(`eco comprimido ${body.length}`);
        res.writeHead(200, {
          "Content-Type": "text/plain",
          "Content-Encoding": "br",
          "Content-Length": String(payload.length),
        });
        res.end(payload);
        return;
      }
      if (target === "/stream/exact") {
        const ok = header(req, "content-length") === "11" && body.length === 11 && body.toString("utf8") === "hola exacto";
        res.writeHead(ok ? 200 : 400, { "Content-Type": "text/plain" });
        res.end(ok ? "exact:11" : `bad:${body.length}`);
        return;
      }
      // overrun y underrun terminan sin una petición completa; si el cliente
      // llega a enviar un `end` válido, se responde con un error controlado.
      res.writeHead(400, { "Content-Type": "text/plain" });
      res.end("incompleto");
    });
  });
}

async function start_proxy(): Promise<Fixture> {
  return start_server((req, res, fixture) => {
    collect(req, (body) => {
      record(fixture, req, body);
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(`proxy:${body.toString("utf8")}`);
    });
  });
}

async function stop(server: Server): Promise<void> {
  const close_all = (server as Server & { closeAllConnections?: () => void }).closeAllConnections;
  if (close_all !== undefined) close_all.call(server);
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

async function wait_for(predicate: () => boolean, timeout_ms = 3000): Promise<void> {
  const deadline = Date.now() + timeout_ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("se agotó la espera del fixture");
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
}

function find(fixture: Fixture, target: string): Seen | undefined {
  return fixture.seen.find((entry) => entry.url === target);
}

describe("tinta streaming de petición HTTP/1.1 (F11.B.5d3)", () => {
  test("integración local: chunked, longitud exacta, backpressure, abort, cookies y pool", async () => {
    const target = await start_target();
    const proxy = await start_proxy();
    const pool = await start_target();
    try {
      const result = await run_async(
        [
          "run",
          "tests/client_request_integration.pengu",
          "--",
          String(target.port),
          String(proxy.port),
          String(pool.port),
        ],
        package_root,
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);

      const eco = find(target, "/stream/echo");
      expect(eco).toBeDefined();
      expect(eco?.transfer_encoding).toBe("chunked");
      expect(eco?.content_length).toBeUndefined();
      expect(eco?.body_text).toBe("hola streaming");

      const count = find(target, "/stream/count");
      expect(count).toBeDefined();
      expect(count?.body_bytes).toBe(8 * 1024 * 1024);

      const slow = find(target, "/stream/slow");
      expect(slow).toBeDefined();
      expect(slow?.body_bytes).toBe(32 * 1024 * 1024);

      const exact = find(target, "/stream/exact");
      expect(exact).toBeDefined();
      expect(exact?.content_length).toBe("11");
      expect(exact?.transfer_encoding).toBeUndefined();
      expect(exact?.body_text).toBe("hola exacto");

      // El exceso no envía el byte sobrante; el defecto no completa el cuerpo.
      // El servidor puede haber visto los bytes declarados antes de que el
      // cliente detectara el exceso localmente, pero nunca recibe el sobrante.
      const overrun = find(target, "/stream/overrun");
      if (overrun !== undefined) {
        expect(overrun.content_length).toBe("5");
        expect(overrun.body_bytes).toBe(5);
      }
      expect(find(target, "/stream/underrun")).toBeUndefined();

      // Un redirect se entrega como 3xx y no se reproduce el cuerpo.
      expect(target.seen.filter((entry) => entry.url === "/stream/redirect").length).toBe(1);
      expect(find(target, "/stream/redirect-target")).toBeUndefined();

      // La sesión conserva la cookie emitida por la respuesta streamed.
      const cookie = find(target, "/stream/cookie");
      expect(cookie).toBeDefined();
      expect(cookie?.body_text).toBe("cookie");
      const check = find(target, "/stream/cookie-check");
      expect(check).toBeDefined();
      expect(check?.cookie).toBe("session=streamed");

      // Proxy: target absoluto, Host del destino y cuerpo chunked.
      const proxied = find(proxy, `http://127.0.0.1:${target.port}/stream/proxy`);
      expect(proxied).toBeDefined();
      expect(proxied?.host).toBe(`127.0.0.1:${target.port}`);
      expect(proxied?.transfer_encoding).toBe("chunked");
      expect(proxied?.body_text).toBe("hola proxy");
      expect(find(target, "/stream/proxy")).toBeUndefined();

      // Pool: dos peticiones streamed reutilizan una sola conexión.
      expect(pool.connections()).toBe(1);
      expect(pool.seen.filter((entry) => entry.url === "/stream/pool").length).toBe(2);

      // Los sockets de error y timeout se cerraron; no quedan conexiones vivas.
      await wait_for(() => target.active.size === 0 && pool.active.size === 0 && proxy.active.size === 0);
    } finally {
      for (const fixture of [target, proxy, pool]) {
        for (const socket of fixture.active) socket.destroy();
      }
      await stop(target.server);
      await stop(proxy.server);
      await stop(pool.server);
    }
  }, 300000);

  test("la capa C++ no finge HTTP/2 ni paridad JavaScript en request streaming", () => {
    const js = run(["check", "--target", "js", "tests/client_request_integration.pengu"], package_root);
    expect(js.status).toBe(1);
    expect(js.stdout + js.stderr).toContain("E0812");
    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain("lock íntegro");
  }, 120000);

  test("los shims del transporte compilan sin warnings con -Wall -Wextra -Werror", () => {
    const compiler = c_compiler();
    if (compiler === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu-tinta-stream-cc-"));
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
  }, 120000);
});
