# Zstandard vendorizado (solo se compila la decodificación)

- Upstream: Zstandard 1.6.0
- Fuente: https://github.com/facebook/zstd/releases/download/v1.6.0/zstd-1.6.0.tar.gz
- SHA-256 del tarball descargado: `2ba599ae2a257976278e7e71e998433a387bfd18aa7b78678229fd5d84f5e9b8`
- Licencia: BSD-3-Clause (`LICENSE`, `COPYING`).
- Contenido: `lib/`, `LICENSE`, `COPYING` y `README.md`. Se vendoriza `lib/`
  completo, pero el plan nativo compila solo `lib/common/*.c` y
  `lib/decompress/*.c` declaradas en `pengu.toml`; `lib/compress`,
  `lib/dictBuilder` y `lib/legacy` no se compilan. El soporte legacy está
  desactivado (`ZSTD_LEGACY_SUPPORT` vale 0 por defecto). No se vendorizan
  tests, CLI, contrib ni programs.
- Parche de build mínimo: `lib/common/portability_macros.h` define
  `ZSTD_DISABLE_ASM` cuando no está definido, para no exigir
  `huf_decompress_amd64.S` (el plan nativo solo compila `.c`). Se usa el
  decodificador C portable; no cambia la semántica del formato.

`pengu audit` verifica el checksum del árbol vendorizado, no del tarball. El
SHA-256 del tarball se conserva aquí como referencia de procedencia.
