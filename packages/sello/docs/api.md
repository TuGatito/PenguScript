<!-- Generado por pengu doc. No editar a mano. -->

# API de `sello`

Hashes, HMAC, KDF, comparación constante, entropía y UUID en PenguScript puro

- **Versión:** `0.1.0`
- **Tipo:** `lib`
- **Kind:** `pengu`
- **Entrada:** `src/sello.pengu`
- **Licencia:** `MIT`

Esta referencia se genera a partir del AST. El parser descarta los
comentarios `--`, así que no hay descripciones por símbolo: el bloque de
comentarios al inicio de cada archivo se usa como resumen del módulo.
Todo símbolo de nivel superior es público; el prefijo `_` es solo una
convención.

## `benchmarks/bench.pengu`

### Constantes y estado

- const datos

### Funciones

- measure(nombre: string, vueltas: int, trabajo: function<() -> int>) -> int
- bench_sha256() -> int
- bench_sha512() -> int
- bench_sha3() -> int
- bench_hmac() -> int
- bench_hkdf() -> int
- bench_uuid() -> int
- main() -> void

## `examples/demo.pengu`

### Funciones

- main() -> void

## `src/hash.pengu`

Realm: `sello`.

### Funciones

- hash(algorithm: Algorithm, datos: vector<byte>) -> Digest

## `src/hmac.pengu`

Realm: `sello`.

### Funciones

- byte_xor(a: byte, b: byte) -> byte
- hmac(algorithm: Algorithm, clave: vector<byte>, mensaje: vector<byte>) -> DigestResult

## `src/kdf.pengu`

Realm: `sello`.

### Funciones

- push_int32_be(mut destino: vector<byte>, valor: int) -> void
- bytes_xor_into(mut destino: vector<byte>, otro: vector<byte>) -> void
- hkdf(algorithm: Algorithm, ikm: vector<byte>, salt: vector<byte>, info: vector<byte>, longitud: int) -> BytesResult
- pbkdf2(algorithm: Algorithm, password: vector<byte>, salt: vector<byte>, iteraciones: int, longitud: int) -> BytesResult

## `src/ops.pengu`

Realm: `sello`.

### Constantes y estado

- const MASK64: uint64_t
- const ZERO32: uint32_t

### Funciones

- norm32(x: uint32_t) -> uint32_t
- add32(a: uint32_t, b: uint32_t) -> uint32_t
- xor32(a: uint32_t, b: uint32_t) -> uint32_t
- and32(a: uint32_t, b: uint32_t) -> uint32_t
- or32(a: uint32_t, b: uint32_t) -> uint32_t
- not32(x: uint32_t) -> uint32_t
- shl32(x: uint32_t, n: int) -> uint32_t
- shr32(x: uint32_t, n: int) -> uint32_t
- rotr32(x: uint32_t, n: int) -> uint32_t
- rotl32(x: uint32_t, n: int) -> uint32_t
- norm64(x: uint64_t) -> uint64_t
- add64(a: uint64_t, b: uint64_t) -> uint64_t
- xor64(a: uint64_t, b: uint64_t) -> uint64_t
- and64(a: uint64_t, b: uint64_t) -> uint64_t
- or64(a: uint64_t, b: uint64_t) -> uint64_t
- not64(x: uint64_t) -> uint64_t
- shl64(x: uint64_t, n: int) -> uint64_t
- shr64(x: uint64_t, n: int) -> uint64_t
- rotr64(x: uint64_t, n: int) -> uint64_t
- rotl64(x: uint64_t, n: int) -> uint64_t
- u16(valor: int) -> uint16_t
- u32_of(alto: int, bajo: int) -> uint32_t
- u64_of(a: int, b: int, c: int, d: int) -> uint64_t
- byte_of64(x: uint64_t, indice: int) -> uint8_t
- u64_from_byte(valor: uint8_t) -> uint64_t

## `src/random.pengu`

Realm: `sello`.

### Funciones

- random_bytes(longitud: int) -> BytesResult
- random_secret(longitud: int) -> SecretResult
- _bytes_from_source(longitud: int, fuente: function<(int) -> vector<byte>?>) -> BytesResult

## `src/sello.pengu`

Realm: `sello`.

Sin símbolos públicos.

## `src/sha256.pengu`

Realm: `sello`.

### Constantes y estado

- const K256: array<int>
- const H256: array<int>

### Funciones

- sha256(datos: vector<byte>) -> Digest
- sha256_bytes(datos: vector<byte>) -> vector<byte>
- byte_of32(x: uint32_t, indice: int) -> uint8_t
- sha256_compress(mut estado: vector<uint32_t>, mensaje: ref<vector<byte>>, offset: int) -> void

## `src/sha3.pengu`

Realm: `sello`.

### Constantes y estado

- const RC3: array<int>
- const ROT3: array<int>

### Funciones

- sha3_256(datos: vector<byte>) -> Digest
- sha3_256_bytes(datos: vector<byte>) -> vector<byte>
- byte_of64_le(x: uint64_t, indice: int) -> uint8_t
- sha3_permute(mut a: vector<uint64_t>) -> void

## `src/sha512.pengu`

Realm: `sello`.

### Constantes y estado

- const K512: array<int>
- const H512: array<int>

### Funciones

- sha512(datos: vector<byte>) -> Digest
- sha512_bytes(datos: vector<byte>) -> vector<byte>
- sha512_compress(mut estado: vector<uint64_t>, mensaje: ref<vector<byte>>, offset: int) -> void

## `src/types.pengu`

Realm: `sello`.

### Funciones

- bytes_constant_time_eq(a: vector<byte>, b: vector<byte>) -> bool
- constant_time_eq(a: vector<byte>, b: vector<byte>) -> bool
- zeroize_bytes(mut datos: vector<byte>) -> void
- zeroize(mut datos: vector<byte>) -> void
- ok_digest(value: Digest) -> DigestResult
- err_digest(algorithm: Algorithm, error: Error) -> DigestResult
- digest_from_hex(algorithm: Algorithm, texto: string) -> DigestResult
- ok_bytes(value: vector<byte>) -> BytesResult
- err_bytes(error: Error) -> BytesResult
- secret_from_bytes(bytes: vector<byte>) -> Secret
- ok_secret(value: Secret) -> SecretResult
- err_secret(error: Error) -> SecretResult

### Runes

- `rune Error` — campos: `_kind: ErrorKind`, `_message: string`; constructor `Error(kind: ErrorKind, message: string)`
- `rune Digest` — campos: `_algorithm: Algorithm`, `_bytes: vector<byte>`; constructor `Digest(algorithm: Algorithm, bytes: vector<byte>)`
- `rune DigestResult` — campos: `_algorithm: Algorithm`, `_bytes: vector<byte>`, `_error: Error?`, `_ok: bool`; constructor `DigestResult(algorithm: Algorithm, bytes: vector<byte>, error: Error?, ok: bool)`
- `rune BytesResult` — campos: `_bytes: vector<byte>`, `_error: Error?`, `_ok: bool`; constructor `BytesResult(bytes: vector<byte>, error: Error?, ok: bool)`
- `rune Secret` — campos: `_bytes: vector<byte>`; constructor `Secret(bytes: vector<byte>)`
- `rune SecretResult` — campos: `_bytes: vector<byte>`, `_error: Error?`, `_ok: bool`; constructor `SecretResult(bytes: vector<byte>, error: Error?, ok: bool)`

### Omens

- `omen Algorithm` — Sha256; Sha512; Sha3_256
- `omen ErrorKind` — InvalidLength; InvalidKey; InvalidIterations; InvalidOutputLength; InvalidEncoding; EntropyUnavailable; InvalidUuid; BackendUnavailable; BackendFailure

### Métodos (enchantings)

- `enchanting Algorithm` — `name() -> string`, `digest_size() -> int`, `block_size() -> int`
- `enchanting ErrorKind` — `name() -> string`
- `enchanting Error` — `kind() -> ErrorKind`, `message() -> string`, `to_string() -> string`
- `enchanting Digest` — `algorithm() -> Algorithm`, `bytes() -> vector<byte>`, `len() -> int`, `is_empty() -> bool`, `to_hex() -> string`, `to_base64() -> string`, `equals_ct(otro: Digest) -> bool`
- `enchanting DigestResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Digest`, `error() -> Error`, `value_or(respaldo: Digest) -> Digest`
- `enchanting BytesResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<byte>`, `error() -> Error`, `value_or(respaldo: vector<byte>) -> vector<byte>`
- `enchanting Secret` — `bytes() -> vector<byte>`, `len() -> int`, `is_empty() -> bool`, `constant_time_eq(otro: Secret) -> bool`, `copy_to(mut destino: vector<byte>) -> void`, `mut zeroize() -> void`
- `enchanting SecretResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Secret`, `error() -> Error`

## `src/uuid.pengu`

Realm: `sello`.

### Constantes y estado

- const ZERO_UUID: array<uint8_t>

### Funciones

- ok_uuid(bytes: array<uint8_t>) -> UuidResult
- err_uuid(error: Error) -> UuidResult
- zero_bytes() -> array<uint8_t>
- default_entropy(longitud: int) -> vector<byte>?
- bytes_from_i64(valor: int64_t, desplazamiento: int) -> uint8_t
- _uuid_v4_from(fuente: function<(int) -> vector<byte>?>) -> UuidResult
- uuid_v4() -> UuidResult
- _uuid_v7_with(millis: int64_t, rand_a: int, fuente: function<(int) -> vector<byte>?>) -> UuidResult
- uuid_v7_at(unix_millis: int64_t) -> UuidResult
- uuid_v7() -> UuidResult
- uuid_parse(texto: string) -> UuidResult
- uuid_nil() -> Uuid

### Runes

- `rune Uuid` — campos: `_bytes: array<uint8_t>`; constructor `Uuid(bytes: array<uint8_t>)`
- `rune UuidResult` — campos: `_bytes: array<uint8_t>`, `_error: Error?`, `_ok: bool`; constructor `UuidResult(bytes: array<uint8_t>, error: Error?, ok: bool)`
- `rune UuidV7Generator` — campos: `_last_millis: int64_t`, `_counter: uint16_t`; constructor `UuidV7Generator(last_millis: int64_t, counter: uint16_t)`

### Métodos (enchantings)

- `enchanting Uuid` — `bytes() -> array<uint8_t>`, `version() -> int`, `variant() -> int`, `is_nil() -> bool`, `to_string() -> string`
- `enchanting UuidResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Uuid`, `error() -> Error`
- `enchanting UuidV7Generator` — `new() -> UuidV7Generator`, `last_millis() -> int64_t`, `counter() -> int`, `mut next() -> UuidResult`
