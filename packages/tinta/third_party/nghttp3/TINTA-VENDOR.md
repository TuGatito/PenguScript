# nghttp3 vendored en `tinta`

- Upstream: nghttp3 1.19.0 (`https://github.com/ngtcp2/nghttp3`).
- Release: `https://github.com/ngtcp2/nghttp3/releases/download/v1.19.0/nghttp3-1.19.0.tar.xz`.
- Tarball SHA-256: `228e17f5cc3d4de7bfced9912bd09de30e7f45741cc47503cf88d3fa9209e155`.
- Licencia: MIT (`COPYING`).
- Copiado: `lib/` completo (fuentes, cabeceras internas, públicas y `sfparse/`).
- No se copian tests, ejemplos, docs, CMake ni autotools.
- Parche de build mínimo y documentado: `lib/nghttp3_conv.h` incluye
  `<arpa/inet.h>`/`<netinet/in.h>` en Unix/macOS y `<winsock2.h>` en Windows
  porque el plan nativo no define `HAVE_ARPA_INET_H` ni flags equivalentes.
  No cambia comportamiento ni cubre plataformas que el paquete no soporte.
