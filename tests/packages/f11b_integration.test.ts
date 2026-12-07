// F11.B.6f: integración local determinista de la superficie cerrada de
// `tinta`. No usa red externa: compila fixtures locales, los arranca en
// 127.0.0.1/localhost con la PKI de `tests/fixtures/tls` y ejercita HTTP/1.1,
// TLS, HTTP/2, HTTP/3, WebSocket, SSE, multipart, compresión, streaming de
// respuesta y petición, hooks y routing con `umbral`.
//
// HTTP/3 solo se ejecuta de verdad cuando el toolchain expone la API QUIC TLS
// de OpenSSL (>= 3.5). En caso contrario el fixture declara
// `http3_unsupported` y la suite registra la ruta de fallback; no se finge
// interop.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "tinta");
const tls_fixtures = join(root, "tests", "fixtures", "tls");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");

const ca = join(tls_fixtures, "ca.pem");
const wrong_ca = join(tls_fixtures, "wrong-ca.pem");
const server_cert = join(tls_fixtures, "server.pem");
const server_key = join(tls_fixtures, "server-key.pem");

let directory = "";
const bins: Record<string, string> = {};
const covered = new Set<string>();
let h3_available = false;

interface Captured {
  readonly child: ChildProcessByStdio<null, Readable, Readable>;
  readonly exit: Promise<number | null>;
  stdout: () => string;
  stderr: () => string;
}

interface Running {
  readonly captured: Captured;
  readonly port: number;
  readonly supported: boolean;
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

function execute(binary: string, args: readonly string[], timeout_ms = 120000): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(binary, args, { cwd: package_root, encoding: "utf8", timeout: timeout_ms });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function build(source: string, name: string): string {
  const output = join(directory, name);
  const built = run(["build", source, "--out", output], package_root);
  expect(built.stderr).toBe("");
  expect(built.status).toBe(0);
  bins[name] = output;
  return output;
}

function capture(binary: string, args: readonly string[]): Captured {
  const child = spawn(binary, args, { cwd: package_root, stdio: ["ignore", "pipe", "pipe"] });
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

async function start(binary: string, args: readonly string[], label: string): Promise<Running> {
  const captured = capture(binary, args);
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

async function stop(server: Running): Promise<number | null> {
  if (server.captured.child.exitCode === null) server.captured.child.kill("SIGTERM");
  const code = await Promise.race([
    server.captured.exit,
    new Promise<number | null>((resolve) => {
      setTimeout(() => {
        if (server.captured.child.exitCode === null) server.captured.child.kill("SIGKILL");
        resolve(-2);
      }, 10000);
    }),
  ]);
  return code;
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tinta-f11b-int-"));
  // Un fixture por protocolo/superficie. Todos usan la misma PKI local.
  build("tests/fixtures/serve_tls.pengu", "serve_tls");
  build("tests/fixtures/serve_h2.pengu", "serve_h2");
  build("tests/fixtures/serve_h3_router.pengu", "serve_h3");
  build("tests/fixtures/serve_stream.pengu", "serve_stream");
  build("tests/fixtures/serve_compression.pengu", "serve_compression");
  build("tests/fixtures/multipart_server.pengu", "multipart_server");
  build("examples/server_websocket.pengu", "server_websocket");
  build("tests/fixtures/serve_hooks.pengu", "serve_hooks");

  // Un cliente por superficie; los ejemplos y sondas son programas reales.
  build("examples/client.pengu", "client");
  build("examples/client_http2.pengu", "client_h2");
  build("tests/fixtures/h3_client_probe.pengu", "h3_probe");
  build("examples/client_websocket.pengu", "client_ws");
  build("examples/client_sse.pengu", "client_sse");
  build("examples/client_stream.pengu", "client_stream");
  build("examples/client_request_stream.pengu", "client_request_stream");
  build("examples/client_compression.pengu", "client_compression");
  build("tests/multipart_integration.pengu", "multipart_client");
  build("tests/fixtures/hooks_client.pengu", "hooks_client");

  const check = execute(bins.h3_probe as string, ["available"], 60000);
  h3_available = (check.stdout ?? "").includes("available=1");
}, 600000);

afterAll(() => {
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

describe("integración F11.B — superficie completa sin red externa", () => {
  test("HTTP/1.1 sobre TLS con el cliente nativo y la PKI local", async () => {
    const server = await start(bins.serve_tls as string, [server_cert, server_key, "-", "20", "10000"], "h1-tls");
    try {
      expect(server.supported).toBe(true);
      const client = execute(bins.client as string, [`https://localhost:${server.port}`, ca]);
      expect(client.stderr).toBe("");
      expect(client.status).toBe(0);
      expect(client.stdout).toContain("status=200");
      expect(client.stdout).toContain("body=hola");
      expect(client.stdout).toContain("x-tinta=uno");
      expect(client.stdout).toContain("ok=true");
      covered.add("h1_tls");
    } finally {
      expect(await stop(server)).toBe(0);
    }
  }, 120000);

  test("HTTP/2 h2c con routing de umbral y cliente HTTP/2 explícito", async () => {
    const server = await start(bins.serve_h2 as string, ["h2c", "-", "-", "-", "0", "128", "65536"], "h2c");
    try {
      expect(server.supported).toBe(true);
      const client = execute(bins.client_h2 as string, [`http://127.0.0.1:${server.port}`]);
      expect(client.stderr).toBe("");
      expect(client.status).toBe(0);
      expect(client.stdout).toContain("status=200");
      expect(client.stdout).toContain("body=hola h2");
      expect(client.stdout).toContain("x-tinta=h2");
      covered.add("h2c");
    } finally {
      expect(await stop(server)).toBe(0);
    }
  }, 120000);

  test("HTTP/3 real contra el servidor B.6b, con límites, timeout, certificado y hostname", async () => {
    const server = await start(bins.serve_h3 as string, [server_cert, server_key, "20", "16777216", "65536"], "h3");
    try {
      if (!server.supported || !h3_available) {
        expect(server.supported && h3_available).toBe(false);
        covered.add("h3_fallback");
        return;
      }
      const root = execute(bins.h3_probe as string, ["get", `https://localhost:${server.port}/`, ca]);
      expect(root.stderr).toBe("");
      expect(root.stdout).toContain("ok=1");
      expect(root.stdout).toContain("status=200");
      expect(root.stdout).toContain("body_len=4");

      const limited = execute(bins.h3_probe as string, ["get_limit", `https://localhost:${server.port}/grande`, ca, "1000"]);
      expect(limited.stdout).toContain("ok=0");
      expect(limited.stdout).toContain("error=body_too_large");

      const bad_ca = execute(bins.h3_probe as string, ["get", `https://localhost:${server.port}/`, wrong_ca]);
      expect(bad_ca.stdout).toContain("error=tls_certificate_invalid");

      const hostname = execute(bins.h3_probe as string, ["get", `https://127.0.0.1:${server.port}/`, ca]);
      expect(hostname.stdout).toContain("error=hostname_mismatch");

      const timed = execute(bins.h3_probe as string, ["get_timeout", `https://localhost:${server.port}/lento`, ca, "500"]);
      expect(timed.stdout).toContain("error=timeout");

      const again = execute(bins.h3_probe as string, ["get", `https://localhost:${server.port}/`, ca]);
      expect(again.stdout).toContain("ok=1");
      covered.add("h3");
    } finally {
      expect(await stop(server)).toBe(0);
    }
  }, 180000);

  test("WebSocket ws con eco de texto y binario", async () => {
    const server = await start(bins.server_websocket as string, ["0", "1", "-", "-"], "websocket");
    try {
      expect(server.supported).toBe(true);
      const client = execute(bins.client_ws as string, [`ws://127.0.0.1:${server.port}/ws`, "hola f11b"]);
      expect(client.stderr).toBe("");
      expect(client.status).toBe(0);
      expect(client.stdout).toContain("conectado=true");
      expect(client.stdout).toContain("eco=hola f11b");
      expect(client.stdout).toContain("eco_binario=3");
      covered.add("websocket");
    } finally {
      expect(await stop(server)).toBe(0);
    }
  }, 120000);

  test("SSE en vivo y streaming de respuesta sobre HTTP/1.1", async () => {
    const server = await start(bins.serve_stream as string, ["plain", "-", "-", "30000", "6"], "stream");
    try {
      expect(server.supported).toBe(true);
      const sse = execute(bins.client_sse as string, [`http://127.0.0.1:${server.port}/events`]);
      expect(sse.stderr).toBe("");
      expect(sse.status).toBe(0);
      expect(sse.stdout).toContain("conectado=200");
      expect(sse.stdout).toContain("evento=saludo");
      expect(sse.stdout).toContain("data=hola");
      expect(sse.stdout).toContain("data=mundo");

      const stream = execute(bins.client_stream as string, [`http://127.0.0.1:${server.port}`]);
      expect(stream.stderr).toBe("");
      expect(stream.status).toBe(0);
      expect(stream.stdout).toContain("status=200");
      expect(stream.stdout).toContain("body=ok");
      covered.add("sse");
      covered.add("response_stream");
    } finally {
      expect(await stop(server)).toBe(0);
    }
  }, 120000);

  test("multipart/form-data real cliente-servidor", async () => {
    const server = await start(bins.multipart_server as string, ["1"], "multipart");
    try {
      expect(server.supported).toBe(true);
      const client = execute(bins.multipart_client as string, [String(server.port)]);
      expect(client.stderr).toBe("");
      expect(client.status).toBe(0);
      expect(client.stdout).toContain("multipart_ok");
      covered.add("multipart");
    } finally {
      await stop(server);
    }
  }, 120000);

  test("compresión negociada, streaming de petición y hooks en HTTP/1.1", async () => {
    const compression = await start(bins.serve_compression as string, ["on", "1024", "16777216", "8"], "compression");
    try {
      expect(compression.supported).toBe(true);
      const client = execute(bins.client_compression as string, [`http://127.0.0.1:${compression.port}`, "/text"]);
      expect(client.stderr).toBe("");
      expect(client.status).toBe(0);
      expect(client.stdout).toContain("accept-encoding=gzip, deflate, br, zstd");
      expect(client.stdout).toContain("status=200");
      expect(client.stdout).toContain("content-encoding=(decodificado)");
      expect(client.stdout).toContain("0123456789abcdef");
      covered.add("compression");
    } finally {
      expect(await stop(compression)).toBe(0);
    }

    const hooks = await start(bins.serve_hooks as string, ["h1", "0", "65536", "none"], "hooks");
    try {
      expect(hooks.supported).toBe(true);
      const request = execute(bins.client_request_stream as string, [`http://127.0.0.1:${hooks.port}`]);
      expect(request.stderr).toBe("");
      expect(request.status).toBe(0);
      expect(request.stdout).toContain("status=201");
      expect(request.stdout).toContain("body=hola desde tinta streaming");

      const events = execute(bins.hooks_client as string, ["h1", `http://127.0.0.1:${hooks.port}/hello`, "", "none"]);
      expect(events.stderr).toBe("");
      expect(events.status).toBe(0);
      expect(events.stdout).toContain("resultado=ok:200:ok");
      expect(events.stdout).toContain("evento=connection_opened");
      expect(events.stdout).toContain("evento=request_start");
      expect(events.stdout).toContain("evento=response_end");
      expect(events.stdout).not.toContain("Authorization");
      covered.add("request_stream");
      covered.add("hooks");
    } finally {
      expect(await stop(hooks)).toBe(0);
    }
  }, 180000);

  test("la suite agregada cubrió cada superficie cerrada", () => {
    for (const marker of [
      "h1_tls",
      "h2c",
      "websocket",
      "sse",
      "response_stream",
      "multipart",
      "compression",
      "request_stream",
      "hooks",
    ]) {
      expect(covered.has(marker)).toBe(true);
    }
    expect(covered.has("h3") || covered.has("h3_fallback")).toBe(true);
    // Si el entorno expone OpenSSL >= 3.5, la suite debe haber ejercitado H3
    // real; el fallback solo es válido cuando `http3_available()` es falso.
    if (h3_available) expect(covered.has("h3")).toBe(true);
  });
});
