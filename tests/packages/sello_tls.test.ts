// F10.4: `sello-tls` es un binding opcional de cliente TLS sobre OpenSSL 3.
// La prueba ejecuta la suite sin red, un handshake real contra un servidor TLS
// local con CA propia, los fallos de CA/nombre/protocolo en claro, la auditoría,
// la deriva del `.d.pengu`, el ABI de los structs de estado, el rechazo de
// `--target js` y la compilación con `-Wall -Wextra -Werror`.

import { describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { run_size } from "../../src/cli/size_command.ts";
import { c_compiler } from "../bindgen/native.ts";
import { cpp_compiler, run_abi_probe } from "../bindgen/abi_probe.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "sello-tls");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");
const fixtures = join(package_root, "tests", "fixtures", "tls");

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

function build_server(dir: string): string | undefined {
  const compiler = c_compiler();
  if (compiler === undefined) return undefined;
  const binary = join(dir, "tls_echo_server");
  const built = spawnSync(
    compiler,
    [
      "-std=c11",
      "-Wall",
      "-Wextra",
      "-Werror",
      "-O2",
      join(package_root, "tests", "native", "tls_echo_server.c"),
      "-o",
      binary,
      "-lssl",
      "-lcrypto",
    ],
    { encoding: "utf8", timeout: 60000 },
  );
  if (built.status !== 0) throw new Error(`no se pudo compilar el servidor TLS de prueba:\n${built.stderr}`);
  return binary;
}

function start_tls_server(binary: string): Promise<{ process: ChildProcess; port: number }> {
  const child = spawn(binary, [join(fixtures, "server.pem"), join(fixtures, "server-key.pem")], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  return new Promise((resolve, reject) => {
    let output = "";
    let errors = "";
    const timer = setTimeout(() => {
      cleanup();
      child.kill("SIGTERM");
      reject(new Error(`el servidor TLS no anunció su puerto:\n${errors}`));
    }, 10000);
    const cleanup = (): void => {
      clearTimeout(timer);
      child.stdout.off("data", on_stdout);
      child.off("exit", on_exit);
    };
    const on_stdout = (chunk: Buffer): void => {
      output += chunk.toString();
      const match = /port=(\d+)/.exec(output);
      if (match !== null) {
        cleanup();
        resolve({ process: child, port: Number(match[1]) });
      }
    };
    const on_exit = (code: number | null): void => {
      cleanup();
      reject(new Error(`el servidor TLS terminó con código ${code}:\n${errors}`));
    };
    child.stdout.on("data", on_stdout);
    child.stderr.on("data", (chunk: Buffer) => {
      errors += chunk.toString();
    });
    child.on("exit", on_exit);
  });
}

async function start_plain_server(): Promise<{ server: Server; port: number }> {
  const server = createServer((socket) => {
    socket.on("error", () => {});
    socket.end("HTTP/1.0 400 Bad Request\r\n\r\n");
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("el servidor en claro no tiene puerto");
  return { server, port: address.port };
}

async function stop_server(server: Server): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

describe("sello-tls (F10.4)", () => {
  test("ejecuta la suite PenguScript sin red", () => {
    const result = run(["test", "."], package_root);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("1 pass / 0 fail");
    expect(result.status).toBe(0);
  }, 240000);

  test("handshake, SNI, ALPN, E/S y fallos de certificado contra servidores locales", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu-sello-tls-"));
    let tls: { process: ChildProcess; port: number } | undefined;
    let plain: { server: Server; port: number } | undefined;
    try {
      const binary = build_server(dir);
      if (binary === undefined) return;
      tls = await start_tls_server(binary);
      plain = await start_plain_server();
      const result = await run_async(
        [
          "run",
          "tests/integration.pengu",
          "--",
          String(tls.port),
          String(plain.port),
          join(fixtures, "ca.pem"),
          join(fixtures, "wrong-ca.pem"),
        ],
        package_root,
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    } finally {
      if (tls !== undefined) tls.process.kill("SIGTERM");
      if (plain !== undefined) await stop_server(plain.server);
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240000);

  test("el ejemplo conecta, lee, escribe y cierra contra el servidor local", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu-sello-tls-demo-"));
    let tls: { process: ChildProcess; port: number } | undefined;
    try {
      const binary = build_server(dir);
      if (binary === undefined) return;
      tls = await start_tls_server(binary);
      const result = await run_async(
        ["run", "examples/demo.pengu", "--", "localhost", String(tls.port), join(fixtures, "ca.pem")],
        package_root,
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("openssl: OpenSSL ");
      expect(result.stdout).toContain("tls: TLSv1.");
      expect(result.stdout).toContain("certificado sha256: 7e53e3ca4238f44806a73d4cd6e38edba692336574be3c045902dbadf9b0e725");
      expect(result.stdout).toContain("servidor: sni=localhost");
      expect(result.stdout).toContain("eco: hola desde sello-tls");
      expect(result.stdout).toContain("cerrado");
    } finally {
      if (tls !== undefined) tls.process.kill("SIGTERM");
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240000);

  test("la auditoría verifica el binding y el .d.pengu generado", () => {
    const result = run(["audit"], package_root);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("binding «openssl» 3.0.0");
    expect(result.stdout).toContain("checksum de upstream declarativo");
    expect(result.stdout).toContain("1/1 archivo(s) generado(s) íntegro(s)");
  }, 120000);

  test("el .d.pengu comprometido está al día", () => {
    const result = run(
      [
        "bindgen",
        "native/include/sello_tls.h",
        "--out",
        "bindings/sello_tls/sello_tls.d.pengu",
        "--realm",
        "sello_tls_native",
        "--check",
      ],
      package_root,
    );
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("al día");
  }, 120000);

  test("el binding cpp no finge paridad JavaScript", () => {
    const result = run(["check", "--target", "js", "examples/demo.pengu"], package_root);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain("E0812");
  }, 120000);

  test("el shim compila sin warnings con -Wall -Wextra -Werror", () => {
    const compiler = c_compiler();
    if (compiler === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu-sello-tls-cc-"));
    try {
      const object = join(dir, "sello_tls.o");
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
          "-c",
          join(package_root, "native", "src", "sello_tls.c"),
          "-o",
          object,
        ],
        { encoding: "utf8", timeout: 60000 },
      );
      expect(built.stderr).toBe("");
      expect(built.status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);

  test("los structs de estado conservan el ABI de la cabecera", () => {
    const compiler = cpp_compiler();
    if (compiler === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "pengu-sello-tls-abi-"));
    try {
      const header = join(package_root, "native", "include", "sello_tls.h");
      const queries = [
        { type: "sello_tls_status", fields: ["ok", "kind", "needed"] },
        { type: "sello_tls_connect_result", fields: ["ok", "kind", "handle"] },
        { type: "sello_tls_read_result", fields: ["ok", "kind", "needed", "eof"] },
        { type: "sello_tls_write_result", fields: ["ok", "kind", "written"] },
      ] as const;
      const probe = run_abi_probe({
        compiler,
        dir,
        header,
        queries: queries.map((query) => ({ type: query.type, fields: [...query.fields] })),
      });

      const source = join(dir, "main.pengu");
      writeFileSync(
        source,
        [
          "realm sello_tls_abi",
          "",
          "rune sello_tls_status",
          "  ok: int",
          "  kind: int",
          "  needed: size_t",
          "",
          "rune sello_tls_connect_result",
          "  ok: int",
          "  kind: int",
          "  handle: int64_t",
          "",
          "rune sello_tls_read_result",
          "  ok: int",
          "  kind: int",
          "  needed: size_t",
          "  eof: int",
          "",
          "rune sello_tls_write_result",
          "  ok: int",
          "  kind: int",
          "  written: size_t",
          "",
          "main = -> void",
          "  pass",
          "",
        ].join("\n"),
      );
      const sized = run_size([source], { json: true, compiler });
      expect(sized.exit_code).toBe(0);
      const payload = JSON.parse(sized.output) as {
        types: { name: string; size: number; align: number; fields: { name: string; offset?: number }[] }[];
      };
      for (const query of queries) {
        const measured = probe.measurements.get(query.type);
        expect(measured).toBeDefined();
        const row = payload.types.find((item) => item.name.endsWith(`::${query.type}`));
        expect(row).toBeDefined();
        expect(row?.size).toBe(measured?.size as number);
        expect(row?.align).toBe(measured?.align as number);
        for (const field of query.fields) {
          const actual = row?.fields.find((item) => item.name === field)?.offset;
          expect(actual).toBe(measured?.offsets[field] as number);
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);
});
