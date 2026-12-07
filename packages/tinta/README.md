# tinta

HTTP en **PenguScript**. `tinta` es una sola librería con dos capas explícitas:

- **Núcleo portable** (`kind = "hybrid"`, entrada `src/tinta.pengu`): `Method`,
  `Url`, `Headers`, `Body`, `Request`, `Response` y errores. Compila en C++ y
  JavaScript, no importa `extern`, `link`, `meld` ni `std/js/*`.
- **Transporte C++** (`src/cpp.pengu`): cliente bloqueante sobre shims TCP,
  TLS, zlib, llhttp, nghttp2 y ngtcp2/nghttp3 POSIX; servidor HTTP/1.1,
  HTTP/2 y HTTP/3 sobre shims propios. Solo C++.

Este corte es **F11.B.6f: F11.B queda cerrada**. Implementa HTTP/1.1 en claro, TLS cliente, un
servidor HTTP/1.1 con acceptor `poll`, pool acotado de workers de transporte,
handler serializado, keep-alive, HTTP/1.0 mínimo, `Connection: close`, timeout
idle, límite de peticiones por conexión, chunked de entrada/salida con
extensiones y trailers, redirects configurables
en el cliente (`RedirectPolicy`), compresión de respuesta gzip/deflate con
zlib y Brotli/Zstandard opt-in con `with_brotli`/`with_zstd`, cookies de
cliente con `Cookie`, `CookieJar`, `SameSite` y
`ClientSession`, un pool de conexiones keep-alive propio de cada sesión
(`PoolOptions`), streaming de respuesta con `ResponseStream`, streaming de
petición con `RequestWriter` sobre HTTP/1.1 chunked/longitud fija y HTTP/2
incremental, proxy HTTP
para
peticiones `http://` y túneles `CONNECT` con TLS de extremo a extremo para
`https://` (`Proxy`). La línea inicial y las cabeceras de cliente y servidor
se parsean con **llhttp 9.5.0** (MIT), vendorizado en `third_party/llhttp`; el
parser histórico queda solo como compatibilidad para formas que llhttp rechaza
y `tinta` aceptaba (por ejemplo, `Content-Length` duplicado con el mismo
valor), y el cuerpo/chunked conserva el decodificador probado. F11.B.4a añade
un cliente **HTTP/2 de un solo stream** sobre **nghttp2 1.71.0** (MIT),
vendorizado en `third_party/nghttp2`, con ALPN `h2`, fallback opcional a
HTTP/1.1 y h2c de conocimiento previo; HTTP/1.1 sigue siendo el protocolo por
defecto y activar HTTP/2 es explícito. F11.B.4b añade **TLS servidor** sobre
OpenSSL 3 al acceptor y a los workers: cadena de certificados PEM, clave
privada PEM, mTLS con CA de cliente explícita, TLS 1.2/1.3, timeout de
handshake y ALPN `http/1.1`/`h2`; un handshake fallido cierra la conexión con
un error estable sin tumbar el servidor. F11.B.4c añade el **servidor HTTP/2**
sobre nghttp2: ALPN `h2`, h2c de conocimiento previo, HEADERS/DATA/trailers,
SETTINGS, flow control, RST_STREAM, GOAWAY y routing con `umbral`; los streams
de una conexión se atienden en secuencia. F11.B.4d añade el **pool y la
multiplexación de cliente HTTP/2**: una sesión persistente por origen, un lote
bloqueante `send_batch` con varios streams concurrentes, `open_stream` HTTP/2
con flow control real, trailers, GOAWAY/RST_STREAM y reintento acotado solo
para métodos idempotentes. F11.B.5a añade **WebSocket RFC 6455** cliente y
servidor sobre HTTP/1.1 y TLS (`ws`/`wss`): handshake completo, frames con
masking, fragmentación, ping/pong, close, UTF-8 estricto y límites explícitos
de frame, mensaje, cabeceras y timeout. El servidor hace el upgrade desde
`Server::accept_websocket` sin callback C y atiende las conexiones en
secuencia; el cliente es bloqueante. F11.B.5b añade **Server-Sent Events**:
`SseParser` y `SseEvent` son portables (C++ y JS) e implementan el flujo
`text/event-stream` del HTML Standard con BOM, CRLF/LF/CR, comentarios,
multilínea, `retry`, `id`, `Last-Event-ID`, UTF-8 estricto, descarte del evento
incompleto al EOF y límites explícitos. `EventStream.connect` es un cliente
nativo bloqueante sobre HTTP/1.1/TLS (y HTTP/2 explícito) que exige `200` y
`Content-Type: text/event-stream`, no sigue redirects y solo reconecta si se
activa, con `retry` acotado, backoff y `max_reconnects`. F11.B.5c añade
**`multipart/form-data` portable**: `multipart_parse` valida frontera,
preámbulo/epílogo, partes, cabeceras, `Content-Disposition`, binario, duplicados
y límites; `multipart_new`/`multipart_with_boundary` construyen un cuerpo
determinista o con frontera aleatoria del sistema; `multipart_from_request`,
`multipart_request` y `multipart_attach` integran servidor y cliente sin tocar
el transporte. F11.B.5d1 añade **respuesta de servidor en vivo**:
`serve_stream_until`/`serve_stream` entregan un `ResponseWriter` al handler,
que fija estado y cabeceras y escribe bloques sin bufferizar el cuerpo completo.
Chunked, longitud fija, HEAD/204/304, keep-alive tras el stream, TLS, detección
de desconexión y timeout de escritura comparten el mismo camino; no hay cola de
aplicación y un cliente lento frena al productor. `start_sse` y
`write_sse_event`/`write_sse_comment` sirven SSE en vivo. F11.B.5d2 extiende el
mismo escritor a **HTTP/2**: HEADERS y DATA incrementales, `Content-Length`
validado, HEAD/204/304 sin cuerpo, END_STREAM, trailers en el shim,
WINDOW_UPDATE/flow control real, RST_STREAM, GOAWAY, timeout de escritura y SSE
sobre h2c y TLS ALPN `h2`. Un lector lento frena al productor sin cola de
aplicación. F11.B.5d3 añade el **streaming de petición HTTP/1.1**:
`Client.open_request`/`ClientSession.open_request` devuelven un `RequestWriter`
que escribe bloques con `write`/`write_text`, termina con `finish` y aborta con
`abort`. `BodyFraming::Chunked` no declara longitud y `BodyFraming::Fixed(n)`
exige exactamente `n` bytes; un cuerpo corto o largo devuelve `invalid_request`
sin truncar ni enviar el sobrante. Cada escritura bloquea en el socket hasta el
timeout o hasta que el par acepta los bytes, sin cola de aplicación. Las
peticiones streamed no siguen redirects ni se reintentan: un 3xx se entrega
como respuesta y el cuerpo no se reproduce. F11.B.5d4 extiende el mismo
`RequestWriter` a **HTTP/2**: HEADERS sin END_STREAM, DATA incremental sujeto a
la ventana del par y a `SETTINGS_MAX_FRAME_SIZE`, WINDOW_UPDATE, END_STREAM,
RST_STREAM/GOAWAY, timeout, abort y sesiones persistentes que solo vuelven al
pool cuando el cuerpo y la respuesta están completamente enmarcados. HTTP/2
sobre proxy sigue devolviendo `http2_unsupported`; no se degrada el protocolo.
F11.B.6a añade **Brotli 1.2.1 y Zstandard 1.6.0** al cliente nativo como
codificaciones opcionales: `with_brotli(true)` y `with_zstd(true)` habilitan
`Content-Encoding: br`/`zstd` y actualizan `Accept-Encoding` sin cambiar el
`gzip, deflate` por defecto. `Compression` y `CompressionOptions` son portables;
la decodificación es C++. `max_body` se aplica al cuerpo descomprimido, los
flujos truncados/corruptos/con basura se rechazan y una codificación no
habilitada devuelve `unsupported_encoding`. El streaming de respuesta conserva
la política de identidad de B.2e; no hay decodificación incremental de `br`/
`zstd`.
F11.B.6d añade **compresión de respuestas bufferizadas del servidor** en
HTTP/1.1, HTTP/2 y HTTP/3. Es opt-in con `ServerCompressionOptions` y
`ServerConfig.with_compression`/`H3ServerConfig.with_compression`; sin esa
política no se comprime ni se añade `Vary`. Negocia `Accept-Encoding` por
qvalues con desempate estable `br` > `zstd` > `gzip` > `deflate`, excluye
HEAD/1xx/204/304/206, cuerpos vacíos o fuera de `min_size`/`max_size`,
respuestas ya codificadas y `ResponseWriter` en vivo, y añade
`Vary: Accept-Encoding`. `max_output` acota el búfer comprimido; un fallo del
codificador o un resultado que no reduce bytes cae a `identity` sin cerrar la
conexión. `Content-Length` es el tamaño comprimido y no se usa chunked para
una respuesta comprimida.
F11.B.6e añade **hooks explícitos de observabilidad** en cliente y servidor
HTTP/1.1, HTTP/2 y HTTP/3: `Hooks`, `HookEvent`, `HookKind`, `HookDirection` y
`HookOutcome`. Cada `Client`, `ClientSession`, `ServerConfig`,
`H3ServerConfig` y `H3Client` acepta `with_hooks` (la sesión también
`set_hooks`); `hooks_new()` está desactivado. Los eventos son conexión
aceptada/abierta/cerrada, petición inicio/fin, respuesta inicio/fin y error,
con protocolo, dirección, método, ruta sin query, estado, bytes de cuerpo,
duración y nombre de error. No llevan cabeceras, cookies, `Authorization`,
cuerpos ni mensajes. Los workers HTTP/1.1/h2 solo empujan a una cola nativa
acotada de 1024 eventos; el despachador PenguScript la drena y ejecuta los
hooks, sin callbacks de C a closures. Un hook que devuelve
`HookOutcome::Failed` no aborta el servidor ni corrompe el protocolo. La cola
nunca crece: un descarte incrementa `tinta_server_queue_dropped` y se reporta
como error `event_overflow`. No hay Prometheus/OTLP ni registro global;
`examples/hooks.pengu` y `examples/hooks_faro.pengu` muestran logging
estructurado y un adaptador a `faro`, que sigue sin depender de `tinta`.
F11.B.6b añade el **servidor HTTP/3** sobre **ngtcp2 1.26.0** y **nghttp3
1.19.0** (MIT), vendorizados en `third_party/ngtcp2` y `third_party/nghttp3`:
socket UDP, handshake QUIC/TLS 1.3 con OpenSSL, SNI, ALPN `h3`, Retry con
token, connection IDs, timeouts, GOAWAY/cierre ordenado, sesión nghttp3/QPACK
por conexión, HEADERS y DATA bufferizados, validación de pseudo-cabeceras,
límites de cabecera/cuerpo y routing con `umbral::serve_router_h3`. HTTP/3 es
un listener explícito y separado; no hay fallback silencioso a HTTP/1.1/HTTP/2
en el mismo socket UDP ni modo inseguro.
F11.B.6c añade el **cliente HTTP/3** (`H3Client`, `Http3Options`,
`http3_client`, `http3_options`) sobre los mismos ngtcp2/nghttp3: una conexión
QUIC nueva por petición, TLS 1.3 con verificación de certificado y nombre
siempre activa, SNI, ALPN `h3` obligatorio, QPACK, HEADERS/DATA, trailers,
GOAWAY/RST_STREAM, límites, timeouts y cierre limpio. Es directo y solo
`https://`: no hay proxy HTTP/3, redirects, pool, multiplexación, streaming
incremental ni fallback silencioso a HTTP/1.1/HTTP/2. Servidor y cliente exigen
OpenSSL >= 3.5 (API QUIC TLS); con versiones anteriores `bind`/la petición
devuelven `http3_unsupported` y el resto de `tinta` sigue compilando.
No hay permessage-deflate, subprotocolos, extensiones, proxy WebSocket,
HTTP/2 extended CONNECT ni reconexión automática de WebSocket. Tampoco hay TLS
contra el proxy (`Https`), autenticación de proxy, pool o multiplexación
HTTP/3, 0-RTT, migración, push, prioridades, mTLS de servidor HTTP/3, streaming
de respuesta o de petición HTTP/3, handlers concurrentes, cookies globales,
pool global, compresión de peticiones, compresión incremental de respuestas ni
c-ares/DNS asíncrono; el cliente sigue usando `getaddrinfo` bloqueante. El
cliente JavaScript con `fetch`/`Promise` no se empaqueta en F11.B: la
aplicación usa el `fetch` del host y las APIs nativas (`open_stream`,
`open_request`, `send_batch`, HTTP/2, HTTP/3, WebSocket y `EventStream`)
responden `E0812` en JavaScript. La puerta final, la integración local y el
runner `scripts/bench_f11b.sh` se documentan en `docs/libraries.md` §10.11.40.

## Uso de WebSocket

```pengu
invoke "std/io"
invoke "tinta/cpp"

main = ->
  opciones = tinta::websocket_options().with_timeout(5000).with_max_message(size_t::from(1048576))
  conectado = tinta::websocket_connect("wss://localhost:8443/ws", opciones.with_ca_file("ruta/a/ca.pem"))
  if conectado.is_err()
    io::println("error=#{conectado.error().kind().name()}")
    return
  mut ws = conectado.value()
  ws.send_text("hola")
  respuesta = ws.receive(5000)
  if respuesta.is_ok() and respuesta.value().is_text()
    io::println("eco=#{respuesta.value().text()}")
  ws.close(1000, "adios")
```

El servidor hace el upgrade desde una petición HTTP/1.1 ya aceptada:

```pengu
mut servidor = tinta::server(tinta::server_config().with_port(8080))
if servidor.bind().is_none()
  resultado = servidor.accept_request(5000)
  if resultado.is_ok()
    pedido = resultado.value()
    if pedido.path() == "/ws"
      upgrade = servidor.accept_websocket(pedido)
      if upgrade.is_ok()
        mut ws = upgrade.value()
        mensaje = ws.receive(5000)
        if mensaje.is_ok() and mensaje.value().is_text()
          ws.send_text(mensaje.value().text())
        ws.close(1000, "")
```

Los límites por defecto son 30 s de timeout, 1 MiB por frame, 16 MiB por
mensaje y 64 KiB de handshake. Un frame o mensaje mayor devuelve
`body_too_large`; un frame truncado, una máscara incorrecta o UTF-8 inválido
devuelven `invalid_response`; nunca se trunca en silencio. `wss` usa la
verificación TLS obligatoria del cliente; no hay modo inseguro. El servidor
WebSocket no se ofrece sobre HTTP/2 ni h2c en este corte.

## Uso de Server-Sent Events

```pengu
invoke "std/io"
invoke "tinta/cpp"

main = ->
  opciones = tinta::sse_options().with_timeout(5000).with_reconnect( true).with_max_reconnects(2)
  abierto = tinta::event_stream_connect("https://localhost:8443/eventos", opciones.with_ca_file("ruta/a/ca.pem"))
  if abierto.is_err()
    io::println("error=#{abierto.error().kind().name()}")
    return
  mut stream = abierto.value()
  while true
    resultado = stream.next_event()
    if resultado.is_err()
      io::println("error=#{resultado.error().kind().name()}")
      break
    if resultado.is_eof()
      break
    evento = resultado.value()
    io::println("evento=#{evento.event()} id=#{evento.id()} data=#{evento.data()}")
  stream.close()
```

El parser y el formateador también están disponibles sin red y compilan con
`--target js`:

```pengu
invoke "std/io"
invoke "tinta"

main = ->
  evento = tinta::SseEvent("hola\nmundo", "saludo", "7", true, 1500, "7")
  formateado = tinta::sse_format_event(evento)
  if formateado.is_some()
    io::print(formateado.value())
```

`EventStream` exige estado `200` y `Content-Type: text/event-stream`
(parámetros permitidos), no sigue redirects y no reconecta en silencio: por
defecto `reconnect = false`; con `with_reconnect(true)` respeta el `retry` del
servidor con tope `retry_cap_ms`, envía `Last-Event-ID` y se detiene al agotar
`max_reconnects`, con `close()`, timeout o límite. `SseOptions` fija timeout,
`max_line`, `max_field`, `max_event`, `max_buffer`, `max_total`, `retry`,
`retry_cap_ms`, `max_reconnects`, CA, `Last-Event-ID` inicial, proxy y HTTP/2
explícito. Sobre HTTP/2 `max_total` se limita a 16 MiB. El parser descarta el
evento incompleto al llegar al EOF, como manda el estándar.

Para el servidor, `sse_response_headers` devuelve `Content-Type` y
`Cache-Control: no-cache` para cuerpos finitos. El streaming SSE en vivo usa
`ResponseWriter.start_sse()` y `write_sse_event`/`write_sse_comment`; ver la
sección de streaming de servidor.

## Uso del streaming de servidor

`serve_stream_until` usa el mismo acceptor, workers y despachador serializado
que `serve_until`, pero el handler recibe un `ResponseWriter` por valor y
devuelve el mismo escritor actualizado. Si no se declara `Content-Length`, en
HTTP/1.1 se usa `Transfer-Encoding: chunked` y en HTTP/2 DATA hasta END_STREAM;
con longitud declarada se usa framing fijo (en h2, la cabecera se envía una
vez) y `finish` exige haber escrito exactamente esa cantidad. Un `HEAD`, `1xx`,
`204` o `304` descarta el cuerpo. La conexión HTTP/1.1 o la sesión h2 se
reutiliza si el stream terminó limpiamente y el keep-alive sigue vigente.

```pengu
invoke "std/io"
invoke "std/time"
invoke "tinta/cpp"

atender = (pedido: tinta::Request, escritor: tinta::ResponseWriter) -> tinta::ResponseWriter
  mut salida = escritor
  if pedido.path() == "/eventos"
    ignorado = salida.start_sse()
    mut i = 0
    while i < 3
      evento = tinta::SseEvent("linea #{i}", "dato", "#{i}", true, none, "#{i}")
      ignorado_evento = salida.write_sse_event(evento)
      time::sleep_millis(200)
      i += 1
    ignorado_fin = salida.finish()
    return salida
  ignorado_tipo = salida.set_header("Content-Type", "text/plain; charset=utf-8")
  ignorado_cuerpo = salida.write_text("bloque\n")
  ignorado_fin = salida.finish()
  salida

main = ->
  mut servidor = tinta::server(tinta::server_config().with_port(8080))
  if servidor.bind().is_some()
    return
  error = servidor.serve_stream(atender)
  if error.is_some()
    io::println("error=#{error.value().kind().name()}")
```

Backpressure es bloqueante y explícita: no hay una cola de aplicación. Cada
`write` llama a `tinta_server_write` (HTTP/1.1/TLS) o a
`tinta_h2_server_write` (HTTP/2) con el `timeout_ms` del servidor; si el
cliente no lee, el productor se detiene y, al vencer el plazo, la respuesta
falla con `timeout` y la conexión se cierra. En HTTP/2 se respeta la ventana
remota: el escritor lee WINDOW_UPDATE, y el proveedor DATA queda diferido
mientras el handler no escribe, sin acumular el cuerpo. Una desconexión se
detecta como `closed`; un RST_STREAM, como `http2_stream_reset`. `flush` no
vacía ninguna cola propia: los bytes ya están en el socket. Un cuerpo fijo que
no coincide con `Content-Length`, o que lo supera, falla con
`invalid_response`; nunca se trunca en silencio.

`serve_stream` funciona sin cambios sobre h2c de conocimiento previo y sobre
TLS con ALPN `h2`; el servidor h2 anuncia SETTINGS y respeta
`SETTINGS_MAX_FRAME_SIZE` mediante nghttp2. GOAWAY del cliente no corta el
stream ya abierto; el servidor envía GOAWAY al agotar peticiones o al drenar.
En JavaScript las APIs de servidor siguen siendo solo C++ y responden
`E0812`; no hay un `ResponseWriter` falso. El streaming de petición del cliente
se entregará en B.5d3.

## Uso de `multipart/form-data`

El núcleo portable construye y parsea formularios sin red; el cliente nativo
envía el cuerpo con `Content-Length` y el servidor lo parsea desde un `Request`.

```pengu
invoke "std/io"
invoke "tinta/cpp"

main = ->
  mut formulario = tinta::multipart_new()
  ignorado = formulario.add_field("nombre", "Ana")
  ignorado_archivo = formulario.add_file("cv", "cv.txt", tinta::text_body("hola"))
  listo = formulario.finish()
  if listo.is_err()
    io::println("error=#{listo.error().kind_name()}")
    return
  forma = listo.value()
  url = tinta::url_parse("http://127.0.0.1:8080/form").value()
  pedido = tinta::multipart_request(tinta::Method::Post, url, forma).value()
  respuesta = tinta::client().send(pedido)
  if respuesta.is_ok()
    io::println("status=#{respuesta.value().status()}")
```

En el servidor, `multipart_from_request(pedido)` devuelve un
`MultipartParseResult`; `form()`, `part`, `find`, `all`, `field` y `field_bytes`
permiten leer campos y ficheros. El parser exige `Content-Type:
multipart/form-data`, ignora preámbulo/epílogo, conserva cuerpos binarios y
nombres duplicados en orden, acepta cierre final con o sin CRLF y rechaza
cabeceras malformadas, transfer encodings distintos de `7bit`/`8bit`/`binary`,
CRLF/NUL en nombres y cuerpos truncados con un `MultipartError` estable
(`kind_name()`, `offset()`, `part_index()`). Los límites por defecto son 128
partes, 8 KiB de cabeceras por parte, 1 KiB de nombre, 1 KiB de filename,
16 MiB por parte y 64 MiB totales. `filename()` es dato no confiable: la
aplicación debe sanearlo y no usarlo directamente como ruta.

## Problema

Una aplicación necesita construir y validar URLs, cabeceras y mensajes HTTP y,
cuando corre en C++, hacer peticiones reales con timeouts, límites explícitos y
verificación TLS, o atender peticiones con un handler propio. `tinta` mantiene
el núcleo de F11.A y añade un cliente con pool keep-alive de sesión y un
servidor básico, verificables y sin magia: reutilización acotada, timeout idle
y errores estables. No hay ninguna opción para desactivar la verificación del
certificado ni del nombre, ni un callback C escondido en el servidor.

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
  cliente = tinta::client().with_base_url("https://localhost:8443").with_timeout(5000).with_tls(tinta::tls_options("ruta/a/ca.pem", "http/1.1")).with_redirects(tinta::follow(5))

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

Los redirects siguen `Follow(10)` por defecto. `with_redirects(tinta::follow(n))`
acota los saltos entre 1 y 20; `RedirectPolicy::None` y
`RedirectPolicy::Manual` devuelven el 3xx sin seguirlo. Un `Location` ausente o
inválido, un bucle o agotar el límite devuelven un error estable; nunca se
recorta el límite en silencio.

El cliente envía `Accept-Encoding: gzip, deflate` por defecto y descomprime
`gzip` y `deflate` (zlib o deflate crudo) antes de entregar `Response`. `max_body`
acota el cuerpo descomprimido y una bomba de compresión devuelve
`body_too_large`; un gzip truncado o con CRC/tamaño incorrecto devuelve
`invalid_response`. `with_compression(false)` envía `Accept-Encoding: identity`
y rechaza una respuesta comprimida con `unsupported_encoding`; una
codificación desconocida o una cadena de codificaciones también devuelve
`unsupported_encoding`.

Brotli y Zstandard son opt-in y aditivos:

```pengu
cliente = tinta::client()
  .with_brotli(true)
  .with_zstd(true)
# Accept-Encoding: gzip, deflate, br, zstd
respuesta = cliente.get("/recurso")
```

`with_brotli(false)`/`with_zstd(false)` retiran una codificación,
`with_compression_options(...)` sustituye el conjunto y
`compression_options()` lo consulta. Una codificación conocida pero deshabilitada
también devuelve `unsupported_encoding`; nunca se entrega el cuerpo comprimido
como si fuera texto. Brotli no incluye checksum de formato y Zstandard verifica
el suyo si el frame lo declara; ambos rechazan truncación, corrupción, frames
concatenados y basura final. El límite de ventana de Zstandard está acotado
(mínimo 1 MiB, techo 128 MiB) además de `max_body`.

## Cliente HTTP/2

HTTP/1.1 es el valor por defecto. Para usar HTTP/2 hay que pedirlo de forma
explícita con `Client.with_http2`:

```pengu
invoke "std/io"
invoke "tinta/cpp"

main = ->
  cliente = tinta::client().with_base_url("https://localhost:8443").with_tls(tinta::tls_options("ruta/a/ca.pem")).with_http2(tinta::http2_tls())

  respuesta = cliente.get("/get")
  if respuesta.is_err()
    io::println("error=#{respuesta.error().kind().name()}")
  else
    ok = respuesta.value()
    io::println("status=#{ok.status()} body=#{ok.text().value_or("")}")
    io::println("trailer=#{ok.trailer("x-trailer").value_or("")}")
```

Modos de `Http2Options`:

- `http2_tls()` exige ALPN `h2`; si el servidor no lo negocia, devuelve
  `alpn_mismatch`.
- `http2_tls_fallback()` anuncia `h2,http/1.1`; si el servidor elige HTTP/1.1
  o no elige ALPN, la misma conexión TLS continúa en HTTP/1.1.
- `http2_prior_knowledge()` habla h2c en claro solo sobre `http://`, sin
  upgrade por cabecera. No hay h2c implícito ni upgrade.
- `with_max_concurrent_streams(n)` (1..1000) y `with_initial_window(bytes)`
  (16 KiB..16 MiB) fijan los SETTINGS locales. La sesión respeta además el
  `SETTINGS_MAX_CONCURRENT_STREAMS` que anuncia el servidor.

`Response.trailers()` y `Response.trailer(name)` exponen los trailers de
respuesta. `max_header`, `max_body`, timeouts y la verificación de certificado
y hostname tienen la misma semántica que en HTTP/1.1. La compresión
gzip/deflate, cookies, redirects y la verificación TLS se aplican también a
HTTP/2. Una `ClientSession` conserva una sesión nghttp2 por origen y la
reutiliza; `idle_connections()` cuenta conexiones HTTP/1.1 y sesiones HTTP/2 y
`idle_h2_connections()` da el desglose. `Client` sin pool sigue abriendo una
sesión por petición. `open_request` reutiliza esa misma sesión para enviar el
cuerpo por bloques (F11.B.5d4). HTTP/2 a través de proxy no está implementado y
devuelve `http2_unsupported`.

### Lote multiplexado

`ClientSession.send_batch(vector<Request>)` exige el mismo origen, HTTP/2
explícito y conexión directa. Abre un stream por petición en una sola sesión,
respeta el máximo negociado por el servidor y devuelve `BatchResult` con las
respuestas en el orden de entrada. Es bloqueante: no hay `async/await` ni
handlers concurrentes, pero los streams sí se abren a la vez. No sigue
redirects ni reintenta; un fallo de stream vive en su `ClientResult`.

```pengu
invoke "std/io"
invoke "std/vector"
invoke "tinta/cpp"

main = ->
  cliente = tinta::client().with_base_url("https://localhost:8443").with_tls(tinta::tls_options("ruta/a/ca.pem")).with_http2(tinta::http2_tls())
  mut sesion = tinta::client_session(cliente)
  mut pedidos = vector<tinta::Request>[]
  mut i = 0
  while i < 4
    url = tinta::url_parse("https://localhost:8443/get").value()
    pedidos.push(tinta::Request(tinta::Method::Get, url, tinta::headers_new(), tinta::empty_body(), "HTTP/1.1"))
    i += 1
  lote = sesion.send_batch(pedidos)
  if lote.is_err()
    io::println("error=#{lote.error().kind().name()}")
  else
    for respuesta in lote.responses()
      if respuesta.is_ok()
        io::println("status=#{respuesta.value().status()}")
  sesion.close()
```

## Streaming de respuesta

`open_stream(method, target, body)` devuelve un `StreamOpenResult` en cuanto
llegan las cabeceras. El cuerpo se lee por bloques con `read(max_bytes)`; el
resultado trae bytes, `eof` y error, y `close()` cierra o libera la conexión.
`Content-Length`, chunked con extensiones/trailers y cuerpos delimitados por
cierre están soportados; `max_body` se aplica al total acumulado. `HEAD`, 204 y
304 devuelven EOF en la primera lectura.

```pengu
invoke "std/io"
invoke "std/vector"
invoke "tinta/cpp"

main = ->
  cliente = tinta::client().with_base_url("http://127.0.0.1:8080")
  abierto = cliente.open_stream(tinta::Method::Get, "/descarga", tinta::empty_body())
  if abierto.is_err()
    io::println("error=#{abierto.error().kind().name()}")
    return

  mut stream = abierto.value()
  io::println("status=#{stream.status()}")
  mut cuerpo = vector<uint8_t>[]
  mut fin = false
  while not fin
    trozo = stream.read(8192)
    if trozo.is_err()
      io::println("error=#{trozo.error().kind().name()}")
      break
    for valor in trozo.value()
      cuerpo.push(valor)
    fin = trozo.eof()
  stream.close()
```

`open_stream` **no sigue redirects**: un 3xx se entrega como stream normal. La
respuesta no se descomprime de forma incremental; se anuncia `identity` salvo
que el usuario fije `Accept-Encoding` a mano. En `ClientSession`, al llegar al
EOF la conexión vuelve al pool si el framing es reutilizable; un error o un
`close` anticipado la cierran. La sesión aplica las `Set-Cookie` de las
cabeceras al abrir y envía las cookies del jar. El stream es un valor
explícito: hay que consumirlo o cerrarlo, igual que `HttpStream`; copiarlo
comparte el handle y no se admite como patrón de uso. En HTTP/2, `read` avanza
la sesión y consume solo los bytes entregados: si el lector se detiene, el
flow control frena al servidor. El buffer de un stream queda acotado por su
ventana (`initial_window`, 1 MiB por defecto) y por `max_body`; la ventana de
conexión se amplía a 16 MiB para no bloquear la conexión por umbrales. Los
trailers se recogen al EOF en `trailers()`/`trailer(nombre)`. En JavaScript
esta API nativa responde
`E0812`; la alternativa es `fetch`/`Promise` del host, sin `ResponseStream`.

## Streaming de petición

`open_request(method, target, BodyFraming)` existe en `Client` y en
`ClientSession` (este último es `mut`). Devuelve `RequestOpenResult` en cuanto
las cabeceras se han escrito. `BodyFraming::Chunked` usa
`Transfer-Encoding: chunked` y `finish` emite `0\r\n\r\n`;
`BodyFraming::Fixed(n)` declara `Content-Length: n`, escribir de más devuelve
`invalid_request` antes de enviar el sobrante y `finish` con menos bytes
devuelve `invalid_request` y cierra. No hay truncación silenciosa ni trailers
de petición.

Cada `write`/`write_text` bloquea en el socket hasta que el par acepta los
bytes o vence el timeout del cliente. No hay cola de aplicación: un servidor
lento frena al productor. Un timeout devuelve `timeout`; una desconexión,
`closed` o `io_failure`. `abort` cierra la conexión sin terminar el framing y
`finish` es idempotente. `Client` no tiene pool: cierra al terminar; una
`ClientSession` devuelve la conexión al pool si el cuerpo de la respuesta se
leyó completo y el framing es reutilizable.

```pengu
invoke "std/io"
invoke "tinta/cpp"

main = ->
  cliente = tinta::client().with_base_url("http://127.0.0.1:8080")
  abierto = cliente.open_request(tinta::Method::Post, "/eco", tinta::BodyFraming::Chunked)
  if abierto.is_err()
    io::println("error=#{abierto.error().kind().name()}")
    return

  mut escritor = abierto.value()
  for trozo in vector<string>["hola ", "desde ", "tinta"]
    fallo = escritor.write_text(trozo)
    if fallo.is_some()
      io::println("error=#{fallo.value().kind().name()}")
      escritor.abort()
      return

  respuesta = escritor.finish()
  if respuesta.is_err()
    io::println("error=#{respuesta.error().kind().name()}")
    return
  io::println("status=#{respuesta.value().status()}")
  io::println("body=#{respuesta.value().text().value_or("")}")
```

La petición HTTP/1.1 usa el mismo transporte que una petición bufferizada:
directo, proxy HTTP con request-target absoluto o túnel `CONNECT` con TLS de
extremo a extremo. `Proxy::Https` sigue devolviendo `proxy_tls_unsupported`
antes de abrir red. Una petición streamed **no sigue redirects** y no tiene
reintentos automáticos: un 3xx se entrega en `finish` y el cuerpo nunca se
reproduce. En `ClientSession`, `open_request` envía las cookies del jar y
`finish_request(writer)` guarda las `Set-Cookie` de la respuesta en el jar;
llamar directamente a `writer.finish()` no actualiza el jar de la sesión. En
JavaScript esta API nativa responde `E0812`.

### Petición por bloques sobre HTTP/2

Con `Client.with_http2` activo, `open_request` usa una sesión nghttp2 real, no
una conexión de un solo uso disfrazada. El shim envía HEADERS sin END_STREAM y
un único proveedor DATA diferido: cada `write` entrega el bloque del llamador
hasta que nghttp2 lo acepta en el transporte, respetando la ventana de stream y
de conexión y `SETTINGS_MAX_FRAME_SIZE`. Si el servidor no lee, no hay cola de
aplicación: el productor se frena y un `WINDOW_UPDATE` lo despierta. `finish`
envía END_STREAM, espera las cabeceras, consume el cuerpo de la respuesta con
flow control y devuelve el mismo `ClientResult`; `abort` emite RST_STREAM y
descarta la sesión.

`BodyFraming::Chunked` significa longitud desconocida: no se inventa
`Content-Length`. `BodyFraming::Fixed(n)` envía `content-length: n` y exige
exactamente `n` bytes, sin truncar ni mandar el sobrante. Un `Content-Length`
manual contradictorio devuelve `invalid_request` antes de abrir red. RST_STREAM
y GOAWAY se devuelven como `http2_stream_reset` y `http2_goaway`; un plazo
vencido, como `timeout`. Las peticiones streamed no se reintentan ni siguen
redirects, tampoco ante `REFUSED_STREAM`.

Cada bloque de escritura se limita al máximo del shim (16 MiB); uno mayor
devuelve `invalid_request` sin truncarse. La respuesta se lee después de
END_STREAM, no en paralelo con la escritura: un servidor que responda con un
cuerpo grande mientras aún se sube el cuerpo puede llenar la ventana de
respuesta hasta el timeout. No hay `WouldBlock` ni lectura concurrente.

HTTP/2 sobre proxy devuelve `http2_unsupported`; el camino directo h2c con
conocimiento previo y TLS con ALPN `h2` es el admitido. En modo
`http2_tls_fallback`, `open_request` exige que el servidor negocie `h2`: como el
cuerpo aún no se ha enviado, se devuelve `alpn_mismatch` en vez de cambiar de
protocolo en silencio. La sesión vuelve al pool de `ClientSession` solo después
de leer la respuesta completa; `abort`, error o timeout la descartan.

```pengu
invoke "std/io"
invoke "tinta/cpp"

main = ->
  cliente = tinta::client().with_base_url("http://127.0.0.1:8080").with_http2(tinta::http2_prior_knowledge())
  abierto = cliente.open_request(tinta::Method::Post, "/eco", tinta::BodyFraming::Chunked)
  if abierto.is_err()
    io::println("error=#{abierto.error().kind().name()}")
    return
  mut escritor = abierto.value()
  escritor.write_text("hola ")
  escritor.write_text("http/2")
  respuesta = escritor.finish()
  if respuesta.is_err()
    io::println("error=#{respuesta.error().kind().name()}")
  else
    io::println("status=#{respuesta.value().status()}")
    io::println("body=#{respuesta.value().text().value_or("")}")
```

## Proxy HTTP y CONNECT

`Proxy` es portable y se configura explícitamente; no se leen variables de
entorno. `Http(Url)` sirve destinos `http://` con el request-target absoluto y
destinos `https://` con un túnel `CONNECT` y TLS de extremo a extremo,
conservando el `Host` y las cabeceras del destino. `NoProxy(hosts)` es el modo
directo con matching exacto o por sufijo con punto. `Https(Url)` exigiría TLS
contra el proxy y devuelve `proxy_tls_unsupported`. No hay autenticación de
proxy: `Proxy-Authorization` devuelve `invalid_request`.

```pengu
invoke "std/io"
invoke "tinta/cpp"

main = ->
  proxy = tinta::proxy_http(tinta::url_parse("http://127.0.0.1:3128").value())

  -- http:// usa el request-target absoluto.
  claro = tinta::client().with_base_url("http://example.com").with_proxy(proxy)
  clara = claro.get("/api")
  if clara.is_ok()
    io::println("body=#{clara.value().text().value_or("")}")

  -- https:// abre CONNECT y hace TLS con el hostname del destino.
  tunel = tinta::client().with_base_url("https://example.com").with_proxy(proxy).with_tls(tinta::tls_options("ruta/a/ca.pem", "http/1.1"))
  segura = tunel.get("/api")
  if segura.is_ok()
    io::println("body=#{segura.value().text().value_or("")}")
  else
    io::println("error=#{segura.error().kind().name()}")
```

Los redirects usan el proxy en cada salto: `http://` con request-target
absoluto y `https://` con `CONNECT`. Las cookies se guardan para el origen del
destino, no para el proxy. El pool de `ClientSession` separa las conexiones
directas, las de proxy en claro y los túneles TLS, y reutiliza cada clave con
la misma política de keep-alive, límites y timeout idle. `open_stream` también
usa el mismo túnel y lo devuelve al pool al EOF. En JavaScript el tipo y los
helpers son portables, pero el transporte con proxy responde `E0812`.

## Cookies de cliente

`Cookie` y `CookieJar` son portables y se pueden usar sin red para construir,
parsear y consultar cookies. `ClientSession` es la variante nativa de C++ que
posee un jar explícito; `Client` sigue siendo el cliente sin estado.

```pengu
invoke "std/io"
invoke "tinta/cpp"

main = ->
  mut sesion = tinta::client_session(tinta::client().with_base_url("https://localhost:8443").with_tls(tinta::tls_options("ruta/a/ca.pem", "http/1.1")))

  primera = sesion.get("/login")
  if primera.is_err()
    io::println("error=#{primera.error().kind().name()}")
    return

  -- El jar guarda Set-Cookie de la respuesta y la siguiente petición la envía.
  segunda = sesion.get("/perfil")
  if segunda.is_ok()
    io::println("body=#{segunda.value().text().value_or("")}")

  for cookie in sesion.cookies()
    io::println("#{cookie.name()}=#{cookie.value()} domain=#{cookie.domain()} path=#{cookie.path()}")
```

Sin `ClientSession`, un `Client` no guarda cookies. Una cabecera `Cookie`
manual se conserva y, dentro de una sesión, se combina con el jar sin repetir
nombres. El parser acepta `Domain`, `Path`, `Expires` (RFC 1123), `Max-Age`,
`Secure`, `HttpOnly` y `SameSite`; `Max-Age` prevalece sobre `Expires` y un
valor no positivo borra la cookie. Una cookie sin `Domain` es host-only; una
cookie `Secure` solo se envía por https. No se implementa una lista de sufijos
públicos: se rechazan dominios de una sola etiqueta y dominios no relacionados
con el origen.

## Pool de conexiones de sesión

`ClientSession` conserva conexiones HTTP/1.1 ociosas y sesiones HTTP/2 y las
reutiliza dentro de la misma sesión. El pool no es global: dos sesiones no
comparten conexiones. `Client` sigue abriendo y cerrando una conexión o sesión
por petición. Para HTTP/2, una sesión del pool puede multiplexar varios
streams (`send_batch`) y se devuelve al pool solo si no recibió GOAWAY y no
quedan streams activos.

```pengu
invoke "std/io"
invoke "tinta/cpp"

main = ->
  politica = tinta::pool_options().with_max_total(4).with_idle_timeout(15000)
  mut sesion = tinta::client_session(tinta::client().with_base_url("http://127.0.0.1:8080"))
  mut sesion = sesion.with_pool(politica)

  primero = sesion.get("/get")
  segundo = sesion.get("/get")
  if segundo.is_ok()
    io::println("status=#{segundo.value().status()}")
  io::println("idle=#{sesion.idle_connections()}")
  sesion.close()
```

Una conexión vuelve al pool solo si la respuesta no pide `Connection: close` y
el cuerpo quedó completo (`Content-Length`, chunked o sin cuerpo). Un error de
escritura, lectura o parseo la descarta. `max_idle_per_origin` (4 por defecto),
`max_total` (8 por defecto) e `idle_timeout_ms` (30 s por defecto) acotan el
pool. `with_pool_enabled(false)` desactiva la reutilización y vuelve al
comportamiento de una conexión por petición. `idle_connections()` cuenta ambos
protocolos; `idle_h2_connections()` e `idle_http1_connections()` dan el
desglose. Cambiar de cliente, de jar o de política cierra el pool anterior
antes de devolver la sesión nueva.

## Uso del servidor nativo

```pengu
invoke "std/io"
invoke "tinta/cpp"

main = -> void
  mut servidor = tinta::server(tinta::server_config().with_port(8080))
  fallo = servidor.bind()
  if fallo.is_some()
    io::println("bind_error=#{fallo.value().kind().name()}")
    return

  while true
    resultado = servidor.accept_request(30000)
    if resultado.is_timed_out()
      break
    if resultado.is_disconnected()
      continue
    if resultado.is_err()
      servidor.send_response(tinta::server_error_response(resultado.error()))
      continue
    pedido = resultado.value()
    base = tinta::response_new(200).value()
    respuesta = base.with_body(tinta::text_body("#{pedido.method().name()} #{pedido.path()}"))
    servidor.send_response(respuesta)

  servidor.close()
```

`bind()` liga el listener; con `port = 0` el sistema elige un puerto efímero y
`local_port()` devuelve el real. `accept_request(timeout_ms)` acepta una
conexión nueva o lee la siguiente petición de una conexión keep-alive;
`send_response` escribe la respuesta y decide `Connection`, `Content-Length` o
`Transfer-Encoding: chunked`. El bucle debe tratar `is_disconnected()` como un
cierre ordenado del par y `is_timed_out()` como plazo vencido, sin fabricar una
petición. Una petición malformada no lanza: el resultado trae un `HttpError` que
el handler puede convertir con `server_error_response` (400, 413, 431, 501…) o
ignorar con su propia respuesta. Este modelo explícito sigue existiendo y es
secuencial: una conexión por vez y sin TLS servidor; un ClientHello TLS
devuelve `tls_unsupported` con 400.

### Servidor con acceptor y workers (F11.B.3a)

`serve_until(handler, max_requests)` usa un acceptor `poll` y un pool acotado de
workers de transporte:

```pengu
invoke "std/io"
invoke "tinta/cpp"

atender = (pedido: tinta::Request) -> tinta::Response
  base = tinta::response_new(200).value()
  base.with_body(tinta::text_body("ruta=#{pedido.path()}"))

main = -> void
  config = tinta::server_config().with_port(8080).with_workers(4)
  mut servidor = tinta::server(config)
  fallo = servidor.bind()
  if fallo.is_some()
    io::println("bind_error=#{fallo.value().kind().name()}")
    return
  io::println("puerto=#{servidor.local_port()}")
  io::flush()
  error = servidor.serve_until(atender, 0)
  if error.is_some()
    io::println("serve_error=#{error.value().kind().name()}")
  cierre = servidor.shutdown(1000)
  io::println("atendidas=#{servidor.served_requests()} forzadas=#{cierre.forced()}")
```

El acceptor alimenta una cola acotada; cada worker lee y parsea una petición y
la entrega al despachador. **El handler se ejecuta serializado en el hilo que
llama a `serve`**, no dentro del worker: las reglas actuales de `ThreadSafe`
rechazan capturar `function<...>` en un `thread`, así que el paralelismo es de
transporte. Un cuerpo lento puede ocupar un worker hasta el timeout de
petición; una conexión idle keep-alive puede ocuparlo hasta el timeout idle.
Las colas no crecen sin límite y el cuerpo se bufferiza hasta `max_body`; B.3a
no ofrece un lector incremental de socket.

`with_workers` (1..64), `with_max_connections` (1..65536) y
`with_drain_timeout` (1..300000 ms) acotan el pool, las conexiones y el drenaje.
SIGTERM/SIGINT inician la parada ordenada: dejan de aceptar, drenan la cola,
cierran conexiones ociosas y, al vencer el plazo, fuerzan el cierre y lo
reportan. `shutdown` es idempotente fuera del bucle. Con `max_requests > 0`
`serve_until` termina tras atender ese número.

Para routing, `umbral` añade `umbral::serve_router(server, router, max_requests)`.
Usa `Router::dispatch_wire`, que conserva el cuerpo de un HEAD sobre GET para
calcular `Content-Length`; el servidor omite el cuerpo al serializar.

### Servidor TLS (F11.B.4b)

`ServerTlsOptions` añade TLS servidor al acceptor y a los workers existentes.
El certificado y la clave se pasan como **contenido PEM**, no como rutas; una
aplicación puede leerlos con `std/fs`. La lista ALPN por defecto sigue siendo
`http/1.1`; desde F11.B.4c `with_alpn("h2")` o `with_alpn("h2,http/1.1")`
negocian el servidor HTTP/2 nativo. No hay modo inseguro ni forma de desactivar
la verificación.

```pengu
invoke "std/fs"
invoke "std/io"
invoke "std/os"
invoke "tinta/cpp"

leer = (ruta: string) -> string
  fs::read_to_string(ruta).value_or("")

atender = (pedido: tinta::Request) -> tinta::Response
  base = tinta::response_new(200).value()
  base.with_body(tinta::text_body("ruta=#{pedido.path()} tls=1"))

main = -> void
  argumentos = os::args()
  cert = leer(argumentos[1])
  clave = leer(argumentos[2])
  tls = tinta::server_tls(cert, clave).with_min_version(tinta::TlsVersion::Tls12).with_handshake_timeout(5000)
  config = tinta::server_config().with_port(8443).with_tls(tls)
  mut servidor = tinta::server(config)
  fallo = servidor.bind()
  if fallo.is_some()
    io::println("bind_error=#{fallo.value().kind().name()}")
    return
  io::println("tls=1 puerto=#{servidor.local_port()}")
  io::flush()
  error = servidor.serve_until(atender, 0)
  if error.is_some()
    io::println("serve_error=#{error.value().kind().name()}")
  cierre = servidor.shutdown(1000)
  io::println("atendidas=#{servidor.served_requests()} forzadas=#{cierre.forced()}")
```

`server_tls(cert_pem, key_pem)` crea la configuración sin mTLS;
`server_tls_mutual(cert_pem, key_pem, client_ca_pem)` exige un certificado de
cliente firmado por esa CA. `with_client_ca`, `with_alpn`, `with_min_version`,
`with_max_version` y `with_handshake_timeout` devuelven una copia. El
handshake se hace en el worker con el timeout configurado: un cliente en claro,
una CA/hostname incorrectos, un certificado de cliente ausente o un ALPN sin
acuerdo cierran solo esa conexión con `tls_handshake_failed`,
`tls_client_auth_failed`, `invalid_alpn` o `timeout`. El acceptor, el resto de
conexiones, el keep-alive, `max_connections`, el drenaje y SIGTERM/SIGINT
siguen funcionando.

`Server.tls()`/`Server.is_tls()` y `ServerConfig.tls()` permiten consultar la
configuración. El modo secuencial `accept_request` también hace el handshake y
devuelve el error estable en lugar de entregar una `Request` inventada.

### Servidor HTTP/2 (F11.B.4c)

El servidor HTTP/2 usa nghttp2 1.71.0 y el mismo TLS, acceptor y despachador
que HTTP/1.1. Hay dos modos explícitos:

- **h2 sobre TLS:** `server_tls(cert, key).with_alpn("h2")` exige ALPN `h2`;
  `with_alpn("h2,http/1.1")` acepta ambos y conserva HTTP/1.1 para clientes que
  no negocien h2. Sin intersección ALPN el handshake falla.
- **h2c de conocimiento previo:** `ServerConfig.with_http2_prior_knowledge(true)`
  habla HTTP/2 en claro desde el primer byte. No hay `Upgrade` ni
  `HTTP2-Settings`, y no se combina con TLS.

```pengu
invoke "std/fs"
invoke "std/io"
invoke "std/os"
invoke "tinta/cpp"

atender = (pedido: tinta::Request) -> tinta::Response
  base = tinta::response_new(200).value()
  base.with_body(tinta::text_body("h2 ruta=#{pedido.path()}"))

main = -> void
  argumentos = os::args()
  cert = fs::read_to_string(argumentos[1]).value_or("")
  clave = fs::read_to_string(argumentos[2]).value_or("")
  tls = tinta::server_tls(cert, clave).with_alpn("h2,http/1.1")
  config = tinta::server_config().with_port(8443).with_tls(tls)
  mut servidor = tinta::server(config)
  if servidor.bind().is_some()
    return
  io::println("puerto=#{servidor.local_port()}")
  io::flush()
  error = servidor.serve_until(atender, 0)
  if error.is_some()
    io::println("error=#{error.value().kind().name()}")
  cierre = servidor.shutdown(1000)
  io::println("atendidas=#{servidor.served_requests()} forzadas=#{cierre.forced()}")
```

Cada conexión tiene una sesión nghttp2 con HEADERS/DATA/trailers, HPACK,
SETTINGS, flow control, RST_STREAM y GOAWAY. Se anuncian 100 streams
concurrentes y una ventana inicial de 65535 bytes; `MAX_HEADER_LIST_SIZE` toma
`max_header` y el servidor no envía `ENABLE_PUSH` (RFC 9113 lo prohíbe en
servidores) ni emite PUSH_PROMISE. Los streams de una conexión se atienden en
**secuencia**: un worker entrega una petición y vuelve a la cola, el
despachador ejecuta el handler y responde antes de devolver la conexión. No se
promete concurrencia de handlers. Los trailers de respuesta se envían después
del cuerpo; los trailers de petición se validan, pero `Request` no los expone.

`umbral::Router` funciona igual que en HTTP/1.1: 404, 405 con `Allow`, HEAD
sobre GET, OPTIONS, middleware y error handler. La parada ordenada envía
GOAWAY, termina los streams activos hasta `drain_timeout_ms` y cierra. Superar
`max_header`/`max_body` produce RST_STREAM con `PROTOCOL_ERROR` o
`ENHANCE_YOUR_CALM`.

En el monorepo, el ejemplo equivalente usa
`invoke "../src/cpp"` desde `packages/tinta/examples/client.pengu` y
`packages/tinta/examples/server.pengu`:

```sh
pengu run examples/client.pengu -- http://127.0.0.1:8080
pengu run examples/client.pengu -- https://localhost:8443 ruta/a/ca.pem
pengu run examples/client_pool.pengu -- http://127.0.0.1:8080
pengu run examples/client_stream.pengu -- http://127.0.0.1:8080
pengu run examples/client_request_stream.pengu -- http://127.0.0.1:8080
pengu run examples/client_request_h2_stream.pengu -- http://127.0.0.1:8080
pengu run examples/client_http2.pengu -- https://localhost:8443 ruta/a/ca.pem
pengu run examples/client_http2_multiplex.pengu -- https://localhost:8443 ruta/a/ca.pem 4
pengu run examples/client_proxy.pengu -- http://127.0.0.1:8080 http://127.0.0.1:3128
pengu run examples/server.pengu -- 8080 8
pengu run examples/server.pengu -- 0 8          # puerto efímero impreso
pengu run examples/server_serve.pengu -- 0 0 4 # acceptor + workers, SIGTERM
pengu run examples/server_tls.pengu -- ruta/a/cert.pem ruta/a/key.pem - 8443
pengu run examples/server_h2.pengu -- ruta/a/cert.pem ruta/a/key.pem h2 8443
pengu run benchmarks/client_bench.pengu -- http://127.0.0.1:8080 100
pengu run benchmarks/pool_bench.pengu -- http://127.0.0.1:8080 100
pengu run benchmarks/stream_bench.pengu -- http://127.0.0.1:8080 100
pengu run benchmarks/client_request_stream_bench.pengu -- http://127.0.0.1:8080 50
pengu run benchmarks/client_request_h2_stream_bench.pengu -- http://127.0.0.1:8080 "" 20
pengu run benchmarks/server_bench.pengu -- 0 500
pengu run benchmarks/server_loop_bench.pengu -- 0 500 4
pengu run benchmarks/server_tls_bench.pengu -- cert.pem key.pem - 0 500 4
pengu run benchmarks/server_h2_bench.pengu -- h2c - - 0 500 4
pengu run benchmarks/server_compression_bench.pengu -- 0 100
pengu run benchmarks/tls_bench.pengu -- https://localhost:8443 ruta/a/ca.pem 25
pengu run benchmarks/http2_bench.pengu -- https://localhost:8443 ruta/a/ca.pem 100
pengu run benchmarks/http2_multiplex_bench.pengu -- https://localhost:8443 ruta/a/ca.pem 20 8
```

El ejemplo completo sin red está en
[`examples/demo.pengu`](examples/demo.pengu). Se ejecuta con:

```sh
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
```

La salida del núcleo es determinista y coincide en C++ y JavaScript.

### Compresión de servidor (F11.B.6d)

La compresión es opt-in y solo cubre respuestas bufferizadas (`Response`). Sin
`with_compression`, el servidor no toca el cuerpo ni añade `Vary`.

```pengu
mut opciones = tinta::server_compression()
  .with_brotli(true)
  .with_zstd(true)
  .with_min_size(size_t::from(1024))
  .with_max_output(size_t::from(1048576))

config = tinta::server_config().with_port(8080).with_compression(opciones)
```

El servidor negocia `Accept-Encoding` por qvalues, prefiere `br`, `zstd`,
`gzip` y `deflate` en ese orden, añade `Vary: Accept-Encoding`, fija
`Content-Encoding` y `Content-Length` comprimidos y cae a `identity` si el
cliente no acepta nada, el cuerpo está fuera de umbral o el codificador falla.
HEAD, 1xx, 204, 304, 206, cuerpos vacíos y respuestas ya codificadas no se
comprimen. `ResponseWriter`, SSE y WebSocket siguen sin compresión. Para HTTP/3
se usa `H3ServerConfig.with_compression` con la misma política.

### Hooks de observabilidad (F11.B.6e)

Los hooks son valores explícitos y opcionales. No hay logger global ni
registro de hooks: se conectan al `Client`, `ClientSession`, `ServerConfig`,
`H3ServerConfig` o `H3Client` que los usa.

```pengu
registrar = (evento: tinta::HookEvent) -> tinta::HookOutcome
  io::println("evento=#{evento.kind().name()} proto=#{evento.protocol()} status=#{evento.status()} err=#{evento.error_kind()}")
  tinta::HookOutcome::Delivered

config = tinta::server_config().with_port(8080).with_hooks(tinta::hooks_on_event(registrar))
```

`hooks_new()` está desactivado. `hooks_on_event` conecta un adaptador a todos
los eventos; también existen `with_connection_accepted`, `with_request_start`,
`with_response_end`, etc. El evento nunca incluye cabeceras, cookies, cuerpos
ni secretos. Un hook que devuelve `HookOutcome::Failed` se considera una
entrega fallida y el transporte continúa; el servidor no se cae ni cambia el
framing. La cola nativa de eventos del servidor está acotada a 1024; al llenarse
descarta y el despachador emite un error `event_overflow` una vez por aumento,
sin bloquear a los workers.

`examples/hooks.pengu` imprime un log estructurado y
`examples/hooks_faro.pengu` traduce cada evento a un contador y un span de
`faro`. `tinta` no declara `faro` como dependencia y `faro` sigue sin depender
de `tinta`.

### Servidor HTTP/3 (F11.B.6b)

`H3Server` es un listener UDP/QUIC explícito. Exige TLS 1.3 con ALPN `h3`;
no hay modo inseguro ni fallback a HTTP/1.1/HTTP/2 en el mismo socket.

```pengu
invoke "std/io"
invoke "tinta/cpp"

atender = (pedido: tinta::Request) -> tinta::Response
  base = tinta::response_new(200).value()
  base.with_body(tinta::text_body("ruta=#{pedido.path()}"))

main = -> void
  tls = tinta::h3_tls(cert_pem, key_pem)
  config = tinta::H3ServerConfig("127.0.0.1", 8443, tls, 30000, 60000, size_t::from(65536), size_t::from(16777216), 100, 10000, 2000, none)
  mut servidor = tinta::h3_server(config)
  fallo = servidor.bind()
  if fallo.is_some()
    io::println("bind_error=#{fallo.value().kind().name()}")
    return
  io::println("puerto=#{servidor.local_port()}")
  io::flush()
  error = servidor.serve_until(atender, 0)
  if error.is_some()
    io::println("serve_error=#{error.value().kind().name()}")
  servidor.close()
```

Prueba de referencia:

```bash
curl --http3-only --cacert ca.pem https://localhost:8443/
```

`serve_until`/`serve` entregan una `Request` con `version() == "HTTP/3"` y
responden con HEADERS+DATA bufferizados. El routing real se conecta con
`umbral::serve_router_h3(servidor, router, max_requests)`, que aplica 404, 405,
HEAD, OPTIONS y middleware. SIGTERM/SIGINT inician GOAWAY y drenaje; `goaway`
hace lo mismo de forma explícita y `close` libera el socket de forma
idempotente. No hay streaming incremental de respuesta HTTP/3, trailers de
respuesta, push, mTLS de servidor ni cliente HTTP/3 en este corte. Un cuerpo mayor que
`max_body` recibe 413; un bloque de cabeceras por encima de `max_header` recibe
431; un mensaje malformado que nghttp3 rechaza cierra su conexión sin tumbar
el servidor. El binario necesita OpenSSL >= 3.5 (API QUIC TLS); con versiones
anteriores `bind` devuelve `http3_unsupported`.

### Cliente HTTP/3 (F11.B.6c)

`H3Client` es un cliente QUIC/HTTP/3 explícito. Cada petición abre una
conexión nueva con TLS 1.3, verificación de certificado y nombre, SNI y ALPN
`h3`; no hay modo inseguro ni fallback a HTTP/1.1/HTTP/2.

```pengu
invoke "std/io"
invoke "tinta/cpp"

main = -> void
  opciones = tinta::http3_options().with_ca_file("ca.pem")
  cliente = tinta::http3_client(opciones)
  if not cliente.is_available()
    io::println("http3_unsupported")
    return
  respuesta = cliente.get("https://localhost:8443/")
  if respuesta.is_err()
    io::println("error=#{respuesta.error().kind().name()}")
    return
  io::println("status=#{respuesta.value().status()} cuerpo=#{respuesta.value().text().value_or("")}")
```

`with_ca_file("")` usa las CAs del sistema. Los límites se ajustan con
`with_timeout`, `with_idle_timeout`, `with_handshake_timeout`,
`with_limits(max_header, max_body)` y `with_max_streams`. Un cuerpo mayor que
`max_body` devuelve `body_too_large`; un bloque de cabeceras mayor que
`max_header`, `header_too_large`; un certificado no confiable,
`tls_certificate_invalid`; un hostname incorrecto, `hostname_mismatch`; un
ALPN distinto, `alpn_mismatch`; un GOAWAY o un reset del stream,
`http3_goaway`/`http3_stream_reset`. Un 3xx se entrega como respuesta normal:
no se siguen redirects. El cuerpo se bufferiza; no se simula streaming.
Cuando un nombre resuelve a IPv4 e IPv6, el cliente prefiere IPv4; un literal
o un nombre solo-IPv6 usa IPv6. Linux es la plataforma validada; el CI de
Ubuntu puede carecer de OpenSSL >= 3.5 y entonces la suite declara
`http3_unsupported`.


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
- `Cookie` / `CookieJar` / `SameSite`: portables. `Cookie` guarda nombre,
  valor, dominio, path, `expires_at` (epoch o `none`), `Secure`, `HttpOnly`,
  `SameSite` y `host_only`. `CookieJar` ofrece `add`, `get`, `remove`, `clear`,
  `cookies`, `header_for(url)` y `store_from_response(url, headers)`, con
  variantes `*_at` para un reloj explícito. `cookie_jar_new()` crea un jar
  vacío.
- `Request`: `request_new`, `request_with_header`, `with_headers`,
  `with_body`, `method`, `url`, `headers`, `body` y `version`. La versión se
  conserva al copiar con `with_headers`/`with_body`.
- `Response`: `response_new`, `response_with_header`, `with_headers`,
  `with_body`, `status`, `headers`, `header`, `trailers`, `trailer`, `body`,
  `text`, `bytes`, `json`, `is_ok`, `error` y `reason`; `response_chunked`
  marca la respuesta para el wire chunked. `trailers()` y `trailer(nombre)`
  exponen los trailers de HTTP/2; en HTTP/1.1 y respuestas sin trailers son
  vacíos. `json` devuelve texto sin parsear; no hay dependencia de `bruma`.
- `HttpErrorKind` / `HttpError`: además de los errores de F11.A, el cliente usa
  `invalid_response`, `invalid_timeout`, `invalid_limit`,
  `tls_handshake_failed`, `certificate_verification`, `hostname_mismatch`,
  `invalid_ca_file`, `invalid_alpn`, `alpn_mismatch`, `tls_backend_failure`,
  `connection_refused`, `dns_failure`, `connect_failed`, `timeout`, `closed`,
  `io_failure`, `body_too_large`, `header_too_large`, `chunked_unsupported`
  (este último solo para una petición chunked HTTP/1.0 del servidor y para la
  capa JavaScript), `too_many_redirects` (límite o bucle de redirects),
  `unsupported_encoding` (codificación de contenido no admitida o compresión
  desactivada), `proxy_connect_failed` (el proxy rechaza el túnel `CONNECT` o
  responde con un protocolo inválido), `proxy_tls_unsupported` (configuración
  `Https`, es decir TLS contra el proxy), `http2_unsupported` (HTTP/2 a través
  de proxy, `send_batch` sin HTTP/2, esquema o modo incompatible, o capacidad
  no implementada),
  `http2_goaway` (el servidor cerró la conexión con GOAWAY antes de completar
  la respuesta), `http2_stream_reset` (RST_STREAM o `REFUSED_STREAM`),
  `tls_certificate_invalid` (certificado o clave PEM del servidor inválidos) y
  `tls_client_auth_failed` (certificado de cliente ausente o no confiable).
  `tls_unsupported` se usa también cuando el servidor recibe un ClientHello
  TLS en su listener en claro o cuando se pide un handshake en una conexión sin
  TLS configurado.

### Cliente

- `client() -> Client` crea un cliente sin base, timeout de 30 s, cuerpo máximo
  de 16 MiB, cabeceras máximas de 64 KiB y TLS con las CAs del sistema.
- `with_base_url(texto)`, `with_header(nombre, valor)`, `with_headers(headers)`,
  `with_timeout(ms)`, `with_max_body(bytes)`, `with_max_header(bytes)`,
  `with_tls(opciones)`, `with_redirects(policy)`, `with_compression(activa)`,
  `with_brotli(activa)`, `with_zstd(activa)`, `with_compression_options(opciones)`
  y `with_proxy(proxy)` devuelven un cliente nuevo; no mutan el original.
  `redirects()`, `compression()`, `compression_options()` y `proxy()` consultan
  la configuración activa.
- `Compression` / `CompressionOptions`: `Identity`, `Gzip`, `Deflate`,
  `Brotli`, `Zstd`; `name()`, `is_required()`, `is_optional()`,
  `default_compression_options()`, `compression_none()`, `with_brotli`,
  `with_zstd`, `accept_encoding()` y `allows(codificacion)`.
- `TlsOptions`: `tls_system_roots()`, `tls_options(ca_file = "", alpn =
  "http/1.1")`, `ca_file()`, `alpn()`, `with_ca_file(ruta)` y
  `with_alpn(protocolos)`. No existe un flag inseguro.
- `Http2Options` / `Http2Mode`: `http2_disabled()` (por defecto),
  `http2_tls()`, `http2_tls_fallback()` y `http2_prior_knowledge()`;
  `with_mode`, `with_max_concurrent_streams(1..1000)` y
  `with_initial_window(16384..16777216)`. `validate_http2_options` devuelve
  `invalid_limit` para un rango inválido. El ALPN de HTTP/2 lo fija el modo, no
  `TlsOptions.alpn()`. La multiplexación concurrente no está implementada:
  cada llamada usa un stream y una conexión.
- `request(method, target, body)`, `send(request)`, `get(target)`,
  `post(target, body)`, `put(target, body)`, `patch(target, body)`,
  `delete(target)`, `head(target)` y `options(target)` devuelven `ClientResult`.
- `close()` marca el cliente como cerrado e `is_closed()` lo consulta. `Client`
  no tiene recursos persistentes: cada petición abre y cierra su conexión. La
  `ClientSession` sí libera su pool en `close()`.
- `ClientResult`: `is_ok`, `is_err`, `value() -> Response` y `error()`.
  Un estado HTTP 4xx/5xx es una respuesta válida (`ClientResult.is_ok` es
  verdadero) con `Response.is_ok()` falso.
- `RedirectPolicy`: `None`, `Manual` y `Follow(int)`. `follow(n)` construye
  `Follow(n)`; el rango válido es 1..20 y `with_redirects` rechaza fuera de
  rango con `invalid_limit`. 301/302/303 convierten `POST` en `GET` sin cuerpo;
  303 elimina el cuerpo de los demás métodos; 307/308 conservan método y
  cuerpo; `HEAD` nunca lleva cuerpo. Al cambiar de origen se eliminan
  `Authorization`, `Proxy-Authorization` y `Cookie` de la petición siguiente.
- `ClientSession`: `client_session(client)` o `client_session_with(client,
  jar)` crean una sesión con un `CookieJar` y un pool propios. Sus peticiones
  son `mut` porque guardan `Set-Cookie` y el pool; expone `cookies()`,
  `cookie_header(target)`, `pool_options()`, `is_pool_enabled()`,
  `idle_connections()`, `idle_h2_connections()`, `idle_http1_connections()`,
  `send_batch`, `with_pool`, `with_pool_enabled`, `with_client`, `with_jar`,
  `add_cookie`, `remove_cookie`, `clear_cookies` y `close`. Dos
  sesiones no comparten cookies ni conexiones. No hay jar ni pool globales.
  `with_client`, `with_jar`, `with_pool` y `with_pool_enabled` son `mut` y
  cierran el pool anterior.
- `PoolOptions`: `pool_options()` devuelve la política activa, 4 conexiones
  ociosas por origen, 8 en total y 30 s de timeout idle. `with_enabled`,
  `with_max_idle_per_origin`, `with_max_total` y `with_idle_timeout` construyen
  variantes; `validate_pool_options` devuelve `invalid_limit` o
  `invalid_timeout` para valores fuera de rango. El tipo y la validación son
  portables; el pool con handles es solo C++.
- `Proxy`: `None`, `Http(Url)`, `Https(Url)` y `NoProxy(vector<string>)`.
  `proxy_http(url)`, `proxy_https(url)` y `proxy_no_proxy(hosts)` construyen
  variantes; `proxy_name`, `proxy_url`, `proxy_mode`, `proxy_bypasses` y
  `validate_proxy` son portables. `with_proxy` no lee variables de entorno.
  `Http` solo acepta URLs `http://`; un destino `https://` usa `CONNECT` y TLS
  de extremo a extremo. `Https` (TLS contra el proxy) devuelve
  `proxy_tls_unsupported`; `Proxy-Authorization` devuelve `invalid_request`.
  `NoProxy` hace matching exacto o por sufijo con punto. El transporte con
  proxy es solo C++.
- `open_stream(method, target, body)` existe en `Client` y en `ClientSession`
  (este último es `mut`). Devuelve `StreamOpenResult` con `is_ok`, `is_err`,
  `value() -> ResponseStream` y `error()`. `Client` cierra la conexión al
  terminar; `ClientSession` la devuelve al pool si es reutilizable.
- `open_request(method, target, BodyFraming)` existe en `Client` y en
  `ClientSession` (este último es `mut`). Devuelve `RequestOpenResult` con
  `is_ok`, `is_err`, `value() -> RequestWriter` y `error()`.
  `BodyFraming` es `Chunked` o `Fixed(bytes)`; `body_framing_chunked()`,
  `body_framing_fixed(bytes)`, `framing_length`, `is_chunked_framing` y
  `validate_body_framing` son helpers portables. `RequestWriter` expone
  `url()`, `framing()`, `is_chunked()`, `declared_length()`, `bytes_written()`,
  `is_open()`, `is_finished()`, `is_aborted()`, `is_failed()`, `last_error()`,
  `jar()`, `write(datos)`, `write_text(texto)`, `finish() -> ClientResult` y
  `abort()`. `ClientSession.finish_request(writer)` termina y actualiza el jar.
  En JavaScript nativo responde `E0812`.
- `ResponseStream`: `status()`, `headers()`, `read(max_bytes) -> StreamReadResult`,
  `close()`, `is_eof()`, `is_closed()` y `last_error()`. `StreamReadResult`
  ofrece `is_ok`, `is_err`, `value()`/`bytes()`, `eof()` y `error()`. El cuerpo
  no se bufferiza completo: `max_body` se aplica al total entregado.
- `open_stream` no sigue redirects; `Manual`, `None` y `Follow` entregan el 3xx
  como stream normal. No decodifica gzip/deflate de forma incremental: anuncia
  `identity` salvo cabecera manual. En JavaScript nativo responde `E0812`.
- `websocket_connect(url, WebSocketOptions) -> WebSocketResult` acepta `ws://`
  y `wss://`. `WebSocketOptions` ofrece `with_timeout`, `with_max_frame`,
  `with_max_message`, `with_max_header`, `with_ca_file` y `with_origin`.
  `WebSocket` expone `send_text`, `send_binary`, `ping`, `receive`, `close`,
  `is_open`, `is_closed`, `close_code` y `close_reason`. `receive` es
  bloqueante, atiende ping/pong/close y devuelve `WebSocketReceiveResult` con
  `WebSocketMessage` de texto, binario o close. El cliente nativo es solo C++.
- `sse_options() -> SseOptions` con `with_timeout`, `with_max_line`,
  `with_max_event`, `with_max_field`, `with_max_buffer`, `with_max_total`,
  `with_retry`, `with_retry_cap`, `with_max_reconnects`, `with_reconnect`,
  `with_ca_file`, `with_last_event_id`, `with_proxy` y `with_http2`;
  `validate_sse_options` devuelve `invalid_timeout`/`invalid_limit`.
  `SseEvent` expone `data`, `event`, `id`, `has_id`, `retry` y
  `last_event_id`; `SseParser.feed`/`feed_text`, `next_event`, `finish`,
  `error`, `last_event_id` y `retry_ms` implementan el flujo portable.
  `sse_format_event`, `sse_format_events`, `sse_format_comment` y
  `sse_response_headers` construyen cuerpos y cabeceras.
  `event_stream_connect(url, SseOptions)` (alias `sse_connect`) devuelve
  `EventStreamResult`; `EventStream.next_event()`/`receive()` devuelven
  `SseEventResult` con evento, EOF o error. El cliente es solo C++ y `--target
  js` responde `E0812`; el parser/formateador sí es portable.

### Servidor

- `server_config()` devuelve `127.0.0.1:8080`, backlog 128, timeout de E/S de
  30 s, 64 KiB de cabeceras, 16 MiB de cuerpo, `keep_alive = true`, timeout idle
  de 60 s, 100 peticiones por conexión, 4 workers, 1024 conexiones y 10 s de
  drenaje. `host_name()`, `port()`, `backlog()`, `timeout_ms()`,
  `max_header_bytes()`, `max_body_bytes()`, `keep_alive()`,
  `idle_timeout_ms()`, `max_requests()`, `workers()`, `max_connections()` y
  `drain_timeout_ms()` consultan la configuración; `with_host`, `with_port`,
  `with_backlog`, `with_timeout`, `with_max_header`, `with_max_body`,
  `with_keep_alive`, `with_idle_timeout`, `with_max_requests`, `with_workers`,
  `with_max_connections`, `with_drain_timeout`, `with_tls` y
  `with_compression` devuelven una copia. `port = 0` pide un puerto efímero.
  `compression()` devuelve la política o `none`.
- `ServerCompressionOptions`: `server_compression()`, `validate_server_compression`,
  `options()`, `min_size()`, `max_size()`, `max_output()`, `level()`,
  `is_enabled()` y `with_options`, `with_min_size`, `with_max_size`,
  `with_max_output`, `with_level`, `with_gzip`, `with_deflate`, `with_brotli`
  y `with_zstd`. Por defecto gzip/deflate, 1 KiB mínimo, 16 MiB máximo, 16 MiB
  de salida y nivel 6. Sin `with_compression` no se comprime.
- `ServerTlsOptions`: `server_tls(cert_pem, key_pem)`,
  `server_tls_mutual(cert_pem, key_pem, client_ca_pem)`, `certificate_pem()`,
  `private_key_pem()`, `client_ca_pem()`, `alpn()`, `min_version()`,
  `max_version()`, `handshake_timeout_ms()`, `with_client_ca`, `with_alpn`,
  `with_min_version`, `with_max_version` y `with_handshake_timeout`.
  `TlsVersion` tiene `Tls12` y `Tls13`. `validate_server_tls_options` devuelve
  `tls_certificate_invalid`, `invalid_alpn`, `invalid_timeout` o
  `invalid_limit` para una configuración imposible. La lista ALPN admite
  `http/1.1` y `h2`; cualquier otro protocolo es `invalid_alpn`.
- `server(config) -> Server`; `bind() -> HttpError?`, `local_port() -> int`,
  `is_bound()`, `is_closed()`, `is_tls()`, `last_error()` y
  `requests_on_connection()`. El bind valida host, puerto, backlog, timeout,
  timeout idle, límites y TLS antes de abrir el socket; un puerto ocupado
  devuelve `address_in_use` y un certificado/clave PEM inválidos devuelven
  `tls_certificate_invalid`.
- `accept_request(timeout_ms) -> ServerAcceptResult` con `is_ok()`,
  `is_timed_out()`, `is_disconnected()`, `is_err()`, `value() -> Request` y
  `error()`. Un error de parseo deja la conexión pendiente para responder; un
  timeout no es un error de transporte y un cierre ordenado del par se informa
  con `is_disconnected()`.
- `accept_websocket(request, options) -> WebSocketResult` hace el upgrade
  RFC 6455 sobre la conexión HTTP/1.1 pendiente, escribe 101 y transfiere el
  socket al `WebSocket`; conserva los bytes ya bufferizados como primeros
  frames. Si el handshake falla, la conexión sigue pendiente para responder.
  Es solo C++ y atiende las conexiones en secuencia.
- `send_response(response) -> HttpError?` decide `Connection: keep-alive` o
  `close` según la petición y la configuración, añade `Content-Length` o
  `Transfer-Encoding: chunked` (si la respuesta se marcó con
  `response_chunked`), omite el cuerpo en `HEAD` y cierra la conexión cuando no
  aplica keep-alive. En una respuesta HTTP/1.0 el chunked se degrada a
  `Content-Length` porque esa versión no delimita cuerpos así. Si la política
  de compresión está activa, `send_response` negocia `Accept-Encoding` y
  escribe el cuerpo comprimido con su `Content-Length`.
- `Request` del servidor conserva `method()`, `path()`, `query()`,
  `version()`, `headers()` y `body()`. La URL se construye con `Host` y el
  target en forma origen.
- `server_error_response(error)` usa `server_status_for_error`: 400 por
  defecto, 413 para `body_too_large`, 431 para `header_too_large`, 501 para
  chunked HTTP/1.0 o método desconocido y 408 para timeout.
- `close_connection()` cierra solo la conexión pendiente; `close()` cierra
  también el listener y es idempotente.
- `serve_until(handler, max_requests) -> HttpError?`, `serve(handler)` y
  `shutdown(drain_timeout_ms) -> ServerShutdownResult` añaden el acceptor
  `poll`, el pool de transporte y la parada ordenada. `is_running()`,
  `served_requests()`, `forced_connections()`, `active_connections()`,
  `local_addr()` y `last_shutdown()` exponen el estado. `shutdown` devuelve
  `is_err()` si se llama desde el hilo que sirve; no finge drenaje.
- El cuerpo de petición sigue siendo `Body` en memoria hasta `max_body`; no hay
  lector incremental de socket en B.3a. Las respuestas se escriben completas o
  chunked en memoria, sin streaming incremental.

## Semántica HTTP/1.1

- El cliente envía `HTTP/1.1`, `Host` y `Content-Length`. `Client` añade
  `Connection: close` y abre una conexión por petición; `ClientSession` usa
  `Connection: keep-alive` y reutiliza la conexión si la respuesta no pide
  cerrarla.
- Se admite una respuesta con `Content-Length`, `Transfer-Encoding: chunked` o
  delimitada por cierre ordenado. `HEAD`, `204` y `304` no tienen cuerpo.
- Las respuestas chunked aceptan extensiones de chunk y trailers, exigen CRLF
  y aplican los límites de línea, cuerpo y cabeceras; un chunk malformado es
  `invalid_response`.
- `open_stream` usa el mismo framing que una respuesta bufferizada. Un cuerpo
  `Content-Length` se entrega en trozos sin leer por delante; un chunked se
  decodifica incrementalmente; sin longitud, termina con el cierre ordenado.
  La conexión vuelve al pool solo si el cuerpo se consumió completo, el buffer
  quedó vacío y el framing es reutilizable. Un `close` anticipado o un error
  cierra el socket y no deja handles en el pool.
- `open_request` usa el framing opuesto: `Chunked` emite un chunk por escritura
  y `0\r\n\r\n` en `finish`; `Fixed(n)` escribe exactamente `n` bytes y valida
  el total. Un cuerpo corto o largo es `invalid_request`, nunca una truncación
  silenciosa. La petición no se reintenta ni se reproduce tras un redirect; un
  3xx se entrega como respuesta. El pool solo recibe la conexión si el cuerpo
  de la respuesta se leyó completo y es reutilizable.
- Las líneas de estado deben ser `HTTP/1.1 <código>` con un código 200–599.
  Las cabeceras deben usar `CRLF`, tener `:` y pasar la validación de nombre y
  valor del núcleo.
- Los redirects se siguen según `RedirectPolicy`: por defecto `Follow(10)`;
  `None` y `Manual` devuelven la respuesta 3xx. `Location` relativo se resuelve
  contra la URL actual; un `Location` ausente o inválido es un error estable.
  Un bucle o agotar el límite es `too_many_redirects`. Al cambiar de origen se
  eliminan las credenciales y la cookie manual de la petición siguiente; con
  `ClientSession`, el jar decide qué cookies siguen siendo válidas por dominio
  y path. No hay proxy, autenticación ni reintentos.
- Las cookies de cada salto se guardan en el jar de la sesión. Una cookie
  host-only no se envía a otro host; una de dominio solo a su dominio o
  subdominios; `Secure` solo por https. `Max-Age` prevalece sobre `Expires` y
  un valor no positivo borra la cookie. Una `Set-Cookie` malformada se ignora
  sin romper la respuesta.
- `Content-Encoding: gzip` y `deflate` se decodifican tras resolver el cuerpo
  del wire. `identity` pasa sin cambios; una codificación desconocida o una
  cadena de codificaciones es `unsupported_encoding`. `max_body` acota el
  cuerpo descomprimido; gzip verifica CRC e ISIZE y un flujo truncado o
  corrupto es `invalid_response`. Tras decodificar se eliminan
  `Content-Encoding` y `Content-Length`. `HEAD`, 204 y 304 no se decodifican.
- El cliente TLS usa OpenSSL 3, exige TLS 1.2 o 1.3, envía SNI para nombres
  DNS y siempre verifica la cadena y el nombre (IP contra los SAN de IP). El
  cliente no presenta certificado propio: mTLS de cliente (identidad) y
  revocación OCSP/CRL quedan fuera de este corte. El servidor sí puede exigir
  certificado de cliente con una CA explícita.

En el servidor:

- Se acepta `HTTP/1.1` con `METHOD SP /target SP HTTP/1.1` y `Host`
  obligatorio. También se acepta `HTTP/1.0`, donde `Host` es opcional y la
  respuesta usa la misma versión. Las cabeceras exigen `CRLF`, nombre válido y
  valor sin CR/LF/NUL.
- El cuerpo de la petición se delimita con `Content-Length` o
  `Transfer-Encoding: chunked`; este último admite extensiones y trailers. No
  hay cuerpo delimitado por cierre ni `Expect: 100-continue`.
- En HTTP/1.1 la conexión es keep-alive salvo `Connection: close`; en HTTP/1.0
  solo si la petición pide `Connection: keep-alive`. El timeout idle y el límite
  de peticiones por conexión fuerzan el cierre.
- `HEAD` devuelve las cabeceras y `Content-Length` (o `Transfer-Encoding`) de
  la respuesta, pero no el cuerpo.
- Una respuesta marcada con `response_chunked` se serializa con
  `Transfer-Encoding: chunked`; el cuerpo se codifica completo en memoria. No
  hay streaming incremental.
- Un chunk HTTP/1.0 es `chunked_unsupported`; un método desconocido es
  `unsupported_method`; una petición malformada es `invalid_request`. El
  handler decide el estado con `server_error_response(error)`.
- Con TLS servidor, el handshake ocurre antes de parsear. Un cliente en claro
  contra el puerto TLS, una CA/hostname incorrectos, un certificado de cliente
  ausente o un ALPN sin acuerdo cierran solo esa conexión; el resto del
  servidor sigue. En un listener en claro, un ClientHello TLS se detecta como
  antes y devuelve `tls_unsupported` con estado 400. No hay servidor HTTP/2,
  redirects de servidor, cookies de servidor, proxy, compresión ni streaming.

## Frontera nativa

El shim `native/src/tinta_tcp.c` usa sockets POSIX (`getaddrinfo`, `connect`,
`poll`, `recv`, `send`, `close`). El shim `native/src/tinta_tls.c` usa la API
libssl de OpenSSL 3 sobre un socket no bloqueante y aplica el mismo plazo con
`poll` al connect TCP, al handshake, a cada lectura y a cada escritura. El shim
`native/src/tinta_zlib.c` usa la API de zlib (`inflateInit2`, `inflate`,
`inflateEnd`) y posee el búfer descomprimido; solo expone handles opacos y
buffers hexadecimales. El shim `native/src/tinta_http.c` envuelve llhttp 9.5.0
para parsear la línea inicial y las cabeceras de peticiones y respuestas; el
cuerpo, el chunked y el framing siguen en PenguScript en este corte. El shim
`native/src/tinta_server.c` usa `getaddrinfo`/`bind`/`listen`/`accept`, con
`poll` para el timeout de accept, y solo transporta bytes; desde F11.B.4b
también crea el `SSL_CTX` de servidor, hace `SSL_accept` no bloqueante y usa
`SSL_read`/`SSL_write` sobre el mismo handle. Desde F11.B.4c
`native/src/tinta_h2.c` mantiene una sesión `nghttp2_session_server_new2` por
conexión y mueve HEADERS/DATA/trailers, SETTINGS, WINDOW_UPDATE, RST_STREAM y
GOAWAY; libera la sesión cuando `tinta_server` cierra la conexión. Los handles
son opacos y se validan en una tabla con generación; un handle inventado
devuelve `closed` y no se desreferencia.

- La capa nativa es POSIX (Linux y macOS). Windows queda fuera de B.2h.
- El paquete declara `[binding.upstreams.openssl]` con OpenSSL 3.0.0 como
  referencia mínima, licencia Apache-2.0 y checksum declarativo; `pengu audit`
  no descarga el upstream. La versión realmente enlazada es la del sistema.
- Declara `[binding.upstreams.zlib]` con zlib 1.4, licencia `Zlib`, URL oficial
  y el SHA-256 real del tarball. No hay árbol vendorizado: se enlaza la zlib
  del sistema con `links = ["z"]` y el checksum es declarativo.
- Declara `[binding.upstreams.llhttp]` con llhttp 9.5.0, licencia `MIT`,
  `vendored = "third_party/llhttp"` y el checksum del árbol vendorizado. El
  parser no se enlaza del sistema: la fuente fijada se compila con el paquete,
  así que el parser es reproducible y `pengu audit` verifica cada archivo.
- `NOTICE`, `licenses/openssl.txt`, `licenses/zlib.txt` y
  `licenses/llhttp.txt` conservan la atribución de cada upstream.
- El servidor usa llhttp para la línea de petición y las cabeceras. El shim
  añade un acceptor `poll`, colas acotadas con `pthread_mutex`/`cond`, un pool
  acotado de workers de transporte, TLS servidor OpenSSL 3 y cierre forzado que
  despierta lecturas con `shutdown`. No añade libuv ni un reactor no bloqueante
  completo. El handler se ejecuta serializado en el hilo de `serve`. Una
  instancia puede aceptar varias conexiones, pero un cuerpo lento o una
  conexión idle puede ocupar un worker hasta su timeout.
- `ResponseStream` reutiliza `tinta_tcp.c` y `tinta_tls.c`; no añade shims,
  upstreams ni `.d.pengu` nuevos. La lectura incremental y el framing viven en
  `client_stream.pengu`; el shim solo transporta bytes.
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

- Una conexión por vez, con keep-alive secuencial; sin pool ni pipelining
  paralelo. El servidor cierra por `Connection: close`, timeout idle
  (configurable, 60 s por defecto) o límite de peticiones (100 por defecto).
- Timeout por operación, configurable con `with_timeout`; máximo 600000 ms.
  El mismo plazo se aplica a conexión TCP, handshake TLS, lectura, escritura y
  aceptación.
- Cuerpo de respuesta máximo de 16 MiB por defecto; límite configurable.
- En compresión, `max_body` se aplica al cuerpo descomprimido y el shim nativo
  detiene la inflación al alcanzar el límite. El cuerpo comprimido recibido en
  el wire usa el mismo límite como cota de memoria. Una bomba devuelve
  `body_too_large`; un gzip truncado o con CRC/tamaño incorrecto devuelve
  `invalid_response`. Brotli limita su ventana al máximo RFC 7932 (16 MiB) y
  Zstandard acota la ventana del frame a `max_body` (mínimo 1 MiB, techo
  128 MiB); ambos rechazan truncación, corrupción, frames concatenados y basura
  final. El streaming de respuesta no decodifica de forma incremental: negocia
  identidad salvo que el usuario fije `Accept-Encoding` a mano.
- Cabeceras de respuesta máximas de 64 KiB por defecto; límite configurable.
- En el servidor, 64 KiB de cabeceras y 16 MiB de cuerpo por defecto; ambos
  límites son configurables y se aplican antes de reservar el cuerpo completo.
  Superarlos devuelve `header_too_large`/`body_too_large`.
- En chunked, la línea de tamaño se limita a 8 KiB, el número de trozos a
  100000, el cuerpo a `max_body` y los trailers al límite de cabeceras. El
  tamaño declarado se valida antes de reservar memoria; nunca se trunca en
  silencio.
- Los redirects se limitan a 20 saltos como máximo (`follow(n)`, por defecto
  10). Una política fuera de 1..20 es `invalid_limit`; un bucle o el límite
  agotado es `too_many_redirects`. Cada salto abre una conexión nueva.
- Los hooks de observabilidad no sustituyen cabeceras ni cuerpos. La ruta se
  publica sin query string ni fragmento para no filtrar tokens; no hay hooks
  de streaming por bloque, cierre por conexión en servidor HTTP/3 ni eventos
  de conexión en `ClientSession` con pool. Un fallo del worker HTTP/2 antes de
  entregar la petición puede producir solo el cierre de conexión, no un
  `Error` inventado. Un `panic` dentro de un hook es fatal para el proceso;
  `HookOutcome::Failed` no lo es.
- TLS servidor exige certificado y clave PEM válidos; no hay modo inseguro.
  El rango por defecto es TLS 1.2..TLS 1.3 y el timeout de handshake es
  explícito. ALPN admite `http/1.1` y `h2`; el orden configurado es la
  preferencia y una lista vacía, duplicada o con otro protocolo es
  `invalid_alpn`. mTLS de servidor exige una CA de cliente; el cliente de
  `tinta` todavía no presenta certificado propio.
- HTTP/2 servidor acepta varios streams por conexión, pero los atiende en
  secuencia: no hay handler concurrente ni multiplexación de respuesta. La
  respuesta puede escribirse por bloques (B.5d2) con flow control y END_STREAM;
  el cuerpo de la petición se bufferiza con límites. Los trailers de petición
  se validan pero `Request` no los expone. El cliente HTTP/2 tiene pool y
  multiplexación (B.4d). HTTP/3 tiene cliente y servidor explícitos (B.6b/
  B.6c), pero sin multiplexación, pool, 0-RTT, migración, push, prioridades,
  mTLS de servidor ni streaming de petición/respuesta. No hay
  WebSocket sobre HTTP/2/HTTP/3, proxy WebSocket, reconexión automática de
  WebSocket, TLS contra el proxy, compresión de peticiones ni pool de workers. La
  compresión de servidor solo cubre respuestas bufferizadas: no hay
  compresión incremental de `ResponseWriter`, SSE ni WebSocket. SSE exige `200` y `Content-Type: text/event-stream`, no
  sigue redirects y solo reconecta de forma explícita y acotada. Multipart
  funciona con cuerpos completos en memoria y límites explícitos: no hay
  streaming incremental de partes ni escritura automática de ficheros. Las
  partes anidadas `multipart/mixed` se rechazan con `invalid_request`. El
  streaming de servidor en vivo cubre HTTP/1.1, TLS y HTTP/2 (B.5d1/B.5d2) con
  backpressure bloqueante y flow control h2. El streaming de petición del
  cliente cubre HTTP/1.1 chunked y longitud fija (B.5d3) y HTTP/2 con DATA
  incremental y flow control de envío (B.5d4); HTTP/2 sobre proxy sigue
  devolviendo `http2_unsupported` sin degradar el protocolo. El streaming de
  respuesta es
  bloqueante y
  explícito: `read(max_bytes)` no devuelve `WouldBlock`; el hilo espera al
  socket hasta el timeout o hasta que haya bytes. Las cookies solo existen en
  `CookieJar`/`ClientSession`; no hay jar global ni persistencia en disco. No se
  implementa una lista de sufijos públicos ni se aplica `SameSite` como política
  de navegador.
- No se promete seguridad sobre el sistema operativo, OpenSSL, zlib, Brotli,
  Zstandard, llhttp, nghttp2, ngtcp2, nghttp3 ni el resolvedor `getaddrinfo`.

## Tests y benchmarks

```sh
cd packages/tinta
pengu test .
pengu run --target js tests/tinta.test.pengu
pengu run --target js tests/sse.test.pengu
pengu run --target js tests/multipart.test.pengu
bun test tests/packages/tinta_sse.test.ts
bun test tests/packages/tinta_multipart.test.ts
pengu run tests/integration.pengu -- <puerto_http> <puerto_rechazado> <puerto_tls> <ca> <wrong_ca> <puerto_caducado> <ca_caducada>
pengu run tests/http2_integration.pengu -- <puerto_h2_tls> <puerto_h2c> <puerto_h1_tls> <ca> <wrong_ca>
pengu run tests/compression.test.pengu
bun test tests/packages/tinta_server_compression.test.ts
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
pengu run examples/cookies.pengu
pengu run --target js examples/cookies.pengu
pengu run examples/client.pengu -- http://127.0.0.1:8080
pengu run examples/client.pengu -- https://localhost:8443 ruta/a/ca.pem
pengu run examples/client_stream.pengu -- http://127.0.0.1:8080
pengu run examples/client_request_stream.pengu -- http://127.0.0.1:8080
pengu run examples/client_request_h2_stream.pengu -- http://127.0.0.1:8080
pengu run examples/client_http2.pengu -- https://localhost:8443 ruta/a/ca.pem
pengu run examples/server.pengu -- 8080 8
pengu run examples/server.pengu -- 0 8
pengu run examples/server_serve.pengu -- 0 0 4
pengu run examples/server_tls.pengu -- ruta/a/cert.pem ruta/a/key.pem - 8443
pengu run examples/server_h2.pengu -- ruta/a/cert.pem ruta/a/key.pem h2 8443
pengu run examples/server_compression.pengu -- 8080
pengu run benchmarks/bench.pengu
pengu run benchmarks/client_bench.pengu -- http://127.0.0.1:8080 100
pengu run benchmarks/pool_bench.pengu -- http://127.0.0.1:8080 100
pengu run benchmarks/stream_bench.pengu -- http://127.0.0.1:8080 100
pengu run benchmarks/client_request_stream_bench.pengu -- http://127.0.0.1:8080 50
pengu run benchmarks/client_request_h2_stream_bench.pengu -- http://127.0.0.1:8080 "" 20
pengu run benchmarks/server_tls_bench.pengu -- cert.pem key.pem - 0 500 4
pengu run benchmarks/server_h2_bench.pengu -- h2c - - 0 500 4
pengu run benchmarks/server_compression_bench.pengu -- 0 100
pengu run benchmarks/tls_bench.pengu -- https://localhost:8443 ruta/a/ca.pem 25
pengu run benchmarks/http2_bench.pengu -- https://localhost:8443 ruta/a/ca.pem 100
pengu run benchmarks/http2_multiplex_bench.pengu -- https://localhost:8443 ruta/a/ca.pem 20 8
pengu audit
```

`tests/packages/tinta_server_tls.test.ts` compila el shim con
`-Wall -Wextra -Werror` y levanta el servidor TLS real de
`tests/fixtures/serve_tls.pengu` con los certificados de
`tests/fixtures/tls/`. Cubre CA correcta, CA incorrecta, hostname distinto,
cliente en claro contra el puerto TLS, timeout de handshake, mTLS aceptado y
rechazado, keep-alive TLS, cuerpo grande, SIGTERM con drenaje, cliente nativo
de `tinta`, bindgen y `pengu audit`.

`tests/packages/tinta_server_h2.test.ts` levanta el servidor HTTP/2 real de
`tests/fixtures/serve_h2.pengu` con `node:http2`: h2c y TLS con ALPN, fallback
HTTP/1.1, h2-only, CA/hostname, mTLS, SETTINGS, GET/POST, trailers,
404/405/HEAD/OPTIONS, middleware, ocho streams en una conexión, cuerpo de
300 KB con flow control, límites, RST_STREAM, GOAWAY, SIGTERM con drenaje y
los símbolos `nghttp2_session_server_new2`, `nghttp2_submit_response2` y
`tinta_h2_server_*`.

`tests/packages/tinta_http2.test.ts` levanta un servidor HTTP/2 sobre TLS con
ALPN `h2`, un servidor h2c y un servidor TLS que solo habla HTTP/1.1. Cubre
GET/POST, trailers, cuerpo grande y flow control, compresión, cookies,
redirects, `RST_STREAM`, `GOAWAY`, timeout, h2c de conocimiento previo,
fallback a HTTP/1.1, ALPN incorrecto, certificado/hostname y límites; exige
que los binarios enlacen `nghttp2_session_client_new`, `nghttp2_submit_request2`
y `tinta_h2_request`.

`tests/packages/tinta_client.test.ts` levanta dos servidores HTTP/1.1 locales
(uno para cross-origin) y dos servidores TLS (PKI vigente de `sello-tls` y
fixture caducada) y cubre GET, POST con cuerpo, cabeceras repetidas, estados no
2xx, timeout, conexión rechazada, límites de cuerpo/cabeceras, respuesta
malformada, chunked válido con extensiones/trailers, chunk malformado y CRLF
inválido, `HEAD`, `OPTIONS`, cierre ordenado, SNI, ALPN, CA incorrecta,
hostname incorrecto, certificado caducado, servidor en claro contra HTTPS,
`http://` y la ausencia de `unsafe`/`raw` en la API pública. Para redirects
cubre 301/302/303/307/308, relativo, absoluto, cross-origin con credenciales,
límite, bucle, `Location` ausente/inválido, `None`/`Manual`, `POST 303 -> GET`,
cuerpo preservado en 307/308, `HEAD`, HTTP -> HTTPS y política fuera de rango;
el mismo test comprueba método, path, cabeceras y cuerpo vistos por el
servidor. Para compresión sirve gzip, deflate zlib, deflate crudo, gzip
chunked, gzip con redirect, gzip grande, gzip truncado, gzip corrupto, CRC
incorrecto, codificación desconocida, doble codificación y una bomba que supera
`max_body`; la integración comprueba `Accept-Encoding` por defecto y
desactivado, `HEAD`/204 sin cuerpo y la cabecera manual. Para Brotli y
Zstandard sirve vectores conocidos, roundtrip, chunked, redirect, cuerpos
grandes, truncados, corruptos, codificación doble, bombas y negociación
selectiva; el test HTTP/2 repite el camino sobre h2/h2c real y el de
`RequestWriter` decodifica una respuesta Brotli tras un cuerpo streamed. Para cookies,
`tests/cookies.test.pengu` cubre el parser portable, dominio, host-only, path,
`Secure`, `SameSite`, `Expires`, `Max-Age`, borrado, cabeceras malformadas y
dos jars independientes; la integración y el test de TypeScript comprueban
envío en la siguiente petición, aislamiento entre sesiones, cookie manual,
path, expiración, borrado, dominio no relacionado, redirect con `Set-Cookie`,
cross-origin sin filtrado y `Secure` solo por https. Para streaming, la
integración lee `Content-Length` en trozos, chunked con extensión/trailer,
cuerpo hasta cierre, `HEAD`/204/304, error de red a mitad, `Connection: close`,
`max_body` declarado y acumulado, lectura parcial con cierre anticipado,
redirect no seguido, cookies al abrir y reutilización del pool solo cuando el
cuerpo se consume completo; el test de TypeScript cuenta las conexiones
aceptadas para comprobar que un cierre anticipado no reutiliza la conexión.

`tests/packages/tinta_client_request.test.ts` levanta servidores HTTP/1.1
reales con `node:http`: uno objetivo que decodifica chunked y longitud fija,
un proxy que recibe el request-target absoluto y un servidor keep-alive que
cuenta conexiones. Cubre chunked pequeño y de 8 MiB, lector lento que frena al
productor con 32 MiB, longitud exacta, exceso y defecto sin truncación,
desconexión, timeout de escritura, abort, redirect sin replay, cookies de
sesión, pool, proxy y el rechazo explícito de HTTP/2 y `Proxy::Https`. También
comprueba que no quedan sockets abiertos y que los shims compilan con
`-Wall -Wextra -Werror`. `tests/client_request.test.pengu` cubre validación y
errores sin red.

`tests/packages/tinta_server.test.ts` compila `examples/server.pengu` y
`tests/fixtures/server_client.pengu` como binarios separados, arranca el
servidor en un puerto efímero y comprueba con el cliente nativo método, ruta,
query, versión, cabeceras, cuerpo, `HEAD`, 404 y 405. Además envía peticiones
crudas para 400, 413, 431, método desconocido, chunked con extensión/trailer,
chunk y trailer malformados, límites, chunked en HTTP/1.0, respuestas chunked,
keep-alive, `Connection: close`, peticiones encadenadas, HTTP/1.0, timeout idle,
límite de peticiones, ClientHello TLS, puerto ocupado, timeout de accept y
`E0812` al pedir la capa C++ con `--target js`.
`tests/server_offline.test.pengu` cubre configuración, bind efímero, puerto
ocupado, cierre y mapeo de errores sin red.

## Licencia

El núcleo y la API son MIT. La capa TLS enlaza OpenSSL 3 (Apache-2.0); la
compresión enlaza zlib (licencia Zlib) y vendoriza los árboles de Brotli 1.2.1 (MIT) y
Zstandard 1.6.0 (BSD-3-Clause, nunca GPL-2.0) compilando solo decodificación para `br`/`zstd`; consulta
`NOTICE`, `licenses/openssl.txt`, `licenses/zlib.txt`, `licenses/brotli.txt` y
`licenses/zstd.txt`.
