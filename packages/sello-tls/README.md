# sello-tls

**Binding opcional de cliente TLS sobre [OpenSSL](https://www.openssl.org/)
(Apache-2.0) para `sello`.** No es una librería pura: el handshake, los
certificados y el cifrado son código nativo de OpenSSL y el paquete solo entra
en el plan de compilación si el proyecto lo declara.

Este corte es **solo cliente**. No hay `accept`, `PrivateKey`, servidor TLS,
certificados de cliente ni opción para desactivar la verificación. La API
pública no expone `raw<T>`, `unsafe` ni `extern`.

## Problema

Una aplicación necesita hablar con un servidor HTTPS/TLS sin implementar TLS a
mano y sin poder saltarse la validación del certificado por accidente.
`sello-tls` ofrece un stream bloqueante con verificación de cadena y de nombre
activa siempre, SNI, TLS 1.2/1.3, ALPN opcional y errores estables. La
confianza se configura con el almacén del sistema o con un archivo PEM de CAs;
no existe un flag `insecure`.

## Uso

```pengu
invoke "std/encoding"
invoke "std/io"
invoke "sello-tls"

main = ->
  config = sello_tls::config("ca.pem", "h2,http/1.1")
  conectado = sello_tls::connect(config, "servidor.example", 443)
  if conectado.is_err()
    io::eprintln("tls: #{conectado.error().to_string()}")
    return
  mut stream = conectado.value()
  io::println("tls: #{stream.version()} alpn=#{stream.alpn()}")
  peticion = encoding::bytes("GET / HTTP/1.1\r\nHost: servidor.example\r\n\r\n")
  if stream.write(peticion).is_ok()
    respuesta = stream.read(65536)
    if respuesta.is_ok() and not respuesta.eof()
      io::println(encoding::from_bytes(respuesta.value()).value_or("<binario>"))
  stream.close()
```

El ejemplo ejecutable está en [`examples/demo.pengu`](examples/demo.pengu) y
necesita un servidor TLS local:

```sh
pengu run examples/demo.pengu -- localhost 4433 ca.pem
```

Este paquete es `kind = "cpp"`: no tiene paridad JavaScript. Un proyecto
`--target js` no puede invocarlo (E0812); la divergencia está registrada en
[`docs/javascript.md`](../../docs/javascript.md).

## API

La referencia generada con `pengu doc` está en [`docs/api.md`](docs/api.md).
El contrato de F10.0 está en
[`docs/libraries.md`](../../docs/libraries.md#962-sello--criptografía).

- `TlsConfig`: `ca_file()`, `alpn()`, `with_ca_file(ruta)`, `with_alpn(lista)`.
- `config(ca_file = "", alpn = "") -> TlsConfig`: `ca_file` vacío usa el almacén
  del sistema; `alpn` es una lista separada por comas en orden de preferencia.
- `connect(config, host, port) -> ConnectResult`: resuelve, conecta, envía SNI
  cuando `host` es un nombre DNS y hace el handshake.
- `TlsStream`: `read(max_bytes)`, `write(bytes)`, `close()`,
  `peer_certificate()`, `alpn()`, `version()`, `is_open()`.
- `Certificate`: `pem()`, `fingerprint_sha256()`, `is_empty()`.
- `ConnectResult`, `TlsReadResult`, `TlsWriteResult`, `TlsCloseResult` y
  `CertificateResult`: resultados concretos con `is_ok`, `is_err`, `value()` y
  `error()`; `TlsReadResult::eof()` distingue un cierre ordenado.
- `backend_major()` y `backend_version()`: versión de OpenSSL con la que se
  compiló el shim y versión enlazada en tiempo de ejecución.
- `TlsErrorKind`: `invalid_host`, `invalid_port`, `invalid_ca_file`,
  `invalid_alpn`, `invalid_argument`, `connect_failed`, `handshake_failed`,
  `certificate_verification`, `hostname_mismatch`, `closed`, `io_failure`,
  `input_too_large` y `backend_failure`.

`TlsStream::close` es `mut` porque marca la instancia como cerrada. No hay
excepciones del lenguaje ni destructores implícitos: si no se llama a `close`,
el contexto y el socket viven hasta que termina el proceso.

### Diferencias con el contrato F10.0

El contrato menciona `accept`, `PrivateKey` y `set_alpn`. Este corte entrega
solo el cliente: no hay servidor ni claves privadas. ALPN se configura antes del
handshake con `TlsConfig::with_alpn`; después solo se consulta el protocolo
seleccionado con `TlsStream::alpn`, porque OpenSSL no permite negociarlo una vez
completado el handshake. `peer_certificate` devuelve el certificado ya
verificado; no se expone una cadena de CAs ni una API de validación propia.

## Seguridad

- **Verificación obligatoria.** El shim usa `SSL_VERIFY_PEER`, valida la cadena
  contra el almacén del sistema o el `ca_file`, y verifica el nombre DNS o la IP
  contra el certificado. No existe una opción para desactivarlo.
- **SNI y nombre separados del socket.** El host se usa para SNI y para la
  verificación; una IP literal no envía SNI y se compara contra los SAN de IP.
- **TLS 1.2 y TLS 1.3.** El contexto fija el mínimo en TLS 1.2 y el máximo en
  TLS 1.3. Un servidor que solo hable TLS 1.1 o anterior no conecta.
- **Sin `insecure`, sin callback de verificación y sin pinning.** Tampoco hay
  comprobación de revocación OCSP/CRL, certificados de cliente ni 0-RTT
  explícito. Si el protocolo necesita revocación o pinning, debe añadirse en
  una fase posterior con una API explícita.
- **Errores sin secretos.** Los mensajes no incluyen el certificado, el nombre
  resuelto ni detalles internos de OpenSSL. Los códigos son estables.
- **Bloqueante.** `connect`, `read`, `write` y `close` pueden bloquear. No hay
  timeouts ni cancelación asíncrona en este corte.
- **OpenSSL es código nativo.** La garantía alcanza a la capa PenguScript y a la
  frontera documentada; no se promete que OpenSSL, la CPU o el sistema operativo
  estén libres de canales laterales o de errores.

## Límites

- Máximo 16 MiB por llamada a `read` o `write`; para más datos, itera.
- `read(max_bytes)` devuelve hasta `max_bytes`; no rellena el buffer. Un cierre
  ordenado devuelve `is_ok` con `eof` verdadero y ningún dato.
- `write` escribe todos los bytes o devuelve error. La entrada es binaria: la
  longitud es explícita y no se interpreta como UTF-8.
- Host de hasta 255 bytes, ruta de CA de hasta 4096 y texto ALPN de hasta 4096.
- Puerto entre 1 y 65535. `ca_file` vacío significa almacén del sistema.
- No hay `accept`, servidor, certificado de cliente, sesión reanudable,
  renegociación explícita ni control de tickets.
- Plataforma probada: Linux x86-64 con GCC/Clang (LP64) y OpenSSL 4.0.3 del
  sistema. El shim exige la API de OpenSSL 3.0 o posterior; no se ha validado
  MSVC, Windows, macOS ni otras arquitecturas.

## Frontera nativa

- El shim asigna y libera `SSL_CTX`, `SSL`, sockets y certificados. PenguScript
  recibe un `int64_t` opaco que se valida en una tabla con generación y
  referencias; un identificador inventado no se desreferencia y devuelve
  `closed`.
- La salida de `read`, el certificado PEM y la huella cruzan como texto
  hexadecimal o PEM en buffers del llamador. La entrada de `write` cruza como
  `string` binario con longitud explícita. No se expone ningún puntero.
- El shim ignora `SIGPIPE` una sola vez para que un par que cierra no termine el
  proceso. Es un efecto global del proceso, documentado aquí.
- Cada stream tiene un mutex propio; el shim serializa sus operaciones. No se
  promete una semántica útil si se comparte un `TlsStream` entre hilos: usa un
  stream por hilo o sincroniza tú mismo.
- OpenSSL es thread-safe para contextos independientes. El binding no comparte
  contextos entre conexiones y no guarda estado de sesión.

## Metadata del upstream

- Upstream de referencia: `openssl`, versión `3.0.0` (mínimo de la API libssl).
- Fuente: `https://www.openssl.org/source/openssl-3.0.0.tar.gz`.
- Checksum declarativo:
  `sha256:59eedfcb46c25214c9bd37ed6078297b4df01d012267fe9e9eee31f61bc70536`.
- **No hay árbol vendorizado.** El paquete enlaza la biblioteca del sistema
  (`links = ["ssl", "crypto", "pthread"]`) y necesita cabeceras de desarrollo
  de OpenSSL 3 o posterior. `pengu audit` reporta el checksum como declarativo
  y no descarga la fuente; la versión realmente cargada se consulta con
  `backend_version()`.
- `bindings/sello_tls/sello_tls.d.pengu` se genera con `pengu bindgen` desde
  `native/include/sello_tls.h` y el realm nativo interno `sello_tls_native`:

  ```sh
  pengu bindgen native/include/sello_tls.h \
    --out bindings/sello_tls/sello_tls.d.pengu \
    --realm sello_tls_native --check
  ```

Para actualizar el binding: instala la versión de OpenSSL del sistema, ajusta
`[binding]` si cambia la referencia mínima, regenera el `.d.pengu`, actualiza
`[binding.generated]`, ejecuta `pengu install` y termina con `pengu audit` y
`pengu bindgen --check`.

## Tests y benchmarks

```sh
cd packages/sello-tls
pengu test .
pengu audit
pengu bindgen native/include/sello_tls.h \
  --out bindings/sello_tls/sello_tls.d.pengu \
  --realm sello_tls_native --check
pengu run benchmarks/bench.pengu
```

La suite `pengu test .` no abre red: cubre configuración, validación de host,
puerto, CA y ALPN, identificadores opacos y errores de streams cerrados.

La integración real la ejecuta `bun test tests/packages/sello_tls.test.ts`;
`examples/signed_session.pengu` combina `sello` y `eco` sobre el servidor local
con `pengu run examples/signed_session.pengu -- <puerto> <ca.pem>`.
Compila `tests/native/tls_echo_server.c` y usa los fixtures de
`tests/fixtures/tls/`:

- CA de prueba `ca.pem` y certificado `server.pem` con SAN `DNS:localhost`;
- `wrong-ca.pem` para el fallo de cadena;
- handshake correcto con SNI, ALPN `h2`, TLS 1.2/1.3, certificado y huella;
- ida y vuelta de un mensaje y de 1 MiB en bloques de 64 KiB;
- cierre idempotente y lectura posterior como `closed`;
- CA equivocada, nombre `127.0.0.1` que no está en el SAN y servidor en claro;
- ALPN sin protocolo común;
- `pengu audit`, `pengu bindgen --check`, E0812 en `--target js`, ABI de los
  cuatro structs de estado y compilación del shim con
  `-Wall -Wextra -Werror`.

Los fixtures son material de prueba, no de producción. Para regenerarlos,
crea una CA y un certificado para `DNS:localhost` con validez larga; el README
del fixture explica el procedimiento.

El benchmark mide el camino de validación sin abrir sockets. El coste real de
TLS lo domina OpenSSL; para medirlo, usa el servidor local de las pruebas.

## Licencia

Apache-2.0. OpenSSL conserva su licencia Apache-2.0 en [`LICENSE`](LICENSE); la
atribución está en [`NOTICE`](NOTICE).
