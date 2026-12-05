#!/usr/bin/env bash
# Ejecuta los benchmarks reales de los tres paquetes puros de F11.A.
#
# Uso: scripts/bench_f11.sh [paquete...]
#
# Sin argumentos corre tinta, umbral y faro en orden. No guarda cifras ni las
# compara entre máquinas: imprime la medición real de cada paquete. Ninguno de
# estos benchmarks usa red, sockets ni código nativo.

set -euo pipefail

raiz="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
paquetes=(
  tinta
  umbral
  faro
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
