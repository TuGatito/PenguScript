// F11.B.6e: hooks explícitos de observabilidad en `tinta`.
//
// Levanta fixtures reales HTTP/1.1, h2c y HTTP/3 y comprueba que los eventos
// nacen del transporte (cola nativa acotada y despachador), no de una
// simulación del test. Cubre eventos de conexión aceptada/cerrada, petición,
// respuesta, error, orden, bytes, duración, ausencia de secretos, fallo de un
// hook, varias conexiones concurrentes, parada ordenada y h3 cliente+servidor.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { request as http_request } from "node:http";
import { connect as http2_connect } from "node:http2";
import { connect as net_connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "tinta");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");
const tls_fixtures = join(root, "tests", "fixtures", "tls");
const ca = join(tls_fixtures, "ca.pem");
const server_cert = join(tls_fixtures, "server.pem");
const server_key = join(tls_fixtures, "server-key.pem");

let directory = "";
let h1_bin = "";
let h3_bin = "";
let client_bin = "";
let h3_available = false;

interface Captured {
  readonly child: ChildProcessByStdio<null, Readable, Readable>;
  readonly exit: Promise<number | null>;
  stdout: () => string;
  stderr: () => string;
}

interface HookEvent {
  readonly kind: string;
  readonly dir: string;
  readonly protocol: string;
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly request_bytes: number;
  readonly response_bytes: number;
  readonly duration_ms: number;
  readonly error_kind: string;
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

async function wait_for(predicate: () => boolean, timeout_ms: number, describe: string | (() => string)): Promise<void> {
  const deadline = Date.now() + timeout_ms;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timeout esperando: ${typeof describe === "function" ? describe() : describe}`);
}

interface Running {
  readonly captured: Captured;
  readonly port: number;
  readonly supported: boolean;
}

async function start_server(args: readonly string[], label: string): Promise<Running> {
  const captured = capture(h1_bin, args);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()) || /bind_error=/.test(captured.stdout()),
    30000,
    () => `puerto ${label} (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) {
    expect(captured.stdout()).toContain("bind_error=http3_unsupported");
    return { captured, port: 0, supported: false };
  }
  return { captured, port: Number(match[1]), supported: true };
}

async function start_h3(): Promise<Running> {
  const captured = capture(h3_bin, [server_cert, server_key, "2", "none"]);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()) || /bind_error=/.test(captured.stdout()),
    30000,
    () => `puerto h3 (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) {
    expect(captured.stdout()).toContain("bind_error=http3_unsupported");
    return { captured, port: 0, supported: false };
  }
  return { captured, port: Number(match[1]), supported: true };
}

function parse_value(line: string, key: string): string {
  const match = line.match(new RegExp(`(?:^| )${key}=([^ ]*)`));
  return match?.[1] ?? "";
}

function events(text: string): HookEvent[] {
  const output: HookEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line.startsWith("evento=")) continue;
    output.push({
      kind: parse_value(line, "evento"),
      dir: parse_value(line, "dir"),
      protocol: parse_value(line, "proto"),
      method: parse_value(line, "metodo"),
      path: parse_value(line, "ruta"),
      status: Number(parse_value(line, "status")),
      request_bytes: Number(parse_value(line, "req")),
      response_bytes: Number(parse_value(line, "resp")),
      duration_ms: Number(parse_value(line, "dur")),
      error_kind: parse_value(line, "err"),
    });
  }
  return output;
}

function kinds(list: readonly HookEvent[]): string[] {
  return list.map((event) => event.kind);
}

function index_of(list: readonly HookEvent[], kind: string): number {
  return list.findIndex((event) => event.kind === kind);
}

async function stop(server: Running): Promise<number | null> {
  if (server.captured.child.exitCode === null) server.captured.child.kill("SIGTERM");
  return server.captured.exit;
}

function http1(port: number, path: string, method = "GET", headers: Record<string, string> = {}, body = ""): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http_request({ host: "127.0.0.1", port, path, method, headers: { Connection: "close", ...headers }, agent: false }, (res) => {
      let data = "";
      res.on("data", (chunk: Buffer) => {
        data += chunk.toString();
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

function h2_get(port: number, path: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const session = http2_connect(`http://127.0.0.1:${port}`);
    session.on("error", reject);
    const req = session.request({ ":method": "GET", ":path": path });
    let data = "";
    let status = 0;
    req.on("response", (headers) => {
      status = Number(headers[":status"] ?? 0);
    });
    req.on("data", (chunk: Buffer) => {
      data += chunk.toString();
    });
    req.on("end", () => {
      session.close();
      resolve({ status, body: data });
    });
    req.end();
  });
}

function raw_close(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net_connect({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      resolve();
    });
    socket.once("error", reject);
  });
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tinta-hooks-"));
  const h1 = run(["build", "tests/fixtures/serve_hooks.pengu", "--out", join(directory, "serve_hooks")], package_root);
  expect(h1.status).toBe(0);
  const h3 = run(["build", "tests/fixtures/serve_hooks_h3.pengu", "--out", join(directory, "serve_hooks_h3")], package_root);
  expect(h3.status).toBe(0);
  const client = run(["build", "tests/fixtures/hooks_client.pengu", "--out", join(directory, "hooks_client")], package_root);
  expect(client.status).toBe(0);
  h1_bin = join(directory, "serve_hooks");
  h3_bin = join(directory, "serve_hooks_h3");
  client_bin = join(directory, "hooks_client");
  const unit = run(["run", "tests/hooks_unit.pengu"], package_root);
  expect(unit.status).toBe(0);
  expect(unit.stderr).toBe("");
  const h3_check = spawnSync(client_bin, ["available"], { encoding: "utf8", timeout: 30000 });
  h3_available = (h3_check.stdout ?? "").includes("available=1");
}, 600000);

afterAll(() => {
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

describe("hooks de tinta (F11.B.6e)", () => {
  test("HTTP/1.1: eventos de conexión nativos, petición, respuesta y error", async () => {
    const server = await start_server(["h1", "0", "65536", "none"], "h1");
    try {
      await raw_close(server.port);
      await wait_for(() => events(server.captured.stdout()).some((e) => e.kind === "connection_closed"), 10000, "cierre de conexión vacía");
      const vacia = events(server.captured.stdout());
      expect(vacia.some((e) => e.kind === "connection_accepted")).toBe(true);
      expect(vacia.some((e) => e.kind === "connection_closed")).toBe(true);

      const ok = await http1(server.port, "/hello");
      expect(ok.status).toBe(200);
      expect(ok.body).toBe("ok");
      await wait_for(() => events(server.captured.stdout()).filter((e) => e.kind === "response_end").length >= 1, 10000, "response_end h1");
      const lista = events(server.captured.stdout());
      expect(index_of(lista, "connection_accepted")).toBeLessThan(index_of(lista, "request_start"));
      expect(index_of(lista, "request_start")).toBeLessThan(index_of(lista, "request_end"));
      expect(index_of(lista, "request_end")).toBeLessThan(index_of(lista, "response_start"));
      expect(index_of(lista, "response_start")).toBeLessThan(index_of(lista, "response_end"));
      const respuesta = lista.find((e) => e.kind === "response_end");
      expect(respuesta?.dir).toBe("server");
      expect(respuesta?.protocol).toBe("http/1.1");
      expect(respuesta?.method).toBe("GET");
      expect(respuesta?.path).toBe("/hello");
      expect(respuesta?.status).toBe(200);
      expect(respuesta?.request_bytes).toBe(0);
      expect(respuesta?.response_bytes).toBe(2);
      expect(respuesta?.duration_ms).toBeGreaterThanOrEqual(0);

      const eco = await http1(server.port, "/echo", "POST", { "Content-Type": "text/plain" }, "abcd");
      expect(eco.status).toBe(201);
      expect(eco.body).toBe("abcd");
      await wait_for(() => events(server.captured.stdout()).filter((e) => e.kind === "response_end" && e.path === "/echo").length >= 1, 10000, "eco h1");
      const eco_event = events(server.captured.stdout()).find((e) => e.kind === "response_end" && e.path === "/echo");
      expect(eco_event?.request_bytes).toBe(4);
      expect(eco_event?.response_bytes).toBe(4);
      expect(eco_event?.status).toBe(201);

      const sin_servidor = spawnSync(client_bin, ["h1", "http://127.0.0.1:1/hello", "", "none"], { encoding: "utf8", timeout: 60000 });
      expect(sin_servidor.status).toBe(0);
      const error_cliente = events(sin_servidor.stdout).find((e) => e.kind === "error");
      expect(error_cliente?.dir).toBe("client");
      expect(error_cliente?.protocol).toBe("http/1.1");
      expect(error_cliente?.error_kind.length).toBeGreaterThan(0);
      expect(sin_servidor.stdout).toContain("resultado=error:");
    } finally {
      await stop(server);
    }
  }, 120000);

  test("HTTP/1.1: error de cabecera, fallo de hook, secretos ausentes y parada ordenada", async () => {
    const error_server = await start_server(["h1", "0", "16", "none"], "error");
    try {
      const too_large = await http1(error_server.port, "/hello", "GET", { "X-Largo": "a".repeat(100) });
      expect(too_large.status).toBe(431);
      await wait_for(() => events(error_server.captured.stdout()).some((e) => e.kind === "error"), 10000, "error hook");
      const fallo = events(error_server.captured.stdout()).find((e) => e.kind === "error");
      expect(fallo?.dir).toBe("server");
      expect(fallo?.protocol).toBe("http/1.1");
      expect(fallo?.error_kind).toBe("header_too_large");
      expect(fallo?.status).toBe(431);
    } finally {
      await stop(error_server);
    }

    const failing = await start_server(["h1", "1", "65536", "request_start"], "fail");
    try {
      const ok = await http1(failing.port, "/hello", "GET", {}, "cuerpo");
      expect(ok.status).toBe(200);
      expect(ok.body).toBe("ok");
      await wait_for(() => events(failing.captured.stdout()).some((e) => e.kind === "response_end"), 10000, "sigue tras hook fallido");
      const lista = events(failing.captured.stdout());
      expect(lista.some((e) => e.kind === "request_start")).toBe(true);
      expect(lista.some((e) => e.kind === "response_end")).toBe(true);
      const salida = await failing.captured.exit;
      expect(salida).toBe(0);
    } finally {
      await stop(failing);
    }

    const secret = await start_server(["h1", "0", "65536", "none"], "secret");
    try {
      const ok = await http1(secret.port, "/echo?token=secretquery", "POST", { Authorization: "Bearer secreto-auth", Cookie: "session=secreto-cookie" }, "cuerpo-secreto");
      expect(ok.status).toBe(201);
      await wait_for(() => events(secret.captured.stdout()).some((e) => e.kind === "response_end"), 10000, "response_end secretos");
      const salida = secret.captured.stdout();
      expect(salida).not.toContain("secreto-auth");
      expect(salida).not.toContain("secreto-cookie");
      expect(salida).not.toContain("cuerpo-secreto");
      expect(salida).not.toContain("secretquery");
    } finally {
      await stop(secret);
    }
  }, 120000);

  test("HTTP/1.1: varias conexiones concurrentes y cierre", async () => {
    const server = await start_server(["h1", "0", "65536", "none"], "concurrente");
    try {
      const respuestas = await Promise.all(Array.from({ length: 5 }, () => http1(server.port, "/hello")));
      expect(respuestas.every((r) => r.status === 200)).toBe(true);
      await wait_for(
        () => events(server.captured.stdout()).filter((e) => e.kind === "response_end").length >= 5,
        15000,
        "cinco respuestas",
      );
      await wait_for(
        () => events(server.captured.stdout()).filter((e) => e.kind === "connection_closed").length >= 5,
        15000,
        "cinco cierres",
      );
      const lista = events(server.captured.stdout());
      expect(lista.filter((e) => e.kind === "connection_accepted").length).toBe(5);
      expect(lista.filter((e) => e.kind === "connection_closed").length).toBe(5);
    } finally {
      await stop(server);
    }
  }, 120000);

  test("h2c: eventos de servidor y cliente con protocolo h2", async () => {
    const server = await start_server(["h2", "0", "65536", "none"], "h2");
    try {
      const ok = await h2_get(server.port, "/hello");
      expect(ok.status).toBe(200);
      expect(ok.body).toBe("ok");
      await wait_for(() => events(server.captured.stdout()).some((e) => e.kind === "response_end"), 10000, "response_end h2");
      const lista = events(server.captured.stdout());
      const fin = lista.find((e) => e.kind === "response_end");
      expect(fin?.protocol).toBe("h2");
      expect(fin?.status).toBe(200);
      expect(fin?.response_bytes).toBe(2);
      expect(index_of(lista, "connection_accepted")).toBeLessThan(index_of(lista, "request_start"));

      const cliente = spawnSync(client_bin, ["h2", `http://127.0.0.1:${server.port}/hello`, "", "none"], { encoding: "utf8", timeout: 60000 });
      expect(cliente.status).toBe(0);
      const eventos_cliente = events(cliente.stdout);
      expect(kinds(eventos_cliente)).toEqual([
        "connection_opened",
        "request_start",
        "request_end",
        "response_start",
        "response_end",
        "connection_closed",
      ]);
      expect(eventos_cliente.every((e) => e.protocol === "h2" && e.dir === "client")).toBe(true);
      expect(cliente.stdout).toContain("resultado=ok:200:ok");

      const sin_servidor = spawnSync(client_bin, ["h2", "http://127.0.0.1:1/hello", "", "none"], { encoding: "utf8", timeout: 60000 });
      expect(sin_servidor.status).toBe(0);
      const error_cliente = events(sin_servidor.stdout).find((e) => e.kind === "error");
      expect(error_cliente?.dir).toBe("client");
      expect(error_cliente?.protocol).toBe("h2");
      expect(error_cliente?.error_kind.length).toBeGreaterThan(0);
    } finally {
      await stop(server);
    }
  }, 120000);

  test("HTTP/3: servidor y cliente emiten eventos h3 sin fingir cierre de servidor", async () => {
    const server = await start_h3();
    try {
      if (!server.supported || !h3_available) return;
      const cliente = spawnSync(client_bin, ["h3", `https://localhost:${server.port}/hello`, ca, "none"], { encoding: "utf8", timeout: 60000 });
      if ((cliente.stdout ?? "").includes("http3_unsupported")) return;
      expect(cliente.status).toBe(0);
      const eventos_cliente = events(cliente.stdout);
      expect(kinds(eventos_cliente)).toEqual([
        "connection_opened",
        "request_start",
        "request_end",
        "response_start",
        "response_end",
        "connection_closed",
      ]);
      expect(eventos_cliente.every((e) => e.protocol === "h3" && e.dir === "client")).toBe(true);
      await wait_for(() => events(server.captured.stdout()).some((e) => e.kind === "response_end"), 10000, "response_end h3");
      const lista = events(server.captured.stdout());
      expect(lista.some((e) => e.kind === "connection_accepted")).toBe(true);
      const fin = lista.find((e) => e.kind === "response_end");
      expect(fin?.protocol).toBe("h3");
      expect(fin?.status).toBe(200);
      expect(fin?.response_bytes).toBe(2);
      expect(lista.some((e) => e.kind === "connection_closed")).toBe(false);
    } finally {
      await stop(server);
    }
  }, 180000);

  test("el shim nativo de la cola de eventos compila con -Wall -Wextra -Werror", () => {
    const source = join(package_root, "native", "src", "tinta_server.c");
    const result = spawnSync("cc", [
      "-std=c11",
      "-Wall",
      "-Wextra",
      "-Werror",
      "-I",
      join(package_root, "native", "include"),
      "-I",
      join(package_root, "third_party", "llhttp", "include"),
      "-I",
      join(package_root, "third_party", "nghttp2", "lib", "includes"),
      "-c",
      source,
      "-o",
      join(directory, "tinta_server.o"),
    ], { encoding: "utf8", timeout: 120000 });
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
  }, 120000);
});
