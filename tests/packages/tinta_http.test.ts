// F11.B.2h: parser HTTP/1.1 nativo con llhttp 9.5.0.
//
// La prueba compila el shim `tinta_http.c` contra la copia vendorizada de
// llhttp y ejecuta un programa C que comprueba el backend, los flags de
// framing y los errores estables. Además compila los ejemplos nativos y exige
// que el binario final enlace `llhttp_execute` y el shim, sin depender de
// texto de log.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { c_compiler } from "../bindgen/native.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const package_root = join(root, "packages", "tinta");
const cli = join(root, "src", "main.ts");
const cache = join(package_root, ".pengu-cache");

const probe_source = String.raw`
#include <stdio.h>
#include <string.h>
#include "llhttp.h"
#include "tinta_http.h"

static int failures = 0;

static void check(int condition, const char *label) {
  if (!condition) {
    fprintf(stderr, "fallo: %s\n", label);
    failures += 1;
  }
}

int main(void) {
  char out[8192];
  tinta_http_backend_info backend = tinta_http_backend();
  check(backend.major == LLHTTP_VERSION_MAJOR, "backend major");
  check(backend.minor == LLHTTP_VERSION_MINOR, "backend minor");
  check(backend.patch == LLHTTP_VERSION_PATCH, "backend patch");
  check(backend.vendored == 1, "backend vendored");
  check(backend.major == 9 && backend.minor == 5 && backend.patch == 0, "llhttp 9.5.0");

  const char *request = "GET /x?y=1 HTTP/1.1\r\nHost: a\r\nX-A: uno\r\nX-A: dos\r\n\r\n";
  tinta_http_result req = tinta_http_parse_request_head(request, strlen(request), 65536, out, sizeof(out));
  check(req.ok == 1, "request ok");
  check(req.kind == TINTA_HTTP_OK, "request kind");
  check(req.message_type == 1, "request type");
  check(req.method == HTTP_GET, "request method");
  check(req.version_major == 1 && req.version_minor == 1, "request version");
  check(req.header_count == 3, "request header count");
  check(req.has_content_length == 0, "request no content-length");
  check(strncmp(out, "474554\n2f783f793d31\n", 20) == 0, "request method/target hex");

  const char *response =
      "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Length: 4\r\n"
      "X-Dup: uno\r\nX-Dup: dos\r\n\r\n";
  tinta_http_result res = tinta_http_parse_response_head(response, strlen(response), 65536, 0, 0, 200, 599, out, sizeof(out));
  check(res.ok == 1, "response ok");
  check(res.status == 200, "response status");
  check(res.chunked == 1, "response chunked");
  check(res.transfer_encoding == 1, "response transfer-encoding");
  check(res.has_content_length == 1, "response content-length flag");
  check(res.content_length == 4, "response content-length value");
  check(res.header_count == 4, "response header count");

  const char *head = "HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\n";
  tinta_http_result head_res = tinta_http_parse_response_head(head, strlen(head), 65536, 0, 1, 200, 599, out, sizeof(out));
  check(head_res.ok == 1, "HEAD response ok");

  const char *connect_10 = "HTTP/1.0 200 Connection established\r\n\r\n";
  tinta_http_result connect_res = tinta_http_parse_response_head(connect_10, strlen(connect_10), 65536, 1, 0, 100, 599, out, sizeof(out));
  check(connect_res.ok == 1, "CONNECT HTTP/1.0 ok");
  check(connect_res.status == 200, "CONNECT status 200");

  const char *connect_407 = "HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Agent: test\r\n\r\n";
  tinta_http_result connect_reject = tinta_http_parse_response_head(connect_407, strlen(connect_407), 65536, 1, 0, 100, 599, out, sizeof(out));
  check(connect_reject.ok == 1, "CONNECT 407 parsed");
  check(connect_reject.status == 407, "CONNECT 407 status");

  const char *http10 = "HTTP/1.0 200 OK\r\nContent-Length: 0\r\n\r\n";
  tinta_http_result http10_res = tinta_http_parse_response_head(http10, strlen(http10), 65536, 0, 0, 200, 599, out, sizeof(out));
  check(http10_res.ok == 0, "normal response rejects HTTP/1.0");
  check(http10_res.kind == TINTA_HTTP_UNSUPPORTED_VERSION, "HTTP/1.0 kind");

  const char *duplicate = "HTTP/1.1 200 OK\r\nContent-Length: 1\r\nContent-Length: 1\r\n\r\n";
  tinta_http_result duplicate_res = tinta_http_parse_response_head(duplicate, strlen(duplicate), 65536, 0, 0, 200, 599, out, sizeof(out));
  check(duplicate_res.ok == 0, "duplicate content-length rejected by llhttp");
  check(duplicate_res.kind == TINTA_HTTP_DUPLICATE_CONTENT_LENGTH, "duplicate content-length signal");

  const char *bad = "NO VALID\r\n\r\n";
  tinta_http_result bad_req = tinta_http_parse_request_head(bad, strlen(bad), 65536, out, sizeof(out));
  check(bad_req.ok == 0, "malformed request rejected");
  check(bad_req.kind == TINTA_HTTP_INVALID_REQUEST, "malformed request kind");

  const char *unknown = "FOO /x HTTP/1.1\r\nHost: a\r\n\r\n";
  tinta_http_result unknown_req = tinta_http_parse_request_head(unknown, strlen(unknown), 65536, out, sizeof(out));
  check(unknown_req.ok == 0, "unknown method rejected");
  check(unknown_req.kind == TINTA_HTTP_UNSUPPORTED_METHOD, "unknown method kind");

  tinta_http_result oversized = tinta_http_parse_request_head(request, strlen(request), 16, out, sizeof(out));
  check(oversized.ok == 0, "header limit");
  check(oversized.kind == TINTA_HTTP_HEADER_TOO_LARGE, "header limit kind");

  tinta_http_result small = tinta_http_parse_request_head(request, strlen(request), 65536, out, 8);
  check(small.ok == 0, "small output buffer");
  check(small.kind == TINTA_HTTP_BUFFER_TOO_SMALL, "small output kind");
  check(small.needed > 8, "small output needed");

  if (failures != 0) {
    fprintf(stderr, "%d comprobaciones fallaron\n", failures);
    return 1;
  }
  printf("llhttp=%d.%d.%d ok\n", backend.major, backend.minor, backend.patch);
  return 0;
}
`;

function run(args: readonly string[], cwd: string): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PENGU_CACHE_DIR: cache },
    timeout: 240000,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

describe("tinta llhttp F11.B.2h", () => {
  test("el shim parsea con llhttp 9.5.0 y conserva los errores estables", () => {
    const compiler = c_compiler();
    if (compiler === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "tinta-http-"));
    try {
      const probe = join(dir, "probe.c");
      const binary = join(dir, "probe");
      writeFileSync(probe, probe_source);
      const sources = [
        probe,
        join(package_root, "native", "src", "tinta_http.c"),
        join(package_root, "third_party", "llhttp", "src", "llhttp.c"),
        join(package_root, "third_party", "llhttp", "src", "api.c"),
        join(package_root, "third_party", "llhttp", "src", "http.c"),
      ];
      const build = spawnSync(
        compiler,
        [
          "-std=c11",
          "-Wall",
          "-Wextra",
          "-Wno-unused-parameter",
          "-Werror",
          "-I",
          join(package_root, "native", "include"),
          "-I",
          join(package_root, "third_party", "llhttp", "include"),
          "-o",
          binary,
          ...sources,
        ],
        { encoding: "utf8" },
      );
      expect(build.status).toBe(0);
      const executed = spawnSync(binary, [], { encoding: "utf8" });
      expect(executed.stderr).toBe("");
      expect(executed.status).toBe(0);
      expect(executed.stdout).toContain("llhttp=9.5.0");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120000);

  test("los binarios nativos enlazan llhttp y el shim, no solo el parser histórico", () => {
    const compiler = c_compiler();
    if (compiler === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), "tinta-link-"));
    try {
      const client = join(dir, "client");
      const server = join(dir, "server");
      const built_client = run(["build", "examples/client.pengu", "--out", client], package_root);
      expect(built_client.status).toBe(0);
      const built_server = run(["build", "examples/server.pengu", "--out", server], package_root);
      expect(built_server.status).toBe(0);
      const nm_client = spawnSync("nm", [client], { encoding: "utf8" });
      expect(nm_client.status).toBe(0);
      expect(nm_client.stdout).toContain("llhttp_execute");
      expect(nm_client.stdout).toContain("tinta_http_parse_response_head");
      const nm_server = spawnSync("nm", [server], { encoding: "utf8" });
      expect(nm_server.status).toBe(0);
      expect(nm_server.stdout).toContain("llhttp_execute");
      expect(nm_server.stdout).toContain("tinta_http_parse_request_head");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240000);

  test("el manifiesto fija llhttp 9.5.0 vendorizado y su .d.pengu", () => {
    const manifest = readFileSync(join(package_root, "pengu.toml"), "utf8");
    expect(manifest).toContain("[binding.upstreams.llhttp]");
    expect(manifest).toContain('version = "9.5.0"');
    expect(manifest).toContain('license = "MIT"');
    expect(manifest).toContain('vendored = "third_party/llhttp"');
    expect(manifest).toContain("native/src/tinta_http.c");
    expect(manifest).toContain("third_party/llhttp/src/llhttp.c");
    expect(manifest).toContain("bindings/tinta/tinta_http.d.pengu");
    const license = readFileSync(join(package_root, "third_party", "llhttp", "LICENSE"), "utf8");
    expect(license).toContain("MIT License");
  });
});
