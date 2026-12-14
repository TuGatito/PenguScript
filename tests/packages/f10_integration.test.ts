// F10.7: las familias oficiales trabajan juntas en flujos reales. Los
// ejemplos puros mantienen paridad C++/JavaScript; YAML, AES, Ed25519 y TLS
// son C++ porque son bindings. El bundle de AES+Ed25519 es un fixture que
// enlaza ambos shims sin convertir los paquetes publicados en híbridos.

import { describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { c_compiler } from "../bindgen/native.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cli = join(root, "src", "main.ts");

function run(
  args: readonly string[],
  cwd: string,
  cache: string,
  timeout = 240000,
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: cache },
    timeout,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function run_async(
  args: readonly string[],
  cwd: string,
  cache: string,
): Promise<{ status: number | null; stdout: string; stderr: string }> {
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

describe("integración F10.7", () => {
  test("bruma + vela + sello + eco comparten flujo y paridad C++/JavaScript", () => {
    const cache = join(root, "examples", "900_f10_integration", ".pengu-cache");
    const cpp = run(["run", "examples/900_f10_integration/main.pengu"], root, cache);
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    expect(cpp.stdout).toContain("puerto=6000 nivel=warn origen=args");
    expect(cpp.stdout).toContain("redactado=true");
    expect(cpp.stdout).toContain("registros=1");
    expect(cpp.stdout).toContain('"secreto":"<redacted:database.password>"');
    expect(cpp.stdout).not.toContain("default-secret");

    const js = run(["run", "--target", "js", "examples/900_f10_integration/main.pengu"], root, cache);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
    expect(js.stdout).toBe(cpp.stdout);
  }, 300000);

  test("genera JavaScript limpio desde caché vacía (sin duplicar métodos de omen)", () => {
    const cache = mkdtempSync(join(tmpdir(), "pengu_f10_js_cache_"));
    const out = mkdtempSync(join(tmpdir(), "pengu_f10_js_out_"));
    try {
      const js = run(
        ["build", "--target", "js", "--out", out, "examples/900_f10_integration/main.pengu"],
        root,
        cache,
      );
      expect(js.stderr).toBe("");
      expect(js.status).toBe(0);
      const vela = join(out, "vela.mjs");
      const syntax = spawnSync(process.execPath, ["--check", vela], { encoding: "utf8" });
      expect(syntax.status).toBe(0);
      expect(syntax.stderr).toBe("");
      const executed = spawnSync(process.execPath, [join(out, "index.mjs")], {
        cwd: out,
        encoding: "utf8",
      });
      expect(executed.status).toBe(0);
      expect(executed.stderr).toBe("");
      expect(executed.stdout).toContain("puerto=6000 nivel=warn origen=args");
    } finally {
      rmSync(cache, { recursive: true, force: true });
      rmSync(out, { recursive: true, force: true });
    }
  }, 300000);

  test("bruma-yaml -> bruma::Value -> vela + eco + sello (solo C++)", () => {
    const package_root = join(root, "packages", "bruma-yaml");
    const cache = join(package_root, ".pengu-cache");
    const cpp = run(["run", "examples/vela_integration.pengu"], package_root, cache);
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    expect(cpp.stdout).toContain("yaml_puerto=6000 servidor=local origen=args");
    expect(cpp.stdout).toContain("redactado=true");
    expect(cpp.stdout).toContain("yaml_registros=1");
    expect(cpp.stdout).toContain('"password": "[redacted]"');
    expect(cpp.stdout).not.toContain("yaml-secret");

    const js = run(["check", "--target", "js", "examples/vela_integration.pengu"], package_root, cache);
    expect(js.status).toBe(1);
    expect(js.stdout + js.stderr).toContain("E0812");
  }, 300000);

  test("sello pure + sello-aes + eco cifran, autentican y redactan (solo C++)", () => {
    const package_root = join(root, "packages", "sello-aes");
    const cache = join(package_root, ".pengu-cache");
    const result = run(["run", "examples/pipeline.pengu"], package_root, cache);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("aes_abierto=true");
    expect(result.stdout).toContain("aes_tamper=authentication_failed");
    expect(result.stdout).toContain("aes_registros=1");
    expect(result.stdout).toContain('"clave":"<redacted:aes-256-gcm>"');
    expect(result.stdout).not.toContain("material-de-entrada");
  }, 300000);

  test("sello pure + sello-sign + eco firman y verifican (solo C++)", () => {
    const package_root = join(root, "packages", "sello-sign");
    const cache = join(package_root, ".pengu-cache");
    const result = run(["run", "examples/pipeline.pengu"], package_root, cache);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("sign_valida=true");
    expect(result.stdout).toContain("sign_tamper=invalid_signature");
    expect(result.stdout).toContain("sign_registros=1");
    expect(result.stdout).toContain('"semilla":"<redacted:ed25519-seed>"');
  }, 300000);

  test("AES y Ed25519 interoperan en un mismo binario de prueba", () => {
    const fixture = join(root, "tests", "fixtures", "f10_integration");
    const cache = join(fixture, ".pengu-cache");
    const result = run(["run", "crypto_bundle.pengu"], fixture, cache);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("bundle_abierto=true bundle_valida=true");
    expect(result.stdout).toContain("bundle_registros=1");
    expect(result.stdout).toContain('"clave":"<redacted:hkdf>"');
  }, 420000);

  test("sello + sello-tls + eco envían y verifican un mensaje por TLS local", async () => {
    const package_root = join(root, "packages", "sello-tls");
    const cache = join(package_root, ".pengu-cache");
    const fixtures = join(package_root, "tests", "fixtures", "tls");
    const compiler = c_compiler();
    if (compiler === undefined) return;

    const dir = mkdtempSync(join(tmpdir(), "pengu-f10-tls-"));
    let server: ChildProcess | undefined;
    try {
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
      expect(built.stderr).toBe("");
      expect(built.status).toBe(0);

      const started = await start_tls_server(binary, fixtures);
      server = started.process;
      const result = await run_async(
        ["run", "examples/signed_session.pengu", "--", String(started.port), join(fixtures, "ca.pem")],
        package_root,
        cache,
      );
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toContain("tls_version=TLSv1.");
      expect(result.stdout).toContain("tls_eco=true");
      expect(result.stdout).toContain("tls_registros=1");
      expect(result.stdout).toContain('"clave":"<redacted:session-key>"');
    } finally {
      if (server !== undefined) server.kill("SIGTERM");
      rmSync(dir, { recursive: true, force: true });
    }
  }, 420000);
});

function start_tls_server(
  binary: string,
  fixtures: string,
): Promise<{ process: ChildProcess; port: number }> {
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
      child.stdout?.off("data", on_stdout);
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
    child.stdout?.on("data", on_stdout);
    child.stderr?.on("data", (chunk: Buffer) => {
      errors += chunk.toString();
    });
    child.on("exit", on_exit);
  });
}
