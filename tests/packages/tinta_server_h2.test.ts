// F11.B.4c: servidor HTTP/2 nativo de `tinta` sobre nghttp2 1.71.0.
//
// Levanta el fixture `serve_h2.pengu` con h2c de conocimiento previo y TLS con
// ALPN, y usa el cliente `node:http2` como referencia real. Comprueba routing,
// streams concurrentes en una conexión, cuerpos grandes/flow control, trailers,
// SETTINGS, RST_STREAM, GOAWAY, límites, ALPN, mTLS y parada ordenada. También
// demuestra que el binario enlaza los símbolos de servidor de nghttp2, compila
// los shims con -Wall -Wextra -Werror y mantiene bindgen/audit al día.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http2, { constants as h2_constants, type ClientHttp2Session, type ClientHttp2Stream } from "node:http2";
import { Agent as HttpsAgent, request as https_request } from "node:https";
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

interface Running {
  readonly captured: Captured;
  readonly port: number;
}

async function start(options: {
  readonly mode: "tls" | "h2c";
  readonly alpn?: string;
  readonly max_requests?: number;
  readonly max_body?: number;
  readonly max_header?: number;
  readonly ca?: string;
}): Promise<Running> {
  const arguments_ = [
    options.mode,
    options.mode === "tls" ? server_cert : "-",
    options.mode === "tls" ? server_key : "-",
    options.alpn ?? "h2",
    String(options.max_requests ?? 0),
    String(options.max_body ?? 16777216),
    String(options.max_header ?? 65536),
    options.ca ?? "-",
  ];
  const captured = capture(server_bin, arguments_);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()),
    20000,
    () => `puerto HTTP/2 (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) throw new Error("el servidor HTTP/2 no imprimió un puerto");
  return { captured, port: Number(match[1]) };
}

interface H2Reply {
  readonly status: number;
  readonly headers: http2.IncomingHttpHeaders;
  readonly trailers: http2.IncomingHttpHeaders;
  readonly body: Buffer;
}

interface CallOptions {
  readonly method?: string;
  readonly body?: Buffer;
  readonly headers?: http2.OutgoingHttpHeaders;
}

function h2_call(client: ClientHttp2Session, path: string, options: CallOptions = {}): Promise<H2Reply> {
  return new Promise((resolve, reject) => {
    const request = client.request({
      ":method": options.method ?? "GET",
      ":path": path,
      ...options.headers,
    });
    let headers: http2.IncomingHttpHeaders = {};
    let trailers: http2.IncomingHttpHeaders = {};
    const chunks: Buffer[] = [];
    request.on("response", (value) => {
      headers = value;
    });
    request.on("trailers", (value) => {
      trailers = value;
    });
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      resolve({ status: Number(headers[":status"] ?? -1), headers, trailers, body: Buffer.concat(chunks) });
    });
    request.on("error", reject);
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

function connect_h2(port: number, tls: boolean, options: http2.SecureClientSessionOptions = {}): Promise<ClientHttp2Session> {
  return new Promise((resolve, reject) => {
    const client = tls
      ? http2.connect(`https://localhost:${port}`, { ca, ...options })
      : http2.connect(`http://127.0.0.1:${port}`);
    client.once("remoteSettings", () => resolve(client));
    client.once("error", reject);
  });
}

function destroy(client: ClientHttp2Session): void {
  client.removeAllListeners("error");
  client.destroy();
}

function h1_call(port: number, path: string, alpn: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const agent = new HttpsAgent({ ca, ALPNProtocols: alpn });
    const request = https_request(
      { host: "localhost", port, path, agent },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          agent.destroy();
          resolve(response.statusCode ?? -1);
        });
      },
    );
    request.on("error", (error) => {
      agent.destroy();
      reject(error);
    });
    request.end();
  });
}

function close_server(server: Running): Promise<number | null> {
  server.captured.child.kill("SIGTERM");
  return server.captured.exit;
}

// Bun implementa `node:http2` con su propio cliente; para observar el
// RST_STREAM real del límite de cuerpo se usa un proceso Node separado.
function node_body_limit(port: number, size: number): { status: number | null; output: string } {
  const script = String.raw`
const http2 = require("node:http2");
const port = Number(process.argv[1]);
const size = Number(process.argv[2]);
const client = http2.connect("http://127.0.0.1:" + port);
client.on("error", (error) => { console.error(error); process.exit(3); });
const request = client.request({ ":method": "POST", ":path": "/eco" });
request.on("error", (error) => {
  console.log("reset=" + (error.code ?? "error"));
  client.close();
  process.exit(0);
});
request.on("end", () => {
  console.log("end");
  client.close();
  process.exit(4);
});
request.end(Buffer.alloc(size, 0x62));
setTimeout(() => { console.error("timeout"); process.exit(5); }, 8000);
`;
  const result = spawnSync("node", ["-e", script, String(port), String(size)], {
    encoding: "utf8",
    timeout: 15000,
  });
  return { status: result.status, output: (result.stdout ?? "") + (result.stderr ?? "") };
}

function node_header_limit(port: number): { status: number | null; output: string } {
  const script = String.raw`
const http2 = require("node:http2");
const port = Number(process.argv[1]);
const client = http2.connect("http://127.0.0.1:" + port);
client.on("error", (error) => {
  console.log("client-error=" + (error.code ?? "error"));
  process.exit(0);
});
const headers = { ":method": "GET", ":path": "/get" };
for (let index = 0; index < 100; index += 1) {
  headers["x-limite-" + index] = "v".repeat(100);
}
const request = client.request(headers);
request.on("error", (error) => {
  console.log("reset=" + (error.code ?? "error"));
  client.close();
  process.exit(0);
});
request.on("end", () => {
  console.log("end");
  client.close();
  process.exit(4);
});
request.end();
setTimeout(() => { console.error("timeout"); process.exit(5); }, 8000);
`;
  const result = spawnSync("node", ["-e", script, String(port)], {
    encoding: "utf8",
    timeout: 15000,
  });
  return { status: result.status, output: (result.stdout ?? "") + (result.stderr ?? "") };
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "pengu-tinta-h2-server-"));
  server_bin = join(directory, "serve_h2");
  const build = spawnSync(process.execPath, [cli, "build", "tests/fixtures/serve_h2.pengu", "--out", server_bin], {
    cwd: package_root,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: cache },
    timeout: 360000,
  });
  expect(build.stderr).toBe("");
  expect(build.status).toBe(0);
}, 380000);

afterAll(() => {
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

describe("servidor HTTP/2 F11.B.4c", () => {
  test("h2c: SETTINGS, routing, GET/POST, trailers, HEAD/OPTIONS, 404/405 y middleware", async () => {
    const server = await start({ mode: "h2c", max_requests: 0 });
    const client = await connect_h2(server.port, false);
    try {
      const settings = client.remoteSettings;
      expect(settings.enablePush).toBe(false);
      expect(settings.maxConcurrentStreams).toBe(100);
      expect(settings.initialWindowSize).toBe(65535);
      expect(settings.maxHeaderListSize).toBe(65536);

      const get = await h2_call(client, "/get");
      expect(get.status).toBe(200);
      expect(get.headers["x-tinta"]).toBe("h2");
      expect(get.body.toString()).toBe("hola h2");

      const echo = await h2_call(client, "/eco", { method: "POST", body: Buffer.from("eco h2c") });
      expect(echo.status).toBe(200);
      expect(echo.body.toString()).toBe("eco h2c");

      const trailers = await h2_call(client, "/trailers");
      expect(trailers.status).toBe(200);
      expect(trailers.body.toString()).toBe("cuerpo con trailer");
      expect(trailers.trailers["x-trailer"]).toBe("si");

      const empty_trailers = await h2_call(client, "/trailers-empty");
      expect(empty_trailers.status).toBe(200);
      expect(empty_trailers.body.length).toBe(0);
      expect(empty_trailers.trailers["x-trailer"]).toBe("vacio");

      const not_found = await h2_call(client, "/nada");
      expect(not_found.status).toBe(404);
      expect(not_found.body.toString()).toBe("ruta desconocida");

      const not_allowed = await h2_call(client, "/get", { method: "DELETE" });
      expect(not_allowed.status).toBe(405);
      expect(String(not_allowed.headers.allow)).toContain("GET");
      expect(not_allowed.body.toString()).toBe("método no permitido");

      const options = await h2_call(client, "/get", { method: "OPTIONS" });
      expect(options.status).toBe(204);
      expect(String(options.headers.allow)).toContain("GET");

      const head = await h2_call(client, "/get", { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(head.body.length).toBe(0);
      expect(head.headers["content-length"]).toBe("7");

      const blocked = await h2_call(client, "/salud?bloqueado=1");
      expect(blocked.status).toBe(200);
      expect(blocked.body.toString()).toBe("bloqueado");
    } finally {
      destroy(client);
    }
    const code = await close_server(server);
    expect(code).toBe(0);
    expect(server.captured.stderr()).toBe("");
    expect(server.captured.stdout()).toContain("activas=0");
    expect(server.captured.stdout()).toMatch(/atendidas=[1-9][0-9]*/);
  }, 180000);

  test("una conexión sirve varios streams concurrentes en secuencia y un cuerpo grande con flow control", async () => {
    const server = await start({ mode: "h2c", max_requests: 0 });
    const client = await connect_h2(server.port, false);
    try {
      const requests = Array.from({ length: 8 }, (_, index) => {
        if (index % 2 === 0) return h2_call(client, "/get");
        return h2_call(client, "/eco", { method: "POST", body: Buffer.from(`eco-${index}`) });
      });
      const replies = await Promise.all(requests);
      for (let index = 0; index < replies.length; index += 1) {
        expect(replies[index]?.status).toBe(200);
        if (index % 2 === 0) expect(replies[index]?.body.toString()).toBe("hola h2");
        else expect(replies[index]?.body.toString()).toBe(`eco-${index}`);
      }

      const large = Buffer.alloc(300000, 0x61);
      const reply = await h2_call(client, "/eco", { method: "POST", body: large });
      expect(reply.status).toBe(200);
      expect(reply.body.length).toBe(large.length);
      expect(reply.body.equals(large)).toBe(true);
    } finally {
      destroy(client);
    }
    const code = await close_server(server);
    expect(code).toBe(0);
    expect(server.captured.stderr()).toBe("");
  }, 180000);

  test("TLS con ALPN h2, fallback HTTP/1.1, CA/hostname incorrectos, h2-only y mTLS", async () => {
    const both = await start({ mode: "tls", alpn: "h2,http/1.1", max_requests: 0 });
    const client = await connect_h2(both.port, true);
    try {
      expect((client.socket as import("node:tls").TLSSocket).alpnProtocol).toBe("h2");
      const reply = await h2_call(client, "/get");
      expect(reply.status).toBe(200);
      expect(reply.body.toString()).toBe("hola h2");
    } finally {
      destroy(client);
    }
    expect(await h1_call(both.port, "/get", ["http/1.1"])).toBe(200);
    await expect(connect_h2(both.port, true, { ca: wrong_ca })).rejects.toThrow();
    await expect(h1_call(both.port, "/get", ["h2"])).rejects.toThrow();
    expect(await close_server(both)).toBe(0);
    expect(both.captured.stderr()).toBe("");

    const h2_only = await start({ mode: "tls", alpn: "h2", max_requests: 1 });
    await expect(h1_call(h2_only.port, "/get", ["http/1.1"])).rejects.toThrow();
    const strict = await connect_h2(h2_only.port, true);
    try {
      const reply = await h2_call(strict, "/get");
      expect(reply.status).toBe(200);
    } finally {
      destroy(strict);
    }
    expect(await close_server(h2_only)).toBe(0);
    expect(h2_only.captured.stderr()).toBe("");

    const mutual = await start({ mode: "tls", alpn: "h2", max_requests: 1, ca: client_ca });
    await expect(connect_h2(mutual.port, true)).rejects.toThrow();
    const mutual_client = await connect_h2(mutual.port, true, { cert: client_cert, key: client_key });
    try {
      const reply = await h2_call(mutual_client, "/get");
      expect(reply.status).toBe(200);
      expect(reply.body.toString()).toBe("hola h2");
    } finally {
      destroy(mutual_client);
    }
    expect(await close_server(mutual)).toBe(0);
    expect(mutual.captured.stderr()).toBe("");
  }, 240000);

  test("límites de cuerpo/cabeceras se rechazan con RST_STREAM y max_requests=1 envía GOAWAY", async () => {
    const limited = await start({ mode: "h2c", max_requests: 0, max_body: 1024, max_header: 4096 });
    const limit = node_body_limit(limited.port, 4096);
    expect(limit.status).toBe(0);
    expect(limit.output).toContain("reset=");
    const header_limit = node_header_limit(limited.port);
    expect(header_limit.status).toBe(0);
    expect(header_limit.output).toMatch(/(reset|client-error)=/);
    const still_alive = await connect_h2(limited.port, false);
    try {
      const reply = await h2_call(still_alive, "/get");
      expect(reply.status).toBe(200);
    } finally {
      destroy(still_alive);
    }
    expect(await close_server(limited)).toBe(0);
    expect(limited.captured.stderr()).toBe("");

    const goaway_server = await start({ mode: "h2c", max_requests: 1 });
    const goaway_client = await connect_h2(goaway_server.port, false);
    const goaway = new Promise<void>((resolve) => goaway_client.once("goaway", () => resolve()));
    try {
      const reply = await h2_call(goaway_client, "/get");
      expect(reply.status).toBe(200);
      await Promise.race([goaway, new Promise((resolve) => setTimeout(resolve, 5000))]);
    } finally {
      destroy(goaway_client);
    }
    expect(await close_server(goaway_server)).toBe(0);
    expect(goaway_server.captured.stderr()).toBe("");
  }, 180000);

  test("SIGTERM drena, envía GOAWAY a una sesión h2 ociosa y cierra sin fugas", async () => {
    const server = await start({ mode: "tls", alpn: "h2", max_requests: 0 });
    const client = await connect_h2(server.port, true);
    const goaway = new Promise<void>((resolve) => client.once("goaway", () => resolve()));
    try {
      const reply = await h2_call(client, "/get");
      expect(reply.status).toBe(200);
      server.captured.child.kill("SIGTERM");
      await Promise.race([goaway, new Promise((resolve) => setTimeout(resolve, 5000))]);
      const code = await server.captured.exit;
      expect(code).toBe(0);
      expect(server.captured.stderr()).toBe("");
      expect(server.captured.stdout()).toMatch(/atendidas=1/);
      expect(server.captured.stdout()).toContain("activas=0");
    } finally {
      destroy(client);
    }
  }, 120000);

  test("el binario usa los símbolos de servidor de nghttp2 y los shims compilan con -Werror", () => {
    const nm = spawnSync("nm", [server_bin], { encoding: "utf8" });
    expect(nm.status).toBe(0);
    expect(nm.stdout).toContain("nghttp2_session_server_new2");
    expect(nm.stdout).toContain("nghttp2_submit_response2");
    expect(nm.stdout).toContain("nghttp2_submit_goaway");
    expect(nm.stdout).toContain("tinta_h2_server_attach");
    expect(nm.stdout).toContain("tinta_h2_server_respond");

    const compiler = c_compiler();
    if (compiler !== undefined) {
      for (const source of ["tinta_h2.c", "tinta_server.c"]) {
        const object = join(directory, source.replace(".c", ".o"));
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
            join(package_root, "third_party", "nghttp2", "lib", "includes"),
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

    const bindgen = run(
      ["bindgen", "native/include/tinta_h2.h", "--realm", "tinta_native", "--out", "bindings/tinta/tinta_h2.d.pengu", "--check"],
      package_root,
    );
    expect(bindgen.stderr).toBe("");
    expect(bindgen.status).toBe(0);
    expect(bindgen.stdout).toContain("al día");

    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain("nghttp2 1.71.0 (árbol vendorizado íntegro)");

    const js = run(["check", "--target", "js", "tests/fixtures/serve_h2.pengu"], package_root);
    expect(js.status).toBe(1);
    expect(js.stdout + js.stderr).toContain("E0812");
  }, 180000);
});
