# Fixtures TLS

Certificados de prueba para el cliente de `sello-tls`. **No son material de
producción.**

- `ca.pem`: CA autofirmada `CN=PenguScript Test CA`.
- `server.pem` / `server-key.pem`: certificado firmado por `ca.pem`, con
  `SAN=DNS:localhost` y `CN=localhost`.
- `wrong-ca.pem`: CA autofirmada distinta, usada para probar el rechazo de una
  cadena no confiable.

La huella SHA-256 del certificado de servidor en DER es
`7e53e3ca4238f44806a73d4cd6e38edba692336574be3c045902dbadf9b0e725`; la
integración la comprueba. Si regeneras los fixtures, actualiza ese valor en
`tests/integration.pengu` y en el README del paquete.

Para regenerarlos:

```sh
sh generate.sh
```

Los certificados tienen validez de 100 años desde su generación. El script crea
las claves de CA en un directorio temporal y no las conserva.
