#!/usr/bin/env bash
# Ejecuta los benchmarks reales de los ocho paquetes F10 en orden.
#
# Uso: scripts/bench_f10.sh [paquete...]
#
# Sin argumentos corre todos. Los benchmarks de binding necesitan su cadena
# nativa (libyaml vendorizado u OpenSSL 3 del sistema). El script no guarda
# cifras ni las compara entre máquinas: imprime lo que mide cada paquete.

set -euo pipefail

raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
paquetes=(
  bruma
  bruma-yaml
  sello
  sello-aes
  sello-sign
  sello-tls
  eco
  vela
)

if [ "$#" -gt 0 ]; then
  paquetes=("$@")
fi

if ! command -v bun > /dev/null 2>&1; then
  echo "se necesita bun para ejecutar el compilador y los benchmarks" >&2
  exit 1
fi

for paquete in "${paquetes[@]}"; do
  directorio="$raiz/packages/$paquete"
  if [ ! -f "$directorio/benchmarks/bench.pengu" ]; then
    echo "no existe $paquete/benchmarks/bench.pengu" >&2
    exit 1
  fi
  echo "== $paquete"
  (
    cd "$directorio"
    PENGU_CACHE_DIR="$directorio/.pengu-cache" bun run "$raiz/src/main.ts" run benchmarks/bench.pengu
  )
done
