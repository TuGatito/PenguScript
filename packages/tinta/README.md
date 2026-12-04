# tinta

HTTP en **PenguScript puro**. `tinta` es la familia oficial de HTTP de F11: en
F11.A aporta el núcleo de mensajes (`Method`, `Url`, `Headers`, `Body`,
`Request`, `Response`) sin sockets, TLS, DNS, parser de wire, servidor ni E/S.
No declara `[native]`, no expone `unsafe`, `raw<T>` ni `extern` y no depende de
ningún binding. El transporte real pertenece a F11.B.

## Problema

Una aplicación necesita construir y validar URLs, cabeceras y mensajes HTTP
antes de tener un cliente o un servidor. `tinta` ofrece esos tipos con errores
explícitos, validación de CR/LF y paridad C++/JavaScript, para que el routing y
la lógica HTTP se puedan probar sin red.

## Uso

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

El ejemplo completo está en [`examples/demo.pengu`](examples/demo.pengu). Se
ejecuta con:

```sh
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
```

La salida es determinista y coincide en C++ y JavaScript.

## API

El contrato de F11.A está en
[`docs/libraries.md`](../../docs/libraries.md#103-tinta--núcleo-http-puro). La
referencia generada con `pengu doc` está en [`docs/api.md`](docs/api.md).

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
  `body_as_text`, `body_as_bytes` y `body_content_type`.
- `Request`: `request_new`, `request_with_header`, `with_headers`,
  `with_body`, `method`, `url`, `headers` y `body`.
- `Response`: `response_new`, `response_with_header`, `with_headers`,
  `with_body`, `status`, `headers`, `body` y `reason`.
- `HttpErrorKind` / `HttpError`: `invalid_url`, `unsupported_scheme`,
  `relative_url`, `invalid_host`, `invalid_port`, `invalid_path`,
  `invalid_escape`, `invalid_header_name`, `invalid_header_value`,
  `invalid_status` e `invalid_request`.
- Resultados concretos: `UrlResult`, `HeaderResult`, `RequestResult` y
  `ResponseResult`, con `is_ok`, `is_err`, `value`/`error`.

### Diferencias de forma respecto al contrato F11.A.0

El codegen actual obliga a tres ajustes que no cambian la semántica:

- Los constructores estáticos de un rune no se resuelven como métodos. Por eso
  `Url::parse` es `url_parse`, `Url::join` es `url_join`, `Headers::new` es
  `headers_new`, `Request::new` es `request_new` y `Response::new` es
  `response_new`. `with_header` se expone como `request_with_header` y
  `response_with_header` porque los resultados necesitan el tipo completo antes
  de los métodos.
- `host` es una palabra clave del lenguaje (`host` para APIs del navegador);
  el acceso al host de una URL se llama `host_name`.
- Los métodos de un omen algebraico con retorno opcional se emitían con un
  alias sin retorno en JavaScript. `Body` expone sus accesos como funciones
  libres (`body_len`, `body_as_text`, etc.) para mantener paridad exacta.

### URLs

- Solo se aceptan URLs absolutas `http://` y `https://`. Una referencia
  relativa es `relative_url`; se resuelve con `url_join`.
- El puerto efectivo es 80 para `http` y 443 para `https`. `port()` devuelve el
  efectivo y `explicit_port()` solo el escrito.
- Se admiten nombres DNS, IPv4 e IPv6 entre corchetes. `to_string` normaliza el
  esquema y el host a minúsculas y omite el puerto por defecto.
- `url_encode` aplica porcentaje RFC 3986 sobre bytes UTF-8 (`%20` para el
  espacio, hexadecimal en mayúsculas). `url_decode` valida las secuencias y
  rechaza `%` truncado, no hexadecimal o que no forme UTF-8.

### Cabeceras

- Los nombres son case-insensitive y se normalizan a minúsculas. Los valores
  conservan su texto y pueden repetirse.
- `set` reemplaza todos los valores de un nombre; `add` añade uno nuevo.
- Se rechazan nombres fuera del token HTTP y valores con CR, LF, NUL u otros
  controles (salvo tab). El error no modifica la colección.

### Cuerpos y mensajes

- `Json` no parsea ni serializa: recibe texto ya construido. Usa `bruma` si
  necesitas producir el documento.
- `Response::new` exige un estado entre 100 y 599.
- `with_header` devuelve un mensaje nuevo; no muta el original.

## Límites explícitos

- No hay sockets, `connect`, `bind`, `listen`, `accept`, TLS, DNS, HTTP/1.1 de
  wire, HTTP/2, HTTP/3, WebSocket ni proxy. No hay servidor ni cliente real.
- No hay asincronía, hilos, timeouts, reintentos, redirecciones ni pool de
  conexiones.
- No hay límite de tamaño oculto; el usuario decide sus propios límites antes
  de enviar o aceptar un mensaje.
- No hay cookies, autenticación, multipart, compresión ni cache HTTP.
- No se promete seguridad sobre una futura capa nativa de F11.B.

## Tests y benchmarks

```sh
cd packages/tinta
pengu test .
pengu run --target js tests/tinta.test.pengu
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
pengu run benchmarks/bench.pengu
pengu audit
```

La suite cubre URLs absolutas y relativas, puertos, IPv6, join y
normalización, porcentaje UTF-8, cabeceras case-insensitive y múltiples,
validación de CR/LF, cuerpos, mensajes, errores y paridad C++/JavaScript.
El benchmark mide parseo, join, cabeceras y codificación en cada máquina; no
publica cifras universales.

## Licencia

MIT.
