<!-- Generado por pengu doc. No editar a mano. -->

# API de `tinta`

HTTP de PenguScript: núcleo portable, cliente HTTP/1.1 y HTTP/2 con TLS, compresión, cookies, pool, multiplexación, streaming de respuesta y de petición, y proxy con CONNECT, servidor HTTP/1.1 y HTTP/2 con TLS, mTLS y h2c, respuesta de servidor en vivo con backpressure y SSE, cliente y servidor HTTP/3 sobre QUIC, y WebSocket RFC 6455 en cliente y servidor

- **Versión:** `0.2.0`
- **Tipo:** `lib`
- **Kind:** `hybrid`
- **Entrada:** `src/tinta.pengu`
- **Licencia:** `MIT AND Apache-2.0 AND BSD-3-Clause AND Zlib`

Esta referencia se genera a partir del AST. El parser descarta los
comentarios `--`, así que no hay descripciones por símbolo: el bloque de
comentarios al inicio de cada archivo se usa como resumen del módulo.
Todo símbolo de nivel superior es público; el prefijo `_` es solo una
convención.

## `benchmarks/bench.pengu`

### Constantes y estado

- const iteraciones

### Funciones

- main() -> void

## `benchmarks/client_bench.pengu`

### Funciones

- main() -> void

## `benchmarks/client_compression_bench.pengu`

### Funciones

- main() -> void

## `benchmarks/client_h3_bench.pengu`

### Funciones

- main() -> void

## `benchmarks/client_request_h2_stream_bench.pengu`

### Funciones

- main() -> void

## `benchmarks/client_request_stream_bench.pengu`

### Funciones

- main() -> void

## `benchmarks/hooks_bench.pengu`

### Funciones

- contar(evento: tinta::HookEvent) -> tinta::HookOutcome
- main() -> void

## `benchmarks/http2_bench.pengu`

### Funciones

- main() -> void

## `benchmarks/http2_multiplex_bench.pengu`

### Funciones

- main() -> void

## `benchmarks/multipart_bench.pengu`

### Constantes y estado

- const iteraciones

### Funciones

- main() -> void

## `benchmarks/pool_bench.pengu`

### Funciones

- main() -> void

## `benchmarks/proxy_connect_bench.pengu`

### Funciones

- main() -> void

## `benchmarks/server_bench.pengu`

### Funciones

- main() -> void

## `benchmarks/server_compression_bench.pengu`

### Funciones

- texto_grande() -> string
- respuesta_grande() -> tinta::Response
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `benchmarks/server_h2_bench.pengu`

### Funciones

- leer(ruta: string) -> string
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `benchmarks/server_h3_bench.pengu`

### Funciones

- leer(ruta: string) -> string
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `benchmarks/server_loop_bench.pengu`

### Funciones

- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `benchmarks/server_stream_bench.pengu`

### Funciones

- atender(pedido: tinta::Request, escritor: tinta::ResponseWriter) -> tinta::ResponseWriter
- main() -> void

## `benchmarks/server_tls_bench.pengu`

### Funciones

- leer(ruta: string) -> string
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `benchmarks/sse_bench.pengu`

### Constantes y estado

- const iteraciones

### Funciones

- main() -> void

## `benchmarks/stream_bench.pengu`

### Funciones

- main() -> void

## `benchmarks/tls_bench.pengu`

### Funciones

- main() -> void

## `benchmarks/websocket_bench.pengu`

### Funciones

- main() -> void

## `bindings/tinta/tinta_h2.d.pengu`

Enlaces generados por «pengu bindgen» desde tinta_h2.h. Plataforma: linux x64 (LP64). No edites este archivo a mano: vuelve a ejecutar bindgen.

Realm: `tinta_native`.

### Constantes y estado

- define TINTA_H2_TRANSPORT_TCP: int
- define TINTA_H2_TRANSPORT_TLS: int
- define TINTA_H2_SERVER_ENABLED: int
- define TINTA_H2_CLIENT_SESSION_ENABLED: int
- define TINTA_H2_SERVER_STREAMING_ENABLED: int
- define TINTA_H2_CLIENT_REQUEST_STREAMING_ENABLED: int

### Runes

- `rune tinta_h2_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`, `status: int`, `headers_needed: size_t`, `trailers_needed: size_t`, `body_needed: size_t`, `stream_id: int32_t`, `goaway_last_stream_id: int32_t`, `goaway: int`, `reset: int`, `refused: int`
- `rune tinta_h2_status` — campos: `ok: int`, `kind: int`, `needed: size_t`
- `rune tinta_h2_client_session_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`, `remote_max_concurrent_streams: int32_t`
- `rune tinta_h2_client_submit_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`, `stream_id: int32_t`
- `rune tinta_h2_client_wait_result` — campos: `ok: int`, `kind: int`, `pending: int`, `done: int`, `headers_ready: int`, `goaway: int`, `reset: int`, `stream_id: int32_t`, `goaway_last_stream_id: int32_t`
- `rune tinta_h2_client_read_result` — campos: `ok: int`, `kind: int`, `needed: size_t`, `eof: int`
- `rune tinta_h2_server_session_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`
- `rune tinta_h2_server_request_result` — campos: `ok: int`, `kind: int`, `stream_id: int32_t`, `method_needed: size_t`, `scheme_needed: size_t`, `authority_needed: size_t`, `path_needed: size_t`, `headers_needed: size_t`, `body_needed: size_t`, `trailers_needed: size_t`, `timed_out: int`, `closed: int`, `goaway: int`

## `bindings/tinta/tinta_h3.d.pengu`

Enlaces generados por «pengu bindgen» desde tinta_h3.h. Plataforma: linux x64 (LP64). No edites este archivo a mano: vuelve a ejecutar bindgen.

Realm: `tinta_native`.

### Runes

- `rune tinta_h3_bind_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`, `port: int`
- `rune tinta_h3_event` — campos: `ok: int`, `kind: int`, `timed_out: int`, `closed: int`, `connection: int64_t`, `stream_id: int64_t`, `method_needed: size_t`, `scheme_needed: size_t`, `authority_needed: size_t`, `path_needed: size_t`, `headers_needed: size_t`, `body_needed: size_t`
- `rune tinta_h3_status` — campos: `ok: int`, `kind: int`
- `rune tinta_h3_client_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`, `status: int`, `headers_needed: size_t`, `body_needed: size_t`, `trailers_needed: size_t`

## `bindings/tinta/tinta_http.d.pengu`

Enlaces generados por «pengu bindgen» desde tinta_http.h. Plataforma: linux x64 (LP64). No edites este archivo a mano: vuelve a ejecutar bindgen.

Realm: `tinta_native`.

### Runes

- `rune tinta_http_result` — campos: `ok: int`, `kind: int`, `needed: size_t`, `message_type: int`, `status: int`, `method: int`, `version_major: int`, `version_minor: int`, `header_count: int`, `has_content_length: int`, `content_length: uint64_t`, `chunked: int`, `transfer_encoding: int`, `connection_close: int`, `connection_keep_alive: int`, `parser_error: int`
- `rune tinta_http_backend_info` — campos: `major: int`, `minor: int`, `patch: int`, `vendored: int`

## `bindings/tinta/tinta_server.d.pengu`

Enlaces generados por «pengu bindgen» desde tinta_server.h. Plataforma: linux x64 (LP64). No edites este archivo a mano: vuelve a ejecutar bindgen.

Realm: `tinta_native`.

### Runes

- `rune tinta_server_status` — campos: `ok: int`, `kind: int`, `needed: size_t`
- `rune tinta_server_bind_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`, `port: int`
- `rune tinta_server_accept_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`, `timed_out: int`
- `rune tinta_server_read_result` — campos: `ok: int`, `kind: int`, `needed: size_t`, `eof: int`
- `rune tinta_server_write_result` — campos: `ok: int`, `kind: int`, `written: size_t`
- `rune tinta_server_loop_status` — campos: `ok: int`, `kind: int`, `stopped: int`, `active_connections: size_t`, `active_workers: size_t`
- `rune tinta_server_queue_result` — campos: `ok: int`, `kind: int`, `timed_out: int`, `closed: int`, `handle: int64_t`, `code: int`, `flags_: int`, `needed: size_t`
- `rune tinta_server_tls_result` — campos: `ok: int`, `kind: int`, `protocol: int`

## `bindings/tinta/tinta_tcp.d.pengu`

Enlaces generados por «pengu bindgen» desde tinta_tcp.h. Plataforma: linux x64 (LP64). No edites este archivo a mano: vuelve a ejecutar bindgen.

Realm: `tinta_native`.

### Runes

- `rune tinta_tcp_status` — campos: `ok: int`, `kind: int`, `needed: size_t`
- `rune tinta_tcp_connect_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`
- `rune tinta_tcp_read_result` — campos: `ok: int`, `kind: int`, `needed: size_t`, `eof: int`
- `rune tinta_tcp_write_result` — campos: `ok: int`, `kind: int`, `written: size_t`

## `bindings/tinta/tinta_tls.d.pengu`

Enlaces generados por «pengu bindgen» desde tinta_tls.h. Plataforma: linux x64 (LP64). No edites este archivo a mano: vuelve a ejecutar bindgen.

Realm: `tinta_native`.

### Runes

- `rune tinta_tls_status` — campos: `ok: int`, `kind: int`, `needed: size_t`
- `rune tinta_tls_connect_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`, `protocol: int`
- `rune tinta_tls_read_result` — campos: `ok: int`, `kind: int`, `needed: size_t`, `eof: int`
- `rune tinta_tls_write_result` — campos: `ok: int`, `kind: int`, `written: size_t`

## `bindings/tinta/tinta_ws.d.pengu`

Enlaces generados por «pengu bindgen» desde tinta_ws.h. Plataforma: linux x64 (LP64). No edites este archivo a mano: vuelve a ejecutar bindgen.

Realm: `tinta_native`.

### Runes

- `rune tinta_ws_status` — campos: `ok: int`, `kind: int`, `needed: size_t`
- `rune tinta_ws_result` — campos: `ok: int`, `kind: int`, `opcode: int`, `fin: int`, `closed: int`, `close_code: int`, `needed: size_t`, `reason_needed: size_t`

## `bindings/tinta/tinta_zlib.d.pengu`

Enlaces generados por «pengu bindgen» desde tinta_zlib.h. Plataforma: linux x64 (LP64). No edites este archivo a mano: vuelve a ejecutar bindgen.

Realm: `tinta_native`.

### Runes

- `rune tinta_zlib_status` — campos: `ok: int`, `kind: int`, `needed: size_t`
- `rune tinta_zlib_decode_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`, `out_len: size_t`
- `rune tinta_zlib_read_result` — campos: `ok: int`, `kind: int`, `needed: size_t`, `written: size_t`
- `rune tinta_zlib_compress_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`, `out_len: size_t`

## `examples/client.pengu`

### Funciones

- main() -> void

## `examples/client_compression.pengu`

### Funciones

- main() -> void

## `examples/client_h3.pengu`

### Funciones

- main() -> void

## `examples/client_http2.pengu`

### Funciones

- main() -> void

## `examples/client_http2_multiplex.pengu`

### Funciones

- texto(datos: vector<uint8_t>) -> string
- main() -> void

## `examples/client_pool.pengu`

### Funciones

- main() -> void

## `examples/client_proxy.pengu`

### Funciones

- main() -> void

## `examples/client_proxy_connect.pengu`

### Funciones

- main() -> void

## `examples/client_request_h2_stream.pengu`

### Funciones

- main() -> void

## `examples/client_request_stream.pengu`

### Funciones

- main() -> void

## `examples/client_sse.pengu`

### Funciones

- main() -> void

## `examples/client_stream.pengu`

### Funciones

- main() -> void

## `examples/client_websocket.pengu`

### Funciones

- main() -> void

## `examples/cookies.pengu`

### Funciones

- main() -> void

## `examples/demo.pengu`

### Funciones

- main() -> void

## `examples/hooks.pengu`

### Funciones

- registrar(evento: tinta::HookEvent) -> tinta::HookOutcome
- nivel_de(evento: tinta::HookEvent) -> string
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `examples/hooks_faro.pengu`

### Funciones

- atributos_base() -> faro::Attributes
- medidor_vacio() -> faro::Meter
- registrar(evento: tinta::HookEvent) -> tinta::HookOutcome
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `examples/multipart.pengu`

### Funciones

- main() -> void

## `examples/server.pengu`

### Funciones

- sin_cuerpo(status: int) -> tinta::Response
- metodo_no_permitido(permitidos: string) -> tinta::Response
- no_encontrado() -> tinta::Response
- respuesta_texto(texto: string) -> tinta::Response
- respuesta_chunked(texto: string) -> tinta::Response
- respuesta_chunked_grande() -> tinta::Response
- cabeceras_repetidas() -> tinta::Response
- eco(pedido: tinta::Request) -> tinta::Response
- detalle_peticion(pedido: tinta::Request) -> string
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `examples/server_compression.pengu`

### Funciones

- texto_grande() -> string
- respuesta_texto(texto: string) -> tinta::Response
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `examples/server_h2.pengu`

### Funciones

- leer(ruta: string) -> string
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `examples/server_h3.pengu`

### Funciones

- leer(ruta: string) -> string
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `examples/server_serve.pengu`

### Funciones

- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `examples/server_stream.pengu`

### Funciones

- atender(pedido: tinta::Request, escritor: tinta::ResponseWriter) -> tinta::ResponseWriter
- main() -> void

## `examples/server_tls.pengu`

### Funciones

- leer(ruta: string) -> string
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `examples/server_websocket.pengu`

### Funciones

- leer(ruta: string) -> string
- no_encontrado() -> tinta::Response
- atender_websocket(mut ws: tinta::WebSocket) -> int
- main() -> void

## `examples/sse_response.pengu`

### Funciones

- main() -> void

## `src/base.pengu`

Realm: `tinta`.

### Funciones

- method_from_text(texto: string) -> Method?
- is_token_char(caracter: char) -> bool
- valid_header_name(nombre: string) -> bool
- valid_header_value(valor: string) -> bool
- validate_header(nombre: string, valor: string) -> HttpError?

### Runes

- `rune HttpError` — campos: `_kind: HttpErrorKind`, `_message: string`, `_detail: string`; constructor `HttpError(kind: HttpErrorKind, message: string, detail: string)`
- `rune Header` — campos: `_name: string`, `_value: string`; constructor `Header(name: string, value: string)`

### Omens

- `omen Method` — Get; Post; Put; Patch; Delete; Head; Options
- `omen HttpErrorKind` — InvalidUrl; UnsupportedScheme; RelativeUrl; InvalidHost; InvalidPort; InvalidPath; InvalidEscape; InvalidHeaderName; InvalidHeaderValue; InvalidStatus; InvalidRequest; InvalidResponse; InvalidTimeout; InvalidLimit; TlsUnsupported; TlsHandshakeFailed; CertificateVerification; HostnameMismatch; InvalidCaFile; InvalidAlpn; AlpnMismatch; TlsBackendFailure; ConnectionRefused; DnsFailure; ConnectFailed; BindFailed; AddressInUse; AcceptFailed; UnsupportedMethod; Timeout; Closed; IoFailure; BodyTooLarge; HeaderTooLarge; ChunkedUnsupported; TooManyRedirects; UnsupportedEncoding; ProxyConnectFailed; ProxyTlsUnsupported; Http2Unsupported; Http2Goaway; Http2StreamReset; Http3Unsupported; Http3Goaway; Http3StreamReset; TlsCertificateInvalid; TlsClientAuthFailed

### Métodos (enchantings)

- `enchanting Method` — `name() -> string`, `is_safe() -> bool`, `is_idempotent() -> bool`
- `enchanting HttpErrorKind` — `name() -> string`
- `enchanting HttpError` — `kind() -> HttpErrorKind`, `message() -> string`, `detail() -> string`, `to_string() -> string`
- `enchanting Header` — `name() -> string`, `value() -> string`

## `src/body.pengu`

Realm: `tinta`.

### Funciones

- body_type_name(cuerpo: Body) -> string
- body_is_blank(cuerpo: Body) -> bool
- body_len(cuerpo: Body) -> size_t
- body_as_text(cuerpo: Body) -> string?
- body_as_bytes(cuerpo: Body) -> vector<uint8_t>?
- body_bytes_text(datos: vector<uint8_t>) -> string?
- body_content_type(cuerpo: Body) -> string
- body_is_empty(cuerpo: Body) -> bool
- empty_body() -> Body
- text_body(texto: string) -> Body
- bytes_body(datos: vector<uint8_t>) -> Body
- json_body(texto: string) -> Body

### Omens

- `omen Body` — Empty; Text(string); Bytes(vector<uint8_t>); Json(string)

## `src/client.pengu`

Realm: `tinta`.

### Constantes y estado

- const DEFAULT_TIMEOUT_MS
- const DEFAULT_MAX_BODY
- const DEFAULT_MAX_HEADER

### Funciones

- client_session(cliente: Client) -> ClientSession
- client_session_with(cliente: Client, jar: CookieJar) -> ClientSession
- client() -> Client

### Runes

- `rune BatchResult` — campos: `_responses: vector<ClientResult>`, `_error: HttpError?`; constructor `BatchResult(responses: vector<ClientResult>, error: HttpError?)`
- `rune Client` — campos: `_base: Url?`, `_headers: Headers`, `_timeout_ms: int`, `_max_body: size_t`, `_max_header: size_t`, `_tls: TlsOptions`, `_error: HttpError?`, `_closed: bool`, `_redirects: RedirectPolicy`, `_compression: CompressionOptions`, `_proxy: Proxy`, `_http2: Http2Options`, `_hooks: Hooks`; constructor `Client(base: Url?, headers: Headers, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions, error: HttpError?, closed: bool, redirects: RedirectPolicy = …, compression: CompressionOptions = …, proxy: Proxy = …, http2: Http2Options = …, hooks: Hooks = …)`
- `rune ClientSession` — campos: `_client: Client?`, `_jar: CookieJar`, `_pool: shared<ClientPool>`, `_hooks: Hooks`; constructor `ClientSession(client: Client, jar: CookieJar, pool: ClientPool = …, hooks: Hooks? = …)`

### Métodos (enchantings)

- `enchanting BatchResult` — `is_ok() -> bool`, `is_err() -> bool`, `responses() -> vector<ClientResult>`, `len() -> size_t`, `at(indice: int) -> ClientResult`, `error() -> HttpError`
- `enchanting Client` — `base_url() -> string`, `timeout_ms() -> int`, `max_body() -> size_t`, `max_header() -> size_t`, `tls() -> TlsOptions`, `headers() -> Headers`, `last_error() -> HttpError?`, `redirects() -> RedirectPolicy`, `compression() -> bool`, `compression_options() -> CompressionOptions`, `proxy() -> Proxy`, `http2() -> Http2Options`, `hooks() -> Hooks`, `is_closed() -> bool`, `with_base_url(texto: string) -> Client`, `with_header(nombre: string, valor: string) -> Client`, `with_headers(cabeceras: Headers) -> Client`, `with_tls(opciones: TlsOptions) -> Client`, `with_redirects(politica: RedirectPolicy) -> Client`, `with_proxy(configuracion: Proxy) -> Client`, `with_http2(opciones: Http2Options) -> Client`, `with_hooks(hooks: Hooks) -> Client`, `with_compression(activa: bool) -> Client`, `with_compression_options(opciones: CompressionOptions) -> Client`, `with_brotli(activa: bool) -> Client`, `with_zstd(activa: bool) -> Client`, `with_timeout(milisegundos: int) -> Client`, `with_max_body(bytes: size_t) -> Client`, `with_max_header(bytes: size_t) -> Client`, `mut close() -> void`, `resolve_target(target: string) -> UrlResult`, `request(metodo: Method, target: string, cuerpo: Body) -> ClientResult`, `send(pedido: Request) -> ClientResult`, `open_stream(metodo: Method, target: string, cuerpo: Body) -> StreamOpenResult`, `open_request(metodo: Method, target: string, framing: BodyFraming) -> RequestOpenResult`, `get(target: string) -> ClientResult`, `post(target: string, cuerpo: Body) -> ClientResult`, `put(target: string, cuerpo: Body) -> ClientResult`, `patch(target: string, cuerpo: Body) -> ClientResult`, `delete(target: string) -> ClientResult`, `head(target: string) -> ClientResult`, `options(target: string) -> ClientResult`
- `enchanting ClientSession` — `client() -> Client`, `jar() -> CookieJar`, `hooks() -> Hooks`, `is_closed() -> bool`, `cookies() -> vector<Cookie>`, `pool_options() -> PoolOptions`, `is_pool_enabled() -> bool`, `idle_connections() -> size_t`, `idle_http1_connections() -> size_t`, `idle_h2_connections() -> size_t`, `cookie_header(target: string) -> string`, `mut with_client(cliente: Client) -> ClientSession`, `mut with_jar(jar: CookieJar) -> ClientSession`, `mut with_pool(opciones: PoolOptions) -> ClientSession`, `mut with_pool_enabled(activa: bool) -> ClientSession`, `mut set_hooks(hooks: Hooks) -> void`, `mut add_cookie(cookie: Cookie) -> void`, `mut remove_cookie(nombre: string) -> bool`, `mut clear_cookies() -> void`, `mut close() -> void`, `mut request(metodo: Method, target: string, cuerpo: Body) -> ClientResult`, `mut send(pedido: Request) -> ClientResult`, `mut send_batch(pedidos: vector<Request>) -> BatchResult`, `mut open_stream(metodo: Method, target: string, cuerpo: Body) -> StreamOpenResult`, `mut open_request(metodo: Method, target: string, framing: BodyFraming) -> RequestOpenResult`, `mut finish_request(mut writer: RequestWriter) -> ClientResult`, `mut get(target: string) -> ClientResult`, `mut post(target: string, cuerpo: Body) -> ClientResult`, `mut put(target: string, cuerpo: Body) -> ClientResult`, `mut patch(target: string, cuerpo: Body) -> ClientResult`, `mut delete(target: string) -> ClientResult`, `mut head(target: string) -> ClientResult`, `mut options(target: string) -> ClientResult`

## `src/client_request.pengu`

Realm: `tinta`.

### Funciones

- body_framing_chunked() -> BodyFraming
- body_framing_fixed(bytes: int) -> BodyFraming
- framing_length(framing: BodyFraming) -> int
- is_chunked_framing(framing: BodyFraming) -> bool
- validate_body_framing(framing: BodyFraming) -> HttpError?
- request_open_error(kind: HttpErrorKind, message: string, detail: string) -> RequestOpenResult
- request_stream_headers(base: Headers, extra: Headers, url: Url, compression: CompressionOptions, keep_alive: bool) -> Headers
- client_open_request_pooled(metodo: Method, url: Url, base: Headers, extra: Headers, framing: BodyFraming, compression: CompressionOptions, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions, pool: shared<ClientPool>, usar_pool: bool, proxy: Proxy, use_jar: bool, jar: CookieJar) -> RequestOpenResult
- client_open_request_h2(metodo: Method, url: Url, base: Headers, extra: Headers, framing: BodyFraming, compression: CompressionOptions, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions, pool: shared<ClientPool>, usar_pool: bool, proxy: Proxy, opciones: Http2Options, use_jar: bool, jar: CookieJar) -> RequestOpenResult

### Runes

- `rune RequestWriter` — campos: `_stream: HttpStream`, `_handle: int64_t`, `_pool: shared<ClientPool>`, `_pooled: bool`, `_pool_key: string`, `_tls: bool`, `_chunked: bool`, `_declared: int`, `_written: int`, `_timeout_ms: int`, `_max_body: size_t`, `_max_header: size_t`, `_compression: CompressionOptions`, `_metodo: Method`, `_url: Url`, `_request_close: bool`, `_jar: CookieJar`, `_use_jar: bool`, `_finished: bool`, `_aborted: bool`, `_failed: bool`, `_error: HttpError?`, `_result: ClientResult?`, `_h2: bool`, `_h2_session: int64_t`, `_h2_handle: int64_t`, `_h2_pool_key: string`; constructor `RequestWriter(stream: HttpStream, handle: int64_t, pool: shared<ClientPool>, pooled: bool, pool_key: string, tls: bool, chunked: bool, declared: int, timeout_ms: int, max_body: size_t, max_header: size_t, compression: CompressionOptions, metodo: Method, url: Url, request_close: bool, jar: CookieJar, use_jar: bool, h2: bool = false, h2_session: int64_t = 0, h2_handle: int64_t = 0, h2_pool_key: string = "")`
- `rune RequestOpenResult` — campos: `_writer: RequestWriter?`, `_error: HttpError?`; constructor `RequestOpenResult(writer: RequestWriter?, error: HttpError?)`

### Omens

- `omen BodyFraming` — Chunked; Fixed(int)

### Métodos (enchantings)

- `enchanting RequestWriter` — `url() -> Url`, `framing() -> BodyFraming`, `is_chunked() -> bool`, `is_http2() -> bool`, `declared_length() -> int`, `bytes_written() -> int`, `is_open() -> bool`, `is_finished() -> bool`, `is_aborted() -> bool`, `is_failed() -> bool`, `last_error() -> HttpError?`, `jar() -> CookieJar`, `mut write(datos: vector<uint8_t>) -> HttpError?`, `mut write_text(texto: string) -> HttpError?`, `mut finish() -> ClientResult`, `mut _finish_h2() -> ClientResult`, `mut abort() -> void`, `mut _write_bytes(datos: vector<uint8_t>) -> HttpError?`, `mut _write_text(texto: string) -> HttpError?`, `mut _close_stream() -> void`, `mut _fail(fallo: HttpError) -> HttpError`, `mut _finish_error(fallo: HttpError) -> ClientResult`
- `enchanting RequestOpenResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> RequestWriter`, `error() -> HttpError`

## `src/client_stream.pengu`

Realm: `tinta`.

### Funciones

- read_stream_head(stream: HttpStream, max_header: size_t, timeout_ms: int) -> StreamHeadResult
- stream_open_error(kind: HttpErrorKind, message: string, detail: string) -> StreamOpenResult
- client_open_stream_pooled(metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions, pool: shared<ClientPool>, usar_pool: bool, proxy: Proxy) -> StreamOpenResult
- client_open_stream_h2(metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions, pool: shared<ClientPool>, usar_pool: bool, proxy: Proxy, opciones: Http2Options) -> StreamOpenResult

### Runes

- `rune StreamReadResult` — campos: `_data: vector<uint8_t>`, `_eof: bool`, `_error: HttpError?`, `_ok: bool`; constructor `StreamReadResult(data: vector<uint8_t>, eof: bool, error: HttpError?, ok: bool)`
- `rune StreamHeadResult` — campos: `_status: int`, `_headers: Headers`, `_buffer: vector<uint8_t>`, `_error: HttpError?`, `_ok: bool`; constructor `StreamHeadResult(status: int, headers: Headers, buffer: vector<uint8_t>, error: HttpError?, ok: bool)`
- `rune ResponseStream` — campos: `_status: int`, `_headers: Headers`, `_stream: HttpStream`, `_handle: int64_t`, `_pool: shared<ClientPool>`, `_pooled: bool`, `_pool_key: string`, `_mode: string`, `_remaining: int`, `_chunk_remaining: int`, `_chunk_state: int`, `_chunks: int`, `_trailer_bytes: int`, `_buffer: vector<uint8_t>`, `_total: size_t`, `_max_body: size_t`, `_max_header: size_t`, `_timeout_ms: int`, `_body_complete: bool`, `_reusable: bool`, `_finalized: bool`, `_error: HttpError?`, `_closed: bool`, `_h2_handle: int64_t`, `_h2_pool_key: string`, `_trailers: Headers`; constructor `ResponseStream(status: int, headers: Headers, stream: HttpStream, handle: int64_t, pool: shared<ClientPool>, pooled: bool, pool_key: string, mode: string, remaining: int, chunk_remaining: int, chunk_state: int, chunks: int, trailer_bytes: int, buffer: vector<uint8_t>, total: size_t, max_body: size_t, max_header: size_t, timeout_ms: int, body_complete: bool, reusable: bool, finalized: bool, error: HttpError?, closed: bool, h2_handle: int64_t = 0, h2_pool_key: string = "", trailers: Headers = …)`
- `rune StreamOpenResult` — campos: `_stream: ResponseStream?`, `_error: HttpError?`; constructor `StreamOpenResult(stream: ResponseStream?, error: HttpError?)`

### Métodos (enchantings)

- `enchanting StreamReadResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<uint8_t>`, `bytes() -> vector<uint8_t>`, `eof() -> bool`, `error() -> HttpError`
- `enchanting StreamHeadResult` — `is_ok() -> bool`, `is_err() -> bool`, `status() -> int`, `headers() -> Headers`, `buffer() -> vector<uint8_t>`, `error() -> HttpError`
- `enchanting ResponseStream` — `status() -> int`, `headers() -> Headers`, `trailers() -> Headers`, `trailer(nombre: string) -> string?`, `is_closed() -> bool`, `is_eof() -> bool`, `last_error() -> HttpError?`, `mut read(max_bytes: int) -> StreamReadResult`, `mut close() -> void`, `mut _finalize() -> HttpError?`, `mut _finish_read() -> StreamReadResult`, `mut _fail(fallo: HttpError) -> StreamReadResult`, `mut _read_h2(max_bytes: int) -> StreamReadResult`, `mut _read_content_length(max_bytes: int) -> StreamReadResult`, `mut _read_until_close(max_bytes: int) -> StreamReadResult`, `mut _read_chunked(max_bytes: int) -> StreamReadResult`
- `enchanting StreamOpenResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> ResponseStream`, `error() -> HttpError`

## `src/client_support.pengu`

Realm: `tinta`.

### Constantes y estado

- const READ_CHUNK
- const CHUNK_LINE_LIMIT
- const MAX_CHUNKS

### Funciones

- client_error(kind: HttpErrorKind, message: string, detail: string) -> ClientResult
- invalid_response(detail: string) -> ClientResult
- bytes_slice(datos: vector<uint8_t>, inicio: int, cantidad: int) -> vector<uint8_t>
- bytes_at(datos: vector<uint8_t>, indice: int) -> int
- bytes_text_lossless(datos: vector<uint8_t>) -> string
- append_bytes(destino: vector<uint8_t>, origen: vector<uint8_t>) -> vector<uint8_t>
- find_header_end(datos: vector<uint8_t>) -> int
- parse_status_line(head: string) -> int?
- parse_headers(head: string) -> Headers?
- parse_client_response_head(head: string, max_header: size_t) -> ClientHeadResult
- content_length_of(cabeceras: Headers) -> int?
- body_expected(metodo: Method, status: int) -> bool
- find_crlf(datos: vector<uint8_t>, desde: int) -> int
- parse_hex(texto: string) -> int
- request_hex_digit(valor: int) -> string
- request_hex_text(valor: int) -> string
- transfer_mode(cabeceras: Headers) -> string
- chunked_body_error(fallo: HttpError) -> ClientBodyResult
- read_chunked_body(stream: HttpStream, inicial: vector<uint8_t>, max_header: size_t, max_body: size_t, timeout_ms: int) -> ClientBodyResult
- host_header(url: Url) -> string
- merge_headers(base: Headers, extra: Headers) -> Headers
- prepare_headers(base: Headers, extra: Headers, url: Url, cuerpo: Body, compresion: CompressionOptions, keep_alive: bool) -> Headers
- request_target(url: Url) -> string
- absolute_request_target(url: Url) -> string
- request_head(metodo: Method, target: string, cabeceras: Headers) -> string
- client_header_has_token(cabeceras: Headers, nombre: string, buscado: string) -> bool
- response_reusable(metodo: Method, respuesta: Response) -> bool
- read_response(stream: HttpStream, metodo: Method, max_header: size_t, max_body: size_t, timeout_ms: int) -> ClientResult
- exchange_connected(stream: HttpStream, metodo: Method, target: string, cabeceras: Headers, cuerpo: Body, max_header: size_t, max_body: size_t, timeout_ms: int) -> ClientResult
- connect_host(url: Url) -> string
- connect_authority(url: Url) -> string
- parse_connect_status(linea: string) -> int
- read_connect_response(stream: TcpStream, max_header: size_t, timeout_ms: int) -> HttpError?
- proxy_tls_unsupported_error(url: Url) -> HttpError
- connect_http_tunnel(url_proxy: Url, destino: Url, tls: TlsOptions, timeout_ms: int, max_header: size_t) -> TcpConnectResult
- connect_for_request(modo_proxy: string, url: Url, url_proxy: Url, tls: TlsOptions, timeout_ms: int, max_header: size_t) -> TcpConnectResult
- connection_pool_key(modo_proxy: string, url_proxy: Url, url: Url, tls: TlsOptions) -> string
- http_exchange(metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions, compresion: CompressionOptions, proxy: Proxy) -> ClientResult
- h2_pool_key(url: Url, tls: TlsOptions, max_header: size_t, opciones: Http2Options) -> string
- h2_error_response(error: HttpError) -> H2Response
- h2_roundtrip(transport: int, handle: int64_t, sesion_previa: int64_t, key: string, usar_pool: bool, mut pool: ClientPool, metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, compresion: CompressionOptions, timeout_ms: int, max_body: size_t, max_header: size_t, opciones: Http2Options) -> H2Response
- h2_retry_tls(metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, compresion: CompressionOptions, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions, mut pool: ClientPool, usar_pool: bool, opciones: Http2Options) -> H2Response
- h2_retry_h2c(metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, compresion: CompressionOptions, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions, mut pool: ClientPool, usar_pool: bool, opciones: Http2Options) -> H2Response
- http_exchange_pooled(metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions, compresion: CompressionOptions, mut pool: ClientPool, usar_pool: bool, proxy: Proxy, http2: Http2Options, mut protocolo: string) -> ClientResult
- is_redirect_status(status: int) -> bool
- redirect_location(respuesta: Response, actual: Url) -> UrlResult
- same_origin(primera: Url, segunda: Url) -> bool
- without_headers(cabeceras: Headers, nombres: vector<string>) -> Headers
- content_encoding_of(cabeceras: Headers) -> string
- content_encoding_detail(cabeceras: Headers) -> string
- decode_response_body(respuesta: Response, compresion: CompressionOptions, max_body: size_t) -> ClientResult
- strip_cross_origin_headers(cabeceras: Headers) -> Headers
- strip_entity_headers(cabeceras: Headers) -> Headers
- redirected_method(metodo: Method, status: int) -> Method
- redirected_body(metodo: Method, status: int, cuerpo: Body) -> Body
- manual_cookie_header(base: Headers, extra: Headers) -> string
- cookie_names_in(valor: string) -> vector<string>
- combine_cookie_header(manual: string, jar: string) -> string
- http_follow_with_jar(metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, redirects: RedirectPolicy, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions, compresion: CompressionOptions, mut jar: CookieJar, usar_jar: bool, proxy: Proxy, http2: Http2Options, hooks: Hooks) -> ClientResult
- client_hook_body_bytes(cuerpo: Body) -> size_t
- client_emit_exchange(hooks: Hooks, metodo: Method, url: Url, protocolo: string, status: int, peticion_bytes: size_t, respuesta_bytes: size_t, duracion: int64_t, abrir: bool, cerrar: bool) -> void
- client_emit_error(hooks: Hooks, metodo: Method, url: Url, protocolo: string, duracion: int64_t, fallo: HttpError) -> void
- http_follow_with_jar_pooled(metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, redirects: RedirectPolicy, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions, compresion: CompressionOptions, mut jar: CookieJar, usar_jar: bool, mut pool: ClientPool, usar_pool: bool, proxy: Proxy, http2: Http2Options, hooks: Hooks) -> ClientResult
- http_follow(metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, redirects: RedirectPolicy, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions, compresion: CompressionOptions, proxy: Proxy, http2: Http2Options, hooks: Hooks) -> ClientResult

### Runes

- `rune ClientHeadResult` — campos: `_status: int`, `_headers: Headers`, `_error: HttpError?`, `_ok: bool`; constructor `ClientHeadResult(status: int, headers: Headers, error: HttpError?, ok: bool)`

### Métodos (enchantings)

- `enchanting ClientHeadResult` — `is_ok() -> bool`, `is_err() -> bool`, `status() -> int`, `headers() -> Headers`, `error() -> HttpError`

## `src/client_types.pengu`

Realm: `tinta`.

### Runes

- `rune TcpConnectResult` — campos: `_handle: int64_t`, `_error: HttpError?`, `_ok: bool`; constructor `TcpConnectResult(handle: int64_t, error: HttpError?, ok: bool)`
- `rune TcpReadResult` — campos: `_data: vector<uint8_t>`, `_eof: bool`, `_error: HttpError?`, `_ok: bool`; constructor `TcpReadResult(data: vector<uint8_t>, eof: bool, error: HttpError?, ok: bool)`
- `rune TcpWriteResult` — campos: `_written: int`, `_error: HttpError?`, `_ok: bool`; constructor `TcpWriteResult(written: int, error: HttpError?, ok: bool)`
- `rune TcpCloseResult` — campos: `_error: HttpError?`, `_ok: bool`; constructor `TcpCloseResult(error: HttpError?, ok: bool)`
- `rune ClientBodyResult` — campos: `_data: vector<uint8_t>`, `_error: HttpError?`, `_ok: bool`; constructor `ClientBodyResult(data: vector<uint8_t>, error: HttpError?, ok: bool)`
- `rune ClientResult` — campos: `_response: Response?`, `_error: HttpError?`; constructor `ClientResult(response: Response?, error: HttpError?)`

### Métodos (enchantings)

- `enchanting TcpConnectResult` — `is_ok() -> bool`, `is_err() -> bool`, `handle() -> int64_t`, `error() -> HttpError`
- `enchanting TcpReadResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<uint8_t>`, `eof() -> bool`, `error() -> HttpError`
- `enchanting TcpWriteResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> int`, `error() -> HttpError`
- `enchanting TcpCloseResult` — `is_ok() -> bool`, `is_err() -> bool`, `error() -> HttpError`
- `enchanting ClientBodyResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<uint8_t>`, `error() -> HttpError`
- `enchanting ClientResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Response`, `error() -> HttpError`

## `src/compression.pengu`

Realm: `tinta`.

### Constantes y estado

- const SERVER_COMPRESSION_DEFAULT_MIN
- const SERVER_COMPRESSION_DEFAULT_MAX
- const SERVER_COMPRESSION_DEFAULT_OUTPUT
- const SERVER_COMPRESSION_DEFAULT_LEVEL

### Funciones

- default_compression_options() -> CompressionOptions
- compression_none() -> CompressionOptions
- compression_from_bool(activa: bool) -> CompressionOptions
- server_compression() -> ServerCompressionOptions
- validate_server_compression(opciones: ServerCompressionOptions) -> HttpError?
- server_parse_qvalue(texto: string) -> int
- server_encoding_quality(valores: vector<string>, codificacion: string) -> int
- server_choose_encoding(valores: vector<string>, opciones: ServerCompressionOptions) -> Compression
- server_vary_accept_encoding(cabeceras: Headers) -> Headers
- server_response_is_encoded(cabeceras: Headers) -> bool

### Runes

- `rune CompressionOptions` — campos: `_gzip: bool`, `_deflate: bool`, `_brotli: bool`, `_zstd: bool`; constructor `CompressionOptions(gzip: bool = true, deflate: bool = true, brotli: bool = false, zstd: bool = false)`
- `rune ServerCompressionOptions` — campos: `_options: CompressionOptions`, `_min_size: size_t`, `_max_size: size_t`, `_max_output: size_t`, `_level: int`; constructor `ServerCompressionOptions(options: CompressionOptions = …, min_size: size_t = …, max_size: size_t = …, max_output: size_t = …, level: int = 6)`

### Omens

- `omen Compression` — Identity; Gzip; Deflate; Brotli; Zstd

### Métodos (enchantings)

- `enchanting Compression` — `name() -> string`, `is_required() -> bool`, `is_optional() -> bool`
- `enchanting CompressionOptions` — `is_enabled() -> bool`, `gzip_enabled() -> bool`, `deflate_enabled() -> bool`, `brotli_enabled() -> bool`, `zstd_enabled() -> bool`, `has(codificacion: Compression) -> bool`, `allows(codificacion: string) -> bool`, `with_coding(codificacion: Compression) -> CompressionOptions`, `without_coding(codificacion: Compression) -> CompressionOptions`, `with_gzip(activa: bool) -> CompressionOptions`, `with_deflate(activa: bool) -> CompressionOptions`, `with_brotli(activa: bool) -> CompressionOptions`, `with_zstd(activa: bool) -> CompressionOptions`, `accept_encoding() -> string`
- `enchanting ServerCompressionOptions` — `options() -> CompressionOptions`, `min_size() -> size_t`, `max_size() -> size_t`, `max_output() -> size_t`, `level() -> int`, `is_enabled() -> bool`, `gzip_enabled() -> bool`, `deflate_enabled() -> bool`, `brotli_enabled() -> bool`, `zstd_enabled() -> bool`, `with_options(options: CompressionOptions) -> ServerCompressionOptions`, `with_min_size(bytes: size_t) -> ServerCompressionOptions`, `with_max_size(bytes: size_t) -> ServerCompressionOptions`, `with_max_output(bytes: size_t) -> ServerCompressionOptions`, `with_level(nivel: int) -> ServerCompressionOptions`, `with_gzip(activa: bool) -> ServerCompressionOptions`, `with_deflate(activa: bool) -> ServerCompressionOptions`, `with_brotli(activa: bool) -> ServerCompressionOptions`, `with_zstd(activa: bool) -> ServerCompressionOptions`

## `src/cookie_support.pengu`

Realm: `tinta`.

### Funciones

- same_site_from_text(texto: string) -> SameSite
- cookie_value_text(texto: string) -> string?
- default_cookie_path(ruta: string) -> string
- domain_matches_host(servidor: string, dominio: string) -> bool
- is_ipv4_literal(texto: string) -> bool
- is_ip_literal(texto: string) -> bool
- valid_cookie_domain(dominio: string) -> bool
- normalize_cookie_domain(texto: string) -> string
- domain_allowed_for_origin(origen: Url, dominio: string) -> bool
- month_from_name(texto: string) -> int?
- is_leap_year(anio: int) -> bool
- days_in_month(anio: int, mes: int) -> int
- valid_http_date(anio: int, mes: int, dia: int, hora: int, minuto: int, segundo: int) -> bool
- days_from_civil(anio: int, mes: int, dia: int) -> int64_t
- parse_http_date(texto: string) -> int64_t?
- parse_set_cookie(texto: string, origen: Url, ahora: int64_t) -> Cookie?
- cookie_path_order(izquierda: Cookie, derecha: Cookie) -> int
- same_cookie_identity(izquierda: Cookie, derecha: Cookie) -> bool

## `src/cookie_types.pengu`

Realm: `tinta`.

### Runes

- `rune Cookie` — campos: `_name: string`, `_value: string`, `_domain: string`, `_path: string`, `_expires_at: int64_t?`, `_secure: bool`, `_http_only: bool`, `_same_site: SameSite`, `_host_only: bool`; constructor `Cookie(name: string, value: string, domain: string, path: string = "/", expires_at: int64_t? = …, secure: bool = false, http_only: bool = false, same_site: SameSite = …, host_only: bool = true)`

### Omens

- `omen SameSite` — Unspecified; Lax; Strict; None

### Métodos (enchantings)

- `enchanting SameSite` — `name() -> string`
- `enchanting Cookie` — `name() -> string`, `value() -> string`, `domain() -> string`, `path() -> string`, `expires_at() -> int64_t?`, `secure() -> bool`, `http_only() -> bool`, `same_site() -> SameSite`, `host_only() -> bool`, `is_session() -> bool`, `is_expired(ahora: int64_t) -> bool`, `header() -> string`, `matches(url: Url, ahora: int64_t) -> bool`

## `src/cookies.pengu`

Realm: `tinta`.

### Funciones

- cookie_jar_new() -> CookieJar

### Runes

- `rune CookieJar` — campos: `_cookies: vector<Cookie>`; constructor `CookieJar(cookies: vector<Cookie> = …)`

### Métodos (enchantings)

- `enchanting CookieJar` — `cookies_at(ahora: int64_t) -> vector<Cookie>`, `cookies() -> vector<Cookie>`, `len_at(ahora: int64_t) -> size_t`, `len() -> size_t`, `get_at(nombre: string, ahora: int64_t) -> Cookie?`, `get(nombre: string) -> Cookie?`, `header_for_at(url: Url, ahora: int64_t) -> string`, `header_for(url: Url) -> string`, `mut add(cookie: Cookie) -> void`, `mut remove(nombre: string) -> bool`, `mut clear() -> void`, `mut prune(ahora: int64_t) -> size_t`, `mut remove_identity(cookie: Cookie) -> void`, `mut store_from_response_at(url: Url, cabeceras: Headers, ahora: int64_t) -> int`, `mut store_from_response(url: Url, cabeceras: Headers) -> int`

## `src/cpp.pengu`

Realm: `tinta`.

Sin símbolos públicos.

## `src/h2_native.pengu`

Realm: `tinta`.

### Constantes y estado

- const H2_OK
- const H2_INVALID_ARGUMENT
- const H2_TIMEOUT
- const H2_CLOSED
- const H2_IO_FAILURE
- const H2_PROTOCOL
- const H2_GOAWAY
- const H2_STREAM_RESET
- const H2_REFUSED_STREAM
- const H2_BODY_TOO_LARGE
- const H2_HEADER_TOO_LARGE
- const H2_INVALID_HEADER
- const H2_BACKEND_FAILURE
- const H2_UNSUPPORTED
- const H2_NOT_READY

### Funciones

- h2_error_kind(kind: int) -> HttpErrorKind
- h2_error_message(kind: int) -> string
- h2_decode_hex(texto: string) -> string
- h2_decode_bytes(texto: string) -> vector<uint8_t>
- h2_bytes_to_uint8(datos: vector<byte>) -> vector<uint8_t>
- h2_uint8_to_bytes(datos: vector<uint8_t>) -> vector<byte>
- h2_read_headers(handle: int64_t, needed: size_t) -> string
- h2_read_trailers(handle: int64_t, needed: size_t) -> string
- h2_read_body(handle: int64_t, needed: size_t) -> vector<uint8_t>
- h2_request(transport: int, handle: int64_t, method: string, scheme: string, authority: string, path: string, header_block: string, body: vector<uint8_t>, max_header: size_t, max_body: size_t, timeout_ms: int, max_concurrent_streams: int, initial_window_bytes: int) -> H2Response
- h2_session_open(transport: int, handle: int64_t, max_header: size_t, max_concurrent_streams: int, initial_window: int, idle_timeout_ms: int) -> H2SessionResult
- h2_session_submit(session: int64_t, method: string, scheme: string, authority: string, path: string, header_block: string, body: vector<uint8_t>, max_header: size_t, max_body: size_t, streaming: bool) -> H2SubmitResult
- h2_session_submit_stream(session: int64_t, method: string, scheme: string, authority: string, path: string, header_block: string, declared_length: int, max_header: size_t, max_body: size_t) -> H2SubmitResult
- h2_session_write_stream(session: int64_t, handle: int64_t, datos: vector<uint8_t>, timeout_ms: int) -> HttpError?
- h2_session_end_stream(session: int64_t, handle: int64_t, timeout_ms: int) -> HttpError?
- h2_session_wait(session: int64_t, response: int64_t, timeout_ms: int) -> H2WaitResult
- h2_session_response(handle: int64_t) -> H2Response
- h2_session_read(session: int64_t, handle: int64_t, max_bytes: int, timeout_ms: int) -> H2Chunk
- h2_close_response(handle: int64_t) -> HttpError?
- h2_session_reset(session: int64_t, handle: int64_t) -> HttpError?
- h2_session_release(session: int64_t, handle: int64_t) -> HttpError?
- h2_session_usable(session: int64_t) -> bool
- h2_session_remote_max(session: int64_t) -> int
- h2_session_close(session: int64_t) -> HttpError?

### Runes

- `rune H2Response` — campos: `_status: int`, `_headers: string`, `_trailers: string`, `_body: vector<uint8_t>`, `_error: HttpError?`, `_stream_id: int`, `_goaway: bool`, `_goaway_last_stream_id: int`, `_reset: bool`, `_refused: bool`; constructor `H2Response(status: int, headers: string, trailers: string, body: vector<uint8_t>, error: HttpError?, stream_id: int = 0, goaway: bool = false, goaway_last_stream_id: int = 0, reset: bool = false, refused: bool = false)`
- `rune H2SessionResult` — campos: `_handle: int64_t`, `_remote_max: int`, `_error: HttpError?`; constructor `H2SessionResult(handle: int64_t, remote_max: int, error: HttpError?)`
- `rune H2SubmitResult` — campos: `_handle: int64_t`, `_stream_id: int`, `_error: HttpError?`; constructor `H2SubmitResult(handle: int64_t, stream_id: int, error: HttpError?)`
- `rune H2WaitResult` — campos: `_pending: int`, `_done: bool`, `_headers_ready: bool`, `_goaway: bool`, `_reset: bool`, `_stream_id: int`, `_goaway_last_stream_id: int`, `_error: HttpError?`; constructor `H2WaitResult(pending: int, done: bool, headers_ready: bool, goaway: bool, reset: bool, stream_id: int, goaway_last_stream_id: int, error: HttpError?)`
- `rune H2Chunk` — campos: `_data: vector<uint8_t>`, `_eof: bool`, `_error: HttpError?`; constructor `H2Chunk(data: vector<uint8_t>, eof: bool, error: HttpError?)`

### Métodos (enchantings)

- `enchanting H2Response` — `is_ok() -> bool`, `is_err() -> bool`, `status() -> int`, `headers() -> string`, `trailers() -> string`, `body() -> vector<uint8_t>`, `stream_id() -> int`, `goaway() -> bool`, `goaway_last_stream_id() -> int`, `reset() -> bool`, `refused() -> bool`, `retryable() -> bool`, `error() -> HttpError`
- `enchanting H2SessionResult` — `is_ok() -> bool`, `is_err() -> bool`, `handle() -> int64_t`, `remote_max_streams() -> int`, `error() -> HttpError`
- `enchanting H2SubmitResult` — `is_ok() -> bool`, `is_err() -> bool`, `handle() -> int64_t`, `stream_id() -> int`, `error() -> HttpError`
- `enchanting H2WaitResult` — `is_ok() -> bool`, `is_err() -> bool`, `pending() -> int`, `done() -> bool`, `headers_ready() -> bool`, `goaway() -> bool`, `reset() -> bool`, `stream_id() -> int`, `goaway_last_stream_id() -> int`, `error() -> HttpError`
- `enchanting H2Chunk` — `is_ok() -> bool`, `is_err() -> bool`, `bytes() -> vector<uint8_t>`, `eof() -> bool`, `error() -> HttpError`

## `src/h3_client.pengu`

Realm: `tinta`.

### Funciones

- http3_available() -> bool
- http3_client(opciones: Http3Options = …) -> H3Client

### Runes

- `rune H3Client` — campos: `_options: Http3Options`, `_closed: bool`, `_error: HttpError?`, `_hooks: Hooks`; constructor `H3Client(options: Http3Options, closed: bool, error: HttpError?, hooks: Hooks = …)`

### Métodos (enchantings)

- `enchanting H3Client` — `config() -> Http3Options`, `is_closed() -> bool`, `is_available() -> bool`, `last_error() -> HttpError?`, `hooks() -> Hooks`, `with_options(opciones: Http3Options) -> H3Client`, `with_hooks(hooks: Hooks) -> H3Client`, `with_ca_file(ruta: string) -> H3Client`, `with_timeout(milisegundos: int) -> H3Client`, `with_idle_timeout(milisegundos: int) -> H3Client`, `with_handshake_timeout(milisegundos: int) -> H3Client`, `with_limits(max_header: size_t, max_body: size_t) -> H3Client`, `with_max_streams(max_streams: int) -> H3Client`, `mut close() -> void`, `request(metodo: Method, target: string, cuerpo: Body) -> ClientResult`, `send(pedido: Request) -> ClientResult`, `get(target: string) -> ClientResult`, `post(target: string, cuerpo: Body) -> ClientResult`, `put(target: string, cuerpo: Body) -> ClientResult`, `patch(target: string, cuerpo: Body) -> ClientResult`, `delete(target: string) -> ClientResult`, `head(target: string) -> ClientResult`, `options(target: string) -> ClientResult`

## `src/h3_client_support.pengu`

Realm: `tinta`.

### Funciones

- validate_http3_options(opciones: Http3Options) -> HttpError?
- h3_client_host(url: Url) -> string
- h3_client_authority(url: Url) -> string
- h3_client_path(url: Url) -> string
- h3_client_forbidden(nombre: string) -> bool
- h3_client_prepare_headers(base: Headers, extra: Headers, url: Url, cuerpo: Body, max_header: size_t) -> H3ClientPrepared
- h3_client_parse_headers(texto: string) -> Headers?
- h3_client_uint8_to_byte(datos: vector<uint8_t>) -> vector<byte>
- h3_client_body_text(datos: vector<uint8_t>) -> string
- h3_client_error(kind: HttpErrorKind, message: string, detail: string) -> ClientResult
- h3_client_exchange(metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, opciones: Http3Options) -> ClientResult
- h3_hook_body_bytes(cuerpo: Body) -> size_t
- h3_client_emit_exchange(hooks: Hooks, metodo: Method, url: Url, status: int, peticion_bytes: size_t, respuesta_bytes: size_t, duracion: int64_t) -> void
- h3_client_emit_error(hooks: Hooks, metodo: Method, url: Url, duracion: int64_t, fallo: HttpError) -> void

### Runes

- `rune H3ClientPrepared` — campos: `_block: string`, `_body: vector<uint8_t>`, `_error: HttpError?`; constructor `H3ClientPrepared(block: string, body: vector<uint8_t>, error: HttpError?)`

### Métodos (enchantings)

- `enchanting H3ClientPrepared` — `is_ok() -> bool`, `is_err() -> bool`, `block() -> string`, `body() -> vector<uint8_t>`, `error() -> HttpError`

## `src/h3_client_types.pengu`

Realm: `tinta`.

### Constantes y estado

- const H3_CLIENT_DEFAULT_TIMEOUT_MS
- const H3_CLIENT_DEFAULT_IDLE_TIMEOUT_MS
- const H3_CLIENT_DEFAULT_HANDSHAKE_TIMEOUT_MS
- const H3_CLIENT_DEFAULT_MAX_HEADER
- const H3_CLIENT_DEFAULT_MAX_BODY
- const H3_CLIENT_DEFAULT_MAX_STREAMS
- const H3_CLIENT_ALPN

### Funciones

- http3_options(ca_file: string = "", timeout_ms: int = 30000, idle_timeout_ms: int = 60000, handshake_timeout_ms: int = 10000, max_header: size_t = …, max_body: size_t = …, max_streams: int = 100) -> Http3Options

### Runes

- `rune Http3Options` — campos: `_ca_file: string`, `_timeout_ms: int`, `_idle_timeout_ms: int`, `_handshake_timeout_ms: int`, `_max_header: size_t`, `_max_body: size_t`, `_max_streams: int`; constructor `Http3Options(ca_file: string = "", timeout_ms: int = 30000, idle_timeout_ms: int = 60000, handshake_timeout_ms: int = 10000, max_header: size_t = …, max_body: size_t = …, max_streams: int = 100)`

### Métodos (enchantings)

- `enchanting Http3Options` — `ca_file() -> string`, `timeout_ms() -> int`, `idle_timeout_ms() -> int`, `handshake_timeout_ms() -> int`, `max_header_bytes() -> size_t`, `max_body_bytes() -> size_t`, `max_streams() -> int`, `with_ca_file(ruta: string) -> Http3Options`, `with_timeout(milisegundos: int) -> Http3Options`, `with_idle_timeout(milisegundos: int) -> Http3Options`, `with_handshake_timeout(milisegundos: int) -> Http3Options`, `with_limits(max_header: size_t, max_body: size_t) -> Http3Options`, `with_max_streams(max_streams: int) -> Http3Options`

## `src/h3_native.pengu`

Realm: `tinta`.

### Constantes y estado

- const H3_OK
- const H3_INVALID_ARGUMENT
- const H3_BIND_FAILED
- const H3_ADDRESS_IN_USE
- const H3_TLS_CERTIFICATE
- const H3_TLS_HANDSHAKE_FAILED
- const H3_IO_FAILURE
- const H3_TIMEOUT
- const H3_CLOSED
- const H3_PROTOCOL
- const H3_BODY_TOO_LARGE
- const H3_HEADER_TOO_LARGE
- const H3_INVALID_REQUEST
- const H3_UNSUPPORTED
- const H3_LIMIT
- const H3_ALPN_MISMATCH
- const H3_HOSTNAME_MISMATCH
- const H3_GOAWAY
- const H3_STREAM_RESET
- const H3_CONNECT_FAILED
- const H3_DNS_FAILURE
- const H3_INVALID_CA
- const H3_FIELD_METHOD
- const H3_FIELD_SCHEME
- const H3_FIELD_AUTHORITY
- const H3_FIELD_PATH
- const H3_FIELD_HEADERS
- const H3_FIELD_BODY
- const H3_CLIENT_FIELD_HEADERS
- const H3_CLIENT_FIELD_BODY
- const H3_CLIENT_FIELD_TRAILERS

### Funciones

- h3_error_kind(kind: int) -> HttpErrorKind
- h3_error_message(kind: int) -> string
- h3_error(kind: int) -> HttpError
- h3_client_error_message(kind: int) -> string
- h3_client_native_error(kind: int) -> HttpError
- h3_bind_native(servidor: string, port: int, opciones: ServerTlsOptions, max_header: size_t, max_body: size_t, max_streams: int, idle_timeout_ms: int, handshake_timeout_ms: int) -> H3BindResult
- h3_next_native(handle: int64_t, timeout_ms: int) -> H3Next
- h3_decode_text(texto: string) -> string?
- h3_decode_bytes(texto: string) -> vector<uint8_t>
- h3_field_text(handle: int64_t, connection: int64_t, stream_id: int64_t, field: int, needed: size_t) -> string?
- h3_field_bytes(handle: int64_t, connection: int64_t, stream_id: int64_t, needed: size_t) -> vector<uint8_t>?
- h3_respond_native(handle: int64_t, connection: int64_t, stream_id: int64_t, status: int, cabeceras: string, cuerpo: string, body_len: size_t, send_body: bool, timeout_ms: int) -> HttpError?
- h3_goaway_native(handle: int64_t, timeout_ms: int) -> HttpError?
- h3_close_native(handle: int64_t) -> HttpError?
- h3_client_request_native(servidor: string, port: int, method: string, path: string, cabeceras: string, cuerpo: string, ca_file: string, timeout_ms: int, max_header: size_t, max_body: size_t, max_streams: int, idle_timeout_ms: int, handshake_timeout_ms: int) -> H3ClientResponse
- h3_client_field_text(handle: int64_t, field: int, needed: size_t) -> string?
- h3_client_field_bytes(handle: int64_t, needed: size_t) -> vector<uint8_t>?
- h3_client_release_native(handle: int64_t) -> HttpError?
- h3_available() -> bool

### Runes

- `rune H3BindResult` — campos: `_handle: int64_t`, `_port: int`, `_error: HttpError?`, `_ok: bool`; constructor `H3BindResult(handle: int64_t, port: int, error: HttpError?, ok: bool)`
- `rune H3Next` — campos: `_connection: int64_t`, `_stream_id: int64_t`, `_method_needed: size_t`, `_scheme_needed: size_t`, `_authority_needed: size_t`, `_path_needed: size_t`, `_headers_needed: size_t`, `_body_needed: size_t`, `_timed_out: bool`, `_closed: bool`, `_error: HttpError?`; constructor `H3Next(connection: int64_t, stream_id: int64_t, method_needed: size_t, scheme_needed: size_t, authority_needed: size_t, path_needed: size_t, headers_needed: size_t, body_needed: size_t, timed_out: bool, closed: bool, error: HttpError?)`
- `rune H3ClientResponse` — campos: `_handle: int64_t`, `_status: int`, `_headers_needed: size_t`, `_body_needed: size_t`, `_trailers_needed: size_t`, `_error: HttpError?`, `_ok: bool`; constructor `H3ClientResponse(handle: int64_t, status: int, headers_needed: size_t, body_needed: size_t, trailers_needed: size_t, error: HttpError?, ok: bool)`

### Métodos (enchantings)

- `enchanting H3BindResult` — `is_ok() -> bool`, `is_err() -> bool`, `handle() -> int64_t`, `local_port() -> int`, `error() -> HttpError`
- `enchanting H3Next` — `is_ok() -> bool`, `is_err() -> bool`, `is_timed_out() -> bool`, `is_closed() -> bool`, `connection() -> int64_t`, `stream_id() -> int64_t`, `method_needed() -> size_t`, `scheme_needed() -> size_t`, `authority_needed() -> size_t`, `path_needed() -> size_t`, `headers_needed() -> size_t`, `body_needed() -> size_t`, `error() -> HttpError`
- `enchanting H3ClientResponse` — `is_ok() -> bool`, `is_err() -> bool`, `handle() -> int64_t`, `status() -> int`, `headers_needed() -> size_t`, `body_needed() -> size_t`, `trailers_needed() -> size_t`, `error() -> HttpError`

## `src/h3_support.pengu`

Realm: `tinta`.

### Funciones

- validate_h3_config(config: H3ServerConfig) -> HttpError?
- h3_method_from_event(texto: string) -> Method?
- h3_request_from_event(handle: int64_t, paso: H3Next) -> Request?
- h3_read_request(handle: int64_t, paso: H3Next) -> Request?
- h3_response_header_block(respuesta: Response) -> string
- h3_send_response(handle: int64_t, paso: H3Next, pedido: Request, respuesta: Response, timeout_ms: int, compression: ServerCompressionOptions? = …) -> HttpError?
- h3_reject_request(handle: int64_t, paso: H3Next, status: int, timeout_ms: int) -> HttpError?

## `src/h3_types.pengu`

Realm: `tinta`.

### Constantes y estado

- const H3_DEFAULT_MAX_STREAMS
- const H3_DEFAULT_TIMEOUT_MS
- const H3_DEFAULT_IDLE_TIMEOUT_MS
- const H3_DEFAULT_DRAIN_TIMEOUT_MS
- const H3_DEFAULT_HANDSHAKE_TIMEOUT_MS
- const H3_ALPN

### Runes

- `rune H3ServerConfig` — campos: `_host: string`, `_port: int`, `_tls: ServerTlsOptions?`, `_timeout_ms: int`, `_idle_timeout_ms: int`, `_max_header: size_t`, `_max_body: size_t`, `_max_streams: int`, `_handshake_timeout_ms: int`, `_drain_timeout_ms: int`, `_compression: ServerCompressionOptions?`, `_hooks: Hooks`; constructor `H3ServerConfig(servidor: string = "127.0.0.1", port: int = 4433, tls: ServerTlsOptions? = …, timeout_ms: int = 30000, idle_timeout_ms: int = 60000, max_header: size_t = …, max_body: size_t = …, max_streams: int = 100, handshake_timeout_ms: int = 10000, drain_timeout_ms: int = 10000, compression: ServerCompressionOptions? = …, hooks: Hooks = …)`

### Métodos (enchantings)

- `enchanting H3ServerConfig` — `host_name() -> string`, `port() -> int`, `tls() -> ServerTlsOptions?`, `timeout_ms() -> int`, `idle_timeout_ms() -> int`, `max_header_bytes() -> size_t`, `max_body_bytes() -> size_t`, `max_streams() -> int`, `handshake_timeout_ms() -> int`, `drain_timeout_ms() -> int`, `compression() -> ServerCompressionOptions?`, `hooks() -> Hooks`, `with_host(servidor: string) -> H3ServerConfig`, `with_port(port: int) -> H3ServerConfig`, `with_tls(tls: ServerTlsOptions) -> H3ServerConfig`, `with_timeout(timeout_ms: int) -> H3ServerConfig`, `with_idle_timeout(timeout_ms: int) -> H3ServerConfig`, `with_limits(max_header: size_t, max_body: size_t) -> H3ServerConfig`, `with_max_streams(max_streams: int) -> H3ServerConfig`, `with_handshake_timeout(timeout_ms: int) -> H3ServerConfig`, `with_drain_timeout(timeout_ms: int) -> H3ServerConfig`, `with_compression(opciones: ServerCompressionOptions?) -> H3ServerConfig`, `with_hooks(hooks: Hooks) -> H3ServerConfig`

## `src/headers.pengu`

Realm: `tinta`.

### Funciones

- headers_new() -> Headers
- ok_headers() -> HeaderResult
- err_headers(fallo: HttpError) -> HeaderResult

### Runes

- `rune HeaderResult` — campos: `_error: HttpError?`; constructor `HeaderResult(error: HttpError?)`
- `rune Headers` — campos: `_entries: vector<Header>`; constructor `Headers(entries: vector<Header> = …)`

### Métodos (enchantings)

- `enchanting HeaderResult` — `is_ok() -> bool`, `is_err() -> bool`, `error() -> HttpError`
- `enchanting Headers` — `get(nombre: string) -> string?`, `get_all(nombre: string) -> vector<string>`, `has(nombre: string) -> bool`, `mut remove(nombre: string) -> bool`, `mut set(nombre: string, valor: string) -> HeaderResult`, `mut add(nombre: string, valor: string) -> HeaderResult`, `keys() -> vector<string>`, `len() -> size_t`, `entries() -> vector<Header>`

## `src/hooks.pengu`

Realm: `tinta`.

### Funciones

- hooks_new() -> Hooks
- hooks_disabled() -> Hooks
- hooks_on_event(hook: function<(HookEvent) -> HookOutcome>) -> Hooks
- hook_invoke(hook: function<(HookEvent) -> HookOutcome>?, evento: HookEvent) -> bool
- hooks_emit(hooks: Hooks, evento: HookEvent) -> bool
- hook_or_all(concreto: function<(HookEvent) -> HookOutcome>?, todos: function<(HookEvent) -> HookOutcome>?, evento: HookEvent) -> bool
- hook_event(kind: HookKind, direction: HookDirection, protocol: string, method: string, path: string, status: int, request_bytes: size_t, response_bytes: size_t, duration_ms: int64_t, error_kind: string) -> HookEvent
- hook_error_event(direction: HookDirection, protocol: string, method: string, path: string, status: int, request_bytes: size_t, response_bytes: size_t, duration_ms: int64_t, error_kind: string) -> HookEvent
- hook_protocol_http1(version: string) -> string

### Runes

- `rune HookEvent` — campos: `_kind: HookKind`, `_direction: HookDirection`, `_protocol: string`, `_method: string`, `_path: string`, `_status: int`, `_request_bytes: size_t`, `_response_bytes: size_t`, `_duration_ms: int64_t`, `_error_kind: string`; constructor `HookEvent(kind: HookKind, direction: HookDirection, protocol: string = "", method: string = "", path: string = "", status: int = 0, request_bytes: size_t = …, response_bytes: size_t = …, duration_ms: int64_t = 0, error_kind: string = "")`
- `rune Hooks` — campos: `_connection_accepted: function<(HookEvent) -> HookOutcome>?`, `_connection_opened: function<(HookEvent) -> HookOutcome>?`, `_connection_closed: function<(HookEvent) -> HookOutcome>?`, `_request_start: function<(HookEvent) -> HookOutcome>?`, `_request_end: function<(HookEvent) -> HookOutcome>?`, `_response_start: function<(HookEvent) -> HookOutcome>?`, `_response_end: function<(HookEvent) -> HookOutcome>?`, `_error: function<(HookEvent) -> HookOutcome>?`, `_all: function<(HookEvent) -> HookOutcome>?`; constructor `Hooks(connection_accepted: function<(HookEvent) -> HookOutcome>? = …, connection_opened: function<(HookEvent) -> HookOutcome>? = …, connection_closed: function<(HookEvent) -> HookOutcome>? = …, request_start: function<(HookEvent) -> HookOutcome>? = …, request_end: function<(HookEvent) -> HookOutcome>? = …, response_start: function<(HookEvent) -> HookOutcome>? = …, response_end: function<(HookEvent) -> HookOutcome>? = …, error: function<(HookEvent) -> HookOutcome>? = …, all: function<(HookEvent) -> HookOutcome>? = …)`

### Omens

- `omen HookKind` — ConnectionAccepted; ConnectionOpened; ConnectionClosed; RequestStart; RequestEnd; ResponseStart; ResponseEnd; Error
- `omen HookDirection` — ClientSide; ServerSide
- `omen HookOutcome` — Delivered; Failed

### Métodos (enchantings)

- `enchanting HookKind` — `name() -> string`, `code() -> int`
- `enchanting HookDirection` — `name() -> string`
- `enchanting HookOutcome` — `name() -> string`
- `enchanting HookEvent` — `kind() -> HookKind`, `direction() -> HookDirection`, `protocol() -> string`, `method() -> string`, `path() -> string`, `status() -> int`, `request_bytes() -> size_t`, `response_bytes() -> size_t`, `duration_ms() -> int64_t`, `error_kind() -> string`
- `enchanting Hooks` — `connection_accepted() -> function<(HookEvent) -> HookOutcome>?`, `connection_opened() -> function<(HookEvent) -> HookOutcome>?`, `connection_closed() -> function<(HookEvent) -> HookOutcome>?`, `request_start() -> function<(HookEvent) -> HookOutcome>?`, `request_end() -> function<(HookEvent) -> HookOutcome>?`, `response_start() -> function<(HookEvent) -> HookOutcome>?`, `response_end() -> function<(HookEvent) -> HookOutcome>?`, `error() -> function<(HookEvent) -> HookOutcome>?`, `all() -> function<(HookEvent) -> HookOutcome>?`, `is_enabled() -> bool`, `with_connection_accepted(hook: function<(HookEvent) -> HookOutcome>?) -> Hooks`, `with_connection_opened(hook: function<(HookEvent) -> HookOutcome>?) -> Hooks`, `with_connection_closed(hook: function<(HookEvent) -> HookOutcome>?) -> Hooks`, `with_request_start(hook: function<(HookEvent) -> HookOutcome>?) -> Hooks`, `with_request_end(hook: function<(HookEvent) -> HookOutcome>?) -> Hooks`, `with_response_start(hook: function<(HookEvent) -> HookOutcome>?) -> Hooks`, `with_response_end(hook: function<(HookEvent) -> HookOutcome>?) -> Hooks`, `with_error(hook: function<(HookEvent) -> HookOutcome>?) -> Hooks`, `with_all(hook: function<(HookEvent) -> HookOutcome>?) -> Hooks`

## `src/http2.pengu`

Realm: `tinta`.

### Funciones

- h2_authority(url: Url) -> string
- h2_path(url: Url) -> string
- h2_forbidden(nombre: string) -> bool
- h2_prepare_headers(base: Headers, extra: Headers, url: Url, cuerpo: Body, compresion: CompressionOptions) -> H2PrepareResult
- h2_header_block(cabeceras: Headers) -> string
- h2_header_block_size(cabeceras: Headers) -> int
- h2_parse_headers(texto: string) -> Headers?
- h2_prepare(metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, compresion: CompressionOptions, max_header: size_t) -> H2Prepared
- h2_client_response(respuesta: H2Response) -> ClientResult
- http2_exchange(transport: int, handle: int64_t, metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, compresion: CompressionOptions, timeout_ms: int, max_body: size_t, max_header: size_t, opciones: Http2Options) -> ClientResult

### Runes

- `rune H2PrepareResult` — campos: `_headers: Headers`, `_error: HttpError?`, `_ok: bool`; constructor `H2PrepareResult(headers: Headers, error: HttpError?, ok: bool)`
- `rune H2Prepared` — campos: `_block: string`, `_body: vector<uint8_t>`, `_error: HttpError?`; constructor `H2Prepared(block: string, body: vector<uint8_t>, error: HttpError?)`

### Métodos (enchantings)

- `enchanting H2PrepareResult` — `is_ok() -> bool`, `is_err() -> bool`, `headers() -> Headers`, `error() -> HttpError`
- `enchanting H2Prepared` — `is_ok() -> bool`, `is_err() -> bool`, `block() -> string`, `body() -> vector<uint8_t>`, `error() -> HttpError`

## `src/http2_types.pengu`

Realm: `tinta`.

### Constantes y estado

- const HTTP2_DEFAULT_MAX_CONCURRENT_STREAMS
- const HTTP2_DEFAULT_INITIAL_WINDOW
- const HTTP2_MIN_CONCURRENT_STREAMS
- const HTTP2_MAX_CONCURRENT_STREAMS
- const HTTP2_MIN_INITIAL_WINDOW
- const HTTP2_MAX_INITIAL_WINDOW

### Funciones

- http2_disabled() -> Http2Options
- http2_tls() -> Http2Options
- http2_tls_fallback() -> Http2Options
- http2_prior_knowledge() -> Http2Options
- validate_http2_options(opciones: Http2Options) -> HttpError?

### Runes

- `rune Http2Options` — campos: `_mode: Http2Mode`, `_max_concurrent_streams: int`, `_initial_window_bytes: int`; constructor `Http2Options(mode: Http2Mode = …, max_concurrent_streams: int = 100, initial_window_bytes: int = 1048576)`

### Omens

- `omen Http2Mode` — Disabled; Tls; TlsFallback; PriorKnowledge

### Métodos (enchantings)

- `enchanting Http2Mode` — `name() -> string`, `enabled() -> bool`
- `enchanting Http2Options` — `mode() -> Http2Mode`, `max_concurrent_streams() -> int`, `initial_window_bytes() -> int`, `is_enabled() -> bool`, `with_mode(modo: Http2Mode) -> Http2Options`, `with_max_concurrent_streams(maximo: int) -> Http2Options`, `with_initial_window(bytes: int) -> Http2Options`

## `src/http_native.pengu`

Realm: `tinta`.

### Constantes y estado

- const HTTP_NATIVE_OK
- const HTTP_NATIVE_INVALID_REQUEST
- const HTTP_NATIVE_INVALID_RESPONSE
- const HTTP_NATIVE_HEADER_TOO_LARGE
- const HTTP_NATIVE_UNSUPPORTED_METHOD
- const HTTP_NATIVE_UNSUPPORTED_VERSION
- const HTTP_NATIVE_DUPLICATE_CONTENT_LENGTH
- const HTTP_NATIVE_INVALID_ARGUMENT
- const HTTP_NATIVE_BUFFER_TOO_SMALL
- const HTTP_NATIVE_BACKEND_FAILURE

### Funciones

- native_hex_text(texto: string) -> string
- native_error_kind(kind: int, request: bool) -> HttpErrorKind
- native_error_message(kind: int, request: bool) -> string
- native_decode_headers(texto: string) -> Headers?
- native_decode_head(resultado: tinta_native::tinta_http_result, texto: string, request: bool) -> HttpNativeHead
- native_request_head(head: string, max_header: size_t) -> HttpNativeHead
- native_response_head(head: string, max_header: size_t, allow_http_10: bool, skip_body: bool) -> HttpNativeHead
- native_backend() -> tinta_native::tinta_http_backend_info

### Runes

- `rune HttpNativeHead` — campos: `_status: int`, `_method: string`, `_target: string`, `_version_major: int`, `_version_minor: int`, `_headers: Headers`, `_error: HttpError?`, `_fallback: bool`, `_ok: bool`; constructor `HttpNativeHead(status: int, method: string, target: string, version_major: int, version_minor: int, headers: Headers, error: HttpError?, fallback: bool, ok: bool)`

### Métodos (enchantings)

- `enchanting HttpNativeHead` — `is_ok() -> bool`, `is_err() -> bool`, `status() -> int`, `method_text() -> string`, `target() -> string`, `version_major() -> int`, `version_minor() -> int`, `version() -> string`, `headers() -> Headers`, `error() -> HttpError`, `fallback() -> bool`

## `src/js.pengu`

Realm: `tinta_js`.

Sin símbolos públicos.

## `src/message.pengu`

Realm: `tinta`.

### Funciones

- request_new(method: Method, url: Url) -> Request
- request_with_header(base: Request, nombre: string, valor: string) -> RequestResult
- response_new(status: int) -> ResponseResult
- response_with_header(base: Response, nombre: string, valor: string) -> ResponseResult
- response_chunked(base: Response) -> ResponseResult

### Runes

- `rune Request` — campos: `_method: Method`, `_url: Url`, `_headers: Headers`, `_body: Body`, `_version: string`; constructor `Request(method: Method, url: Url, headers: Headers, body: Body, version: string = "HTTP/1.1")`
- `rune RequestResult` — campos: `_request: Request?`, `_error: HttpError?`; constructor `RequestResult(request: Request?, error: HttpError?)`
- `rune Response` — campos: `_status: int`, `_headers: Headers`, `_body: Body`, `_error: HttpError?`, `_trailers: Headers`; constructor `Response(status: int, headers: Headers, body: Body, error: HttpError?)`
- `rune ResponseResult` — campos: `_response: Response?`, `_error: HttpError?`; constructor `ResponseResult(response: Response?, error: HttpError?)`

### Métodos (enchantings)

- `enchanting RequestResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Request`, `error() -> HttpError`
- `enchanting Request` — `with_headers(cabeceras: Headers) -> Request`, `with_body(cuerpo: Body) -> Request`, `method() -> Method`, `url() -> Url`, `headers() -> Headers`, `body() -> Body`, `version() -> string`, `path() -> string`, `query() -> string`
- `enchanting ResponseResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Response`, `error() -> HttpError`
- `enchanting Response` — `with_headers(cabeceras: Headers) -> Response`, `with_body(cuerpo: Body) -> Response`, `mut set_trailers(nuevos: Headers) -> void`, `status() -> int`, `headers() -> Headers`, `trailers() -> Headers`, `trailer(nombre: string) -> string?`, `body() -> Body`, `header(nombre: string) -> string?`, `text() -> string?`, `bytes() -> vector<uint8_t>`, `json() -> string?`, `is_ok() -> bool`, `error() -> HttpError?`, `reason() -> string`

## `src/multipart.pengu`

Realm: `tinta`.

### Constantes y estado

- const MULTIPART_DEFAULT_MAX_PARTS
- const MULTIPART_DEFAULT_MAX_HEADER
- const MULTIPART_DEFAULT_MAX_NAME
- const MULTIPART_DEFAULT_MAX_FILENAME
- const MULTIPART_DEFAULT_MAX_PART
- const MULTIPART_DEFAULT_MAX_TOTAL
- const MULTIPART_RANDOM_BYTES

### Funciones

- multipart_options() -> MultipartOptions
- validate_multipart_options(opciones: MultipartOptions) -> HttpError?
- mp_error(kind: HttpErrorKind, mensaje: string, offset: int, parte: int) -> MultipartError
- multipart_boundary(content_type: string) -> MultipartBoundaryResult
- mp_parse_disposition(valor: string, opciones: MultipartOptions, parte: int, offset: int) -> MultipartDispositionResult
- mp_parse_part_headers(texto: string, opciones: MultipartOptions, parte: int, offset: int) -> MultipartHeaderResult
- multipart_parse(content_type: string, cuerpo: vector<uint8_t>, opciones: MultipartOptions = …) -> MultipartParseResult
- multipart_random_boundary() -> string
- multipart_new() -> Multipart
- multipart_with_boundary(boundary: string) -> Multipart
- multipart_attach(base: Request, form: MultipartBody) -> RequestResult
- multipart_request(metodo: Method, url: Url, form: MultipartBody) -> RequestResult
- multipart_from_request(pedido: Request, opciones: MultipartOptions = …) -> MultipartParseResult

### Runes

- `rune MultipartError` — campos: `_kind: HttpErrorKind`, `_message: string`, `_offset: int`, `_part_index: int`; constructor `MultipartError(kind: HttpErrorKind, message: string, offset: int, part_index: int)`
- `rune MultipartOptions` — campos: `_max_parts: size_t`, `_max_header: size_t`, `_max_name: size_t`, `_max_filename: size_t`, `_max_part: size_t`, `_max_total: size_t`; constructor `MultipartOptions(max_parts: size_t = …, max_header: size_t = …, max_name: size_t = …, max_filename: size_t = …, max_part: size_t = …, max_total: size_t = …)`
- `rune MultipartPart` — campos: `_name: string`, `_filename: string`, `_has_filename: bool`, `_content_type: string`, `_headers: Headers`, `_body: vector<uint8_t>`, `_index: int`; constructor `MultipartPart(name: string, filename: string, has_filename: bool, content_type: string, headers: Headers, body: vector<uint8_t>, index: int)`
- `rune MultipartForm` — campos: `_boundary: string`, `_parts: vector<MultipartPart>`; constructor `MultipartForm(boundary: string, parts: vector<MultipartPart>)`
- `rune MultipartBoundaryResult` — campos: `_boundary: string`, `_error: MultipartError?`; constructor `MultipartBoundaryResult(boundary: string, error: MultipartError?)`
- `rune MultipartParseResult` — campos: `_form: MultipartForm?`, `_error: MultipartError?`; constructor `MultipartParseResult(form: MultipartForm?, error: MultipartError?)`
- `rune MultipartHeaderResult` — campos: `_headers: Headers`, `_name: string`, `_filename: string`, `_has_filename: bool`, `_content_type: string`, `_error: MultipartError?`; constructor `MultipartHeaderResult(headers: Headers, name: string, filename: string, has_filename: bool, content_type: string, error: MultipartError?)`
- `rune MultipartDispositionResult` — campos: `_name: string`, `_filename: string`, `_has_filename: bool`, `_error: MultipartError?`; constructor `MultipartDispositionResult(name: string, filename: string, has_filename: bool, error: MultipartError?)`
- `rune MultipartEntry` — campos: `_name: string`, `_filename: string`, `_has_filename: bool`, `_content_type: string`, `_body: vector<uint8_t>`; constructor `MultipartEntry(name: string, filename: string, has_filename: bool, content_type: string, body: vector<uint8_t>)`
- `rune MultipartBody` — campos: `_body: Body`, `_content_type: string`, `_boundary: string`; constructor `MultipartBody(body: Body, content_type: string, boundary: string)`
- `rune MultipartBodyResult` — campos: `_value: MultipartBody?`, `_error: MultipartError?`; constructor `MultipartBodyResult(value: MultipartBody?, error: MultipartError?)`
- `rune Multipart` — campos: `_boundary: string`, `_entries: vector<MultipartEntry>`, `_error: MultipartError?`; constructor `Multipart(boundary: string, entries: vector<MultipartEntry>, error: MultipartError?)`

### Métodos (enchantings)

- `enchanting MultipartError` — `kind() -> HttpErrorKind`, `kind_name() -> string`, `message() -> string`, `offset() -> int`, `part_index() -> int`, `to_string() -> string`
- `enchanting MultipartOptions` — `max_parts() -> size_t`, `max_header_bytes() -> size_t`, `max_name_bytes() -> size_t`, `max_filename_bytes() -> size_t`, `max_part_bytes() -> size_t`, `max_total_bytes() -> size_t`, `with_max_parts(n: size_t) -> MultipartOptions`, `with_max_header(bytes: size_t) -> MultipartOptions`, `with_max_name(bytes: size_t) -> MultipartOptions`, `with_max_filename(bytes: size_t) -> MultipartOptions`, `with_max_part(bytes: size_t) -> MultipartOptions`, `with_max_total(bytes: size_t) -> MultipartOptions`
- `enchanting MultipartPart` — `name() -> string`, `filename() -> string`, `has_filename() -> bool`, `content_type() -> string`, `headers() -> Headers`, `body() -> vector<uint8_t>`, `index() -> int`, `size() -> size_t`, `text() -> string?`
- `enchanting MultipartForm` — `boundary() -> string`, `parts() -> vector<MultipartPart>`, `len() -> size_t`, `is_empty() -> bool`, `part(indice: int) -> MultipartPart?`, `find(nombre: string) -> MultipartPart?`, `all(nombre: string) -> vector<MultipartPart>`, `fields(nombre: string) -> vector<MultipartPart>`, `field(nombre: string) -> string?`, `field_bytes(nombre: string) -> vector<uint8_t>?`
- `enchanting MultipartBoundaryResult` — `is_ok() -> bool`, `is_err() -> bool`, `boundary() -> string`, `error() -> MultipartError`
- `enchanting MultipartParseResult` — `is_ok() -> bool`, `is_err() -> bool`, `form() -> MultipartForm`, `value() -> MultipartForm`, `error() -> MultipartError`
- `enchanting MultipartHeaderResult` — `headers() -> Headers`, `name() -> string`, `filename() -> string`, `has_filename() -> bool`, `content_type() -> string`, `error() -> MultipartError?`
- `enchanting MultipartDispositionResult` — `name() -> string`, `filename() -> string`, `has_filename() -> bool`, `error() -> MultipartError?`
- `enchanting MultipartEntry` — `name() -> string`, `filename() -> string`, `has_filename() -> bool`, `content_type() -> string`, `body() -> vector<uint8_t>`
- `enchanting MultipartBody` — `body() -> Body`, `content_type() -> string`, `boundary() -> string`, `len() -> size_t`
- `enchanting MultipartBodyResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> MultipartBody`, `error() -> MultipartError`
- `enchanting Multipart` — `boundary() -> string`, `len() -> size_t`, `error() -> MultipartError?`, `mut _param_error(texto: string, campo: string, parte: int) -> MultipartError?`, `mut add_field(nombre: string, valor: string) -> MultipartError?`, `mut add_file(nombre: string, filename: string, contenido: Body) -> MultipartError?`, `finish() -> MultipartBodyResult`

## `src/multipart_support.pengu`

Realm: `tinta`.

### Constantes y estado

- const MULTIPART_MAX_BOUNDARY_BYTES
- const MULTIPART_BUILDER_MAX_PARAM

### Funciones

- mp_text_bytes(texto: string) -> vector<uint8_t>
- mp_bytes_text(datos: vector<uint8_t>) -> string?
- mp_byte_to_uint8(datos: vector<byte>) -> vector<uint8_t>
- mp_uint8_to_byte(datos: vector<uint8_t>) -> vector<byte>
- mp_slice_bytes(datos: vector<uint8_t>, inicio: int, cantidad: int) -> vector<uint8_t>
- mp_append_bytes(destino: vector<uint8_t>, origen: vector<uint8_t>) -> vector<uint8_t>
- mp_append_text(destino: vector<uint8_t>, texto: string) -> vector<uint8_t>
- mp_match_at(datos: vector<uint8_t>, inicio: int, aguja: vector<uint8_t>) -> bool
- mp_find_bytes(datos: vector<uint8_t>, aguja: vector<uint8_t>, desde: int) -> int
- mp_is_boundary_char(caracter: char) -> bool
- mp_valid_boundary(texto: string) -> bool
- mp_parameter_safe(texto: string) -> bool
- mp_escape_quoted(texto: string) -> string?
- mp_hex_digit(valor: int) -> string
- mp_hex_bytes(datos: vector<uint8_t>) -> string
- mp_boundary_suffix(datos: vector<uint8_t>, inicio: int) -> int
- mp_find_crlf_boundary(datos: vector<uint8_t>, boundary: vector<uint8_t>, desde: int) -> int
- mp_find_first_boundary(datos: vector<uint8_t>, boundary: vector<uint8_t>) -> int
- mp_is_crlf(datos: vector<uint8_t>, inicio: int) -> bool
- multipart_content_type(boundary: string) -> string

## `src/native_ops.pengu`

Realm: `tinta`.

### Constantes y estado

- const TCP_OK
- const TCP_INVALID_HOST
- const TCP_INVALID_PORT
- const TCP_INVALID_TIMEOUT
- const TCP_INVALID_ARGUMENT
- const TCP_CONNECT_FAILED
- const TCP_REFUSED
- const TCP_DNS_FAILURE
- const TCP_TIMEOUT
- const TCP_CLOSED
- const TCP_IO_FAILURE
- const TCP_INPUT_TOO_LARGE
- const TCP_BACKEND_FAILURE

### Funciones

- _error_kind(kind: int) -> HttpErrorKind
- _error_message(kind: int) -> string
- error_for_status(kind: int) -> HttpError
- closed_error() -> HttpError
- connect_stream(servidor: string, port: int, timeout_ms: int) -> TcpConnectResult
- read_stream(handle: int64_t, max_bytes: int, timeout_ms: int) -> TcpReadResult
- byte_vector_to_uint8(datos: vector<byte>) -> vector<uint8_t>
- uint8_to_byte_vector(datos: vector<uint8_t>) -> vector<byte>
- write_raw_stream(handle: int64_t, data: vector<byte>, timeout_ms: int) -> TcpWriteResult
- write_stream(handle: int64_t, data: vector<uint8_t>, timeout_ms: int) -> TcpWriteResult
- write_text_stream(handle: int64_t, text: string, timeout_ms: int) -> TcpWriteResult
- close_stream(handle: int64_t) -> TcpCloseResult

## `src/pool.pengu`

Realm: `tinta`.

### Funciones

- pool_key(url: Url, tls: TlsOptions) -> string
- proxy_pool_key(proxy_url: Url, url: Url) -> string
- proxy_connect_pool_key(proxy_url: Url, url: Url, tls: TlsOptions) -> string
- pool_new(options: PoolOptions) -> ClientPool
- shared_pool_new(options: PoolOptions) -> shared<ClientPool>
- shared_pool_options(pool: shared<ClientPool>) -> PoolOptions
- shared_pool_idle(pool: shared<ClientPool>) -> size_t
- shared_pool_clone(pool: shared<ClientPool>) -> ClientPool
- shared_pool_store(pool: shared<ClientPool>, valor: ClientPool) -> void
- shared_pool_acquire(pool: shared<ClientPool>, key: string, tls: bool, ahora_ms: int64_t) -> PoolLease
- shared_pool_release(pool: shared<ClientPool>, key: string, tls: bool, handle: int64_t, ahora_ms: int64_t) -> HttpError?
- shared_pool_release_h2(pool: shared<ClientPool>, key: string, handle: int64_t, ahora_ms: int64_t) -> HttpError?
- shared_pool_idle_h2(pool: shared<ClientPool>) -> size_t
- shared_pool_idle_http1(pool: shared<ClientPool>) -> size_t
- shared_pool_close(pool: shared<ClientPool>) -> HttpError?

### Runes

- `rune PoolEntry` — campos: `_key: string`, `_handle: int64_t`, `_tls: bool`, `_idle_since_ms: int64_t`, `_h2: bool`; constructor `PoolEntry(key: string, handle: int64_t, tls: bool, idle_since_ms: int64_t, h2: bool = false)`
- `rune PoolLease` — campos: `_handle: int64_t`, `_tls: bool`, `_from_pool: bool`, `_error: HttpError?`, `_h2: bool`; constructor `PoolLease(handle: int64_t, tls: bool, from_pool: bool, error: HttpError?, h2: bool = false)`
- `rune ClientPool` — campos: `_options: PoolOptions`, `_entries: vector<PoolEntry>`, `_closed: bool`; constructor `ClientPool(options: PoolOptions = …, entries: vector<PoolEntry> = …, closed: bool = false)`

### Métodos (enchantings)

- `enchanting PoolEntry` — `key() -> string`, `handle() -> int64_t`, `is_tls() -> bool`, `idle_since_ms() -> int64_t`, `is_h2() -> bool`, `mut close() -> HttpError?`
- `enchanting PoolLease` — `is_ok() -> bool`, `is_err() -> bool`, `handle() -> int64_t`, `is_tls() -> bool`, `from_pool() -> bool`, `is_h2() -> bool`, `error() -> HttpError`
- `enchanting ClientPool` — `options() -> PoolOptions`, `idle_connections() -> size_t`, `idle_http1_connections() -> size_t`, `idle_h2_connections() -> size_t`, `entries() -> vector<PoolEntry>`, `is_closed() -> bool`, `mut close_handle(tls: bool, handle: int64_t) -> HttpError?`, `mut close_h2_handle(handle: int64_t) -> HttpError?`, `mut prune(ahora_ms: int64_t) -> HttpError?`, `mut acquire(key: string, tls: bool, ahora_ms: int64_t) -> PoolLease`, `mut release(key: string, tls: bool, handle: int64_t, ahora_ms: int64_t) -> HttpError?`, `mut release_h2(key: string, handle: int64_t, ahora_ms: int64_t) -> HttpError?`, `mut close() -> HttpError?`

## `src/pool_types.pengu`

Realm: `tinta`.

### Constantes y estado

- const POOL_DEFAULT_MAX_IDLE_PER_ORIGIN
- const POOL_DEFAULT_MAX_TOTAL
- const POOL_DEFAULT_IDLE_TIMEOUT_MS
- const POOL_MIN_IDLE_PER_ORIGIN
- const POOL_MAX_IDLE_PER_ORIGIN
- const POOL_MIN_TOTAL
- const POOL_MAX_TOTAL
- const POOL_MIN_IDLE_TIMEOUT_MS
- const POOL_MAX_IDLE_TIMEOUT_MS

### Funciones

- pool_options() -> PoolOptions
- default_pool_options() -> PoolOptions
- validate_pool_options(opciones: PoolOptions) -> HttpError?

### Runes

- `rune PoolOptions` — campos: `_enabled: bool`, `_max_idle_per_origin: int`, `_max_total: int`, `_idle_timeout_ms: int`; constructor `PoolOptions(enabled: bool = true, max_idle_per_origin: int = 4, max_total: int = 8, idle_timeout_ms: int = 30000)`

### Métodos (enchantings)

- `enchanting PoolOptions` — `enabled() -> bool`, `max_idle_per_origin() -> int`, `max_total() -> int`, `idle_timeout_ms() -> int`, `with_enabled(activa: bool) -> PoolOptions`, `with_max_idle_per_origin(conexiones: int) -> PoolOptions`, `with_max_total(conexiones: int) -> PoolOptions`, `with_idle_timeout(milisegundos: int) -> PoolOptions`

## `src/proxy.pengu`

Realm: `tinta`.

### Funciones

- proxy_name(proxy: Proxy) -> string
- proxy_http(url: Url) -> Proxy
- proxy_https(url: Url) -> Proxy
- proxy_no_proxy(hosts: vector<string>) -> Proxy
- proxy_url(proxy: Proxy) -> Url?
- validate_proxy(proxy: Proxy) -> HttpError?
- proxy_mode(proxy: Proxy, url: Url) -> string
- proxy_bypasses(proxy: Proxy, servidor: string) -> bool
- host_in_proxy_list(hosts: vector<string>, servidor: string) -> bool
- normalize_proxy_host(texto: string) -> string

### Omens

- `omen Proxy` — None; Http(Url); Https(Url); NoProxy(vector<string>)

## `src/redirect.pengu`

Realm: `tinta`.

### Constantes y estado

- const DEFAULT_REDIRECT_LIMIT
- const MIN_REDIRECT_LIMIT
- const MAX_REDIRECT_LIMIT

### Funciones

- follow(saltos: int) -> RedirectPolicy
- redirect_limit(politica: RedirectPolicy) -> int
- validate_redirect_policy(politica: RedirectPolicy) -> HttpError?

### Omens

- `omen RedirectPolicy` — None; Manual; Follow(int)

## `src/server.pengu`

Realm: `tinta`.

### Funciones

- server(config: ServerConfig) -> Server
- server_default() -> Server

### Runes

- `rune Server` — campos: `_config: ServerConfig`, `_handle: int64_t`, `_local_port: int`, `_connection: int64_t`, `_pending_head: bool`, `_buffered: vector<uint8_t>`, `_request_version: string`, `_request_keep_alive: bool`, `_request_count: int`, `_error: HttpError?`, `_closed: bool`, `_serving: bool`, `_served: int`, `_forced: int`, `_last_shutdown: ServerShutdownResult?`, `_request_headers: Headers`; constructor `Server(config: ServerConfig, handle: int64_t, local_port: int, connection: int64_t, pending_head: bool, buffered: vector<uint8_t>, request_version: string, request_keep_alive: bool, request_count: int, error: HttpError?, closed: bool, serving: bool = false, served: int = 0, forced: int = 0, last_shutdown: ServerShutdownResult? = …, request_headers: Headers = …)`

### Métodos (enchantings)

- `enchanting Server` — `config() -> ServerConfig`, `is_bound() -> bool`, `is_tls() -> bool`, `is_closed() -> bool`, `local_port() -> int`, `last_error() -> HttpError?`, `has_connection() -> bool`, `requests_on_connection() -> int`, `is_running() -> bool`, `served_requests() -> int`, `forced_connections() -> int`, `last_shutdown() -> ServerShutdownResult?`, `local_addr() -> string`, `active_connections() -> size_t`, `mut bind() -> HttpError?`, `mut record_request(pedido: Request, sobrante: vector<uint8_t>) -> ServerAcceptResult`, `mut accept_request(timeout_ms: int) -> ServerAcceptResult`, `mut accept_existing(timeout_ms: int) -> ServerAcceptResult`, `mut accept_new(timeout_ms: int) -> ServerAcceptResult`, `mut send_response(respuesta: Response) -> HttpError?`, `mut accept_websocket(pedido: Request, opciones: WebSocketOptions = …) -> WebSocketResult`, `mut close_connection() -> HttpError?`, `mut serve_until(accion: function<(Request) -> Response>, max_requests: int) -> HttpError?`, `mut serve(accion: function<(Request) -> Response>) -> HttpError?`, `mut serve_stream_until(accion: function<(Request, ResponseWriter) -> ResponseWriter>, max_requests: int) -> HttpError?`, `mut serve_stream(accion: function<(Request, ResponseWriter) -> ResponseWriter>) -> HttpError?`, `mut shutdown(drain_timeout_ms: int) -> ServerShutdownResult`, `mut close() -> void`

## `src/server_compression.pengu`

Realm: `tinta`.

### Funciones

- server_compression_has_body(status: int) -> bool
- server_compress_response(opciones: ServerCompressionOptions?, request_headers: Headers, respuesta: Response, head_request: bool) -> ServerCompressedResponse

### Runes

- `rune ServerCompressedResponse` — campos: `_response: Response?`, `_applied: bool`, `_coding: string`, `_error: HttpError?`; constructor `ServerCompressedResponse(response: Response?, applied: bool, coding: string, error: HttpError?)`

### Métodos (enchantings)

- `enchanting ServerCompressedResponse` — `response() -> Response`, `applied() -> bool`, `coding() -> string`, `error() -> HttpError?`

## `src/server_h2.pengu`

Realm: `tinta`.

### Constantes y estado

- const SERVER_H2_FIELD_METHOD
- const SERVER_H2_FIELD_SCHEME
- const SERVER_H2_FIELD_AUTHORITY
- const SERVER_H2_FIELD_PATH
- const SERVER_H2_FIELD_HEADERS
- const SERVER_H2_FIELD_BODY
- const SERVER_H2_FIELD_TRAILERS
- const SERVER_H2_MAX_CONCURRENT_STREAMS
- const SERVER_H2_INITIAL_WINDOW
- const SERVER_H2_POLL_MS
- const SERVER_H2_OK
- const SERVER_H2_INVALID_ARGUMENT
- const SERVER_H2_TIMEOUT
- const SERVER_H2_CLOSED
- const SERVER_H2_IO_FAILURE
- const SERVER_H2_PROTOCOL
- const SERVER_H2_GOAWAY
- const SERVER_H2_STREAM_RESET
- const SERVER_H2_REFUSED_STREAM
- const SERVER_H2_BODY_TOO_LARGE
- const SERVER_H2_HEADER_TOO_LARGE
- const SERVER_H2_INVALID_HEADER
- const SERVER_H2_BACKEND_FAILURE
- const SERVER_H2_UNSUPPORTED

### Funciones

- server_h2_error_kind(kind: int) -> HttpErrorKind
- server_h2_error_message(kind: int) -> string
- server_h2_error(kind: int) -> HttpError
- server_h2_attach(connection: int64_t, max_header_bytes: size_t, max_body_bytes: size_t, max_requests: int) -> ServerH2Session
- server_h2_empty_next(stream_id: int32_t, timed_out: bool, closed: bool, goaway: bool, error: HttpError?) -> ServerH2Next
- server_h2_next(session: int64_t, timeout_ms: int) -> ServerH2Next
- server_h2_decode_text(texto: string) -> string?
- server_h2_decode_bytes(texto: string) -> vector<uint8_t>
- server_h2_field_text(session: int64_t, stream_id: int32_t, field: int, needed: size_t) -> string?
- server_h2_field_bytes(session: int64_t, stream_id: int32_t, needed: size_t) -> vector<uint8_t>?
- server_h2_read_request(session: int64_t, stream_id: int32_t, resultado: ServerH2Next) -> ServerH2Request?
- server_h2_envelope(pedido: ServerH2Request) -> string
- server_string_to_bytes(texto: string) -> vector<byte>
- server_h2_decode_envelope(texto: string) -> ServerH2Envelope?
- server_h2_request_from_envelope(sobre: ServerH2Envelope) -> Request?
- server_h2_header_block(cabeceras: Headers) -> string
- server_h2_respond(session: int64_t, stream_id: int32_t, metodo: Method, request_headers: Headers, respuesta: Response, goaway: bool, timeout_ms: int, compression: ServerCompressionOptions? = …) -> HttpError?
- server_h2_goaway(session: int64_t, timeout_ms: int) -> HttpError?
- server_h2_begin(session: int64_t, stream_id: int32_t, status: int, cabeceras: Headers, declared: int, send_body: bool, timeout_ms: int) -> HttpError?
- server_h2_write(session: int64_t, stream_id: int32_t, datos: vector<uint8_t>, timeout_ms: int) -> HttpError?
- server_h2_end(session: int64_t, stream_id: int32_t, trailers: string, timeout_ms: int) -> HttpError?

### Runes

- `rune ServerH2Session` — campos: `_handle: int64_t`, `_error: HttpError?`, `_ok: bool`; constructor `ServerH2Session(handle: int64_t, error: HttpError?, ok: bool)`
- `rune ServerH2Next` — campos: `_stream_id: int32_t`, `_timed_out: bool`, `_closed: bool`, `_goaway: bool`, `_method_needed: size_t`, `_scheme_needed: size_t`, `_authority_needed: size_t`, `_path_needed: size_t`, `_headers_needed: size_t`, `_body_needed: size_t`, `_trailers_needed: size_t`, `_error: HttpError?`; constructor `ServerH2Next(stream_id: int32_t, timed_out: bool, closed: bool, goaway: bool, error: HttpError?, method_needed: size_t = …, scheme_needed: size_t = …, authority_needed: size_t = …, path_needed: size_t = …, headers_needed: size_t = …, body_needed: size_t = …, trailers_needed: size_t = …)`
- `rune ServerH2Request` — campos: `_stream_id: int32_t`, `_method: string`, `_scheme: string`, `_authority: string`, `_path: string`, `_headers: string`, `_body: vector<uint8_t>`, `_trailers: string`; constructor `ServerH2Request(stream_id: int32_t, method: string, scheme: string, authority: string, path: string, headers: string, body: vector<uint8_t>, trailers: string)`
- `rune ServerH2Envelope` — campos: `_stream_id: int32_t`, `_method: string`, `_scheme: string`, `_authority: string`, `_path: string`, `_headers: string`, `_body: vector<uint8_t>`, `_trailers: string`; constructor `ServerH2Envelope(stream_id: int32_t, method: string, scheme: string, authority: string, path: string, headers: string, body: vector<uint8_t>, trailers: string)`

### Métodos (enchantings)

- `enchanting ServerH2Session` — `is_ok() -> bool`, `is_err() -> bool`, `handle() -> int64_t`, `error() -> HttpError`
- `enchanting ServerH2Next` — `is_ok() -> bool`, `is_err() -> bool`, `is_timed_out() -> bool`, `is_closed() -> bool`, `saw_goaway() -> bool`, `stream_id() -> int32_t`, `method_needed() -> size_t`, `scheme_needed() -> size_t`, `authority_needed() -> size_t`, `path_needed() -> size_t`, `headers_needed() -> size_t`, `body_needed() -> size_t`, `trailers_needed() -> size_t`, `error() -> HttpError`
- `enchanting ServerH2Request` — `stream_id() -> int32_t`, `method() -> string`, `scheme() -> string`, `authority() -> string`, `path() -> string`, `headers() -> string`, `body() -> vector<uint8_t>`, `trailers() -> string`
- `enchanting ServerH2Envelope` — `stream_id() -> int32_t`, `method() -> string`, `scheme() -> string`, `authority() -> string`, `path() -> string`, `headers() -> string`, `body() -> vector<uint8_t>`, `trailers() -> string`

## `src/server_h3.pengu`

Realm: `tinta`.

### Funciones

- h3_tls(certificate_pem: string, private_key_pem: string) -> ServerTlsOptions
- h3_server(config: H3ServerConfig) -> H3Server

### Runes

- `rune H3Server` — campos: `_config: H3ServerConfig`, `_handle: int64_t`, `_local_port: int`, `_closed: bool`, `_error: HttpError?`, `_served: int`, `_last_shutdown: ServerShutdownResult?`; constructor `H3Server(config: H3ServerConfig, handle: int64_t, local_port: int, closed: bool = false, error: HttpError? = …, served: int = 0, last_shutdown: ServerShutdownResult? = …)`

### Métodos (enchantings)

- `enchanting H3Server` — `config() -> H3ServerConfig`, `is_bound() -> bool`, `is_closed() -> bool`, `local_port() -> int`, `local_addr() -> string`, `served_requests() -> int`, `last_error() -> HttpError?`, `last_shutdown() -> ServerShutdownResult?`, `mut bind() -> HttpError?`, `mut serve_until(manejador: function<(Request) -> Response>, max_requests: int = 0) -> HttpError?`, `mut serve(manejador: function<(Request) -> Response>) -> HttpError?`, `mut goaway(timeout_ms: int = …) -> HttpError?`, `mut close() -> HttpError?`

## `src/server_loop.pengu`

Realm: `tinta`.

### Constantes y estado

- const SERVER_CODE_INVALID_REQUEST
- const SERVER_CODE_UNSUPPORTED_METHOD
- const SERVER_CODE_TIMEOUT
- const SERVER_CODE_CLOSED
- const SERVER_CODE_IO_FAILURE
- const SERVER_CODE_BODY_TOO_LARGE
- const SERVER_CODE_HEADER_TOO_LARGE
- const SERVER_CODE_CHUNKED_UNSUPPORTED
- const SERVER_CODE_TLS_UNSUPPORTED
- const SERVER_CODE_INVALID_RESPONSE
- const SERVER_FLAG_H2_REQUEST
- const SERVER_FLAG_H2_RESUME
- const SERVER_EVENT_CONNECTION_ACCEPTED
- const SERVER_EVENT_CONNECTION_CLOSED

### Funciones

- hook_path_of(pedido: Request) -> string
- hook_body_bytes(cuerpo: Body) -> size_t
- server_emit_request_start(hooks: Hooks, protocolo: string, pedido: Request) -> void
- server_emit_request_end(hooks: Hooks, protocolo: string, pedido: Request, duracion: int64_t) -> void
- server_emit_response_start(hooks: Hooks, protocolo: string, pedido: Request, respuesta: Response, duracion: int64_t) -> void
- server_emit_response_end(hooks: Hooks, protocolo: string, pedido: Request, respuesta: Response, duracion: int64_t) -> void
- server_emit_error(hooks: Hooks, protocolo: string, metodo: string, camino: string, status: int, duracion: int64_t, kind: HttpErrorKind) -> void
- server_drain_hook_events(event_queue: int64_t, hooks: Hooks, mut vistos: size_t) -> void
- server_kind_code(kind: HttpErrorKind) -> int
- server_kind_from_code(code: int) -> HttpErrorKind
- server_error_from_code(code: int) -> HttpError
- server_request_envelope(head: string, cuerpo: vector<uint8_t>, sobrante: vector<uint8_t>) -> string
- server_decode_envelope(texto: string) -> ServerEnvelope?
- server_h2_worker_step(config: ServerTransport, listener: int64_t, connection: int64_t, request_queue: int64_t, timeout_ms: int) -> void
- server_emit_connection_event(event_queue: int64_t, connection: int64_t, code: int, protocolo: string) -> void
- server_worker_loop(config: ServerTransport, listener: int64_t, connection_queue: int64_t, request_queue: int64_t, event_queue: int64_t) -> void
- server_request_keep_alive(config: ServerConfig, pedido: Request, peticiones: int) -> bool
- server_write_response(handle: int64_t, config: ServerConfig, version: string, pending_head: bool, keep_alive: bool, request_headers: Headers, respuesta: Response) -> HttpError?
- server_counter_bump(mut contadores: vector<ServerConnectionCount>, handle: int64_t) -> int

### Runes

- `rune ServerEnvelope` — campos: `_head: string`, `_body: vector<uint8_t>`, `_leftover: vector<uint8_t>`; constructor `ServerEnvelope(head: string, body: vector<uint8_t>, leftover: vector<uint8_t>)`

### Métodos (enchantings)

- `enchanting ServerEnvelope` — `head() -> string`, `body() -> vector<uint8_t>`, `leftover() -> vector<uint8_t>`

## `src/server_native.pengu`

Realm: `tinta`.

### Constantes y estado

- const SERVER_OK
- const SERVER_INVALID_HOST
- const SERVER_INVALID_PORT
- const SERVER_INVALID_TIMEOUT
- const SERVER_INVALID_ARGUMENT
- const SERVER_BIND_FAILED
- const SERVER_ADDRESS_IN_USE
- const SERVER_LISTEN_FAILED
- const SERVER_ACCEPT_FAILED
- const SERVER_TIMEOUT
- const SERVER_CLOSED
- const SERVER_IO_FAILURE
- const SERVER_INPUT_TOO_LARGE
- const SERVER_BACKEND_FAILURE
- const SERVER_QUEUE_FULL
- const SERVER_QUEUE_CLOSED
- const SERVER_LIMIT
- const SERVER_STOPPED
- const SERVER_TLS_HANDSHAKE_FAILED
- const SERVER_TLS_CERTIFICATE
- const SERVER_TLS_CLIENT_AUTH
- const SERVER_INVALID_ALPN
- const SERVER_TLS_UNAVAILABLE
- const SERVER_TLS_ALPN_NONE
- const SERVER_TLS_ALPN_HTTP1
- const SERVER_TLS_ALPN_H2
- const SERVER_TLS_ALPN_OTHER
- const SERVER_MESSAGE_CONNECTION
- const SERVER_MESSAGE_REQUEST
- const SERVER_MESSAGE_ERROR
- const SERVER_MESSAGE_TIMEOUT
- const SERVER_MESSAGE_DISCONNECTED
- const SERVER_MESSAGE_EVENT

### Funciones

- server_error_kind(kind: int) -> HttpErrorKind
- server_error_message(kind: int) -> string
- server_error_for_status(kind: int) -> HttpError
- bind_server_native(servidor: string, port: int, backlog: int) -> ServerBindResult
- bind_server_tls_native(servidor: string, port: int, backlog: int, tls: ServerTlsOptions) -> ServerBindResult
- server_tls_handshake(handle: int64_t, timeout_ms: int) -> ServerTlsHandshakeResult
- accept_server_native(handle: int64_t, timeout_ms: int) -> ServerConnectionResult
- read_server_stream(handle: int64_t, max_bytes: int, timeout_ms: int) -> TcpReadResult
- server_byte_vector_to_uint8(datos: vector<byte>) -> vector<uint8_t>
- server_uint8_to_byte_vector(datos: vector<uint8_t>) -> vector<byte>
- write_server_raw_stream(handle: int64_t, data: vector<byte>, timeout_ms: int) -> TcpWriteResult
- write_server_stream(handle: int64_t, data: vector<uint8_t>, timeout_ms: int) -> TcpWriteResult
- write_server_text_stream(handle: int64_t, text: string, timeout_ms: int) -> TcpWriteResult
- close_server_stream(handle: int64_t) -> TcpCloseResult
- server_queue_new(capacity: int) -> int64_t
- server_queue_close(queue: int64_t) -> HttpError?
- server_queue_push(queue: int64_t, kind: int, handle: int64_t, code: int, banderas: int, data: vector<uint8_t>, timeout_ms: int) -> HttpError?
- server_queue_push_text(queue: int64_t, kind: int, handle: int64_t, code: int, banderas: int, texto: string, timeout_ms: int) -> HttpError?
- server_queue_push_event(queue: int64_t, handle: int64_t, code: int, protocolo: string) -> bool
- server_queue_dropped(queue: int64_t) -> size_t
- server_connection_observe(connection: int64_t, protocolo: string) -> void
- server_queue_payload(texto: string) -> vector<uint8_t>
- server_queue_message_ok(kind: int, handle: int64_t, code: int, banderas: int, texto: string) -> ServerQueueMessage
- server_queue_message_error(kind: int) -> ServerQueueMessage
- server_queue_pop(queue: int64_t, timeout_ms: int) -> ServerQueueMessage
- server_queue_worker_enter(queue: int64_t) -> HttpError?
- server_queue_worker_exit(queue: int64_t) -> HttpError?
- server_loop_state_of(resultado: tinta_native::tinta_server_loop_status) -> ServerLoopState
- server_queue_state(queue: int64_t) -> ServerLoopState
- server_accept_loop_start(listener: int64_t, queue: int64_t, event_queue: int64_t, max_connections: int) -> HttpError?
- server_accept_loop_stop(listener: int64_t) -> HttpError?
- server_loop_stop(listener: int64_t) -> HttpError?
- server_stop_requested(listener: int64_t) -> bool
- server_loop_state(listener: int64_t) -> ServerLoopState
- server_close_connections(listener: int64_t) -> ServerLoopState
- server_install_stop_signals() -> HttpError?

## `src/server_support.pengu`

Realm: `tinta`.

### Constantes y estado

- const SERVER_READ_CHUNK
- const SERVER_WRITE_CHUNK
- const SERVER_TLS_RECORD
- const SERVER_MAX_CHUNK_LINE
- const SERVER_MAX_CHUNKS

### Funciones

- server_invalid(kind: HttpErrorKind, message: string, detail: string) -> HttpError
- server_parse_error(fallo: HttpError) -> ServerParseResult
- server_bytes_at(datos: vector<uint8_t>, indice: int) -> int
- server_bytes_slice(datos: vector<uint8_t>, inicio: int, cantidad: int) -> vector<uint8_t>
- server_append_bytes(destino: vector<uint8_t>, origen: vector<uint8_t>) -> vector<uint8_t>
- server_find_header_end(datos: vector<uint8_t>) -> int
- server_find_crlf(datos: vector<uint8_t>, desde: int) -> int
- server_bytes_text(datos: vector<uint8_t>) -> string
- server_parse_hex(texto: string) -> int
- server_hex_text(valor: int) -> string
- server_transfer_tokens(cabeceras: Headers) -> vector<string>
- server_transfer_mode(cabeceras: Headers) -> string
- server_header_has_token(cabeceras: Headers, nombre: string, buscado: string) -> bool
- parse_server_request_line(head: string) -> ServerRequestLine
- parse_server_headers(head: string) -> Headers?
- parse_server_head(head: string, max_header: size_t) -> ServerHeadResult
- server_content_length(cabeceras: Headers) -> int
- server_header_host(cabeceras: Headers) -> string
- server_chunk_error(fallo: HttpError) -> ServerChunkResult
- read_server_chunked_body(handle: int64_t, max_header_bytes: size_t, max_body_bytes: size_t, inicial: vector<uint8_t>, timeout_ms: int) -> ServerChunkResult
- read_server_request(handle: int64_t, max_header_bytes: size_t, max_body_bytes: size_t, inicial: vector<uint8_t>, timeout_ms: int) -> ServerParseResult
- server_request_from_parts(head: string, cuerpo: vector<uint8_t>, max_header: size_t) -> Request?
- write_server_all(handle: int64_t, datos: vector<uint8_t>, timeout_ms: int) -> TcpWriteResult
- write_server_text(handle: int64_t, texto: string, timeout_ms: int) -> TcpWriteResult
- server_writer_reason(status: int) -> string
- server_response_has_body(status: int) -> bool
- server_chunked_body(cuerpo: Body) -> vector<uint8_t>
- server_response_head(respuesta: Response, version: string, keep_alive: bool, chunked: bool) -> string

### Runes

- `rune ServerHeadResult` — campos: `_method: Method?`, `_target: string`, `_version: string`, `_headers: Headers`, `_error: HttpError?`; constructor `ServerHeadResult(method: Method?, target: string, version: string, headers: Headers, error: HttpError?)`

### Métodos (enchantings)

- `enchanting ServerHeadResult` — `line() -> ServerRequestLine`, `headers() -> Headers`

## `src/server_types.pengu`

Realm: `tinta`.

### Constantes y estado

- const SERVER_DEFAULT_HOST
- const SERVER_DEFAULT_PORT
- const SERVER_DEFAULT_BACKLOG
- const SERVER_DEFAULT_TIMEOUT_MS
- const SERVER_DEFAULT_MAX_HEADER
- const SERVER_DEFAULT_MAX_BODY
- const SERVER_DEFAULT_IDLE_TIMEOUT_MS
- const SERVER_DEFAULT_MAX_REQUESTS
- const SERVER_DEFAULT_WORKERS
- const SERVER_DEFAULT_MAX_CONNECTIONS
- const SERVER_DEFAULT_DRAIN_TIMEOUT_MS
- const SERVER_DEFAULT_TLS_HANDSHAKE_TIMEOUT_MS
- const SERVER_TLS_DEFAULT_ALPN
- const SERVER_ALPN_HTTP1
- const SERVER_ALPN_H2

### Funciones

- server_tls(certificate_pem: string, private_key_pem: string) -> ServerTlsOptions
- server_tls_mutual(certificate_pem: string, private_key_pem: string, client_ca_pem: string) -> ServerTlsOptions
- validate_server_tls_options(opciones: ServerTlsOptions) -> HttpError?
- server_alpn_tokens(opciones: ServerTlsOptions) -> vector<string>
- server_tls_offers_http1(opciones: ServerTlsOptions) -> bool
- server_config() -> ServerConfig
- validate_server_config(config: ServerConfig) -> HttpError?
- server_transport_of(config: ServerConfig) -> ServerTransport
- server_status_for_error(kind: HttpErrorKind) -> int
- server_error_response(fallo: HttpError) -> Response

### Runes

- `rune ServerTlsOptions` — campos: `_certificate_pem: string`, `_private_key_pem: string`, `_client_ca_pem: string`, `_alpn: string`, `_min_version: TlsVersion`, `_max_version: TlsVersion`, `_handshake_timeout_ms: int`; constructor `ServerTlsOptions(certificate_pem: string, private_key_pem: string, client_ca_pem: string = "", alpn: string = "http/1.1", min_version: TlsVersion = …, max_version: TlsVersion = …, handshake_timeout_ms: int = 10000)`
- `rune ServerConfig` — campos: `_host: string`, `_port: int`, `_backlog: int`, `_timeout_ms: int`, `_max_header: size_t`, `_max_body: size_t`, `_keep_alive: bool`, `_idle_timeout_ms: int`, `_max_requests: int`, `_workers: int`, `_max_connections: int`, `_drain_timeout_ms: int`, `_tls: ServerTlsOptions?`, `_http2_prior_knowledge: bool`, `_compression: ServerCompressionOptions?`, `_hooks: Hooks`; constructor `ServerConfig(servidor: string = "127.0.0.1", port: int = 8080, backlog: int = 128, timeout_ms: int = 30000, max_header: size_t = …, max_body: size_t = …, keep_alive: bool = true, idle_timeout_ms: int = 60000, max_requests: int = 100, workers: int = 4, max_connections: int = 1024, drain_timeout_ms: int = 10000, tls: ServerTlsOptions? = …, http2_prior_knowledge: bool = false, compression: ServerCompressionOptions? = …, hooks: Hooks = …)`
- `rune ServerTransport` — campos: `_timeout_ms: int`, `_idle_timeout_ms: int`, `_max_header: size_t`, `_max_body: size_t`, `_max_requests: int`, `_tls: ServerTlsOptions?`, `_http2_prior_knowledge: bool`; constructor `ServerTransport(timeout_ms: int, idle_timeout_ms: int, max_header: size_t, max_body: size_t, max_requests: int, tls: ServerTlsOptions?, http2_prior_knowledge: bool)`
- `rune ServerBindResult` — campos: `_handle: int64_t`, `_port: int`, `_error: HttpError?`, `_ok: bool`; constructor `ServerBindResult(handle: int64_t, port: int, error: HttpError?, ok: bool)`
- `rune ServerConnectionResult` — campos: `_handle: int64_t`, `_error: HttpError?`, `_timed_out: bool`, `_ok: bool`; constructor `ServerConnectionResult(handle: int64_t, error: HttpError?, timed_out: bool, ok: bool)`
- `rune ServerTlsHandshakeResult` — campos: `_error: HttpError?`, `_protocol: int`, `_ok: bool`; constructor `ServerTlsHandshakeResult(error: HttpError?, protocol: int, ok: bool)`
- `rune ServerAcceptResult` — campos: `_request: Request?`, `_error: HttpError?`, `_timed_out: bool`, `_disconnected: bool`; constructor `ServerAcceptResult(request: Request?, error: HttpError?, timed_out: bool, disconnected: bool = false)`
- `rune ServerRequestLine` — campos: `_method: Method?`, `_target: string`, `_version: string`, `_error: HttpError?`; constructor `ServerRequestLine(method: Method?, target: string, version: string, error: HttpError?)`
- `rune ServerParseResult` — campos: `_request: Request?`, `_error: HttpError?`, `_leftover: vector<uint8_t>`, `_head: string`, `_body_bytes: vector<uint8_t>`; constructor `ServerParseResult(request: Request?, error: HttpError?, leftover: vector<uint8_t> = …, head: string = "", body_bytes: vector<uint8_t> = …)`
- `rune ServerChunkResult` — campos: `_body: vector<uint8_t>`, `_leftover: vector<uint8_t>`, `_error: HttpError?`, `_ok: bool`; constructor `ServerChunkResult(body: vector<uint8_t>, leftover: vector<uint8_t>, error: HttpError?, ok: bool)`
- `rune ServerQueueMessage` — campos: `_kind: int`, `_handle: int64_t`, `_code: int`, `_flags: int`, `_payload: vector<uint8_t>`, `_timed_out: bool`, `_closed: bool`, `_error: HttpError?`; constructor `ServerQueueMessage(kind: int, handle: int64_t, code: int, banderas: int, payload: vector<uint8_t>, timed_out: bool, closed: bool, error: HttpError?)`
- `rune ServerLoopState` — campos: `_stopped: bool`, `_active_connections: size_t`, `_active_workers: size_t`, `_error: HttpError?`; constructor `ServerLoopState(stopped: bool, active_connections: size_t, active_workers: size_t, error: HttpError?)`
- `rune ServerConnectionCount` — campos: `_handle: int64_t`, `_count: int`; constructor `ServerConnectionCount(handle: int64_t, count: int)`
- `rune ServerShutdownResult` — campos: `_served: int`, `_forced: int`, `_ok: bool`, `_error: HttpError?`; constructor `ServerShutdownResult(served: int, forced: int, ok: bool, error: HttpError?)`

### Omens

- `omen TlsVersion` — Tls12; Tls13

### Métodos (enchantings)

- `enchanting TlsVersion` — `name() -> string`, `code() -> int`
- `enchanting ServerTlsOptions` — `certificate_pem() -> string`, `private_key_pem() -> string`, `client_ca_pem() -> string`, `alpn() -> string`, `min_version() -> TlsVersion`, `max_version() -> TlsVersion`, `handshake_timeout_ms() -> int`, `with_client_ca(pem: string) -> ServerTlsOptions`, `with_alpn(protocolos: string) -> ServerTlsOptions`, `with_min_version(version: TlsVersion) -> ServerTlsOptions`, `with_max_version(version: TlsVersion) -> ServerTlsOptions`, `with_handshake_timeout(timeout_ms: int) -> ServerTlsOptions`
- `enchanting ServerConfig` — `host_name() -> string`, `port() -> int`, `backlog() -> int`, `timeout_ms() -> int`, `max_header_bytes() -> size_t`, `max_body_bytes() -> size_t`, `keep_alive() -> bool`, `idle_timeout_ms() -> int`, `max_requests() -> int`, `workers() -> int`, `max_connections() -> int`, `drain_timeout_ms() -> int`, `tls() -> ServerTlsOptions?`, `http2_prior_knowledge() -> bool`, `compression() -> ServerCompressionOptions?`, `hooks() -> Hooks`, `with_host(servidor: string) -> ServerConfig`, `with_port(port: int) -> ServerConfig`, `with_backlog(backlog: int) -> ServerConfig`, `with_timeout(timeout_ms: int) -> ServerConfig`, `with_max_header(bytes: size_t) -> ServerConfig`, `with_max_body(bytes: size_t) -> ServerConfig`, `with_keep_alive(activo: bool) -> ServerConfig`, `with_idle_timeout(timeout_ms: int) -> ServerConfig`, `with_max_requests(peticiones: int) -> ServerConfig`, `with_workers(workers: int) -> ServerConfig`, `with_max_connections(max_connections: int) -> ServerConfig`, `with_drain_timeout(timeout_ms: int) -> ServerConfig`, `with_tls(opciones: ServerTlsOptions?) -> ServerConfig`, `with_http2_prior_knowledge(activo: bool = true) -> ServerConfig`, `with_compression(opciones: ServerCompressionOptions?) -> ServerConfig`, `with_hooks(hooks: Hooks) -> ServerConfig`
- `enchanting ServerTransport` — `timeout_ms() -> int`, `idle_timeout_ms() -> int`, `max_header_bytes() -> size_t`, `max_body_bytes() -> size_t`, `max_requests() -> int`, `tls() -> ServerTlsOptions?`, `http2_prior_knowledge() -> bool`
- `enchanting ServerBindResult` — `is_ok() -> bool`, `is_err() -> bool`, `handle() -> int64_t`, `local_port() -> int`, `error() -> HttpError`
- `enchanting ServerConnectionResult` — `is_ok() -> bool`, `is_err() -> bool`, `is_timed_out() -> bool`, `handle() -> int64_t`, `error() -> HttpError`
- `enchanting ServerTlsHandshakeResult` — `is_ok() -> bool`, `is_err() -> bool`, `protocol() -> int`, `protocol_name() -> string`, `error() -> HttpError`
- `enchanting ServerAcceptResult` — `is_ok() -> bool`, `is_err() -> bool`, `is_timed_out() -> bool`, `is_disconnected() -> bool`, `value() -> Request`, `request() -> Request?`, `error() -> HttpError`
- `enchanting ServerRequestLine` — `is_ok() -> bool`, `is_err() -> bool`, `method() -> Method`, `target() -> string`, `version() -> string`, `error() -> HttpError`
- `enchanting ServerParseResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Request`, `request() -> Request?`, `leftover() -> vector<uint8_t>`, `head() -> string`, `body_bytes() -> vector<uint8_t>`, `error() -> HttpError`
- `enchanting ServerChunkResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<uint8_t>`, `leftover() -> vector<uint8_t>`, `error() -> HttpError`
- `enchanting ServerQueueMessage` — `kind() -> int`, `handle() -> int64_t`, `code() -> int`, `flags_bits() -> int`, `payload() -> vector<uint8_t>`, `is_timed_out() -> bool`, `is_closed() -> bool`, `is_err() -> bool`, `error() -> HttpError`
- `enchanting ServerLoopState` — `is_stopped() -> bool`, `active_connections() -> size_t`, `active_workers() -> size_t`, `is_err() -> bool`, `error() -> HttpError`
- `enchanting ServerConnectionCount` — `handle() -> int64_t`, `count() -> int`, `with_count(peticiones: int) -> ServerConnectionCount`
- `enchanting ServerShutdownResult` — `served() -> int`, `forced() -> int`, `is_ok() -> bool`, `is_err() -> bool`, `error() -> HttpError`

## `src/server_writer.pengu`

Realm: `tinta`.

### Funciones

- response_writer(handle: int64_t, config: ServerConfig, version: string, head_request: bool, keep_alive: bool) -> ResponseWriter
- response_writer_h2(handle: int64_t, stream_id: int32_t, config: ServerConfig, head_request: bool, keep_alive: bool) -> ResponseWriter

### Runes

- `rune ResponseWriter` — campos: `_handle: int64_t`, `_config: ServerConfig`, `_version: string`, `_head_request: bool`, `_keep_alive: bool`, `_status: int`, `_headers: Headers`, `_declared: int`, `_mode: int`, `_started: bool`, `_finished: bool`, `_aborted: bool`, `_failed: bool`, `_written: int`, `_error: HttpError?`, `_h2: bool`, `_stream_id: int32_t`; constructor `ResponseWriter(handle: int64_t, config: ServerConfig, version: string, head_request: bool, keep_alive: bool, h2: bool = false, stream_id: int32_t = 0)`

### Métodos (enchantings)

- `enchanting ResponseWriter` — `status() -> int`, `headers() -> Headers`, `bytes_written() -> int`, `declared_length() -> int`, `is_started() -> bool`, `is_finished() -> bool`, `is_aborted() -> bool`, `is_failed() -> bool`, `keep_alive() -> bool`, `last_error() -> HttpError?`, `mut set_status(codigo: int) -> HttpError?`, `mut set_header(nombre: string, valor: string) -> HttpError?`, `mut add_header(nombre: string, valor: string) -> HttpError?`, `mut remove_header(nombre: string) -> HttpError?`, `mut set_headers(cabeceras: Headers) -> HttpError?`, `mut declare_length(bytes: int) -> HttpError?`, `mut start() -> HttpError?`, `mut write(datos: vector<uint8_t>) -> HttpError?`, `mut write_text(texto: string) -> HttpError?`, `mut start_sse() -> HttpError?`, `mut write_sse_event(evento: SseEvent) -> HttpError?`, `mut write_sse_comment(texto: string) -> HttpError?`, `mut flush() -> HttpError?`, `mut finish() -> HttpError?`, `mut abort() -> void`, `mut _fail(fallo: HttpError) -> HttpError?`, `mut _commit() -> HttpError?`, `mut _commit_h2() -> HttpError?`

## `src/sse.pengu`

Realm: `tinta`.

### Constantes y estado

- const SSE_DEFAULT_TIMEOUT_MS
- const SSE_DEFAULT_MAX_LINE
- const SSE_DEFAULT_MAX_EVENT
- const SSE_DEFAULT_MAX_FIELD
- const SSE_DEFAULT_MAX_BUFFER
- const SSE_DEFAULT_MAX_TOTAL
- const SSE_DEFAULT_RETRY_MS
- const SSE_DEFAULT_RETRY_CAP_MS
- const SSE_MAX_RECONNECTS

### Funciones

- sse_options() -> SseOptions
- validate_sse_options(opciones: SseOptions) -> HttpError?
- sse_event(data: string) -> SseEvent
- sse_named_event(event: string, data: string) -> SseEvent
- sse_format_event(evento: SseEvent) -> string?
- sse_format_events(eventos: vector<SseEvent>) -> string?
- sse_format_comment(texto: string) -> string?
- sse_response_headers(extra: Headers = …) -> Headers

### Runes

- `rune SseOptions` — campos: `_timeout_ms: int`, `_max_line: size_t`, `_max_event: size_t`, `_max_field: size_t`, `_max_buffer: size_t`, `_max_total: size_t`, `_retry_ms: int`, `_retry_cap_ms: int`, `_max_reconnects: int`, `_reconnect: bool`, `_ca_file: string`, `_last_event_id: string`, `_proxy: Proxy`, `_http2: Http2Options`; constructor `SseOptions(timeout_ms: int = 30000, max_line: size_t = …, max_event: size_t = …, max_field: size_t = …, max_buffer: size_t = …, max_total: size_t = …, retry_ms: int = 3000, retry_cap_ms: int = 30000, max_reconnects: int = 3, reconnect: bool = false, ca_file: string = "", last_event_id: string = "", proxy: Proxy = …, http2: Http2Options = …)`
- `rune SseEvent` — campos: `_data: string`, `_event: string`, `_id: string`, `_has_id: bool`, `_retry: int?`, `_last_event_id: string`; constructor `SseEvent(data: string, event: string, id: string, has_id: bool, retry: int?, last_event_id: string)`
- `rune SseParser` — campos: `_max_line: size_t`, `_max_event: size_t`, `_max_field: size_t`, `_max_buffer: size_t`, `_buffer: vector<uint8_t>`, `_data: string`, `_event: string`, `_id: string`, `_has_id: bool`, `_retry: int?`, `_retry_ms: int`, `_last_event_id: string`, `_data_bytes: int`, `_events: vector<SseEvent>`, `_skip_lf: bool`, `_at_start: bool`, `_error: HttpError?`, `_eof: bool`; constructor `SseParser(max_line: size_t = …, max_event: size_t = …, max_field: size_t = …, max_buffer: size_t = …, initial_retry_ms: int = 3000, initial_last_event_id: string = "")`

### Métodos (enchantings)

- `enchanting SseOptions` — `timeout_ms() -> int`, `max_line_bytes() -> size_t`, `max_event_bytes() -> size_t`, `max_field_bytes() -> size_t`, `max_buffered_bytes() -> size_t`, `max_total_bytes() -> size_t`, `retry_ms() -> int`, `retry_cap_ms() -> int`, `max_reconnects() -> int`, `reconnect() -> bool`, `ca_file() -> string`, `last_event_id() -> string`, `proxy() -> Proxy`, `http2() -> Http2Options`, `with_timeout(ms: int) -> SseOptions`, `with_max_line(bytes: size_t) -> SseOptions`, `with_max_event(bytes: size_t) -> SseOptions`, `with_max_field(bytes: size_t) -> SseOptions`, `with_max_buffer(bytes: size_t) -> SseOptions`, `with_max_total(bytes: size_t) -> SseOptions`, `with_retry(ms: int) -> SseOptions`, `with_retry_cap(ms: int) -> SseOptions`, `with_max_reconnects(n: int) -> SseOptions`, `with_reconnect(activo: bool) -> SseOptions`, `with_ca_file(ruta: string) -> SseOptions`, `with_last_event_id(valor: string) -> SseOptions`, `with_proxy(configuracion: Proxy) -> SseOptions`, `with_http2(opciones: Http2Options) -> SseOptions`
- `enchanting SseEvent` — `data() -> string`, `event() -> string`, `id() -> string`, `has_id() -> bool`, `retry() -> int?`, `last_event_id() -> string`
- `enchanting SseParser` — `error() -> HttpError?`, `is_eof() -> bool`, `last_event_id() -> string`, `retry_ms() -> int`, `has_event() -> bool`, `buffered_bytes() -> size_t`, `mut next_event() -> SseEvent?`, `mut feed(datos: vector<uint8_t>) -> HttpError?`, `mut feed_text(texto: string) -> HttpError?`, `mut finish() -> HttpError?`, `mut _fail(fallo: HttpError) -> HttpError?`, `mut _strip_bom() -> void`, `mut _process_line(linea: vector<uint8_t>) -> HttpError?`, `mut _dispatch() -> void`, `mut _reset_block() -> void`

## `src/sse_client.pengu`

Realm: `tinta`.

### Funciones

- event_stream_connect(url_texto: string, opciones: SseOptions = …) -> EventStreamResult
- sse_connect(url_texto: string, opciones: SseOptions = …) -> EventStreamResult

### Runes

- `rune SseEventResult` — campos: `_event: SseEvent?`, `_error: HttpError?`, `_eof: bool`; constructor `SseEventResult(event: SseEvent?, error: HttpError?, eof: bool)`
- `rune EventStream` — campos: `_url: Url`, `_options: SseOptions`, `_stream: ResponseStream?`, `_parser: SseParser`, `_status: int`, `_headers: Headers`, `_closed: bool`, `_eof: bool`, `_error: HttpError?`, `_reconnects: int`, `_last_event_id: string`, `_retry_ms: int`; constructor `EventStream(url: Url, options: SseOptions, stream: ResponseStream?, parser: SseParser, status: int, headers: Headers, closed: bool, eof: bool, error: HttpError?, reconnects: int, last_event_id: string, retry_ms: int)`
- `rune EventStreamResult` — campos: `_stream: EventStream?`, `_error: HttpError?`; constructor `EventStreamResult(stream: EventStream?, error: HttpError?)`

### Métodos (enchantings)

- `enchanting SseEventResult` — `is_ok() -> bool`, `is_event() -> bool`, `is_err() -> bool`, `is_eof() -> bool`, `value() -> SseEvent`, `event() -> SseEvent?`, `error() -> HttpError`
- `enchanting EventStream` — `status() -> int`, `headers() -> Headers`, `url() -> Url`, `is_closed() -> bool`, `is_eof() -> bool`, `last_error() -> HttpError?`, `last_event_id() -> string`, `retry_ms() -> int`, `reconnects() -> int`, `mut next_event() -> SseEventResult`, `mut receive() -> SseEventResult`, `mut close() -> void`, `mut _shutdown() -> void`, `mut _fail(fallo: HttpError) -> void`, `mut _reconnect() -> HttpError?`, `mut _open() -> HttpError?`
- `enchanting EventStreamResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> EventStream`, `error() -> HttpError`

## `src/sse_client_support.pengu`

Realm: `tinta`.

### Funciones

- sse_client(url: Url, options: SseOptions, last_event_id: string) -> Client
- validate_sse_response(stream: ResponseStream) -> HttpError?
- is_event_stream_type(valor: string) -> bool

## `src/sse_support.pengu`

Realm: `tinta`.

### Constantes y estado

- const SSE_READ_CHUNK
- const SSE_MAX_HEADER

### Funciones

- sse_text_bytes(texto: string) -> vector<uint8_t>
- sse_bytes_text(datos: vector<uint8_t>) -> string?
- sse_byte_to_uint8(datos: vector<byte>) -> vector<uint8_t>
- sse_uint8_to_byte(datos: vector<uint8_t>) -> vector<byte>
- sse_slice_bytes(datos: vector<uint8_t>, inicio: int, cantidad: int) -> vector<uint8_t>
- sse_append_bytes(destino: vector<uint8_t>, origen: vector<uint8_t>) -> vector<uint8_t>
- sse_contains_nul(texto: string) -> bool
- sse_all_digits(texto: string) -> bool
- sse_field_safe(texto: string) -> bool
- sse_data_safe(texto: string) -> bool

## `src/stream.pengu`

Realm: `tinta`.

### Runes

- `rune HttpStream` — campos: `_tls: bool`, `_handle: int64_t`, `_closed: bool`; constructor `HttpStream(tls: bool = false, handle: int64_t = 0, closed: bool = true)`

### Métodos (enchantings)

- `enchanting HttpStream` — `is_open() -> bool`, `is_tls() -> bool`, `mut detach() -> void`, `read(max_bytes: int, timeout_ms: int) -> TcpReadResult`, `write(data: vector<uint8_t>, timeout_ms: int) -> TcpWriteResult`, `write_text(text: string, timeout_ms: int) -> TcpWriteResult`, `mut close() -> TcpCloseResult`

## `src/tinta.pengu`

Realm: `tinta`.

Sin símbolos públicos.

## `src/tls_native.pengu`

Realm: `tinta`.

### Constantes y estado

- const TLS_OK
- const TLS_INVALID_HOST
- const TLS_INVALID_PORT
- const TLS_INVALID_TIMEOUT
- const TLS_INVALID_ARGUMENT
- const TLS_CONNECT_FAILED
- const TLS_REFUSED
- const TLS_DNS_FAILURE
- const TLS_TIMEOUT
- const TLS_CLOSED
- const TLS_IO_FAILURE
- const TLS_INPUT_TOO_LARGE
- const TLS_BACKEND_FAILURE
- const TLS_HANDSHAKE_FAILED
- const TLS_CERTIFICATE_VERIFICATION
- const TLS_HOSTNAME_MISMATCH
- const TLS_INVALID_CA_FILE
- const TLS_INVALID_ALPN
- const TLS_ALPN_MISMATCH
- const TLS_ALPN_NONE
- const TLS_ALPN_HTTP1
- const TLS_ALPN_H2
- const TLS_ALPN_OTHER

### Funciones

- tls_error_kind(kind: int) -> HttpErrorKind
- tls_error_message(kind: int) -> string
- tls_error(kind: int) -> HttpError
- tls_closed_error() -> HttpError
- connect_tls_stream(servidor: string, port: int, ca_file: string, alpn: string, timeout_ms: int) -> TcpConnectResult
- connect_tls_negotiated(servidor: string, port: int, ca_file: string, alpn: string, accept: string, allow_no_alpn: bool, timeout_ms: int) -> TlsNegotiatedResult
- connect_tls_adopted(handle: int64_t, servidor: string, ca_file: string, alpn: string, timeout_ms: int) -> TcpConnectResult
- read_tls_stream(handle: int64_t, max_bytes: int, timeout_ms: int) -> TcpReadResult
- write_tls_raw_stream(handle: int64_t, data: vector<byte>, timeout_ms: int) -> TcpWriteResult
- write_tls_stream(handle: int64_t, data: vector<uint8_t>, timeout_ms: int) -> TcpWriteResult
- write_tls_text_stream(handle: int64_t, text: string, timeout_ms: int) -> TcpWriteResult
- close_tls_stream(handle: int64_t) -> TcpCloseResult

### Runes

- `rune TlsNegotiatedResult` — campos: `_handle: int64_t`, `_protocol: int`, `_error: HttpError?`, `_ok: bool`; constructor `TlsNegotiatedResult(handle: int64_t, protocol: int, error: HttpError?, ok: bool)`

### Métodos (enchantings)

- `enchanting TlsNegotiatedResult` — `is_ok() -> bool`, `is_err() -> bool`, `handle() -> int64_t`, `protocol() -> int`, `error() -> HttpError`

## `src/tls_types.pengu`

Realm: `tinta`.

### Funciones

- tls_system_roots() -> TlsOptions
- tls_options(ca_file: string = "", alpn: string = "http/1.1") -> TlsOptions

### Runes

- `rune TlsOptions` — campos: `_ca_file: string`, `_alpn: string`; constructor `TlsOptions(ca_file: string = "", alpn: string = "http/1.1")`

### Métodos (enchantings)

- `enchanting TlsOptions` — `ca_file() -> string`, `alpn() -> string`, `with_ca_file(ruta: string) -> TlsOptions`, `with_alpn(protocolos: string) -> TlsOptions`

## `src/transport.pengu`

Realm: `tinta`.

### Runes

- `rune TcpStream` — campos: `_handle: int64_t`, `_closed: bool`; constructor `TcpStream(handle: int64_t, closed: bool)`

### Métodos (enchantings)

- `enchanting TcpStream` — `is_open() -> bool`, `read(max_bytes: int, timeout_ms: int) -> TcpReadResult`, `write(data: vector<uint8_t>, timeout_ms: int) -> TcpWriteResult`, `write_text(text: string, timeout_ms: int) -> TcpWriteResult`, `mut close() -> TcpCloseResult`

## `src/types.pengu`

Realm: `tinta`.

Sin símbolos públicos.

## `src/url.pengu`

Realm: `tinta`.

### Funciones

- ok_url(url: Url) -> UrlResult
- err_url(fallo: HttpError) -> UrlResult
- parse_url(texto: string) -> UrlResult
- url_parse(texto: string) -> UrlResult
- url_join(base: Url, referencia: string) -> UrlResult
- url_encode(texto: string) -> string
- url_decode(texto: string) -> string?

### Runes

- `rune Url` — campos: `_scheme: string`, `_host: string`, `_port: int`, `_explicit_port: bool`, `_path: string`, `_query: string`, `_fragment: string`; constructor `Url(scheme: string = "", servidor: string = "", port: int = 0, explicit_port: bool = false, path: string = "", query: string = "", fragment: string = "")`
- `rune UrlResult` — campos: `_url: Url?`, `_error: HttpError?`; constructor `UrlResult(url: Url?, error: HttpError?)`

### Métodos (enchantings)

- `enchanting Url` — `scheme() -> string`, `host_name() -> string`, `port() -> int`, `explicit_port() -> int?`, `path() -> string`, `query() -> string`, `fragment() -> string`, `to_string() -> string`
- `enchanting UrlResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Url`, `error() -> HttpError`

## `src/url_support.pengu`

Realm: `tinta`.

### Funciones

- byte_value(caracter: char) -> int
- default_port(scheme: string) -> int
- reserved_byte(codigo: int) -> bool
- hex_digit(valor: int) -> char
- hex_value_code(codigo: int) -> int
- valid_percent(texto: string) -> bool
- valid_component(texto: string) -> bool
- percent_encode(texto: string) -> string
- percent_decode(texto: string) -> string?
- valid_host(servidor: string) -> bool
- parse_port(texto: string) -> int?
- normalize_path(camino: string) -> string
- join_path(base: string, referencia: string) -> string

## `src/websocket.pengu`

Realm: `tinta`.

### Funciones

- websocket_connect(url_texto: string, opciones: WebSocketOptions = …) -> WebSocketResult
- websocket_server_accept(conexion: int64_t, pedido: Request, inicial: vector<uint8_t>, opciones: WebSocketOptions = …) -> WebSocketResult

### Runes

- `rune WebSocket` — campos: `_transport: int`, `_handle: int64_t`, `_parser: int64_t`, `_closed: bool`, `_close_sent: bool`, `_close_code: int`, `_close_reason: string`, `_timeout_ms: int`, `_max_frame: size_t`; constructor `WebSocket(transport: int, handle: int64_t, parser: int64_t, closed: bool, close_sent: bool, close_code: int, close_reason: string, timeout_ms: int, max_frame: size_t)`
- `rune WebSocketResult` — campos: `_socket: WebSocket?`, `_error: HttpError?`; constructor `WebSocketResult(socket: WebSocket?, error: HttpError?)`

### Métodos (enchantings)

- `enchanting WebSocket` — `is_open() -> bool`, `is_closed() -> bool`, `close_code() -> int`, `close_reason() -> string`, `send_text(texto: string) -> HttpError?`, `send_binary(datos: vector<uint8_t>) -> HttpError?`, `ping(payload: vector<uint8_t> = …) -> HttpError?`, `mut receive(timeout_ms: int = …) -> WebSocketReceiveResult`, `mut close(codigo: int = 1000, razon: string = "") -> HttpError?`, `send_data(opcode: int, datos: vector<uint8_t>) -> HttpError?`, `send_frame(opcode: int, fin: bool, payload: vector<uint8_t>) -> HttpError?`, `mut abort_with_close(codigo: int, razon: string) -> void`, `mut close_transport() -> void`
- `enchanting WebSocketResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> WebSocket`, `error() -> HttpError`

## `src/websocket_support.pengu`

Realm: `tinta`.

### Constantes y estado

- const WS_TRANSPORT_TCP
- const WS_TRANSPORT_TLS
- const WS_TRANSPORT_SERVER
- const WS_READ_CHUNK
- const WS_MAX_CONTROL_FRAMES
- const WS_CLOSE_REASON_LIMIT

### Funciones

- parse_websocket_url(texto: string) -> WebSocketUrlResult
- ws_connect_host(url: Url) -> string
- ws_authority(url: Url, secure: bool) -> string
- ws_target(url: Url) -> string
- ws_header_has_token(cabeceras: Headers, nombre: string, buscado: string) -> bool
- ws_find_header_end(datos: vector<uint8_t>) -> int
- ws_bytes_slice(datos: vector<uint8_t>, inicio: int, cantidad: int) -> vector<uint8_t>
- ws_append_bytes(destino: vector<uint8_t>, origen: vector<uint8_t>) -> vector<uint8_t>
- ws_bytes_text(datos: vector<uint8_t>) -> string
- ws_stream_read(transport: int, handle: int64_t, max_bytes: int, timeout_ms: int) -> TcpReadResult
- ws_stream_write(transport: int, handle: int64_t, data: vector<uint8_t>, timeout_ms: int) -> TcpWriteResult
- ws_stream_close(transport: int, handle: int64_t) -> TcpCloseResult
- ws_write_all(transport: int, handle: int64_t, data: vector<uint8_t>, timeout_ms: int) -> HttpError?
- ws_read_response_head(transport: int, handle: int64_t, max_header: size_t, timeout_ms: int) -> TcpReadResult
- ws_validate_handshake(datos: vector<uint8_t>, clave: string, max_header: size_t) -> TcpReadResult

### Runes

- `rune WebSocketUrl` — campos: `_url: Url`, `_secure: bool`; constructor `WebSocketUrl(url: Url, secure: bool)`
- `rune WebSocketUrlResult` — campos: `_value: WebSocketUrl?`, `_error: HttpError?`; constructor `WebSocketUrlResult(value: WebSocketUrl?, error: HttpError?)`

### Métodos (enchantings)

- `enchanting WebSocketUrl` — `url() -> Url`, `secure() -> bool`
- `enchanting WebSocketUrlResult` — `is_ok() -> bool`, `value() -> WebSocketUrl`, `is_err() -> bool`, `error() -> HttpError`

## `src/ws_native.pengu`

Realm: `tinta`.

### Constantes y estado

- const WS_OK
- const WS_INVALID_ARGUMENT
- const WS_INVALID_TIMEOUT
- const WS_CLOSED
- const WS_IO_FAILURE
- const WS_BACKEND_FAILURE
- const WS_PROTOCOL
- const WS_LIMIT
- const WS_TRUNCATED
- const WS_INVALID_UTF8
- const WS_UNSUPPORTED
- const WS_NEED_MORE
- const WS_OPCODE_CONTINUATION
- const WS_OPCODE_TEXT
- const WS_OPCODE_BINARY
- const WS_OPCODE_CLOSE
- const WS_OPCODE_PING
- const WS_OPCODE_PONG
- const WS_EVENT_NEED_MORE
- const WS_EVENT_FRAME
- const WS_EVENT_ERROR

### Funciones

- ws_error_kind(kind: int) -> HttpErrorKind
- ws_error_message(kind: int) -> string
- ws_error(kind: int) -> HttpError
- ws_parser_new(is_client: bool, max_frame: size_t, max_message: size_t) -> int64_t
- ws_parser_free(parser: int64_t) -> HttpError?
- ws_feed(parser: int64_t, data: vector<uint8_t>) -> HttpError?
- ws_wanted(parser: int64_t) -> size_t
- ws_next(parser: int64_t) -> WsNext
- ws_next_frame(resultado: tinta_native::tinta_ws_result, hexadecimal: string, razon: string) -> WsNext
- ws_encode(parser: int64_t, opcode: int, fin: bool, payload: vector<uint8_t>) -> WsEncoded
- ws_is_closed(parser: int64_t) -> bool
- ws_random_key() -> string?
- ws_accept_key(key: string) -> string?

### Runes

- `rune WsNext` — campos: `_event: int`, `_opcode: int`, `_data: vector<uint8_t>`, `_close_code: int`, `_close_reason: string`, `_error: HttpError?`; constructor `WsNext(event: int, opcode: int, data: vector<uint8_t>, close_code: int, close_reason: string, error: HttpError?)`
- `rune WsEncoded` — campos: `_data: vector<uint8_t>`, `_error: HttpError?`; constructor `WsEncoded(data: vector<uint8_t>, error: HttpError?)`

### Métodos (enchantings)

- `enchanting WsNext` — `is_need_more() -> bool`, `is_frame() -> bool`, `is_err() -> bool`, `opcode() -> int`, `data() -> vector<uint8_t>`, `close_code() -> int`, `close_reason() -> string`, `error() -> HttpError`
- `enchanting WsEncoded` — `is_ok() -> bool`, `value() -> vector<uint8_t>`, `error() -> HttpError`

## `src/ws_types.pengu`

Realm: `tinta`.

### Constantes y estado

- const WS_DEFAULT_TIMEOUT_MS
- const WS_DEFAULT_MAX_FRAME
- const WS_DEFAULT_MAX_MESSAGE
- const WS_DEFAULT_MAX_HEADER

### Funciones

- websocket_options() -> WebSocketOptions
- validate_websocket_options(opciones: WebSocketOptions) -> HttpError?

### Runes

- `rune WebSocketOptions` — campos: `_timeout_ms: int`, `_max_frame: size_t`, `_max_message: size_t`, `_max_header: size_t`, `_ca_file: string`, `_origin: string`; constructor `WebSocketOptions(timeout_ms: int = 30000, max_frame: size_t = …, max_message: size_t = …, max_header: size_t = …, ca_file: string = "", origin: string = "")`
- `rune WebSocketMessage` — campos: `_kind: WebSocketMessageKind`, `_data: vector<uint8_t>`, `_text: string`, `_close_code: int`, `_close_reason: string`; constructor `WebSocketMessage(kind: WebSocketMessageKind, data: vector<uint8_t>, text: string, close_code: int = 0, close_reason: string = "")`
- `rune WebSocketReceiveResult` — campos: `_message: WebSocketMessage?`, `_error: HttpError?`, `_closed: bool`; constructor `WebSocketReceiveResult(message: WebSocketMessage?, error: HttpError?, closed: bool)`

### Omens

- `omen WebSocketMessageKind` — Text; Binary; Close

### Métodos (enchantings)

- `enchanting WebSocketOptions` — `timeout_ms() -> int`, `max_frame_bytes() -> size_t`, `max_message_bytes() -> size_t`, `max_header_bytes() -> size_t`, `ca_file() -> string`, `origin() -> string`, `with_timeout(timeout_ms: int) -> WebSocketOptions`, `with_max_frame(bytes: size_t) -> WebSocketOptions`, `with_max_message(bytes: size_t) -> WebSocketOptions`, `with_max_header(bytes: size_t) -> WebSocketOptions`, `with_ca_file(ruta: string) -> WebSocketOptions`, `with_origin(valor: string) -> WebSocketOptions`
- `enchanting WebSocketMessageKind` — `name() -> string`
- `enchanting WebSocketMessage` — `kind() -> WebSocketMessageKind`, `is_text() -> bool`, `is_binary() -> bool`, `is_close() -> bool`, `text() -> string`, `bytes() -> vector<uint8_t>`, `close_code() -> int`, `close_reason() -> string`
- `enchanting WebSocketReceiveResult` — `is_ok() -> bool`, `is_err() -> bool`, `is_closed() -> bool`, `value() -> WebSocketMessage`, `message() -> WebSocketMessage?`, `error() -> HttpError`

## `src/zlib_native.pengu`

Realm: `tinta`.

### Constantes y estado

- const ZLIB_OK
- const ZLIB_INVALID_ARGUMENT
- const ZLIB_UNSUPPORTED_ENCODING
- const ZLIB_TRUNCATED
- const ZLIB_INVALID_DATA
- const ZLIB_CHECKSUM_MISMATCH
- const ZLIB_OUTPUT_TOO_LARGE
- const ZLIB_CLOSED
- const ZLIB_BACKEND_FAILURE
- const ZLIB_GZIP
- const ZLIB_DEFLATE
- const ZLIB_BROTLI
- const ZLIB_ZSTD
- const ZLIB_READ_CHUNK

### Funciones

- zlib_error(kind: int) -> HttpError
- zlib_encoding_mode(codificacion: string) -> int
- zlib_bytes_to_byte(datos: vector<uint8_t>) -> vector<byte>
- zlib_byte_to_uint8(datos: vector<byte>) -> vector<uint8_t>
- decompress_body(codificacion: string, datos: vector<uint8_t>, limite: size_t) -> DecompressedResult
- compress_body(codificacion: string, datos: vector<uint8_t>, limite: size_t, nivel: int) -> CompressedResult

### Runes

- `rune CompressedResult` — campos: `_data: vector<uint8_t>`, `_error: HttpError?`, `_ok: bool`; constructor `CompressedResult(data: vector<uint8_t>, error: HttpError?, ok: bool)`
- `rune DecompressedResult` — campos: `_data: vector<uint8_t>`, `_error: HttpError?`, `_ok: bool`; constructor `DecompressedResult(data: vector<uint8_t>, error: HttpError?, ok: bool)`

### Métodos (enchantings)

- `enchanting CompressedResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<uint8_t>`, `error() -> HttpError`
- `enchanting DecompressedResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<uint8_t>`, `error() -> HttpError`

## `tests/client_request_h2_integration.pengu`

### Funciones

- bytes_de(texto: string) -> vector<uint8_t>
- escribir_bloques(mut writer: tinta::RequestWriter, bloque: vector<uint8_t>, veces: int) -> tinta::HttpError?
- main() -> void

## `tests/client_request_integration.pengu`

### Funciones

- bytes_de(texto: string) -> vector<uint8_t>
- techo(texto: string, veces: int) -> string
- escribir_bloques(mut writer: tinta::RequestWriter, bloque: vector<uint8_t>, veces: int) -> tinta::HttpError?
- main() -> void

## `tests/fixtures/h3_client_probe.pengu`

### Funciones

- imprimir(clave: string, valor: string) -> void
- escribir_salida(ruta: string, respuesta: tinta::Response) -> void
- reportar(respuesta: tinta::ClientResult, salida: string) -> void
- main() -> void

## `tests/fixtures/hooks_client.pengu`

### Funciones

- imprimir(evento: tinta::HookEvent, fail_on: string) -> tinta::HookOutcome
- main() -> void

## `tests/fixtures/multipart_server.pengu`

### Funciones

- sumario(form: tinta::MultipartForm) -> string
- respuesta_texto(estado: int, texto: string) -> tinta::Response
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `tests/fixtures/serve_compression.pengu`

### Funciones

- texto_grande() -> string
- respuesta_texto(texto: string) -> tinta::Response
- respuesta_grande() -> tinta::Response
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `tests/fixtures/serve_compression_h2.pengu`

### Funciones

- texto_grande() -> string
- respuesta_texto(texto: string) -> tinta::Response
- respuesta_grande() -> tinta::Response
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `tests/fixtures/serve_compression_h3.pengu`

### Funciones

- leer_pem(ruta: string) -> string
- texto_grande() -> string
- respuesta_texto(texto: string) -> tinta::Response
- respuesta_grande() -> tinta::Response
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `tests/fixtures/serve_compression_manual.pengu`

### Funciones

- texto_grande() -> string
- respuesta_texto(texto: string) -> tinta::Response
- main() -> void

## `tests/fixtures/serve_compression_stream.pengu`

### Funciones

- bloque() -> vector<uint8_t>
- atender(pedido: tinta::Request, escritor: tinta::ResponseWriter) -> tinta::ResponseWriter
- main() -> void

## `tests/fixtures/serve_h2.pengu`

### Funciones

- leer_pem(ruta: string) -> string
- salud(c: ref<umbral::Context>) -> tinta::Response
- obtener(c: ref<umbral::Context>) -> tinta::Response
- eco(c: ref<umbral::Context>) -> tinta::Response
- trailers(c: ref<umbral::Context>) -> tinta::Response
- trailers_vacios(c: ref<umbral::Context>) -> tinta::Response
- grande(c: ref<umbral::Context>) -> tinta::Response
- usuario(c: ref<umbral::Context>) -> tinta::Response
- vigia(c: ref<umbral::Context>) -> umbral::MiddlewareDecision
- no_encontrado(c: ref<umbral::Context>) -> tinta::Response
- no_permitido(c: ref<umbral::Context>) -> tinta::Response
- main() -> void

## `tests/fixtures/serve_h3.pengu`

### Funciones

- leer_pem(ruta: string) -> string
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `tests/fixtures/serve_h3_router.pengu`

### Funciones

- leer_pem(ruta: string) -> string
- raiz(c: ref<umbral::Context>) -> tinta::Response
- salud(c: ref<umbral::Context>) -> tinta::Response
- eco(c: ref<umbral::Context>) -> tinta::Response
- cabeceras(c: ref<umbral::Context>) -> tinta::Response
- lento(c: ref<umbral::Context>) -> tinta::Response
- grande(c: ref<umbral::Context>) -> tinta::Response
- main() -> void

## `tests/fixtures/serve_hooks.pengu`

### Funciones

- respuesta_texto(texto: string) -> tinta::Response
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `tests/fixtures/serve_hooks_h3.pengu`

### Funciones

- leer_pem(ruta: string) -> string
- respuesta_texto(texto: string) -> tinta::Response
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `tests/fixtures/serve_router.pengu`

### Funciones

- raiz(c: ref<umbral::Context>) -> tinta::Response
- salud(c: ref<umbral::Context>) -> tinta::Response
- eco(c: ref<umbral::Context>) -> tinta::Response
- main() -> void

## `tests/fixtures/serve_stream.pengu`

### Funciones

- leer_pem(ruta: string) -> string
- cuerpo_bloque() -> vector<uint8_t>
- atender(pedido: tinta::Request, escritor: tinta::ResponseWriter) -> tinta::ResponseWriter
- main() -> void

## `tests/fixtures/serve_tls.pengu`

### Funciones

- leer_pem(ruta: string) -> string
- atender(pedido: tinta::Request) -> tinta::Response
- main() -> void

## `tests/fixtures/server_client.pengu`

### Funciones

- main() -> void

## `tests/hooks_unit.pengu`

### Funciones

- main() -> void

## `tests/http2_goaway_retry.pengu`

### Funciones

- main() -> void

## `tests/http2_integration.pengu`

### Funciones

- base_tls(puerto: int) -> string
- cliente_h2(puerto: int, ca: string) -> tinta::Client
- batch_get(base: string, camino: string, cantidad: int) -> vector<tinta::Request>
- texto_de_bytes(datos: vector<uint8_t>) -> string
- main() -> void

## `tests/http2_reset.pengu`

### Funciones

- main() -> void

## `tests/integration.pengu`

### Funciones

- base_de(puerto: int) -> string
- https_de(puerto: int) -> string
- stream_text(mut stream: tinta::ResponseStream, maximo: int) -> string
- main() -> void

## `tests/multipart_integration.pengu`

### Funciones

- main() -> void

## `tests/proxy_connect_integration.pengu`

### Funciones

- texto_stream(mut stream: tinta::ResponseStream, maximo: int) -> string
- main() -> void

## `tests/proxy_integration.pengu`

### Funciones

- texto_stream(mut stream: tinta::ResponseStream, maximo: int) -> string
- main() -> void

## `tests/sse_integration.pengu`

### Funciones

- opciones_base() -> tinta::SseOptions
- conectar(url: string, opciones: tinta::SseOptions) -> tinta::EventStreamResult
- esperar_evento(resultado: tinta::SseEventResult) -> tinta::SseEvent
- comprobar_basico(url: string, opciones: tinta::SseOptions) -> void
- comprobar_reconexion(url: string, base: tinta::SseOptions) -> void
- comprobar_id_inicial(url: string, opciones: tinta::SseOptions) -> void
- comprobar_trailing(url: string, opciones: tinta::SseOptions) -> void
- comprobar_solo_comentarios(url: string, opciones: tinta::SseOptions) -> void
- comprobar_error(url: string, esperado: string, opciones: tinta::SseOptions) -> void
- comprobar_error_evento(url: string, esperado: string, opciones: tinta::SseOptions) -> void
- comprobar_timeout(url: string, opciones: tinta::SseOptions) -> void
- comprobar_limite_linea(url: string, opciones: tinta::SseOptions) -> void
- comprobar_limite_evento(url: string, opciones: tinta::SseOptions) -> void
- comprobar_vivo(url: string, opciones: tinta::SseOptions) -> void
- comprobar_cierre(url: string, opciones: tinta::SseOptions) -> void
- main() -> void

## `tests/websocket_integration.pengu`

### Funciones

- conectar(url: string, ca: string) -> tinta::WebSocketResult
- esperar_texto(mut ws: tinta::WebSocket, esperado: string) -> void
- esperar_binario(mut ws: tinta::WebSocket, tamano: int) -> void
- esperar_error(respuesta: tinta::WebSocketReceiveResult, nombre: string) -> void
- probar_echo(url: string, ca: string) -> void
- fragmentado(url: string, ca: string) -> void
- cierre(url: string, ca: string) -> void
- utf8_invalido(url: string, ca: string) -> void
- limite(url: string, ca: string) -> void
- truncado(url: string, ca: string) -> void
- timeout(url: string, ca: string) -> void
- handshake_error(url: string, ca: string, esperado: string) -> void
- grande(url: string, ca: string) -> void
- multi(url: string, ca: string) -> void
- main() -> void
