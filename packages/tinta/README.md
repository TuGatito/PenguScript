# tinta

HTTP en **PenguScript**. `tinta` es una sola librería con dos capas explícitas:

- **Núcleo portable** (`kind = "hybrid"`, entrada `src/tinta.pengu`): `Method`,
  `Url`, `Headers`, `Body`, `Request`, `Response` y errores. Compila en C++ y
  JavaScript, no importa `extern`, `link`, `meld` ni `std/js/*`.
- **Cliente HTTP/1.1 nativo** (`src/cpp.pengu`): cliente bloqueante sobre shims
  TCP y TLS POSIX. Solo C++.

Este corte es **F11.B.1.2b**. Implementa HTTP/1.1 en claro y TLS cliente, sin
servidor, HTTP/2, HTTP/3, redirects automáticos, cookies, proxy, pooling ni
chunked. La API de servidor y el cliente JavaScript llegan en cortes
posteriores.

## Problema

Una aplicación necesita construir y validar URLs, cabeceras y mensajes HTTP y,
cuando corre en C++, hacer peticiones reales con timeouts, límites explícitos y
verificación TLS. `tinta` mantiene el núcleo de F11.A y añade un cliente mínimo,
verificable y sin magia: una conexión por petición, `Connection: close` y
errores estables. No hay ninguna opción para desactivar la verificación del
certificado ni del nombre.

## Uso del núcleo

```pengu
invoke "std/vector"
invoke "tinta"

main = ->
  url = tinta::url_parse("https://example.com:8443/api?page=2").value()
  mut headers = tinta::headers_new()
  headers.set("Accept", "application/json")

  request = tinta::request_new(tinta::Method::Get, url)
  request = tinta::request_with_header(request, "Accept", "application/json").value()
  request = request.with_body(tinta::json_body("{\"ok\":true}"))

  response = tinta::response_new(200).value()
  response = response.with_body(tinta::text_body("hola"))
```

## Uso del cliente nativo

```pengu
invoke "std/io"
invoke "tinta/cpp"

main = ->
  cliente = tinta::client().with_base_url("https://localhost:8443").with_timeout(5000).with_tls(tinta::tls_options("ruta/a/ca.pem", "http/1.1"))

  respuesta = cliente.get("/get")
  if respuesta.is_err()
    io::println("error=#{respuesta.error().kind().name()}")
  else
    ok = respuesta.value()
    io::println("status=#{ok.status()}")
    io::println("body=#{ok.text().value_or("")}")

  eco = cliente.post("/echo", tinta::text_body("hola"))
  if eco.is_ok()
    io::println("echo=#{eco.value().text().value_or("")}")
```

Sin `with_tls`, una URL `https://` usa el almacén de confianza del sistema y
anuncia `http/1.1` por ALPN. `tls_options(ca_file, alpn)` permite una CA PEM y
una lista ALPN explícita; `tls_system_roots()` devuelve la configuración por
defecto. Una lista ALPN vacía desactiva ALPN. Si el servidor negocia algo
distinto de `http/1.1`, la petición falla con `alpn_mismatch` en lugar de enviar
HTTP/1.1 por un canal que no lo es.

En el monorepo, el ejemplo equivalente usa
`invoke "../src/cpp"` desde `packages/tinta/examples/client.pengu`:

```sh
pengu run examples/client.pengu -- http://127.0.0.1:8080
pengu run examples/client.pengu -- https://localhost:8443 ruta/a/ca.pem
pengu run benchmarks/client_bench.pengu -- http://127.0.0.1:8080 100
pengu run benchmarks/tls_bench.pengu -- https://localhost:8443 ruta/a/ca.pem 25
```

El ejemplo completo sin red está en
[`examples/demo.pengu`](examples/demo.pengu). Se ejecuta con:

```sh
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
```

La salida del núcleo es determinista y coincide en C++ y JavaScript.

## API

La referencia generada con `pengu doc` está en [`docs/api.md`](docs/api.md).
El contrato de F11.A sigue en
[`docs/libraries.md`](../../docs/libraries.md#103-tinta--núcleo-http-puro) y el
de F11.B en
[`docs/libraries.md`](../../docs/libraries.md#1011-fase-11b--contrato-de-tinta-completa).

### Núcleo

- `Method`: `Get`, `Post`, `Put`, `Patch`, `Delete`, `Head`, `Options`, con
  `name()`, `is_safe()`, `is_idempotent()` y `method_from_text(texto)`.
- `Url`: `scheme()`, `host_name()`, `port()`, `explicit_port()`, `path()`,
  `query()`, `fragment()` y `to_string()`. Se construye con `url_parse(texto)`
  y se resuelve con `url_join(base, referencia)`.
- `Headers`: `get`, `get_all`, `set`, `add`, `remove`, `has`, `keys`, `len` y
  `entries`. Se construye con `headers_new()`; `set`/`add` devuelven
  `HeaderResult`.
- `Body`: `Empty`, `Text`, `Bytes` y `Json`. Los accesos son funciones libres
  `body_type_name`, `body_is_blank`, `body_is_empty`, `body_len`,
  `body_as_text`, `body_as_bytes`, `body_bytes_text` y `body_content_type`.
- `Request`: `request_new`, `request_with_header`, `with_headers`,
  `with_body`, `method`, `url`, `headers` y `body`.
- `Response`: `response_new`, `response_with_header`, `with_headers`,
  `with_body`, `status`, `headers`, `header`, `body`, `text`, `bytes`, `json`,
  `is_ok`, `error` y `reason`. `json` devuelve texto sin parsear; no hay
  dependencia de `bruma`.
- `HttpErrorKind` / `HttpError`: además de los errores de F11.A, el cliente usa
  `invalid_response`, `invalid_timeout`, `invalid_limit`,
  `tls_handshake_failed`, `certificate_verification`, `hostname_mismatch`,
  `invalid_ca_file`, `invalid_alpn`, `alpn_mismatch`, `tls_backend_failure`,
  `connection_refused`, `dns_failure`, `connect_failed`, `timeout`, `closed`,
  `io_failure`, `body_too_large`, `header_too_large` y `chunked_unsupported`.
  `tls_unsupported` se conserva para la capa JavaScript, que no implementa TLS
  en este corte.

### Cliente

- `client() -> Client` crea un cliente sin base, timeout de 30 s, cuerpo máximo
  de 16 MiB, cabeceras máximas de 64 KiB y TLS con las CAs del sistema.
- `with_base_url(texto)`, `with_header(nombre, valor)`, `with_headers(headers)`,
  `with_timeout(ms)`, `with_max_body(bytes)`, `with_max_header(bytes)` y
  `with_tls(opciones)` devuelven un cliente nuevo; no mutan el original.
- `TlsOptions`: `tls_system_roots()`, `tls_options(ca_file = "", alpn =
  "http/1.1")`, `ca_file()`, `alpn()`, `with_ca_file(ruta)` y
  `with_alpn(protocolos)`. No existe un flag inseguro.
- `request(method, target, body)`, `send(request)`, `get(target)`,
  `post(target, body)`, `put(target, body)`, `patch(target, body)`,
  `delete(target)`, `head(target)` y `options(target)` devuelven `ClientResult`.
- `close()` marca el cliente como cerrado e `is_closed()` lo consulta. No hay
  recursos persistentes que liberar porque cada petición abre y cierra su
  conexión.
- `ClientResult`: `is_ok`, `is_err`, `value() -> Response` y `error()`.
  Un estado HTTP 4xx/5xx es una respuesta válida (`ClientResult.is_ok` es
  verdadero) con `Response.is_ok()` falso.

## Semántica HTTP/1.1

- Se envía `HTTP/1.1`, `Host`, `Connection: close` y `Content-Length`.
- Se admite una respuesta con `Content-Length` o delimitada por cierre
  ordenado. `HEAD`, `204` y `304` no tienen cuerpo.
- `Transfer-Encoding: chunked` se rechaza con `chunked_unsupported`; no se
  implementa en este corte.
- Las líneas de estado deben ser `HTTP/1.1 <código>` con un código 200–599.
  Las cabeceras deben usar `CRLF`, tener `:` y pasar la validación de nombre y
  valor del núcleo.
- No se siguen redirects: una `302` se devuelve tal cual. No hay cookies,
  proxy, compresión, autenticación ni reintentos.
- TLS usa OpenSSL 3, exige TLS 1.2 o 1.3, envía SNI para nombres DNS y siempre
  verifica la cadena y el nombre (IP contra los SAN de IP). No hay mTLS ni
  revocación OCSP/CRL en este corte.

## Frontera nativa

El shim `native/src/tinta_tcp.c` usa sockets POSIX (`getaddrinfo`, `connect`,
`poll`, `recv`, `send`, `close`). El shim `native/src/tinta_tls.c` usa la API
libssl de OpenSSL 3 sobre un socket no bloqueante y aplica el mismo plazo con
`poll` al connect TCP, al handshake, a cada lectura y a cada escritura. Los
handles son opacos y se validan en una tabla con generación; un handle
inventado devuelve `closed` y no se desreferencia.

- La capa nativa es POSIX (Linux y macOS). Windows queda fuera de B.1.2b.
- El paquete declara `[binding.upstreams.openssl]` con OpenSSL 3.0.0 como
  referencia mínima, licencia Apache-2.0 y checksum declarativo; `pengu audit`
  no descarga el upstream. La versión realmente enlazada es la del sistema.
- `NOTICE` y `licenses/openssl.txt` conservan la atribución de OpenSSL.
- La API pública no expone `raw<T>`, `unsafe` ni `extern`.

### Decisión de implementación

`sello-tls` ya ofrece un cliente TLS bloqueante con verificación siempre
activa, pero su contrato no acepta timeouts: `connect` no tiene plazo de
conexión y `read`/`write` pueden esperar indefinidamente. Un cliente HTTP que
ignore los timeouts de `tinta` no cumple el contrato de límites. Además,
`sello-tls` es un paquete independiente y el plan nativo de `tinta` solo compila
las fuentes de su propio paquete. Por eso este corte usa un shim TLS mínimo
propio sobre el mismo OpenSSL 3 ya fijado y auditado, en lugar de duplicar la
librería criptográfica o fingir que `sello-tls` aplica plazos que no tiene.

## Límites explícitos

- Una conexión por petición, sin keep-alive ni pool.
- Timeout por operación, configurable con `with_timeout`; máximo 600000 ms.
  El mismo plazo se aplica a conexión TCP, handshake TLS, lectura y escritura.
- Cuerpo de respuesta máximo de 16 MiB por defecto; límite configurable.
- Cabeceras de respuesta máximas de 64 KiB por defecto; límite configurable.
- No hay límite de cuerpo de petición más allá de la memoria del shim (16 MiB
  por escritura).
- No hay streaming, backpressure, HTTP/2, HTTP/3, WebSocket, SSE, multipart,
  compresión, cookies, redirects, proxy, mTLS ni servidor.
- No se promete seguridad sobre el sistema operativo ni sobre OpenSSL.

## Tests y benchmarks

```sh
cd packages/tinta
pengu test .
pengu run --target js tests/tinta.test.pengu
pengu run tests/integration.pengu -- <puerto_http> <puerto_rechazado> <puerto_tls> <ca> <wrong_ca> <puerto_caducado> <ca_caducada>
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
pengu run examples/client.pengu -- http://127.0.0.1:8080
pengu run examples/client.pengu -- https://localhost:8443 ruta/a/ca.pem
pengu run benchmarks/bench.pengu
pengu run benchmarks/client_bench.pengu -- http://127.0.0.1:8080 100
pengu run benchmarks/tls_bench.pengu -- https://localhost:8443 ruta/a/ca.pem 25
pengu audit
```

`tests/packages/tinta_client.test.ts` levanta un servidor HTTP/1.1 y dos
servidores TLS locales (PKI vigente de `sello-tls` y fixture caducada) y cubre
GET, POST con cuerpo, cabeceras repetidas, estados no 2xx, timeout, conexión
rechazada, límites de cuerpo/cabeceras, respuesta malformada, chunked
rechazado, `HEAD`, `OPTIONS`, cierre ordenado, redirect no seguido, SNI, ALPN,
CA incorrecta, hostname incorrecto, certificado caducado, servidor en claro
contra HTTPS, `http://` y la ausencia de `unsafe`/`raw` en la API pública.

## Licencia

El núcleo y la API son MIT. La capa TLS enlaza OpenSSL 3 (Apache-2.0); consulta
`NOTICE` y `licenses/openssl.txt`.
