# sello-sign

**Binding opcional de firmas Ed25519 sobre [OpenSSL](https://www.openssl.org/)
(Apache-2.0) para `sello`.** No es una librería pura: la criptografía es código
nativo de OpenSSL y el paquete solo entra en el plan de compilación si el
proyecto lo declara.

`sello` cubre hashes, HMAC, KDF, entropía y UUID en PenguScript puro. Las firmas
no se implementan a mano en el núcleo: este binding usa la interfaz EVP de
OpenSSL 3 para ofrecer Ed25519 puro (RFC 8032), con semilla, clave pública y
firma explícitas. La API pública no expone `raw<T>`, `unsafe` ni `extern`; la
frontera nativa y sus límites están documentados aquí.

## Por qué OpenSSL y no libsodium

El contrato F10.0 preveía libsodium 1.0.x (ISC) para `sello-sign`. Este corte
usa OpenSSL 3 (Apache-2.0) porque `sello-aes` ya lo fija y audita como
dependencia nativa: Ed25519 está en la misma API EVP, no hace falta un segundo
árbol criptográfico ni vendorizar libsodium, y `pengu audit` conserva el mismo
upstream declarativo. La decisión está registrada en
[`docs/libraries.md`](../../docs/libraries.md). La garantía es la misma que en
`sello-aes`: el paquete no promete seguridad sobre el código nativo.

## Problema

Una aplicación necesita demostrar que un mensaje lo produjo quien posee una
semilla privada, sin compartir la semilla y sin que un tercero pueda alterar el
mensaje o la firma. `sello-sign` entrega Ed25519 detached con tamaños fijos en
los tipos, firmas deterministas, errores estables y ninguna promesa de
seguridad sobre OpenSSL. Solo hay Ed25519 puro: no hay Ed25519ph, contexto,
prehash ni ASN.1.

## Uso

```pengu
invoke "std/encoding"
invoke "std/io"
invoke "sello-sign"

main = ->
  par = sello_sign::generate_keypair()
  if par.is_err()
    io::eprintln("clave: " + par.error().to_string())
  else
    mensaje = encoding::bytes("mensaje firmado")
    firma = sello_sign::sign(mensaje, par.value().signing_key())
    if firma.is_err()
      io::eprintln("firma: " + firma.error().to_string())
    else
      io::println("public: " + par.value().verify_key().to_hex())
      io::println("signature: " + firma.value().to_hex())
      resultado = sello_sign::verify(mensaje, firma.value(), par.value().verify_key())
      if resultado.is_valid()
        io::println("verify: ok")
      else
        io::println("verify: inválida")
```

El ejemplo completo está en [`examples/demo.pengu`](examples/demo.pengu); usa
el vector 1 de RFC 8032 para que la salida sea reproducible:

```sh
pengu run examples/demo.pengu
pengu run examples/pipeline.pengu            # sello + Ed25519 + eco
```

Este paquete es `kind = "cpp"`: no tiene paridad JavaScript. Un proyecto
`--target js` no puede invocarlo (E0812); la divergencia está registrada en
[`docs/javascript.md`](../../docs/javascript.md).

## API

La referencia generada con `pengu doc` está en [`docs/api.md`](docs/api.md).
El contrato de F10.0 está en
[`docs/libraries.md`](../../docs/libraries.md#962-sello--criptografía).

- `SigningKey`: semilla de 32 bytes, con `bytes()`, `len()`, `is_empty()`,
  `to_hex()` y `zeroize()`.
- `VerifyKey`: clave pública de 32 bytes, con `bytes()`, `len()`,
  `is_empty()` y `to_hex()`.
- `Signature`: firma de 64 bytes, con `bytes()`, `len()`, `is_empty()` y
  `to_hex()`.
- `Keypair`: par derivado; `signing_key()` y `verify_key()`.
- `signing_key_from_bytes(vector<byte>) -> SigningKeyResult`: exige 32 bytes.
- `signing_key_from_hex(string) -> SigningKeyResult`: exige 64 dígitos.
- `verify_key_from_bytes` / `verify_key_from_hex`: exigen 32 bytes.
- `signature_from_bytes` / `signature_from_hex`: exigen 64 bytes.
- `keypair_from_seed(vector<byte>) -> KeypairResult`: deriva el par de una
  semilla de 32 bytes; es determinista.
- `generate_keypair() -> KeypairResult`: 32 bytes de la entropía de `sello` y
  derivación OpenSSL.
- `public_key(SigningKey) -> VerifyKeyResult`: deriva la clave pública de una
  semilla.
- `sign(message: vector<byte>, SigningKey) -> SignatureResult`.
- `verify(message: vector<byte>, Signature, VerifyKey) -> VerifyResult`.
- `backend_major()`, `backend_version()`: versión de OpenSSL con la que se
  compiló el shim y versión enlazada en tiempo de ejecución.
- `SignErrorKind`: `invalid_seed`, `invalid_public_key`, `invalid_signature`,
  `invalid_hex`, `entropy_unavailable` y `backend_failure`.

`SigningKeyResult`, `VerifyKeyResult`, `SignatureResult`, `KeypairResult` y
`VerifyResult` son resultados concretos. `VerifyResult` distingue tres estados:
`is_ok()` significa que la operación terminó; `is_valid()` que la firma es
válida; `is_invalid()` que la operación terminó y la firma no es válida. Una
firma alterada, un mensaje distinto o una clave incorrecta son `is_invalid()`,
no un error de backend. No hay excepciones del lenguaje.

### Nombres respecto al contrato F10.0

El contrato pide `SigningKey`, `VerifyKey`, `Signature`, `generate_keypair`,
`sign` y `verify`. Los constructores son funciones libres porque el codegen de
C++ emite los métodos antes de las funciones libres y antes de las operaciones
nativas; la semántica es la del contrato. Los errores son propios del binding
(`SignErrorKind`), no se añaden códigos al núcleo puro de `sello`.

## Semántica Ed25519

- **Firma determinista.** Para la misma semilla y el mismo mensaje, la firma es
  idéntica. No hay nonce aleatorio que reutilizar ni estado por firma.
- **Firma detached.** La firma no incluye el mensaje ni la clave pública; el
  receptor debe recibir ambos por un canal que autentique la asociación.
- **Mensaje completo.** `sign` recibe el mensaje entero, incluido el vacío. El
  shim usa la interfaz one-shot de OpenSSL; no se acepta un mensaje prehasheado.
- **Sin contexto ni prehash.** No se implementan Ed25519ph ni Ed25519ctx. Si un
  protocolo necesita dominio o contexto, debe incluirlo en el mensaje antes de
  firmar.
- **Formato crudo.** La semilla son 32 bytes, la clave pública 32 y la firma 64.
  No se aceptan PEM, DER, ASN.1 ni formatos de firma inventados. Las funciones
  `*_from_hex` son solo una representación de esos bytes.

## Seguridad

- **La semilla es el secreto.** `SigningKey` contiene la semilla de 32 bytes;
  quien la obtiene puede firmar como el titular. `VerifyKey` y `Signature` no
  son secretos.
- **La verificación no autentica por sí sola al emisor.** `verify` demuestra
  que la firma corresponde al mensaje y a esa clave pública. Que la clave
  pública pertenezca a la persona esperada es responsabilidad del protocolo
  (por ejemplo, una cadena de confianza o una clave fijada de antemano).
- **Una clave pública arbitraria de 32 bytes se acepta al construir el tipo.**
  OpenSSL decide en `verify` si el punto es utilizable; una clave inválida
  produce una firma inválida o un fallo de backend, nunca una firma válida.
- **Longitudes fijas.** La semilla y la clave pública miden 32 bytes; la firma,
  64. Cualquier otra longitud se rechaza al construir el tipo
  (`invalid_seed`, `invalid_public_key`, `invalid_signature`) y también en el
  shim si se llama directamente.
- **La entropía viene de `sello`.** `generate_keypair()` pide 32 bytes a
  `sello::random_bytes`; si la entropía falla devuelve `entropy_unavailable`.
  OpenSSL no se usa como fuente de aleatoriedad para la semilla en esta API.
- **Sin promesa de canal lateral.** La garantía es funcional y de uso de EVP;
  no se promete inmunidad formal a canales laterales de OpenSSL, la CPU o el
  sistema operativo.
- `SigningKey::zeroize()` borra la copia local mediante la primitiva de
  `sello`, pero no puede borrar copias que el runtime, OpenSSL o el llamador ya
  hayan hecho. No se ofrece zeroize para clave pública ni firma porque no son
  secretos.

## Límites

- No hay generación de claves con passphrase, almacenamiento de claves,
  serialización PEM/DER, rotación ni revocación. El paquete firma y verifica
  bytes; la gestión de claves es del llamador.
- No hay callbacks, hilos propios, estado global ni retención de punteros. Cada
  operación crea y libera su propio `EVP_PKEY` y `EVP_MD_CTX`.
- Un fallo de OpenSSL que no sea una firma inválida es `backend_failure`. Los
  mensajes de error no incluyen semillas, mensajes ni firmas.
- No se promete que una clave pública Ed25519 sea válida por el simple hecho de
  medir 32 bytes. La comprobación criptográfica ocurre en `verify`.

## Frontera nativa

- OpenSSL es código nativo: puede retener memoria y violar sus propias reglas.
  PenguScript no promete seguridad sobre OpenSSL.
- El shim asigna y libera toda la memoria temporal. PenguScript copia la
  semilla, la clave, la firma y el mensaje a buffers propios; no se expone
  ningún puntero, `raw<T>` ni `extern` en la API pública.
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
- `bindings/sello_sign/sello_sign.d.pengu` se genera con `pengu bindgen` desde
  `native/include/sello_sign.h` y el realm nativo interno `sello_sign_native`:

  ```sh
  pengu bindgen native/include/sello_sign.h \
    --out bindings/sello_sign/sello_sign.d.pengu \
    --realm sello_sign_native --check
  ```

Para actualizar el binding: instala la versión de OpenSSL del sistema, ajusta
`[binding]` si cambia la referencia mínima, regenera el `.d.pengu`, actualiza
`[binding.generated]`, ejecuta `pengu install` y termina con `pengu audit` y
`pengu bindgen --check`.

## Tests y benchmarks

```sh
cd packages/sello-sign
pengu test .
pengu run examples/demo.pengu
pengu run benchmarks/bench.pengu
pengu audit
```

La suite cubre los vectores 1–3 de RFC 8032 §7.1, ida y vuelta, mensaje vacío y
de 1 MiB, firma determinista, mensaje y firma alterados, clave incorrecta,
longitudes inválidas, hexadecimal inválido, generación de pares, derivación de
la clave pública, construcción desde bytes/hexadecimal, borrado de la semilla,
la frontera nativa y la versión de OpenSSL.

## Dependencia de `sello`

En este monorepositorio, los módulos invocan `../../sello/src/sello` para
reutilizar `sello::random_bytes`, `sello::zeroize` y sus convenciones. `sello`
no depende de este binding y no se duplica código nativo en la familia pura.
Una copia aislada de solo `packages/sello-sign` no incluye `sello`; para
publicarla fuera del monorepositorio habrá que declarar `sello` como
dependencia y ajustar los `invoke`.

## Licencia

Apache-2.0. OpenSSL conserva su licencia Apache-2.0 en [`LICENSE`](LICENSE); la
atribución está en [`NOTICE`](NOTICE).
