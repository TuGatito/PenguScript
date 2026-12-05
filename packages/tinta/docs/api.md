<!-- Generado por pengu doc. No editar a mano. -->

# API de `tinta`

HTTP de PenguScript: núcleo portable y cliente HTTP/1.1 nativo con TLS cliente en B.1.2b

- **Versión:** `0.2.0`
- **Tipo:** `lib`
- **Kind:** `hybrid`
- **Entrada:** `src/tinta.pengu`
- **Licencia:** `MIT AND Apache-2.0`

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

## `benchmarks/tls_bench.pengu`

### Funciones

- main() -> void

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
- `rune tinta_tls_connect_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`
- `rune tinta_tls_read_result` — campos: `ok: int`, `kind: int`, `needed: size_t`, `eof: int`
- `rune tinta_tls_write_result` — campos: `ok: int`, `kind: int`, `written: size_t`

## `examples/client.pengu`

### Funciones

- main() -> void

## `examples/demo.pengu`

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
- `omen HttpErrorKind` — InvalidUrl; UnsupportedScheme; RelativeUrl; InvalidHost; InvalidPort; InvalidPath; InvalidEscape; InvalidHeaderName; InvalidHeaderValue; InvalidStatus; InvalidRequest; InvalidResponse; InvalidTimeout; InvalidLimit; TlsUnsupported; TlsHandshakeFailed; CertificateVerification; HostnameMismatch; InvalidCaFile; InvalidAlpn; AlpnMismatch; TlsBackendFailure; ConnectionRefused; DnsFailure; ConnectFailed; Timeout; Closed; IoFailure; BodyTooLarge; HeaderTooLarge; ChunkedUnsupported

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

- client() -> Client

### Runes

- `rune Client` — campos: `_base: Url?`, `_headers: Headers`, `_timeout_ms: int`, `_max_body: size_t`, `_max_header: size_t`, `_tls: TlsOptions`, `_error: HttpError?`, `_closed: bool`; constructor `Client(base: Url?, headers: Headers, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions, error: HttpError?, closed: bool)`

### Métodos (enchantings)

- `enchanting Client` — `base_url() -> string`, `timeout_ms() -> int`, `max_body() -> size_t`, `max_header() -> size_t`, `tls() -> TlsOptions`, `is_closed() -> bool`, `with_base_url(texto: string) -> Client`, `with_header(nombre: string, valor: string) -> Client`, `with_headers(cabeceras: Headers) -> Client`, `with_tls(opciones: TlsOptions) -> Client`, `with_timeout(milisegundos: int) -> Client`, `with_max_body(bytes: size_t) -> Client`, `with_max_header(bytes: size_t) -> Client`, `mut close() -> void`, `resolve_target(target: string) -> UrlResult`, `request(metodo: Method, target: string, cuerpo: Body) -> ClientResult`, `send(pedido: Request) -> ClientResult`, `get(target: string) -> ClientResult`, `post(target: string, cuerpo: Body) -> ClientResult`, `put(target: string, cuerpo: Body) -> ClientResult`, `patch(target: string, cuerpo: Body) -> ClientResult`, `delete(target: string) -> ClientResult`, `head(target: string) -> ClientResult`, `options(target: string) -> ClientResult`

## `src/client_support.pengu`

Realm: `tinta`.

### Constantes y estado

- const READ_CHUNK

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
- content_length_of(cabeceras: Headers) -> int?
- body_expected(metodo: Method, status: int) -> bool
- host_header(url: Url) -> string
- merge_headers(base: Headers, extra: Headers) -> Headers
- prepare_headers(base: Headers, extra: Headers, url: Url, cuerpo: Body) -> Headers
- request_target(url: Url) -> string
- request_head(metodo: Method, url: Url, cabeceras: Headers) -> string
- read_response(stream: HttpStream, metodo: Method, max_header: size_t, max_body: size_t, timeout_ms: int) -> ClientResult
- exchange_connected(stream: HttpStream, metodo: Method, url: Url, cabeceras: Headers, cuerpo: Body, max_header: size_t, max_body: size_t, timeout_ms: int) -> ClientResult
- connect_host(url: Url) -> string
- http_exchange(metodo: Method, url: Url, base: Headers, extra: Headers, cuerpo: Body, timeout_ms: int, max_body: size_t, max_header: size_t, tls: TlsOptions) -> ClientResult

## `src/client_types.pengu`

Realm: `tinta`.

### Runes

- `rune TcpConnectResult` — campos: `_handle: int64_t`, `_error: HttpError?`, `_ok: bool`; constructor `TcpConnectResult(handle: int64_t, error: HttpError?, ok: bool)`
- `rune TcpReadResult` — campos: `_data: vector<uint8_t>`, `_eof: bool`, `_error: HttpError?`, `_ok: bool`; constructor `TcpReadResult(data: vector<uint8_t>, eof: bool, error: HttpError?, ok: bool)`
- `rune TcpWriteResult` — campos: `_written: int`, `_error: HttpError?`, `_ok: bool`; constructor `TcpWriteResult(written: int, error: HttpError?, ok: bool)`
- `rune TcpCloseResult` — campos: `_error: HttpError?`, `_ok: bool`; constructor `TcpCloseResult(error: HttpError?, ok: bool)`
- `rune ClientResult` — campos: `_response: Response?`, `_error: HttpError?`; constructor `ClientResult(response: Response?, error: HttpError?)`

### Métodos (enchantings)

- `enchanting TcpConnectResult` — `is_ok() -> bool`, `is_err() -> bool`, `handle() -> int64_t`, `error() -> HttpError`
- `enchanting TcpReadResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<uint8_t>`, `eof() -> bool`, `error() -> HttpError`
- `enchanting TcpWriteResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> int`, `error() -> HttpError`
- `enchanting TcpCloseResult` — `is_ok() -> bool`, `is_err() -> bool`, `error() -> HttpError`
- `enchanting ClientResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Response`, `error() -> HttpError`

## `src/cpp.pengu`

Realm: `tinta`.

Sin símbolos públicos.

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

### Runes

- `rune Request` — campos: `_method: Method`, `_url: Url`, `_headers: Headers`, `_body: Body`; constructor `Request(method: Method, url: Url, headers: Headers, body: Body)`
- `rune RequestResult` — campos: `_request: Request?`, `_error: HttpError?`; constructor `RequestResult(request: Request?, error: HttpError?)`
- `rune Response` — campos: `_status: int`, `_headers: Headers`, `_body: Body`, `_error: HttpError?`; constructor `Response(status: int, headers: Headers, body: Body, error: HttpError?)`
- `rune ResponseResult` — campos: `_response: Response?`, `_error: HttpError?`; constructor `ResponseResult(response: Response?, error: HttpError?)`

### Métodos (enchantings)

- `enchanting RequestResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Request`, `error() -> HttpError`
- `enchanting Request` — `with_headers(cabeceras: Headers) -> Request`, `with_body(cuerpo: Body) -> Request`, `method() -> Method`, `url() -> Url`, `headers() -> Headers`, `body() -> Body`
- `enchanting ResponseResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Response`, `error() -> HttpError`
- `enchanting Response` — `with_headers(cabeceras: Headers) -> Response`, `with_body(cuerpo: Body) -> Response`, `status() -> int`, `headers() -> Headers`, `body() -> Body`, `header(nombre: string) -> string?`, `text() -> string?`, `bytes() -> vector<uint8_t>`, `json() -> string?`, `is_ok() -> bool`, `error() -> HttpError?`, `reason() -> string`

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

## `src/stream.pengu`

Realm: `tinta`.

### Runes

- `rune HttpStream` — campos: `_tls: bool`, `_handle: int64_t`, `_closed: bool`; constructor `HttpStream(tls: bool, handle: int64_t, closed: bool)`

### Métodos (enchantings)

- `enchanting HttpStream` — `is_open() -> bool`, `is_tls() -> bool`, `read(max_bytes: int, timeout_ms: int) -> TcpReadResult`, `write(data: vector<uint8_t>, timeout_ms: int) -> TcpWriteResult`, `write_text(text: string, timeout_ms: int) -> TcpWriteResult`, `mut close() -> TcpCloseResult`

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

### Funciones

- tls_error_kind(kind: int) -> HttpErrorKind
- tls_error_message(kind: int) -> string
- tls_error(kind: int) -> HttpError
- tls_closed_error() -> HttpError
- connect_tls_stream(servidor: string, port: int, ca_file: string, alpn: string, timeout_ms: int) -> TcpConnectResult
- read_tls_stream(handle: int64_t, max_bytes: int, timeout_ms: int) -> TcpReadResult
- write_tls_raw_stream(handle: int64_t, data: vector<byte>, timeout_ms: int) -> TcpWriteResult
- write_tls_stream(handle: int64_t, data: vector<uint8_t>, timeout_ms: int) -> TcpWriteResult
- write_tls_text_stream(handle: int64_t, text: string, timeout_ms: int) -> TcpWriteResult
- close_tls_stream(handle: int64_t) -> TcpCloseResult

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

## `tests/integration.pengu`

### Funciones

- base_de(puerto: int) -> string
- https_de(puerto: int) -> string
- main() -> void
