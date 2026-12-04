<!-- Generado por pengu doc. No editar a mano. -->

# API de `tinta`

Núcleo HTTP puro: métodos, URLs, cabeceras, cuerpos y mensajes en PenguScript

- **Versión:** `0.1.0`
- **Tipo:** `lib`
- **Kind:** `pengu`
- **Entrada:** `src/tinta.pengu`
- **Licencia:** `MIT`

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
- `omen HttpErrorKind` — InvalidUrl; UnsupportedScheme; RelativeUrl; InvalidHost; InvalidPort; InvalidPath; InvalidEscape; InvalidHeaderName; InvalidHeaderValue; InvalidStatus; InvalidRequest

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
- body_content_type(cuerpo: Body) -> string
- body_is_empty(cuerpo: Body) -> bool
- empty_body() -> Body
- text_body(texto: string) -> Body
- bytes_body(datos: vector<uint8_t>) -> Body
- json_body(texto: string) -> Body

### Omens

- `omen Body` — Empty; Text(string); Bytes(vector<uint8_t>); Json(string)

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
- `rune Response` — campos: `_status: int`, `_headers: Headers`, `_body: Body`; constructor `Response(status: int, headers: Headers, body: Body)`
- `rune ResponseResult` — campos: `_response: Response?`, `_error: HttpError?`; constructor `ResponseResult(response: Response?, error: HttpError?)`

### Métodos (enchantings)

- `enchanting RequestResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Request`, `error() -> HttpError`
- `enchanting Request` — `with_headers(cabeceras: Headers) -> Request`, `with_body(cuerpo: Body) -> Request`, `method() -> Method`, `url() -> Url`, `headers() -> Headers`, `body() -> Body`
- `enchanting ResponseResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Response`, `error() -> HttpError`
- `enchanting Response` — `with_headers(cabeceras: Headers) -> Response`, `with_body(cuerpo: Body) -> Response`, `status() -> int`, `headers() -> Headers`, `body() -> Body`, `reason() -> string`

## `src/tinta.pengu`

Realm: `tinta`.

Sin símbolos públicos.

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
- hex_value(caracter: char) -> int
- valid_percent(texto: string) -> bool
- valid_component(texto: string) -> bool
- percent_encode(texto: string) -> string
- percent_decode(texto: string) -> string?
- valid_host(servidor: string) -> bool
- parse_port(texto: string) -> int?
- normalize_path(camino: string) -> string
- join_path(base: string, referencia: string) -> string
