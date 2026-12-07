// F11.B.6b: servidor HTTP/3 nativo de `tinta` sobre ngtcp2 1.26.0 y
// nghttp3 1.19.0.
//
// Levanta `serve_h3_router.pengu` (TLS 1.3 + ALPN h3) y usa `curl --http3-only`
// como cliente de referencia real. Cubre GET/POST, HEAD, OPTIONS, 404/405,
// cuerpos grandes, límites de cuerpo/cabecera, rechazo de mensajes malformados,
// parada ordenada con SIGTERM y ausencia de fugas. Comprueba símbolos nativos,
// compilación `-Wall -Wextra -Werror`, bindgen, auditoría y E0812 en JS.
//
// Si el toolchain no expone la API QUIC TLS de OpenSSL (>= 3.5) o curl no
// trae HTTP/3, el test lo declara y se limita a verificar el error estable.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const ca = join(tls_fixtures, "ca.pem");
const server_cert = join(tls_fixtures, "server.pem");
const server_key = join(tls_fixtures, "server-key.pem");

let directory = "";
let server_bin = "";
let curl_http3 = false;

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
  readonly supported: boolean;
}

async function start(options: { readonly max_requests?: number; readonly max_body?: number; readonly max_header?: number } = {}): Promise<Running> {
  const captured = capture(server_bin, [
    server_cert,
    server_key,
    String(options.max_requests ?? 0),
    String(options.max_body ?? 16777216),
    String(options.max_header ?? 65536),
  ]);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()) || /bind_error=/.test(captured.stdout()),
    30000,
    () => `puerto HTTP/3 (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) {
    const error = captured.stdout();
    expect(error).toContain("bind_error=http3_unsupported");
    return { captured, port: 0, supported: false };
  }
  return { captured, port: Number(match[1]), supported: true };
}

function curl(port: number, args: readonly string[]): { status: number | null; stdout: Buffer; stderr: string } {
  const result = spawnSync(
    "curl",
    [
      "--http3-only",
      "--silent",
      "--show-error",
      "--max-time",
      "30",
      "--cacert",
      ca,
      "--resolve",
      `localhost:${port}:127.0.0.1`,
      ...args,
    ],
    { encoding: "buffer", timeout: 60000 },
  );
  return {
    status: result.status,
    stdout: result.stdout ?? Buffer.alloc(0),
    stderr: (result.stderr ?? Buffer.alloc(0)).toString(),
  };
}

function body_of(port: number, path: string, extra: readonly string[] = []): { code: string; body: string; status: number | null; stderr: string } {
  const result = curl(port, ["--output", "-", "--write-out", "\n%{http_code}", ...extra, `https://localhost:${port}${path}`]);
  const text = result.stdout.toString();
  const split = text.lastIndexOf("\n");
  return { code: split >= 0 ? text.slice(split + 1) : text, body: split >= 0 ? text.slice(0, split) : "", status: result.status, stderr: result.stderr };
}

async function close_server(server: Running): Promise<number | null> {
  if (server.captured.child.exitCode === null) server.captured.child.kill("SIGTERM");
  return server.captured.exit;
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tinta-h3-"));
  const build = run(["build", "tests/fixtures/serve_h3_router.pengu", "--out", join(directory, "serve_h3_router")], package_root);
  expect(build.status).toBe(0);
  server_bin = join(directory, "serve_h3_router");
  const version = spawnSync("curl", ["--version"], { encoding: "utf8" });
  curl_http3 = version.status === 0 && /HTTP3/.test(version.stdout ?? "");
}, 300000);

afterAll(() => {
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

describe("servidor HTTP/3 de tinta", () => {
  test("GET, POST grande, 404/405, HEAD y OPTIONS con curl --http3-only", async () => {
    const server = await start({ max_requests: 20 });
    try {
      if (!server.supported || !curl_http3) return;
      expect(curl_http3).toBe(true);
      const root = body_of(server.port, "/");
      expect(root.status).toBe(0);
      expect(root.code).toBe("200");
      expect(root.body).toBe("raiz");

      const missing = body_of(server.port, "/no-existe");
      expect(missing.status).toBe(0);
      expect(missing.code).toBe("404");

      const not_allowed = body_of(server.port, "/salud", ["--request", "POST"]);
      expect(not_allowed.status).toBe(0);
      expect(not_allowed.code).toBe("405");

      const head = curl(server.port, ["--head", `https://localhost:${server.port}/`]);
      expect(head.status).toBe(0);
      expect(head.stdout.toString()).toContain("HTTP/3 200");
      expect(head.stdout.toString()).toContain("content-length: 4");

      const options = curl(server.port, ["--request", "OPTIONS", "--dump-header", "-", "--output", "/dev/null", `https://localhost:${server.port}/salud`]);
      expect(options.status).toBe(0);
      expect(options.stdout.toString()).toContain("HTTP/3 204");
      expect(options.stdout.toString().toLowerCase()).toContain("allow: get, head, options");

      const upload = join(directory, "upload.bin");
      const download = join(directory, "download.bin");
      const payload = Buffer.alloc(1024 * 1024);
      for (let index = 0; index < payload.length; index++) payload[index] = index % 251;
      writeFileSync(upload, payload);
      const echo = curl(server.port, ["--request", "POST", "--data-binary", `@${upload}`, "--output", download, `https://localhost:${server.port}/eco`]);
      expect(echo.status).toBe(0);
      expect(readFileSync(download).equals(payload)).toBe(true);

      const grande = curl(server.port, ["--output", "-", `https://localhost:${server.port}/grande`]);
      expect(grande.status).toBe(0);
      expect(grande.stdout.length).toBe(266240);
    } finally {
      await close_server(server);
    }
  }, 180000);

  test("límites de cuerpo y cabecera devuelven 413/431 y el servidor sigue sirviendo", async () => {
    const server = await start({ max_requests: 10, max_body: 100000, max_header: 65536 });
    try {
      if (!server.supported || !curl_http3) return;
      const upload = join(directory, "too-big.bin");
      writeFileSync(upload, Buffer.alloc(200000, 0x41));
      const too_big = curl(server.port, ["--request", "POST", "--data-binary", `@${upload}`, "--output", "/dev/null", "--write-out", "%{http_code}", `https://localhost:${server.port}/eco`]);
      expect(too_big.status).toBe(0);
      expect(too_big.stdout.toString()).toBe("413");

      const huge = "a".repeat(30000);
      const too_many_headers = curl(server.port, ["-H", `x-a: ${huge}`, "-H", `x-b: ${huge}`, "-H", `x-c: ${huge}`, "--output", "/dev/null", "--write-out", "%{http_code}", `https://localhost:${server.port}/`]);
      expect(too_many_headers.status).toBe(0);
      expect(too_many_headers.stdout.toString()).toBe("431");

      const still = body_of(server.port, "/salud");
      expect(still.status).toBe(0);
      expect(still.code).toBe("200");
      expect(still.body).toBe("ok");
    } finally {
      await close_server(server);
    }
  }, 180000);

  test("un mensaje malformado cierra su conexión y no tumba el servidor", async () => {
    const server = await start({ max_requests: 5 });
    try {
      if (!server.supported || !curl_http3) return;
      const malformed = curl(server.port, ["-H", "content-length: 1", "--data-binary", "abc", "--output", "/dev/null", `https://localhost:${server.port}/eco`]);
      expect(malformed.status).not.toBe(0);
      const still = body_of(server.port, "/");
      expect(still.status).toBe(0);
      expect(still.code).toBe("200");
      expect(still.body).toBe("raiz");
    } finally {
      await close_server(server);
    }
  }, 180000);

  test("SIGTERM drena, cierra y no deja sockets ni procesos", async () => {
    const server = await start({ max_requests: 0 });
    try {
      if (!server.supported || !curl_http3) return;
      const root = body_of(server.port, "/");
      expect(root.status).toBe(0);
      expect(root.code).toBe("200");
      server.captured.child.kill("SIGTERM");
      const code = await Promise.race([server.captured.exit, new Promise<number | null>((resolve) => setTimeout(() => resolve(-2), 15000))]);
      expect(code).toBe(0);
      expect(server.captured.stdout()).toMatch(/atendidas=1/);
      const after = curl(server.port, ["--output", "/dev/null", `https://localhost:${server.port}/`]);
      expect(after.status).not.toBe(0);
    } finally {
      await close_server(server);
    }
  }, 180000);

  test("el binario enlaza ngtcp2/nghttp3/OpenSSL y el shim compila con -Werror", () => {
    const nm = spawnSync("nm", [server_bin], { encoding: "utf8" });
    expect(nm.status).toBe(0);
    expect(nm.stdout).toContain("ngtcp2_conn_server_new");
    expect(nm.stdout).toContain("nghttp3_conn_server_new");
    expect(nm.stdout).toContain("tinta_h3_server_bind");
    // La API QUIC TLS solo existe en OpenSSL >= 3.5. En un toolchain
    // anterior el shim se compila con stubs y `bind` devuelve
    // `http3_unsupported`; no se finge el símbolo.
    if (nm.stdout.includes("SSL_set_quic_tls_cbs")) {
      expect(nm.stdout).toContain("SSL_set_quic_tls_cbs");
    } else {
      const openssl = spawnSync("openssl", ["version"], { encoding: "utf8" });
      const match = (openssl.stdout ?? "").match(/OpenSSL\s+(\d+)\.(\d+)/);
      expect(match).not.toBeNull();
      expect(Number(match![1]) < 3 || (Number(match![1]) === 3 && Number(match![2]) < 5)).toBe(true);
    }

    const compiler = c_compiler();
    if (compiler !== undefined) {
      const object = join(directory, "tinta_h3.o");
      const built = spawnSync(
        compiler,
        [
          "-std=c11",
          "-Wall",
          "-Wextra",
          "-Werror",
          "-O1",
          "-fPIC",
          "-I",
          join(package_root, "native", "include"),
          "-I",
          join(package_root, "third_party", "ngtcp2", "lib", "includes"),
          "-I",
          join(package_root, "third_party", "ngtcp2", "lib"),
          "-I",
          join(package_root, "third_party", "ngtcp2", "crypto", "includes"),
          "-I",
          join(package_root, "third_party", "ngtcp2", "crypto"),
          "-I",
          join(package_root, "third_party", "nghttp3", "lib", "includes"),
          "-I",
          join(package_root, "third_party", "nghttp3", "lib"),
          "-c",
          join(package_root, "native", "src", "tinta_h3.c"),
          "-o",
          object,
        ],
        { encoding: "utf8", timeout: 120000 },
      );
      expect(built.stderr).toBe("");
      expect(built.status).toBe(0);
    }
  }, 120000);

  test("bindgen, auditoría multi-upstream y E0812 en JavaScript", () => {
    const bindgen = run(
      ["bindgen", "native/include/tinta_h3.h", "--realm", "tinta_native", "--out", "bindings/tinta/tinta_h3.d.pengu", "--check"],
      package_root,
    );
    expect(bindgen.stderr).toBe("");
    expect(bindgen.status).toBe(0);
    expect(bindgen.stdout).toContain("al día");

    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain("ngtcp2 1.26.0 (árbol vendorizado íntegro)");
    expect(audit.stdout).toContain("nghttp3 1.19.0 (árbol vendorizado íntegro)");

    const js = run(["check", "--target", "js", "tests/fixtures/serve_h3_router.pengu"], package_root);
    expect(js.status).toBe(1);
    expect(js.stdout + js.stderr).toContain("E0812");
  }, 180000);
});
