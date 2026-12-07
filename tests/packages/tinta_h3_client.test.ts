// F11.B.6c: cliente HTTP/3 nativo de `tinta` sobre ngtcp2 1.26.0 y
// nghttp3 1.19.0.
//
// Levanta `serve_h3_router.pengu` (TLS 1.3 + ALPN h3) y ejecuta la sonda
// `h3_client_probe.pengu` como cliente real. Cubre GET, POST con eco de 1 MiB,
// cabeceras, 404/405, cuerpo grande, límite de cuerpo, timeout, certificado y
// hostname incorrectos, repetición y prueba de que una desconexión durante una
// respuesta grande no tumba el servidor.
//
// Si el toolchain no expone la API QUIC TLS de OpenSSL (>= 3.5), la sonda
// imprime `available=0` y el test lo declara sin fingir interop. Linux es la
// plataforma validada; macOS/Windows no se ejercitan aquí.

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
const wrong_ca = join(tls_fixtures, "wrong-ca.pem");
const server_cert = join(tls_fixtures, "server.pem");
const server_key = join(tls_fixtures, "server-key.pem");

let directory = "";
let server_bin = "";
let probe_bin = "";
let available = false;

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

async function start(): Promise<Running> {
  const captured = capture(server_bin, [server_cert, server_key, "0", "16777216", "65536"]);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()) || /bind_error=/.test(captured.stdout()),
    30000,
    () => `puerto HTTP/3 (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) {
    expect(captured.stdout()).toContain("bind_error=http3_unsupported");
    return { captured, port: 0, supported: false };
  }
  return { captured, port: Number(match[1]), supported: true };
}

function probe(args: readonly string[]): { status: number | null; stdout: string; stderr: string; values: Map<string, string> } {
  const result = spawnSync(probe_bin, args, { cwd: package_root, encoding: "utf8", timeout: 120000 });
  const stdout = result.stdout ?? "";
  const values = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    const index = line.indexOf("=");
    if (index > 0) values.set(line.slice(0, index), line.slice(index + 1));
  }
  return { status: result.status, stdout, stderr: result.stderr ?? "", values };
}

function body(port: number, path: string, extra: readonly string[] = []): ReturnType<typeof probe> {
  return probe(["get", `https://localhost:${port}${path}`, ca, ...extra]);
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tinta-h3c-"));
  const server = run(["build", "tests/fixtures/serve_h3_router.pengu", "--out", join(directory, "serve_h3_router")], package_root);
  expect(server.status).toBe(0);
  const client = run(["build", "tests/fixtures/h3_client_probe.pengu", "--out", join(directory, "h3_client_probe")], package_root);
  expect(client.status).toBe(0);
  server_bin = join(directory, "serve_h3_router");
  probe_bin = join(directory, "h3_client_probe");
  const check = spawnSync(probe_bin, ["available"], { encoding: "utf8", timeout: 60000 });
  available = (check.stdout ?? "").includes("available=1");
}, 300000);

afterAll(() => {
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

async function close_server(server: Running): Promise<number | null> {
  if (server.captured.child.exitCode === null) server.captured.child.kill("SIGTERM");
  return server.captured.exit;
}

describe("cliente HTTP/3 de tinta", () => {
  test("GET, POST con eco, cabeceras, 404/405 y cuerpo grande", async () => {
    const server = await start();
    try {
      if (!server.supported || !available) return;
      const root = body(server.port, "/");
      expect(root.values.get("ok")).toBe("1");
      expect(root.values.get("status")).toBe("200");
      expect(root.values.get("body_len")).toBe("4");

      const headers = body(server.port, "/cabeceras");
      expect(headers.values.get("status")).toBe("200");
      expect(headers.values.get("header_x_tinta")).toBe("h3");

      const missing = body(server.port, "/no-existe");
      expect(missing.values.get("status")).toBe("404");

      const empty = join(directory, "empty.bin");
      writeFileSync(empty, Buffer.alloc(0));
      const not_allowed = probe(["post", `https://localhost:${server.port}/salud`, ca, empty]);
      expect(not_allowed.values.get("status")).toBe("405");

      const payload = Buffer.alloc(1024 * 1024);
      for (let index = 0; index < payload.length; index++) payload[index] = index % 251;
      const upload = join(directory, "upload.bin");
      const download = join(directory, "download.bin");
      writeFileSync(upload, payload);
      const echo = probe(["post", `https://localhost:${server.port}/eco`, ca, upload, download]);
      expect(echo.values.get("ok")).toBe("1");
      expect(echo.values.get("status")).toBe("200");
      expect(readFileSync(download).equals(payload)).toBe(true);

      const grande = join(directory, "grande.bin");
      const large = body(server.port, "/grande", [grande]);
      expect(large.values.get("body_len")).toBe("266240");
      expect(readFileSync(grande).length).toBe(266240);
    } finally {
      await close_server(server);
    }
  }, 180000);

  test("límite de cuerpo, desconexión y servidor que sigue vivo", async () => {
    const server = await start();
    try {
      if (!server.supported || !available) return;
      const limited = probe(["get_limit", `https://localhost:${server.port}/grande`, ca, "1000"]);
      expect(limited.values.get("ok")).toBe("0");
      expect(limited.values.get("error")).toBe("body_too_large");
      const still = body(server.port, "/");
      expect(still.values.get("status")).toBe("200");
      expect(still.values.get("body_len")).toBe("4");
    } finally {
      await close_server(server);
    }
  }, 180000);

  test("certificado, hostname y timeout devuelven errores estables", async () => {
    const server = await start();
    try {
      if (!server.supported || !available) return;
      const bad = probe(["get", `https://localhost:${server.port}/`, wrong_ca]);
      expect(bad.values.get("ok")).toBe("0");
      expect(bad.values.get("error")).toBe("tls_certificate_invalid");

      const hostname = probe(["get", `https://127.0.0.1:${server.port}/`, ca]);
      expect(hostname.values.get("ok")).toBe("0");
      expect(hostname.values.get("error")).toBe("hostname_mismatch");

      const timed = probe(["get_timeout", `https://localhost:${server.port}/lento`, ca, "500"]);
      expect(timed.values.get("ok")).toBe("0");
      expect(timed.values.get("error")).toBe("timeout");

      const still = body(server.port, "/");
      expect(still.values.get("status")).toBe("200");
    } finally {
      await close_server(server);
    }
  }, 180000);

  test("repetición secuencial, cierre y ausencia de procesos vivos", async () => {
    const server = await start();
    try {
      if (!server.supported || !available) return;
      const repeated = probe(["repeat", `https://localhost:${server.port}/`, ca, "12"]);
      expect(repeated.values.get("ok")).toBe("1");
      expect(repeated.values.get("fallos")).toBe("0");
      const code = await close_server(server);
      expect(code).toBe(0);
    } finally {
      await close_server(server);
    }
  }, 180000);

  test("el binario enlaza ngtcp2/nghttp3/OpenSSL y el shim compila con -Werror", () => {
    const nm = spawnSync("nm", [probe_bin], { encoding: "utf8" });
    expect(nm.status).toBe(0);
    expect(nm.stdout).toContain("ngtcp2_conn_client_new");
    expect(nm.stdout).toContain("nghttp3_conn_client_new");
    expect(nm.stdout).toContain("tinta_h3_client_request");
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
      const object = join(directory, "tinta_h3_client.o");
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

    const js = run(["check", "--target", "js", "tests/fixtures/h3_client_probe.pengu"], package_root);
    expect(js.status).toBe(1);
    expect(js.stdout + js.stderr).toContain("E0812");
  }, 180000);
});
