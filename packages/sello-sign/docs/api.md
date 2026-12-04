<!-- Generado por pengu doc. No editar a mano. -->

# API de `sello-sign`

Binding opcional de firmas Ed25519 para sello sobre OpenSSL 3 (Apache-2.0)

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

## `bindings/sello_sign/sello_sign.d.pengu`

Enlaces generados por «pengu bindgen» desde sello_sign.h. Plataforma: linux x64 (LP64). No edites este archivo a mano: vuelve a ejecutar bindgen.

Realm: `sello_sign_native`.

### Runes

- `rune sello_sign_status` — campos: `ok: int`, `kind: int`, `needed: size_t`

## `examples/demo.pengu`

### Funciones

- run() -> void
- main() -> void

## `src/lib.pengu`

Realm: `sello_sign`.

Sin símbolos públicos.

## `src/ops.pengu`

Realm: `sello_sign`.

### Constantes y estado

- const SIGN_INVALID_SEED
- const SIGN_INVALID_PUBLIC_KEY
- const SIGN_INVALID_SIGNATURE
- const SIGN_VERIFICATION_FAILED
- const PUBLIC_HEX_BYTES
- const SIGNATURE_HEX_BYTES
- const ZERO_SEED: array<uint8_t>
- const ZERO_PUBLIC_KEY: array<uint8_t>
- const ZERO_SIGNATURE: array<uint8_t>

### Funciones

- backend_major() -> int
- backend_version() -> string
- _error_message(kind: int) -> string
- _error_kind(kind: int) -> SignErrorKind
- _error_from_status(kind: int) -> SignError
- _vector32(datos: array<uint8_t>) -> vector<byte>
- _signature_vector(datos: array<uint8_t>) -> vector<byte>
- _seed_array(datos: vector<byte>) -> array<uint8_t>
- _public_array(datos: vector<byte>) -> array<uint8_t>
- _signature_array(datos: vector<byte>) -> array<uint8_t>
- _ok_signing_key(seed: array<uint8_t>) -> SigningKeyResult
- _err_signing_key(tipo: SignErrorKind, mensaje: string) -> SigningKeyResult
- signing_key_from_bytes(datos: vector<byte>) -> SigningKeyResult
- signing_key_from_hex(texto: string) -> SigningKeyResult
- _ok_verify_key(public_key: array<uint8_t>) -> VerifyKeyResult
- _err_verify_key(tipo: SignErrorKind, mensaje: string) -> VerifyKeyResult
- verify_key_from_bytes(datos: vector<byte>) -> VerifyKeyResult
- verify_key_from_hex(texto: string) -> VerifyKeyResult
- _ok_signature(bytes: array<uint8_t>) -> SignatureResult
- _err_signature(tipo: SignErrorKind, mensaje: string) -> SignatureResult
- _err_signature_from_error(error: SignError) -> SignatureResult
- signature_from_bytes(datos: vector<byte>) -> SignatureResult
- signature_from_hex(texto: string) -> SignatureResult
- _ok_keypair(seed: array<uint8_t>, public_key: array<uint8_t>) -> KeypairResult
- _err_keypair(error: SignError) -> KeypairResult
- _keypair_from_seed_array(semilla: array<uint8_t>) -> KeypairResult
- keypair_from_seed(datos: vector<byte>) -> KeypairResult
- public_key(clave: SigningKey) -> VerifyKeyResult
- generate_keypair() -> KeypairResult
- sign_with_key(mensaje: vector<byte>, clave: SigningKey) -> SignatureResult
- verify_with_key(mensaje: vector<byte>, firma: Signature, clave: VerifyKey) -> VerifyResult
- sign(mensaje: vector<byte>, clave: SigningKey) -> SignatureResult
- verify(mensaje: vector<byte>, firma: Signature, clave: VerifyKey) -> VerifyResult

## `src/types.pengu`

Realm: `sello_sign`.

### Runes

- `rune SignError` — campos: `_kind: SignErrorKind`, `_message: string`; constructor `SignError(kind: SignErrorKind, message: string)`
- `rune SigningKey` — campos: `_seed: array<uint8_t>`; constructor `SigningKey(seed: array<uint8_t>)`
- `rune VerifyKey` — campos: `_public_key: array<uint8_t>`; constructor `VerifyKey(public_key: array<uint8_t>)`
- `rune Signature` — campos: `_bytes: array<uint8_t>`; constructor `Signature(bytes: array<uint8_t>)`
- `rune Keypair` — campos: `_seed: array<uint8_t>`, `_public_key: array<uint8_t>`; constructor `Keypair(seed: array<uint8_t>, public_key: array<uint8_t>)`
- `rune SigningKeyResult` — campos: `_key: array<uint8_t>`, `_error: SignError?`, `_ok: bool`; constructor `SigningKeyResult(key: array<uint8_t>, error: SignError?, ok: bool)`
- `rune VerifyKeyResult` — campos: `_key: array<uint8_t>`, `_error: SignError?`, `_ok: bool`; constructor `VerifyKeyResult(key: array<uint8_t>, error: SignError?, ok: bool)`
- `rune SignatureResult` — campos: `_signature: array<uint8_t>`, `_error: SignError?`, `_ok: bool`; constructor `SignatureResult(signature: array<uint8_t>, error: SignError?, ok: bool)`
- `rune KeypairResult` — campos: `_seed: array<uint8_t>`, `_public_key: array<uint8_t>`, `_error: SignError?`, `_ok: bool`; constructor `KeypairResult(seed: array<uint8_t>, public_key: array<uint8_t>, error: SignError?, ok: bool)`
- `rune VerifyResult` — campos: `_valid: bool`, `_error: SignError?`, `_ok: bool`; constructor `VerifyResult(valid: bool, error: SignError?, ok: bool)`

### Omens

- `omen SignErrorKind` — InvalidSeed; InvalidPublicKey; InvalidSignature; InvalidHex; EntropyUnavailable; BackendFailure

### Métodos (enchantings)

- `enchanting SignErrorKind` — `name() -> string`
- `enchanting SignError` — `kind() -> SignErrorKind`, `message() -> string`, `to_string() -> string`
- `enchanting SigningKey` — `bytes() -> array<uint8_t>`, `len() -> int`, `is_empty() -> bool`, `to_hex() -> string`, `mut zeroize() -> void`
- `enchanting VerifyKey` — `bytes() -> array<uint8_t>`, `len() -> int`, `is_empty() -> bool`, `to_hex() -> string`
- `enchanting Signature` — `bytes() -> array<uint8_t>`, `len() -> int`, `is_empty() -> bool`, `to_hex() -> string`
- `enchanting Keypair` — `signing_key() -> SigningKey`, `verify_key() -> VerifyKey`
- `enchanting SigningKeyResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> SigningKey`, `error() -> SignError`
- `enchanting VerifyKeyResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> VerifyKey`, `error() -> SignError`
- `enchanting SignatureResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Signature`, `error() -> SignError`
- `enchanting KeypairResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Keypair`, `error() -> SignError`
- `enchanting VerifyResult` — `is_ok() -> bool`, `is_valid() -> bool`, `is_invalid() -> bool`, `is_err() -> bool`, `error() -> SignError`
