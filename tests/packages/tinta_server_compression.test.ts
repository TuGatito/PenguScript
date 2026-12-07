// F11.B.6d: compresión de respuestas del servidor `tinta`.
//
// Levanta fixtures HTTP/1.1, h2c y HTTP/3 con la política activada y comprueba
// negociación `Accept-Encoding`, qvalues, comodín, cabeceras malformadas,
// `Vary`, HEAD/204/304, umbrales, límites, respuestas ya codificadas, chunked,
// h2 y h3 reales. Los cuerpos se decodifican con zlib de Node, no se acepta una
// cabecera sin verificar el round-trip.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcessByStdio } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http2, { type ClientHttp2Session } from "node:http2";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync, gunzipSync, inflateSync, zstdDecompressSync } from "node:zlib";
import { c_compiler } from "../bindgen/native.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "tinta");
const tls_fixtures = join(root, "tests", "fixtures", "tls");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");
const ca = join(tls_fixtures, "ca.pem");
const server_cert = join(tls_fixtures, "server.pem");
const server_key = join(tls_fixtures, "server-key.pem");

const line = `${"0123456789abcdef".repeat(4)}\n`;
const plain = line.repeat(256);

let directory = "";
let h1_bin = "";
let manual_bin = "";
let stream_bin = "";
let h2_bin = "";
let h3_bin = "";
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
}

async function start_h1(options: {
  readonly mode?: "on" | "off";
  readonly min?: number;
  readonly max_output?: number;
  readonly max_requests?: number;
} = {}): Promise<Running> {
  const captured = capture(h1_bin, [
    options.mode ?? "on",
    String(options.min ?? 1024),
    String(options.max_output ?? 16777216),
    String(options.max_requests ?? 50),
  ]);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()),
    20000,
    () => `puerto HTTP/1.1 (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) throw new Error("el servidor HTTP/1.1 no imprimió un puerto");
  return { captured, port: Number(match[1]) };
}

async function start_manual(max_requests = 20): Promise<Running> {
  const captured = capture(manual_bin, [String(max_requests)]);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()),
    20000,
    () => `puerto manual (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) throw new Error("el servidor manual no imprimió un puerto");
  return { captured, port: Number(match[1]) };
}

async function start_h2(max_requests = 50): Promise<Running> {
  const captured = capture(h2_bin, [String(max_requests)]);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()),
    20000,
    () => `puerto h2c (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) throw new Error("el servidor h2c no imprimió un puerto");
  return { captured, port: Number(match[1]) };
}

async function start_stream(max_requests = 10): Promise<Running> {
  const captured = capture(stream_bin, [String(max_requests)]);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()),
    20000,
    () => `puerto stream (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) throw new Error("el servidor de streaming no imprimió un puerto");
  return { captured, port: Number(match[1]) };
}

async function start_h3(max_requests = 30): Promise<{ running: Running; supported: boolean }> {
  const captured = capture(h3_bin, [server_cert, server_key, String(max_requests)]);
  await wait_for(
    () => /puerto=\d+/.test(captured.stdout()) || /bind_error=/.test(captured.stdout()),
    30000,
    () => `puerto HTTP/3 (stdout=${JSON.stringify(captured.stdout())} stderr=${JSON.stringify(captured.stderr())})`,
  );
  const match = captured.stdout().match(/puerto=(\d+)/);
  if (match === null) {
    expect(captured.stdout()).toContain("bind_error=http3_unsupported");
    return { running: { captured, port: 0 }, supported: false };
  }
  return { running: { captured, port: Number(match[1]) }, supported: true };
}

async function close_server(server: Running, grace_ms = 0): Promise<number | null> {
  if (grace_ms > 0 && server.captured.child.exitCode === null) {
    await Promise.race([
      server.captured.exit,
      new Promise((resolve) => setTimeout(resolve, grace_ms)),
    ]);
  }
  if (server.captured.child.exitCode === null) server.captured.child.kill("SIGTERM");
  return server.captured.exit;
}

interface RawReply {
  readonly status: number;
  readonly headers: Map<string, string>;
  readonly body: Buffer;
}

function raw_exchange(port: number, request: string, timeout_ms = 15000): Promise<Buffer> {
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
    socket.on("connect", () => socket.end(Buffer.from(request, "latin1")));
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

function parse_raw(raw: Buffer): RawReply {
  const end = raw.indexOf("\r\n\r\n");
  if (end < 0) throw new Error("respuesta HTTP incompleta");
  const lines = raw.subarray(0, end).toString("latin1").split("\r\n");
  const status = Number((lines[0] ?? "").split(" ")[1] ?? "-1");
  const headers = new Map<string, string>();
  for (const line_text of lines.slice(1)) {
    const separator = line_text.indexOf(":");
    if (separator <= 0) continue;
    const name = line_text.slice(0, separator).trim().toLowerCase();
    const value = line_text.slice(separator + 1).trim();
    const previous = headers.get(name);
    headers.set(name, previous === undefined ? value : `${previous},${value}`);
  }
  const rest = raw.subarray(end + 4);
  const length = Number(headers.get("content-length") ?? "-1");
  return { status, headers, body: length >= 0 ? rest.subarray(0, length) : rest };
}

async function h1_request(port: number, path: string, accept: string | null, method = "GET"): Promise<RawReply> {
  const lines = [`${method} ${path} HTTP/1.1`, "Host: 127.0.0.1", "Connection: close"];
  if (accept !== null) lines.push(`Accept-Encoding: ${accept}`);
  lines.push("", "");
  return parse_raw(await raw_exchange(port, lines.join("\r\n")));
}

function decode(coding: string, body: Buffer): Buffer {
  if (coding === "gzip") return gunzipSync(body);
  if (coding === "deflate") return inflateSync(body);
  if (coding === "br") return brotliDecompressSync(body);
  if (coding === "zstd") return zstdDecompressSync(body);
  throw new Error(`codificación desconocida: ${coding}`);
}

interface H2Reply {
  readonly status: number;
  readonly headers: http2.IncomingHttpHeaders;
  readonly body: Buffer;
}

function h2_call(client: ClientHttp2Session, path: string, accept: string, method = "GET"): Promise<H2Reply> {
  return new Promise((resolve, reject) => {
    const request = client.request({ ":method": method, ":path": path, "accept-encoding": accept });
    let headers: http2.IncomingHttpHeaders = {};
    const chunks: Buffer[] = [];
    request.on("response", (value) => {
      headers = value;
    });
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      resolve({ status: Number(headers[":status"] ?? -1), headers, body: Buffer.concat(chunks) });
    });
    request.on("error", reject);
    request.end();
  });
}

function connect_h2(port: number): Promise<ClientHttp2Session> {
  return new Promise((resolve, reject) => {
    const client = http2.connect(`http://127.0.0.1:${port}`);
    client.once("remoteSettings", () => resolve(client));
    client.once("error", reject);
  });
}

function destroy_h2(client: ClientHttp2Session): void {
  client.removeAllListeners("error");
  client.destroy();
}

interface H3Reply {
  readonly headers: Map<string, string>;
  readonly body: Buffer;
  readonly status: number | null;
  readonly stderr: string;
}

let h3_counter = 0;

function h3_request(port: number, path: string, accept: string | null, method = "GET"): H3Reply {
  const index = h3_counter;
  h3_counter += 1;
  const headers_path = join(directory, `h3-${index}.headers`);
  const body_path = join(directory, `h3-${index}.body`);
  const args = [
    "--http3-only",
    "--silent",
    "--show-error",
    "--max-time",
    "30",
    "--cacert",
    ca,
    "--resolve",
    `localhost:${port}:127.0.0.1`,
    "--output",
    body_path,
    "--dump-header",
    headers_path,
  ];
  if (accept !== null) args.push("-H", `Accept-Encoding: ${accept}`);
  if (method === "HEAD") args.push("--head");
  args.push(`https://localhost:${port}${path}`);
  const result = spawnSync("curl", args, { encoding: "buffer", timeout: 60000 });
  const header_text = readFileSync(headers_path, "latin1");
  const headers = new Map<string, string>();
  for (const line_text of header_text.split(/\r?\n/)) {
    const separator = line_text.indexOf(":");
    if (separator <= 0) continue;
    headers.set(line_text.slice(0, separator).trim().toLowerCase(), line_text.slice(separator + 1).trim());
  }
  // `curl --head` escribe las cabeceras en stdout y no descarga cuerpo; el
  // fichero de salida no representa un cuerpo HEAD. La ausencia de cuerpo se
  // comprueba en HTTP/1.1 y HTTP/2, donde el cliente sí lo expone.
  return {
    headers,
    body: method === "HEAD" ? Buffer.alloc(0) : readFileSync(body_path),
    status: result.status,
    stderr: (result.stderr ?? Buffer.alloc(0)).toString(),
  };
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "tinta-compression-"));
  const fixtures = [
    ["serve_compression.pengu", "h1"],
    ["serve_compression_manual.pengu", "manual"],
    ["serve_compression_stream.pengu", "stream"],
    ["serve_compression_h2.pengu", "h2"],
    ["serve_compression_h3.pengu", "h3"],
  ] as const;
  for (const [fixture, name] of fixtures) {
    const output = join(directory, name);
    const build = run(["build", `tests/fixtures/${fixture}`, "--out", output], package_root);
    expect(build.stderr).toBe("");
    expect(build.status).toBe(0);
    if (name === "h1") h1_bin = output;
    if (name === "manual") manual_bin = output;
    if (name === "stream") stream_bin = output;
    if (name === "h2") h2_bin = output;
    if (name === "h3") h3_bin = output;
  }
  const version = spawnSync("curl", ["--version"], { encoding: "utf8" });
  curl_http3 = version.status === 0 && /HTTP3/.test(version.stdout ?? "");
}, 600000);

afterAll(() => {
  if (directory !== "") rmSync(directory, { recursive: true, force: true });
});

describe("compresión de servidor HTTP/1.1 (F11.B.6d)", () => {
  test("gzip, deflate, br y zstd negocian, comprimen y decodifican el cuerpo", async () => {
    const server = await start_h1();
    try {
      for (const coding of ["gzip", "deflate", "br", "zstd"]) {
        const reply = await h1_request(server.port, "/text", coding);
        expect(reply.status).toBe(200);
        expect(reply.headers.get("content-encoding")).toBe(coding);
        expect(reply.headers.get("vary")?.toLowerCase()).toContain("accept-encoding");
        expect(Number(reply.headers.get("content-length"))).toBe(reply.body.length);
        expect(reply.body.length).toBeLessThan(Buffer.byteLength(plain));
        expect(decode(coding, reply.body).toString()).toBe(plain);
      }
    } finally {
      expect(await close_server(server)).toBe(0);
    }
  }, 180000);

  test("qvalues, comodín, múltiples codificaciones y cabeceras malformadas", async () => {
    const server = await start_h1();
    try {
      const cases: readonly (readonly [string | null, string | null])[] = [
        ["gzip;q=0.5, br;q=0.9", "br"],
        ["gzip;q=1, br;q=1", "br"],
        ["gzip;q=1, zstd;q=1, br;q=1", "br"],
        ["gzip;q=0.5, br;q=0.4", "gzip"],
        ["gzip, deflate", "gzip"],
        ["*;q=1", "br"],
        ["gzip;q=0, *;q=1", "br"],
        ["gzip;q=0, *;q=0", null],
        ["identity", null],
        ["gzip;q=abc, deflate", "deflate"],
        ["gzip;;;q=, br;q=2", null],
        ["", null],
        [null, null],
      ];
      for (const [accept, expected] of cases) {
        const reply = await h1_request(server.port, "/text", accept);
        expect(reply.status).toBe(200);
        expect(reply.headers.get("content-encoding") ?? null).toBe(expected);
        expect(reply.headers.get("vary")?.toLowerCase()).toContain("accept-encoding");
        if (expected === null) {
          expect(reply.body.toString()).toBe(plain);
        } else {
          expect(decode(expected, reply.body).toString()).toBe(plain);
        }
      }
    } finally {
      expect(await close_server(server)).toBe(0);
    }
  }, 180000);

  test("HEAD, 204, 304, cuerpos pequeños y respuestas ya codificadas no se comprimen", async () => {
    const server = await start_h1();
    try {
      const head = await h1_request(server.port, "/text", "gzip", "HEAD");
      expect(head.status).toBe(200);
      expect(head.headers.has("content-encoding")).toBe(false);
      expect(head.body.length).toBe(0);
      expect(Number(head.headers.get("content-length"))).toBe(Buffer.byteLength(plain));

      const empty = await h1_request(server.port, "/empty", "gzip");
      expect(empty.status).toBe(204);
      expect(empty.headers.has("content-encoding")).toBe(false);
      expect(empty.body.length).toBe(0);

      const not_modified = await h1_request(server.port, "/notmod", "gzip");
      expect(not_modified.status).toBe(304);
      expect(not_modified.headers.has("content-encoding")).toBe(false);
      expect(not_modified.body.length).toBe(0);

      const small = await h1_request(server.port, "/small", "gzip");
      expect(small.status).toBe(200);
      expect(small.headers.has("content-encoding")).toBe(false);
      expect(small.headers.get("vary")?.toLowerCase()).toContain("accept-encoding");
      expect(small.body.toString()).toBe("hola");

      const encoded = await h1_request(server.port, "/encoded", "gzip");
      expect(encoded.status).toBe(200);
      expect(encoded.headers.get("content-encoding")).toBe("br");
      expect(encoded.body.toString()).toBe("ya codificado");
    } finally {
      expect(await close_server(server)).toBe(0);
    }
  }, 180000);

  test("chunked comprimido usa Content-Length, Vary se conserva y el límite de salida cae a identity", async () => {
    const server = await start_h1();
    try {
      const chunked = await h1_request(server.port, "/chunked", "gzip");
      expect(chunked.status).toBe(200);
      expect(chunked.headers.get("content-encoding")).toBe("gzip");
      expect(chunked.headers.has("transfer-encoding")).toBe(false);
      expect(Number(chunked.headers.get("content-length"))).toBe(chunked.body.length);
      expect(decode("gzip", chunked.body).toString()).toBe(plain);

      const vary = await h1_request(server.port, "/vary", "gzip");
      expect(vary.status).toBe(200);
      expect(vary.headers.get("vary")?.toLowerCase()).toBe("origin, accept-encoding");
      expect(decode("gzip", vary.body).toString()).toBe(plain);
    } finally {
      expect(await close_server(server)).toBe(0);
    }

    const limited = await start_h1({ max_output: 2 });
    try {
      const reply = await h1_request(limited.port, "/text", "gzip");
      expect(reply.status).toBe(200);
      expect(reply.headers.has("content-encoding")).toBe(false);
      expect(reply.headers.get("vary")?.toLowerCase()).toContain("accept-encoding");
      expect(reply.body.toString()).toBe(plain);
    } finally {
      expect(await close_server(limited)).toBe(0);
    }
  }, 180000);

  test("la política desactivada no comprime ni añade Vary; el umbral mínimo tampoco", async () => {
    const disabled = await start_h1({ mode: "off" });
    try {
      const reply = await h1_request(disabled.port, "/text", "gzip");
      expect(reply.status).toBe(200);
      expect(reply.headers.has("content-encoding")).toBe(false);
      expect(reply.headers.has("vary")).toBe(false);
      expect(reply.body.toString()).toBe(plain);
    } finally {
      expect(await close_server(disabled)).toBe(0);
    }

    const threshold = await start_h1({ min: 20000 });
    try {
      const reply = await h1_request(threshold.port, "/text", "gzip");
      expect(reply.status).toBe(200);
      expect(reply.headers.has("content-encoding")).toBe(false);
      expect(reply.headers.get("vary")?.toLowerCase()).toContain("accept-encoding");
      expect(reply.body.toString()).toBe(plain);
    } finally {
      expect(await close_server(threshold)).toBe(0);
    }
  }, 180000);

  test("el camino manual accept_request/send_response también comprime", async () => {
    const server = await start_manual(2);
    try {
      const reply = await h1_request(server.port, "/text", "gzip");
      expect(reply.status).toBe(200);
      expect(reply.headers.get("content-encoding")).toBe("gzip");
      expect(reply.headers.get("vary")?.toLowerCase()).toContain("accept-encoding");
      expect(decode("gzip", reply.body).toString()).toBe(plain);

      const small = await h1_request(server.port, "/small", "gzip");
      expect(small.status).toBe(200);
      expect(small.headers.has("content-encoding")).toBe(false);
      expect(small.body.toString()).toBe("hola");
    } finally {
      expect(await close_server(server, 3000)).toBe(0);
    }
  }, 180000);

  test("ResponseWriter en vivo sigue sin comprimir aunque la política esté activa", async () => {
    const server = await start_stream();
    try {
      const reply = await h1_request(server.port, "/", "gzip");
      expect(reply.status).toBe(200);
      expect(reply.headers.has("content-encoding")).toBe(false);
      expect(reply.body.length).toBe(16384);
      expect(reply.body.subarray(0, 5).toString()).toBe("ABCDE");
    } finally {
      expect(await close_server(server)).toBe(0);
    }
  }, 180000);
});

describe("compresión de servidor HTTP/2 (F11.B.6d)", () => {
  test("h2c comprime con gzip y conserva Content-Length, Vary y HEAD sin cuerpo", async () => {
    const server = await start_h2();
    const client = await connect_h2(server.port);
    try {
      const reply = await h2_call(client, "/text", "gzip");
      expect(reply.status).toBe(200);
      expect(reply.headers["content-encoding"]).toBe("gzip");
      expect(String(reply.headers["vary"] ?? "").toLowerCase()).toContain("accept-encoding");
      expect(Number(reply.headers["content-length"])).toBe(reply.body.length);
      expect(reply.body.length).toBeLessThan(Buffer.byteLength(plain));
      expect(decode("gzip", reply.body).toString()).toBe(plain);

      const brotli = await h2_call(client, "/text", "br");
      expect(brotli.headers["content-encoding"]).toBe("br");
      expect(decode("br", brotli.body).toString()).toBe(plain);

      const head = await h2_call(client, "/text", "gzip", "HEAD");
      expect(head.status).toBe(200);
      expect(head.headers["content-encoding"]).toBeUndefined();
      expect(head.body.length).toBe(0);
      expect(Number(head.headers["content-length"])).toBe(Buffer.byteLength(plain));

      const empty = await h2_call(client, "/empty", "gzip");
      expect(empty.status).toBe(204);
      expect(empty.headers["content-encoding"]).toBeUndefined();
      expect(empty.body.length).toBe(0);
    } finally {
      destroy_h2(client);
      expect(await close_server(server)).toBe(0);
    }
  }, 180000);
});

describe("frontera nativa de compresión (F11.B.6d)", () => {
  test("el shim compila con -Werror, el binario enlaza los codificadores y bindgen/audit están al día", () => {
    const nm = spawnSync("nm", [h1_bin], { encoding: "utf8" });
    expect(nm.status).toBe(0);
    expect(nm.stdout).toContain("tinta_zlib_compress");
    expect(nm.stdout).toContain("BrotliEncoderCompressStream");
    expect(nm.stdout).toContain("ZSTD_compressStream2");

    const compiler = c_compiler();
    if (compiler !== undefined) {
      const object = join(directory, "tinta_zlib.o");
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
          join(package_root, "third_party", "brotli", "c", "include"),
          "-I",
          join(package_root, "third_party", "zstd", "lib"),
          "-c",
          join(package_root, "native", "src", "tinta_zlib.c"),
          "-o",
          object,
        ],
        { encoding: "utf8", timeout: 120000 },
      );
      expect(built.stderr).toBe("");
      expect(built.status).toBe(0);
    }

    const bindgen = run(
      ["bindgen", "native/include/tinta_zlib.h", "--realm", "tinta_native", "--out", "bindings/tinta/tinta_zlib.d.pengu", "--check"],
      package_root,
    );
    expect(bindgen.stderr).toBe("");
    expect(bindgen.status).toBe(0);
    expect(bindgen.stdout).toContain("al día");

    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain("brotli 1.2.1 (árbol vendorizado íntegro)");
    expect(audit.stdout).toContain("zstd 1.6.0 (árbol vendorizado íntegro)");
  }, 180000);
});

describe("compresión de servidor HTTP/3 (F11.B.6d)", () => {
  test("curl --http3-only recibe gzip/br/zstd, Vary y HEAD/204 sin codificación", async () => {
    const { running, supported } = await start_h3();
    try {
      if (!supported || !curl_http3) return;
      for (const coding of ["gzip", "br", "zstd"]) {
        const reply = h3_request(running.port, "/text", coding);
        expect(reply.stderr).toBe("");
        expect(reply.headers.get("content-encoding")).toBe(coding);
        expect(reply.headers.get("vary")?.toLowerCase()).toContain("accept-encoding");
        expect(Number(reply.headers.get("content-length"))).toBe(reply.body.length);
        expect(reply.body.length).toBeLessThan(Buffer.byteLength(plain));
        expect(decode(coding, reply.body).toString()).toBe(plain);
      }

      const head = h3_request(running.port, "/text", "gzip", "HEAD");
      expect(head.headers.has("content-encoding")).toBe(false);
      expect(head.body.length).toBe(0);
      expect(Number(head.headers.get("content-length"))).toBe(Buffer.byteLength(plain));

      const empty = h3_request(running.port, "/empty", "gzip");
      expect(empty.headers.has("content-encoding")).toBe(false);
      expect(empty.body.length).toBe(0);

      const encoded = h3_request(running.port, "/encoded", "gzip");
      expect(encoded.headers.get("content-encoding")).toBe("br");
      expect(encoded.body.toString()).toBe("ya codificado");
    } finally {
      await close_server(running);
    }
  }, 240000);
});
