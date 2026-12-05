# Fixtures TLS caducadas

Certificados de prueba para comprobar que el cliente TLS de `tinta` rechaza un
certificado fuera de su periodo de validez. **No son material de producción.**

- `ca.pem`: CA autofirmada `CN=PenguScript Expired Test CA`.
- `server.pem` / `server-key.pem`: certificado firmado por `ca.pem`, con
  `SAN=DNS:localhost`, válido del 2020-01-01 al 2021-01-01.

El resto de pruebas TLS reutiliza la PKI vigente de
`packages/sello-tls/tests/fixtures/tls/`. Para regenerar estas fixtures:

```sh
sh generate.sh
```
