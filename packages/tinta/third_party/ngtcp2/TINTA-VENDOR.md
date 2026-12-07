# ngtcp2 vendored en `tinta`

- Upstream: ngtcp2 1.26.0 (`https://github.com/ngtcp2/ngtcp2`).
- Release: `https://github.com/ngtcp2/ngtcp2/releases/download/v1.26.0/ngtcp2-1.26.0.tar.xz`.
- Tarball SHA-256: `7804aa0fa1c39942ba322a90805824c37231f7675b08d0c3cc4332858a7b085e`.
- Licencia: MIT (`COPYING`).
- Copiado: `lib/` completo (fuentes, cabeceras internas y públicas) y
  `crypto/shared.{c,h}`, `crypto/ossl/ossl.c`, `crypto/includes/ngtcp2/`.
- No se copian tests, ejemplos, docs, CMake, autotools ni otros backends TLS.
- `crypto/tinta_crypto_ossl_build.c` es una unidad de build propia: incluye
  `ossl.c` y `shared.c` solo si OpenSSL es >= 3.5, porque el plan nativo no
  permite flags por archivo. No modifica el código upstream.
- Build: el plan `[native]` de `packages/tinta/pengu.toml` compila las fuentes
  listadas con `cc -c -fPIC`; no hay scripts de instalación ni descargas en
  build.
