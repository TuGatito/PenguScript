#!/usr/bin/env bash
# Benchmark agregado de la superficie cerrada de `tinta` en F11.B.
#
# Uso: scripts/bench_f11b.sh
#
# Compila fixtures locales, los arranca en 127.0.0.1/localhost y ejecuta los
# benchmarks reales de HTTP/1.1, TLS, HTTP/2, HTTP/3, WebSocket, SSE,
# multipart, compresión, streaming de petición/respuesta y hooks. No guarda ni
# compara cifras entre máquinas: imprime la medición de esta máquina. HTTP/3
# necesita OpenSSL >= 3.5 (API QUIC TLS); si no está disponible, el cliente
# imprime `http3_unsupported` y el script lo declara sin fingir interop.
#
# Los benchmarks de servidor que requieren un cliente externo concreto
# (`server_h2_bench.pengu`, `server_h3_bench.pengu`, `server_tls_bench.pengu`,
# `server_compression_bench.pengu`, `proxy_connect_bench.pengu`) siguen siendo
# entradas manuales documentadas; este runner incluye el ciclo de servidor
# HTTP/1.1 con `server_loop_bench.pengu`.

set -euo pipefail

raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
paquete="$raiz/packages/tinta"
cache="$paquete/.pengu-cache"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/pengu-f11b-bench.XXXXXX")"

server_pid=""
server_port=0
server_log=""
server_seq=0

cleanup() {
  if [ -n "$server_pid" ] && kill -0 "$server_pid" 2>/dev/null; then
    kill -TERM "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT INT TERM

if ! command -v bun > /dev/null 2>&1; then
  echo "se necesita bun para ejecutar el compilador y los benchmarks" >&2
  exit 1
fi

pengu() {
  ( cd "$paquete" && PENGU_CACHE_DIR="$cache" bun run "$raiz/src/main.ts" "$@" )
}

build_fixture() {
  local source="$1"
  local name="$2"
  pengu build "$source" --out "$tmp/$name" > /dev/null
  printf '%s\n' "$tmp/$name"
}

bench() {
  local label="$1"
  shift
  echo "== $label"
  pengu run "$@"
}

start_server() {
  local bin="$1"
  shift
  server_seq=$((server_seq + 1))
  server_log="$tmp/server-$server_seq.log"
  "$bin" "$@" > "$server_log" 2>&1 &
  server_pid=$!
  local intentos=0
  while [ "$intentos" -lt 600 ]; do
    if grep -q 'puerto=[0-9]' "$server_log" 2>/dev/null; then
      server_port="$(sed -n 's/.*puerto=\([0-9][0-9]*\).*/\1/p' "$server_log" | head -1)"
      return 0
    fi
    if grep -q 'bind_error=' "$server_log" 2>/dev/null; then
      server_port=0
      return 0
    fi
    if ! kill -0 "$server_pid" 2>/dev/null; then
      server_port=0
      return 0
    fi
    sleep 0.1
    intentos=$((intentos + 1))
  done
  server_port=0
}

stop_server() {
  if [ -n "$server_pid" ] && kill -0 "$server_pid" 2>/dev/null; then
    kill -TERM "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
  fi
  server_pid=""
  server_port=0
}

require_port() {
  if [ "$server_port" -le 0 ]; then
    echo "el servidor no publicó un puerto; se conserva la salida:" >&2
    cat "$server_log" >&2
    exit 1
  fi
}

echo "== F11.B: núcleo portable, multipart, SSE y hooks"
bench "núcleo portable" benchmarks/bench.pengu
bench "multipart" benchmarks/multipart_bench.pengu
bench "SSE parser/formatter" benchmarks/sse_bench.pengu
bench "hooks" benchmarks/hooks_bench.pengu -- 200000

h1_bin="$(build_fixture tests/fixtures/serve_hooks.pengu h1_server)"
start_server "$h1_bin" h1 0 65536 none
require_port
h1_base="http://127.0.0.1:$server_port"
bench "HTTP/1.1 cliente por conexión" benchmarks/client_bench.pengu -- "$h1_base" 50
bench "HTTP/1.1 pool de sesión" benchmarks/pool_bench.pengu -- "$h1_base" 50
bench "HTTP/1.1 streaming de respuesta" benchmarks/stream_bench.pengu -- "$h1_base" 50
bench "HTTP/1.1 streaming de petición" benchmarks/client_request_stream_bench.pengu -- "$h1_base" 20
echo "== HTTP/1.1 servidor (acceptor/workers/routing)"
server_loop_bin="$(build_fixture benchmarks/server_loop_bench.pengu server_loop)"
start_server "$server_loop_bin" 0 50 4
require_port
server_base="http://127.0.0.1:$server_port"
pengu run benchmarks/client_bench.pengu -- "$server_base" 50
wait "$server_pid" 2>/dev/null || true
cat "$server_log"
server_pid=""
stop_server

compression_bin="$(build_fixture tests/fixtures/serve_compression.pengu compression_server)"
start_server "$compression_bin" on 1024 16777216 0
require_port
bench "HTTP/1.1 compresión negociada (servidor elige br)" benchmarks/client_compression_bench.pengu -- "http://127.0.0.1:$server_port" /text 20
stop_server

h2_bin="$(build_fixture tests/fixtures/serve_h2.pengu h2_server)"
start_server "$h2_bin" h2c - - - 0 16777216 65536
require_port
h2_base="http://127.0.0.1:$server_port"
bench "HTTP/2 h2c secuencial" benchmarks/http2_bench.pengu -- "$h2_base" "" 50
bench "HTTP/2 h2c multiplexado" benchmarks/http2_multiplex_bench.pengu -- "$h2_base" "" 12 8
stop_server

h3_bin="$(build_fixture tests/fixtures/serve_h3_router.pengu h3_server)"
start_server "$h3_bin" "$raiz/tests/fixtures/tls/server.pem" "$raiz/tests/fixtures/tls/server-key.pem" 0
if [ "$server_port" -le 0 ]; then
  echo "== HTTP/3: http3_unsupported en este toolchain (OpenSSL < 3.5); no se finge interop"
else
  bench "HTTP/3 real" benchmarks/client_h3_bench.pengu -- "https://localhost:$server_port" "$raiz/tests/fixtures/tls/ca.pem" 20 /
fi
stop_server

ws_bin="$(build_fixture examples/server_websocket.pengu websocket_server)"
start_server "$ws_bin" 0 100 - -
require_port
bench "WebSocket eco" benchmarks/websocket_bench.pengu -- "ws://127.0.0.1:$server_port/ws" 20
stop_server

echo "== F11.B: benchmarks completados; no se publican cifras universales"
echo "Los benchmarks de servidor h2/h3/TLS/compresión y de proxy CONNECT quedan como entradas manuales documentadas en scripts/README.md."
