# Brotli vendorizado (solo se compila la decodificación)

- Upstream: Brotli 1.2.1
- Fuente: https://github.com/google/brotli/archive/refs/tags/v1.2.1.tar.gz
- SHA-256 del tarball descargado: `98d35d11a78dc453aebb7d10c3748f3f73ff78c8267c0dc697b8631f67bf7e8f`
- Licencia: MIT (`LICENSE`).
- Contenido: `c/`, `LICENSE` y `README.md`. Se vendoriza el árbol `c/`
  completo (incluye `c/enc/`), pero el plan nativo compila solo
  `c/common/*.c` y `c/dec/*.c`, declaradas en `pengu.toml`. No se vendorizan
  tests, herramientas, python, go ni java.

`pengu audit` verifica el checksum del árbol vendorizado, no del tarball. El
SHA-256 del tarball se conserva aquí como referencia de procedencia.
