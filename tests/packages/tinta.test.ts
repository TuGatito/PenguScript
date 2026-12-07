// F11.A.1 / F11.B.1.2a / F11.B.2c / F11.B.2d: `tinta` compila, ejecuta su
// suite en C++ y JavaScript, mantiene la paridad del ejemplo, pasa la auditoría
// y declara una capa nativa mínima sin inventar upstreams.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "tinta");
const cli = join(root, "src", "main.ts");

function run(args: readonly string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: join(package_root, ".pengu-cache") },
    timeout: 180000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

describe("tinta (F11.A.1 / F11.B.1.2a)", () => {
  test("ejecuta la suite PenguScript del paquete en C++ y JavaScript", () => {
    const cpp = run(["test", "."], package_root);
    expect(cpp.stderr).toBe("");
    expect(cpp.stdout).toContain("12 pass / 0 fail");
    expect(cpp.status).toBe(0);

    const js = run(["run", "--target", "js", "tests/tinta.test.pengu"], package_root);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);

    const js_cookies = run(["run", "--target", "js", "tests/cookies.test.pengu"], package_root);
    expect(js_cookies.stderr).toBe("");
    expect(js_cookies.status).toBe(0);
  }, 300000);

  test("ejemplo con paridad C++ y JavaScript", () => {
    const cpp = run(["run", "examples/demo.pengu"], package_root);
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    expect(cpp.stdout).toContain("url=https://example.com:8443/api/items?page=2#top");
    expect(cpp.stdout).toContain("join=https://example.com:8443/salud?full=1");
    expect(cpp.stdout).toContain("headers=true true true abc,def");
    expect(cpp.stdout).toContain("response=201 Created 11");

    const js = run(["run", "--target", "js", "examples/demo.pengu"], package_root);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
    expect(js.stdout).toBe(cpp.stdout);
  }, 240000);

  test("ejemplo de cookies con paridad C++ y JavaScript", () => {
    const cpp = run(["run", "examples/cookies.pengu"], package_root);
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    expect(cpp.stdout).toContain("guardadas=2");
    expect(cpp.stdout).toContain("cookie=theme=dark; session=abc");

    const js = run(["run", "--target", "js", "examples/cookies.pengu"], package_root);
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
    expect(js.stdout).toBe(cpp.stdout);
  }, 240000);

  test("es un paquete híbrido con shims nativos, OpenSSL fijado y auditoría limpia", () => {
    const manifest = readFileSync(join(package_root, "pengu.toml"), "utf8");
    expect(manifest).toContain('kind = "hybrid"');
    expect(manifest).toContain("[targets.cpp]");
    expect(manifest).toContain("[targets.js]");
    expect(manifest).toContain("[native]");
    expect(manifest).toContain("native/src/tinta_tcp.c");
    expect(manifest).toContain("native/src/tinta_tls.c");
    expect(manifest).toContain("native/src/tinta_zlib.c");
    expect(manifest).toContain("third_party/brotli/c/dec/decode.c");
    expect(manifest).toContain("third_party/zstd/lib/decompress/zstd_decompress.c");
    expect(manifest).toContain("[binding.upstreams.openssl]");
    expect(manifest).toContain("[binding.upstreams.zlib]");
    expect(manifest).toContain("[binding.upstreams.brotli]");
    expect(manifest).toContain("[binding.upstreams.zstd]");
    expect(manifest).toContain('license = "Apache-2.0"');
    expect(manifest).toContain('license = "Zlib"');
    expect(manifest).toContain('license = "BSD-3-Clause"');

    const sources = ["base", "types", "headers", "url_support", "url", "body", "message", "redirect", "cookies", "cookie_types", "cookie_support", "tinta"];
    for (const name of sources) {
      const source = readFileSync(join(package_root, "src", `${name}.pengu`), "utf8");
      for (const line of source.split("\n")) {
        if (line.trimStart().startsWith("--")) continue;
        expect(line).not.toContain("raw<");
        expect(line).not.toContain("extern ");
        expect(line).not.toContain("unsafe");
        for (const forbidden of ["socket", "connect(", "listen(", "accept(", "TlsStream"]) {
          expect(line).not.toContain(forbidden);
        }
      }
    }

    for (const artifact of ["LICENSE", "README.md", "pengu.lock", "docs/api.md", "benchmarks/bench.pengu"]) {
      expect(existsSync(join(package_root, artifact))).toBe(true);
    }
    expect(existsSync(join(package_root, "examples", "demo.pengu"))).toBe(true);
    expect(existsSync(join(package_root, "examples", "client.pengu"))).toBe(true);
    expect(readFileSync(join(package_root, "docs", "api.md"), "utf8")).toContain("Generado por pengu doc");

    const audit = run(["audit"], package_root);
    expect(audit.stderr).toBe("");
    expect(audit.status).toBe(0);
    expect(audit.stdout).toContain("lock íntegro");
  }, 120000);
});
