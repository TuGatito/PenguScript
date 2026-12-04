# sello-aes

**Binding opcional de AES-256-GCM sobre [OpenSSL](https://www.openssl.org/)
(Apache-2.0) para `sello`.** No es una librería pura: la criptografía es código
nativo de OpenSSL y el paquete solo entra en el plan de compilación si el
proyecto lo declara.

`sello` cubre hashes, HMAC, KDF, entropía y UUID en PenguScript puro. AES no se
implementa a mano en el núcleo: este binding usa EVP de OpenSSL 3 para ofrecer
AEAD con clave, nonce, AAD y tag explícitos. La API pública no expone `raw<T>`
ni `unsafe`; la frontera nativa y sus límites están documentados aquí.

## Problema

Una aplicación necesita cifrar mensajes con confidencialidad e integridad, y
detectar cualquier alteración del ciphertext, del AAD, del nonce o del tag.
`sello-aes` entrega AES-256-GCM con tamaños fijos en los tipos, errores
estables y ninguna promesa de seguridad sobre OpenSSL. No hay ECB, CBC sin
autenticación ni modos obsoletos: el único modo expuesto es AEAD.

## Uso

```pengu
invoke "std/encoding"
invoke "std/io"
invoke "sello-aes"

main = ->
  clave = sello_aes::key_from_bytes(encoding::hex_to_bytes("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f").value())
  nonce = sello_aes::nonce_random()
  if clave.is_err() or nonce.is_err()
    io::eprintln("no se pudo preparar clave o nonce")
  else
    mensaje = encoding::bytes("mensaje secreto")
    aad = encoding::bytes("cabecera")
    sellado = sello_aes::encrypt(clave.value(), nonce.value(), aad, mensaje)
    if sellado.is_ok()
      io::println("ciphertext: " + encoding::hex_bytes(sellado.ciphertext()))
      io::println("tag: " + sellado.tag().to_hex())
      abierto = sello_aes::decrypt(clave.value(), nonce.value(), aad, sellado.ciphertext(), sellado.tag())
      if abierto.is_ok()
        io::println(encoding::from_bytes(abierto.value()).value_or("<no utf-8>"))
```

El ejemplo completo está en [`examples/demo.pengu`](examples/demo.pengu):

```sh
pengu run examples/demo.pengu
pengu run examples/pipeline.pengu            # sello + AES + eco
```

Este paquete es `kind = "cpp"`: no tiene paridad JavaScript. Un proyecto
`--target js` no puede invocarlo (E0812); la divergencia está registrada en
[`docs/javascript.md`](../../docs/javascript.md).

## API

La referencia generada con `pengu doc` está en [`docs/api.md`](docs/api.md).
El contrato de F10.0 está en
[`docs/libraries.md`](../../docs/libraries.md#962-sello--criptografía).

- `AesKey`: `array<uint8_t, 32>`, con `bytes()`, `len()`, `is_empty()` y
  `zeroize()`.
- `Nonce`: `array<uint8_t, 12>`, con `bytes()`, `len()`, `is_empty()` y
  `to_hex()`.
- `GcmTag`: `array<uint8_t, 16>`, con `bytes()`, `len()`, `is_empty()` y
  `to_hex()`.
- `key_from_bytes(vector<byte>) -> KeyResult`: exige exactamente 32 bytes.
- `nonce_from_bytes(vector<byte>) -> NonceResult`: exige exactamente 12 bytes.
- `nonce_random() -> NonceResult`: 12 bytes de la entropía de `sello`.
- `tag_from_bytes(vector<byte>) -> TagResult`: exige exactamente 16 bytes.
- `encrypt(key, nonce, aad, plaintext) -> SealResult`: ciphertext y tag.
- `decrypt(key, nonce, aad, ciphertext, tag) -> OpenResult`: plaintext o
  `authentication_failed`.
- `AesGcm(key)`: contiene la clave; `key_len()`, `encrypt(...)` y `decrypt(...)`.
- `backend_major()`, `backend_version()`: versión de OpenSSL con la que se
  compiló el shim y versión enlazada en tiempo de ejecución.
- `AeadErrorKind`: `invalid_key`, `invalid_nonce`, `invalid_tag`,
  `authentication_failed`, `input_too_large`, `entropy_unavailable` y
  `backend_failure`.

`SealResult`, `OpenResult`, `KeyResult`, `NonceResult` y `TagResult` son
resultados concretos con `is_ok`, `is_err`, `value`/`ciphertext`/`tag` y
`error`. No hay excepciones del lenguaje.

### Nombres respecto al contrato F10.0

`seal` es una palabra clave de PenguScript, así que las operaciones se llaman
`encrypt` y `decrypt`; la semántica es la de `seal(nonce, aad, plaintext)` y
`open(nonce, aad, ciphertext)` del contrato. `AesGcm` conserva la forma del
contrato y la clave, el nonce y el tag son tipos explícitos. Los errores son
propios del binding (`AeadErrorKind`), no se añaden códigos al núcleo puro de
`sello`.

## Seguridad

- **Un nonce por mensaje y clave.** Reutilizar un nonce GCM con la misma clave
  filtra el keystream y permite falsificar mensajes. `nonce_random()` existe
  para ese uso; no hay contador global ni estado compartido. La biblioteca no
  puede detectar reutilización por sí sola.
- **La autenticación cubre ciphertext, AAD, nonce y tag.** Cambiar cualquiera
  de ellos hace que `decrypt` devuelva `authentication_failed` y ningún
  plaintext. El tag se verifica dentro de OpenSSL antes de liberar el buffer.
- **AAD explícita.** El AAD no se cifra, pero se autentica. Si un protocolo
  usa cabeceras como AAD, el receptor debe reconstruirlas exactamente.
- **Solo AEAD.** No hay ECB, CBC, CTR, GCM con tag truncado ni modos
  obsoletos. El tag siempre mide 16 bytes y el nonce 12.
- **La clave no se deriva.** `key_from_bytes` acepta material ya derivado; usa
  `sello::hkdf` o `sello::pbkdf2` para obtenerlo.
- **Sin promesa de canal lateral.** La garantía es funcional y de uso de EVP;
  no se promete inmunidad formal a canales laterales de OpenSSL, la CPU o el
  sistema operativo.
- `AesKey::zeroize()` borra la copia local mediante la primitiva de `sello`,
  pero no puede borrar copias que el runtime, OpenSSL o el llamador ya hayan
  hecho. No se ofrece zeroize para nonce ni tag porque no son secretos.

## Límites

- Longitudes fijas: clave de 32 bytes, nonce de 12 y tag de 16. Cualquier otra
  longitud se rechaza al construir el tipo (`invalid_key`, `invalid_nonce` o
  `invalid_tag`).
- El ciphertext mide lo mismo que el plaintext. El tag viaja aparte y no se
  concatena implícitamente.
- Una entrada que no quepa en el cálculo de tamaño del shim es
  `input_too_large`. Un fallo de OpenSSL que no sea de autenticación es
  `backend_failure`.
- Los mensajes de error no incluyen claves, plaintext ni material secreto.
- No hay callbacks, hilos propios, estado global ni retención de punteros. Cada
  operación crea y libera su propio `EVP_CIPHER_CTX`.

## Frontera nativa

- OpenSSL es código nativo: puede retener memoria y violar sus propias reglas.
  PenguScript no promete seguridad sobre OpenSSL.
- El shim asigna y libera toda la memoria temporal. PenguScript copia el
  ciphertext/plaintext a un `ffi::CString`; no se expone ningún puntero,
  `raw<T>` ni `extern` en la API pública.
- La entrada cruza como `string` binario con longitud explícita, no como texto
  UTF-8. La salida cruza como hexadecimal para que el buffer no dependa de un
  terminador NUL intermedio.
- OpenSSL es thread-safe para contextos independientes; el binding no comparte
  contextos ni almacena estado entre llamadas. No hay garantía sobre políticas
  globales de OpenSSL (proveedores, FIPS o configuración del sistema).
- Plataforma probada: Linux x86-64 con GCC/Clang (LP64) y OpenSSL 4.0.3 del
  sistema. El shim exige la API EVP de OpenSSL 3.0 o posterior; no se ha
  validado MSVC, Windows, macOS ni otras arquitecturas.

## Metadata del upstream

- Upstream de referencia: `openssl`, versión `3.0.0` (mínimo de la API EVP).
- Fuente: `https://www.openssl.org/source/openssl-3.0.0.tar.gz`.
- Checksum declarativo:
  `sha256:59eedfcb46c25214c9bd37ed6078297b4df01d012267fe9e9eee31f61bc70536`.
- **No hay árbol vendorizado.** El paquete enlaza la biblioteca del sistema
  (`links = ["crypto"]`) y necesita cabeceras de desarrollo de OpenSSL 3 o
  posterior. `pengu audit` reporta el checksum como declarativo y no descarga
  la fuente; la versión realmente cargada se consulta con `backend_version()`.
- `bindings/sello_aes/sello_aes.d.pengu` se genera con `pengu bindgen` desde
  `native/include/sello_aes.h` y el realm nativo interno `sello_aes_native`:

  ```sh
  pengu bindgen native/include/sello_aes.h \
    --out bindings/sello_aes/sello_aes.d.pengu \
    --realm sello_aes_native --check
  ```

Para actualizar el binding: instala la versión de OpenSSL del sistema, ajusta
`[binding]` si cambia la referencia mínima, regenera el `.d.pengu`, actualiza
`[binding.generated]`, ejecuta `pengu install` y termina con `pengu audit` y
`pengu bindgen --check`.

## Tests y benchmarks

```sh
cd packages/sello-aes
pengu test .
pengu run examples/demo.pengu
pengu run benchmarks/bench.pengu
pengu audit
```

La suite cubre vectores NIST CAVS `gcmEncryptExtIV256.rsp` (AES-256, IV 96,
tag 128) con plaintext vacío, varios bloques y AAD; ida y vuelta; plaintext de
1 MiB; AAD sin plaintext; nonce determinista; clave, nonce, tag y AAD
incorrectos; ciphertext truncado; longitudes mal formadas; construcción válida;
`AesGcm`; nonce aleatorio; borrado de clave; y la versión de OpenSSL.

## Dependencia de `sello`

En este monorepositorio, los módulos invocan `../../sello/src/sello` para
reutilizar `sello::random_bytes`, `sello::zeroize` y sus convenciones. `sello`
no depende de este binding y no se duplica código nativo en la familia pura.
Una copia aislada de solo `packages/sello-aes` no incluye `sello`; para
publicarla fuera del monorepositorio habrá que declarar `sello` como
dependencia y ajustar los `invoke`.

## Licencia

Apache-2.0. OpenSSL conserva su licencia Apache-2.0 en [`LICENSE`](LICENSE); la
atribución está en [`NOTICE`](NOTICE).
