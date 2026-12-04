<!-- Generado por pengu doc. No editar a mano. -->

# API de `sello-tls`

Binding opcional de cliente TLS para sello sobre OpenSSL 3 (Apache-2.0)

- **Versión:** `0.1.0`
- **Tipo:** `lib`
- **Kind:** `cpp`
- **Entrada:** `src/lib.pengu`
- **Licencia:** `Apache-2.0`

Esta referencia se genera a partir del AST. El parser descarta los
comentarios `--`, así que no hay descripciones por símbolo: el bloque de
comentarios al inicio de cada archivo se usa como resumen del módulo.
Todo símbolo de nivel superior es público; el prefijo `_` es solo una
convención.

## `benchmarks/bench.pengu`

### Funciones

- main() -> void

## `bindings/sello_tls/sello_tls.d.pengu`

Enlaces generados por «pengu bindgen» desde sello_tls.h. Plataforma: linux x64 (LP64). No edites este archivo a mano: vuelve a ejecutar bindgen.

Realm: `sello_tls_native`.

### Runes

- `rune sello_tls_status` — campos: `ok: int`, `kind: int`, `needed: size_t`
- `rune sello_tls_connect_result` — campos: `ok: int`, `kind: int`, `handle: int64_t`
- `rune sello_tls_read_result` — campos: `ok: int`, `kind: int`, `needed: size_t`, `eof: int`
- `rune sello_tls_write_result` — campos: `ok: int`, `kind: int`, `written: size_t`

## `examples/demo.pengu`

### Funciones

- main() -> void

## `src/connect.pengu`

Realm: `sello_tls`.

### Funciones

- connect(config: TlsConfig, servidor: string, port: int) -> ConnectResult

### Runes

- `rune ConnectResult` — campos: `_stream: TlsStream?`, `_error: TlsError?`, `_ok: bool`; constructor `ConnectResult(stream: TlsStream?, error: TlsError?, ok: bool)`

### Métodos (enchantings)

- `enchanting ConnectResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> TlsStream`, `stream() -> TlsStream`, `error() -> TlsError`

## `src/lib.pengu`

Realm: `sello_tls`.

Sin símbolos públicos.

## `src/native_ops.pengu`

Realm: `sello_tls`.

### Constantes y estado

- const TLS_OK
- const TLS_INVALID_HOST
- const TLS_INVALID_PORT
- const TLS_INVALID_CA_FILE
- const TLS_INVALID_ALPN
- const TLS_INVALID_ARGUMENT
- const TLS_CONNECT_FAILED
- const TLS_HANDSHAKE_FAILED
- const TLS_CERTIFICATE_VERIFICATION
- const TLS_HOSTNAME_MISMATCH
- const TLS_CLOSED
- const TLS_IO_FAILURE
- const TLS_INPUT_TOO_LARGE
- const TLS_BACKEND_FAILURE

### Funciones

- _error_kind(kind: int) -> TlsErrorKind
- _error_message(kind: int) -> string
- error_for_kind(kind: int) -> TlsError
- error_for_status(kind: int) -> TlsError
- closed_error() -> TlsError
- backend_major() -> int
- backend_version() -> string
- read_stream(handle: int64_t, max_bytes: int) -> TlsReadResult
- write_stream(handle: int64_t, data: vector<byte>) -> TlsWriteResult
- close_stream(handle: int64_t) -> TlsCloseResult
- peer_certificate_stream(handle: int64_t) -> CertificateResult
- alpn_of(handle: int64_t) -> string
- version_of(handle: int64_t) -> string

## `src/stream.pengu`

Realm: `sello_tls`.

### Runes

- `rune TlsStream` — campos: `_handle: int64_t`, `_closed: bool`; constructor `TlsStream(handle: int64_t, closed: bool)`

### Métodos (enchantings)

- `enchanting TlsStream` — `is_open() -> bool`, `read(max_bytes: int) -> TlsReadResult`, `write(data: vector<byte>) -> TlsWriteResult`, `mut close() -> TlsCloseResult`, `peer_certificate() -> CertificateResult`, `alpn() -> string`, `version() -> string`

## `src/types.pengu`

Realm: `sello_tls`.

### Funciones

- config(ca_file: string = "", alpn: string = "") -> TlsConfig

### Runes

- `rune TlsError` — campos: `_kind: TlsErrorKind`, `_message: string`; constructor `TlsError(kind: TlsErrorKind, message: string)`
- `rune TlsConfig` — campos: `_ca_file: string`, `_alpn: string`; constructor `TlsConfig(ca_file: string, alpn: string)`
- `rune Certificate` — campos: `_pem: string`, `_fingerprint_sha256: string`; constructor `Certificate(pem: string, fingerprint_sha256: string)`
- `rune TlsReadResult` — campos: `_data: vector<byte>`, `_eof: bool`, `_error: TlsError?`, `_ok: bool`; constructor `TlsReadResult(data: vector<byte>, eof: bool, error: TlsError?, ok: bool)`
- `rune TlsWriteResult` — campos: `_written: int`, `_error: TlsError?`, `_ok: bool`; constructor `TlsWriteResult(written: int, error: TlsError?, ok: bool)`
- `rune TlsCloseResult` — campos: `_error: TlsError?`, `_ok: bool`; constructor `TlsCloseResult(error: TlsError?, ok: bool)`
- `rune CertificateResult` — campos: `_certificate: Certificate?`, `_error: TlsError?`, `_ok: bool`; constructor `CertificateResult(certificate: Certificate?, error: TlsError?, ok: bool)`

### Omens

- `omen TlsErrorKind` — InvalidHost; InvalidPort; InvalidCaFile; InvalidAlpn; InvalidArgument; ConnectFailed; HandshakeFailed; CertificateVerification; HostnameMismatch; Closed; IoFailure; InputTooLarge; BackendFailure

### Métodos (enchantings)

- `enchanting TlsErrorKind` — `name() -> string`
- `enchanting TlsError` — `kind() -> TlsErrorKind`, `message() -> string`, `to_string() -> string`
- `enchanting TlsConfig` — `ca_file() -> string`, `alpn() -> string`, `with_ca_file(ruta: string) -> TlsConfig`, `with_alpn(protocolos: string) -> TlsConfig`
- `enchanting Certificate` — `pem() -> string`, `fingerprint_sha256() -> string`, `is_empty() -> bool`
- `enchanting TlsReadResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<byte>`, `eof() -> bool`, `error() -> TlsError`
- `enchanting TlsWriteResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> int`, `error() -> TlsError`
- `enchanting TlsCloseResult` — `is_ok() -> bool`, `is_err() -> bool`, `error() -> TlsError`
- `enchanting CertificateResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Certificate`, `error() -> TlsError`

## `tests/integration.pengu`

### Funciones

- patron(inicio: int, cantidad: int) -> vector<byte>
- texto(datos: vector<byte>) -> string
- main() -> void
