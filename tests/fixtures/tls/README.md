# Fixtures TLS del servidor de `tinta`

Certificados de prueba para F11.B.4b. **No son material de producción.**

- `ca.pem`: CA autofirmada `CN=PenguScript Test CA`.
- `server.pem` / `server-key.pem`: certificado firmado por `ca.pem`, con
  `SAN=DNS:localhost,IP:127.0.0.1` y `CN=localhost`.
- `client.pem` / `client-key.pem`: certificado de cliente firmado por `ca.pem`,
  con `extendedKeyUsage=clientAuth`, usado para probar mTLS.
- `wrong-ca.pem`: CA autofirmada distinta, usada para probar el rechazo de una
  cadena no confiable.

Los certificados tienen validez de 100 años desde su generación. El script
`generate.sh` crea las claves de CA en un directorio temporal y no las
conserva.
