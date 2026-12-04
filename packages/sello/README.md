# sello

Criptografía, entropía e identificadores en **PenguScript puro**. `sello` es la
familia oficial de criptografía de F10: no contiene código nativo, no declara
`[native]`, no expone `unsafe`, `raw<T>` ni `extern` y no depende de ningún
binding.

TLS, AES y firmas **no** forman parte de este paquete. Llegarán como bindings
opcionales separados (`sello-tls`, `sello-aes`, `sello-sign`) y nunca se
presentarán como código puro.

## Problema

Una aplicación necesita hashes, autenticación de mensajes, derivación de claves
e identificadores sin repartir secretos entre APIs distintas ni depender de un
runtime nativo. `sello` ofrece una sola familia de tipos (`Algorithm`, `Digest`,
`Secret`, `Uuid`, `Error`) y primitivas explícitas: el algoritmo siempre lo
elige el llamador, no hay estado global y ninguna operación devuelve secretos en
los mensajes de error.

## Uso

```pengu
invoke "std/encoding"
invoke "std/io"
invoke "sello"

main = ->
  datos = encoding::bytes("PenguScript")
  io::println(sello::sha256(datos).to_hex())

  mac = sello::hmac(sello::Algorithm::Sha256, encoding::bytes("clave"), datos)
  if mac.is_ok()
    io::println(mac.value().to_hex())

  identificador = sello::uuid_v4()
  if identificador.is_ok()
    io::println(identificador.value().to_string())
```

El ejemplo completo está en [`examples/demo.pengu`](examples/demo.pengu). Se
ejecuta con:

```sh
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
```

## API

El contrato de F10.0 está en
[`docs/libraries.md`](../../docs/libraries.md#962-sello--criptografía). La
referencia generada con `pengu doc` está en [`docs/api.md`](docs/api.md).

- `Algorithm`: `Sha256`, `Sha512` y `Sha3_256`, con `name()`, `digest_size()` y
  `block_size()`.
- `Digest`: `algorithm`, `bytes`, `len`, `is_empty`, `to_hex`, `to_base64`,
  `equals_ct` y `digest_from_hex(algorithm, texto)`.
- `Secret`: `secret_from_bytes`, `bytes`, `len`, `is_empty`,
  `constant_time_eq`, `copy_to` y `zeroize`.
- `Uuid`: `uuid_parse`, `uuid_v4`, `uuid_v7`, `uuid_v7_at`,
  `UuidV7Generator`, `to_string`, `version`, `variant`, `is_nil` y `bytes`.
- `hash`, `sha256`, `sha512`, `sha3_256`.
- `hmac`, `hkdf`, `pbkdf2`, `constant_time_eq`, `zeroize`.
- `random_bytes`, `random_secret`.
- `ErrorKind` / `Error` con `invalid_length`, `invalid_key`,
  `invalid_iterations`, `invalid_output_length`, `invalid_encoding`,
  `entropy_unavailable`, `invalid_uuid`, `backend_unavailable` y
  `backend_failure`.

`DigestResult`, `BytesResult`, `SecretResult` y `UuidResult` son resultados
concretos con `is_ok`, `is_err`, `value`, `error` y, cuando aplica, `value_or`.
No hay excepciones del lenguaje.

### Diferencias de forma respecto al contrato F10.0

El codegen de C++ emite los métodos dentro de la definición de cada rune. Un
método no puede devolver un resultado que aún no está completo, así que las
operaciones que construyen un resultado se exponen como funciones libres:

- `digest_from_hex(algorithm, texto)` en lugar de `Digest::from_hex`.
- `secret_from_bytes(bytes)` en lugar de `Secret::from_bytes`.
- `uuid_parse(texto)`, `uuid_v4()` y `uuid_v7()` en lugar de métodos estáticos.
- `UuidV7Generator(millis, contador)` usa el constructor; el generador conserva
  `next()` como método mut.

La semántica es la del contrato: mismas entradas, mismas salidas y mismos
errores. No se promete una API distinta.

### SHA-3 y HMAC

`hmac` admite SHA-256, SHA-512 y SHA3-256. Para SHA3-256 usa la tasa de 1088
bits (136 bytes) como tamaño de bloque, que es el valor que corresponde a
HMAC-SHA3. Los vectores oficiales de RFC 4231 cubren SHA-256 y SHA-512; la
implementación de SHA3-256 se contrasta con FIPS 202.

## Límites explícitos

- SHA-256, SHA-512 y SHA3-256 siguen FIPS 180-4 y FIPS 202. HMAC sigue
  RFC 2104/FIPS 198-1; HKDF sigue RFC 5869; PBKDF2 sigue RFC 8018.
- `hkdf` admite longitudes entre 0 y `255 * digest_size`. `pbkdf2` exige
  `iterations >= 1` y `length >= 1`. Los valores fuera de rango son errores, no
  límites silenciosos.
- La comparación en tiempo constante compara la longitud primero. La longitud
  no se considera secreta; el contenido nunca se cortocircuita por un byte
  distinto. No se promete inmunidad formal a canales laterales del compilador,
  la CPU o el sistema operativo.
- `zeroize` usa una primitiva del runtime que impide el borrado muerto y deja
  el vector a cero. No puede borrar copias que el usuario ya haya hecho;
  `Secret::zeroize` además vacía el buffer del secreto.
- La entropía viene del sistema: `/dev/urandom` en Unix y
  `BCryptGenRandom` en Windows. No hay PRNG propio, semilla global ni fallback
  a `std/random`. Si la fuente falla, `random_bytes` devuelve
  `entropy_unavailable`.
- Los UUID siguen RFC 9562. `uuid_v4` usa 122 bits aleatorios; `uuid_v7` usa
  tiempo Unix en milisegundos, 12 bits de `rand_a` y 62 bits de `rand_b`.
  `UuidV7Generator` mantiene la monotonía dentro del mismo milisegundo con un
  contador de 12 bits y no usa estado global.
- Los mensajes de error nunca incluyen claves, contraseñas, sales ni material
  secreto.
- TLS, AES y firmas no se implementan a mano. No hay promesa de seguridad sobre
  código nativo porque este paquete no lo contiene.

### JavaScript y enteros de 64 bits

El backend JavaScript representa `int64_t`/`uint64_t` con `BigInt` en el modo
por defecto. SHA-512, SHA3-256, HMAC-SHA512 y PBKDF2/HKDF con SHA-512 dependen
de esa representación exacta. Con `--int64 number` los valores por encima de
2^53 pierden precisión; no se anuncia paridad para los algoritmos de 64 bits en
ese modo. SHA-256, HMAC-SHA256, HKDF-SHA256, PBKDF2-SHA256, la comparación
constante, `zeroize` y los UUID funcionan en ambos modos.

## Tests y benchmarks

```sh
cd packages/sello
pengu test .
pengu run --target js tests/sello.test.pengu
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
pengu run benchmarks/bench.pengu
pengu audit
```

La suite cubre FIPS 180-4, FIPS 202, RFC 4231, RFC 5869, RFC 8018 y RFC 9562,
además de entradas vacías y largas, chunking, longitudes inválidas, comparación
constante, borrado, entropía no disponible, formato/versión/variante de UUID e
ida y vuelta.

## Licencia

MIT.
