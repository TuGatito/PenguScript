<!-- Generado por pengu doc. No editar a mano. -->

# API de `sello-aes`

Binding opcional de AES-256-GCM para sello sobre OpenSSL 3 (Apache-2.0)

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

- patron(cantidad: int) -> vector<byte>
- run() -> void
- main() -> void

## `bindings/sello_aes/sello_aes.d.pengu`

Enlaces generados por «pengu bindgen» desde sello_aes.h. Plataforma: linux x64 (LP64). No edites este archivo a mano: vuelve a ejecutar bindgen.

Realm: `sello_aes_native`.

### Runes

- `rune sello_aes_status` — campos: `ok: int`, `kind: int`, `needed: size_t`

## `examples/demo.pengu`

### Funciones

- run() -> void
- main() -> void

## `src/gcm.pengu`

Realm: `sello_aes`.

### Runes

- `rune AesGcm` — campos: `_bytes: array<uint8_t>`; constructor `AesGcm(key: AesKey)`

### Métodos (enchantings)

- `enchanting AesGcm` — `key_len() -> int`, `encrypt(nonce: Nonce, aad: vector<byte>, plaintext: vector<byte>) -> SealResult`, `decrypt(nonce: Nonce, aad: vector<byte>, ciphertext: vector<byte>, tag: GcmTag) -> OpenResult`

## `src/lib.pengu`

Realm: `sello_aes`.

Sin símbolos públicos.

## `src/ops.pengu`

Realm: `sello_aes`.

### Constantes y estado

- const AES_OK
- const AES_INVALID_KEY
- const AES_INVALID_NONCE
- const AES_INVALID_TAG
- const AES_AUTHENTICATION_FAILED
- const AES_INPUT_TOO_LARGE
- const AES_BACKEND_FAILURE
- const ZERO_KEY: array<uint8_t>
- const ZERO_NONCE: array<uint8_t>
- const ZERO_TAG: array<uint8_t>

### Funciones

- backend_major() -> int
- backend_version() -> string
- _error_message(kind: int) -> string
- _error_kind(kind: int) -> AeadErrorKind
- _error_from_status(kind: int) -> AeadError
- _key_vector(datos: array<uint8_t>) -> vector<byte>
- _nonce_vector(datos: array<uint8_t>) -> vector<byte>
- _tag_vector(datos: array<uint8_t>) -> vector<byte>
- _key_array(datos: vector<byte>) -> array<uint8_t>
- _nonce_array(datos: vector<byte>) -> array<uint8_t>
- _tag_array(datos: vector<byte>) -> array<uint8_t>
- _ok_key(bytes: array<uint8_t>) -> KeyResult
- _err_key(tipo: AeadErrorKind, mensaje: string) -> KeyResult
- key_from_bytes(datos: vector<byte>) -> KeyResult
- _ok_nonce(bytes: array<uint8_t>) -> NonceResult
- _err_nonce(tipo: AeadErrorKind, mensaje: string) -> NonceResult
- nonce_from_bytes(datos: vector<byte>) -> NonceResult
- nonce_random() -> NonceResult
- _ok_tag(bytes: array<uint8_t>) -> TagResult
- _err_tag(tipo: AeadErrorKind, mensaje: string) -> TagResult
- tag_from_bytes(datos: vector<byte>) -> TagResult
- _ok_seal(ciphertext: vector<byte>, tag: array<uint8_t>) -> SealResult
- _err_seal(error: AeadError) -> SealResult
- _ok_open(plaintext: vector<byte>) -> OpenResult
- _err_open(error: AeadError) -> OpenResult
- encrypt_with_key(clave: AesKey, nonce: Nonce, aad: vector<byte>, plano: vector<byte>) -> SealResult
- decrypt_with_key(clave: AesKey, nonce: Nonce, aad: vector<byte>, cifrado: vector<byte>, etiqueta: GcmTag) -> OpenResult
- encrypt(key: AesKey, nonce: Nonce, aad: vector<byte>, plaintext: vector<byte>) -> SealResult
- decrypt(key: AesKey, nonce: Nonce, aad: vector<byte>, ciphertext: vector<byte>, tag: GcmTag) -> OpenResult

## `src/types.pengu`

Realm: `sello_aes`.

### Runes

- `rune AeadError` — campos: `_kind: AeadErrorKind`, `_message: string`; constructor `AeadError(kind: AeadErrorKind, message: string)`
- `rune AesKey` — campos: `_bytes: array<uint8_t>`; constructor `AesKey(bytes: array<uint8_t>)`
- `rune KeyResult` — campos: `_key: array<uint8_t>`, `_error: AeadError?`, `_ok: bool`; constructor `KeyResult(key: array<uint8_t>, error: AeadError?, ok: bool)`
- `rune Nonce` — campos: `_bytes: array<uint8_t>`; constructor `Nonce(bytes: array<uint8_t>)`
- `rune NonceResult` — campos: `_nonce: array<uint8_t>`, `_error: AeadError?`, `_ok: bool`; constructor `NonceResult(nonce: array<uint8_t>, error: AeadError?, ok: bool)`
- `rune GcmTag` — campos: `_bytes: array<uint8_t>`; constructor `GcmTag(bytes: array<uint8_t>)`
- `rune TagResult` — campos: `_tag: array<uint8_t>`, `_error: AeadError?`, `_ok: bool`; constructor `TagResult(tag: array<uint8_t>, error: AeadError?, ok: bool)`
- `rune SealResult` — campos: `_ciphertext: vector<byte>`, `_tag: array<uint8_t>`, `_error: AeadError?`, `_ok: bool`; constructor `SealResult(ciphertext: vector<byte>, tag: array<uint8_t>, error: AeadError?, ok: bool)`
- `rune OpenResult` — campos: `_plaintext: vector<byte>`, `_error: AeadError?`, `_ok: bool`; constructor `OpenResult(plaintext: vector<byte>, error: AeadError?, ok: bool)`

### Omens

- `omen AeadErrorKind` — InvalidKey; InvalidNonce; InvalidTag; AuthenticationFailed; InputTooLarge; EntropyUnavailable; BackendFailure

### Métodos (enchantings)

- `enchanting AeadErrorKind` — `name() -> string`
- `enchanting AeadError` — `kind() -> AeadErrorKind`, `message() -> string`, `to_string() -> string`
- `enchanting AesKey` — `bytes() -> array<uint8_t>`, `len() -> int`, `is_empty() -> bool`, `mut zeroize() -> void`
- `enchanting KeyResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> AesKey`, `error() -> AeadError`
- `enchanting Nonce` — `bytes() -> array<uint8_t>`, `len() -> int`, `is_empty() -> bool`, `to_hex() -> string`
- `enchanting NonceResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Nonce`, `error() -> AeadError`
- `enchanting GcmTag` — `bytes() -> array<uint8_t>`, `len() -> int`, `is_empty() -> bool`, `to_hex() -> string`
- `enchanting TagResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> GcmTag`, `error() -> AeadError`
- `enchanting SealResult` — `is_ok() -> bool`, `is_err() -> bool`, `ciphertext() -> vector<byte>`, `tag() -> GcmTag`, `error() -> AeadError`
- `enchanting OpenResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<byte>`, `error() -> AeadError`

