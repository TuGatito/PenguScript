# Bindings confiables

Estado: **F11.B.1.1, metadata multi-upstream implementada en el manifiesto y
en `pengu audit`; F11.B.1.2a usa sockets del sistema, F11.B.1.2b fija OpenSSL 3
en `[binding.upstreams.openssl]` para el TLS cliente de `tinta`, F11.B.1.2c
añade el shim POSIX `tinta_server.c`, F11.B.1.2d completa el parser HTTP/1.1
(keep-alive y chunked), F11.B.2a añade redirects del cliente, F11.B.2b añade
gzip/deflate y F11.B.2c añade cookies portables con sesión nativa; F11.B.2d
añade el pool de conexiones de `ClientSession` reutilizando los handles TCP/TLS
existentes y F11.B.2e añade streaming de respuesta con esos mismos handles.
F11.B.2f añade proxy HTTP con la misma capa TCP, sin upstream ni shim nuevos.
F11.B.2g añade `CONNECT` y TLS sobre el descriptor ya conectado: amplía el
shim TLS con `tinta_tls_connect_adopted` y una transferencia interna de
propiedad desde `tinta_tcp.c`, sin upstream nuevo. F11.B.2h añade llhttp 9.5.0
vendorizado y el shim `tinta_http.c` para la línea inicial y las cabeceras de
cliente y servidor. F11.B.3a añade colas acotadas, acceptor `poll` y cierre
forzado al shim `tinta_server.c`, sin upstream nuevo; F11.B.3b conecta `umbral`
sin shims. F11.B.4a añade nghttp2 1.71.0 vendorizado, el shim `tinta_h2.c` para
el cliente HTTP/2 de un solo stream y la extensión ALPN negociada del shim TLS.
F11.B.4b añade TLS servidor OpenSSL 3 al shim `tinta_server.c` (certificado,
clave, mTLS y ALPN `http/1.1`) reutilizando el upstream OpenSSL ya fijado, sin
upstream ni `.d.pengu` nuevos aparte del propio `tinta_server.h`. F11.B.4c
añade el servidor HTTP/2 al mismo shim nghttp2 (`nghttp2_session_server_new2`,
SETTINGS, flow control y respuesta) y ALPN `h2` al TLS servidor, sin upstream
nuevo. F11.B.4d añade el pool y la multiplexación de cliente HTTP/2 sobre el
mismo `tinta_h2.c`, sin upstream nuevo. F11.B.5a añade el códec WebSocket RFC
6455 en `tinta_ws.c` y su `.d.pengu`: no hay upstream nuevo porque reutiliza
OpenSSL 3 para SHA-1, base64 y aleatoriedad, y los shims TCP/TLS/servidor
existentes. El shim no posee sockets ni hace E/S; recibe bytes y devuelve
frames, y compila con `-Wall -Wextra -Werror`. F11.B.5b añade SSE sin código
nativo nuevo: el parser y el formateador son PenguScript puro y el cliente
reutiliza los handles de `tinta_tcp.c`/`tinta_tls.c`, llhttp y nghttp2; no hay
upstream ni `.d.pengu` nuevos. F11.B.5c añade `multipart/form-data` sin código
nativo nuevo: parser, constructor y helpers de `Request` son PenguScript puro y
se ejecutan en C++ y JavaScript; el transporte sigue siendo el existente.
F11.B.5d1 añade respuesta de servidor en vivo HTTP/1.1/TLS sin código nativo
nuevo: `ResponseWriter` usa `tinta_server_write` (que ya bloquea con timeout y
detecta `EPIPE`/`ECONNRESET`) y el framing chunked/fijo vive en PenguScript.
F11.B.5d2 añade streaming de respuesta sobre HTTP/2 en el shim nghttp2
existente: `tinta_h2_server_begin`, `tinta_h2_server_write` y
`tinta_h2_server_end` envían HEADERS y DATA con flow control real, sin upstream
nuevo, y regeneran `tinta_h2.d.pengu`. F11.B.5d3 añade el streaming de
petición HTTP/1.1 sin código nativo nuevo: `RequestWriter` usa los mismos shims
TCP/TLS y el parser existente; el streaming de petición HTTP/2 queda para
B.5d4. F11.B.6a añade Brotli 1.2.1 y Zstandard 1.6.0 vendorizados para la
decodificación del cliente. F11.B.6b añade ngtcp2 1.26.0 y nghttp3 1.19.0
vendorizados, el shim `tinta_h3.c`, el `.d.pengu` `tinta_h3.d.pengu` y el
servidor HTTP/3. F11.B.6c añade el cliente HTTP/3 al mismo shim y al mismo
`.d.pengu`, sin upstream nuevo: TLS 1.3 con verificación obligatoria, SNI,
ALPN `h3`, QUIC, QPACK, trailers, GOAWAY/RST y límites. El reactor libuv
completo, el pool/multiplexación HTTP/3 y WebSocket sobre HTTP/2 siguen
pendientes.**

HTTP/3 usa una frontera distinta de las anteriores: ngtcp2 1.26.0 y
nghttp3 1.19.0 se vendorizan completos en lo que se compila (`lib/` y el
backend `crypto/ossl`), con `COPYING`, `TINTA-VENDOR.md` y checksum de árbol.
El backend OpenSSL de ngtcp2 requiere OpenSSL >= 3.5 por la API QUIC TLS
(`SSL_set_quic_tls_cbs`); la unidad `tinta_crypto_ossl_build.c` se compila
vacía en toolchains anteriores para que `tinta` conserve HTTP/1.1/HTTP/2 y
devuelva `http3_unsupported` al ligar HTTP/3. No se enlazan `libngtcp2` ni
`libnghttp3` del sistema, no se descargan fuentes en build y no hay scripts de
instalación. La propiedad, los buffers y los límites se documentan en
`docs/libraries.md` §10.11.36–§10.11.37 y en el README de `tinta`. El cliente
usa la misma frontera: handles opacos, campos hexadecimales y liberación
explícita del resultado; no cruza punteros, `raw<T>` ni `unsafe` al código
PenguScript.

Este documento define qué debe demostrar un binding de PenguScript antes de
considerarse confiable. No sustituye a `docs/ffi.md`, que explica la mecánica
de `.d.pengu`, `pengu bindgen` y el codegen; aquí se fija qué se puede
prometer, qué no y cómo se verifica.

Un binding es una frontera de confianza: el código nativo puede retener
punteros, violar sus propias reglas o cambiar de comportamiento entre versiones.
La promesa de PenguScript alcanza al código PenguScript y a la frontera
documentada, nunca al interior de la biblioteca nativa.

## 1. Qué promete un binding

Un binding confiable se compromete a:

- fijar el nombre, la versión y, cuando exista, el checksum del upstream;
- generar un `.d.pengu` reproducible y verificable con `pengu bindgen --check`;
- probar el ABI que cruza la frontera (`sizeof`, `alignof`, `offsetof`);
- documentar propiedad, vida, nulabilidad, callbacks, buffers y errores;
- marcar explícitamente la parte `unsafe`;
- declarar plataformas, compilador y versión nativa probadas;
- no ejecutar scripts de instalación.

No promete:

- que el código C/C++ sea seguro o esté libre de UB;
- que la biblioteca nativa no retenga punteros después de una llamada;
- que el layout de bitfields sea idéntico en todos los compiladores;
- que una versión distinta del upstream mantenga la misma ABI;
- que el binding sea una librería pura de PenguScript.

Un binding que oculta su frontera nativa no es confiable, aunque compile.

## 2. Identidad y fijación del upstream

Todo binding declara su upstream en la tabla `[binding]` de `pengu.toml`. La
tabla solo se admite en paquetes `kind = "cpp"`, `"js"` o `"hybrid"`; un
paquete `"pengu"` que la declare es E0310.

```toml
[package]
name = "bridge"
version = "0.1.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[binding]
upstream = "bridge"
version = "1.2.3"
source = "https://example.com/bridge-1.2.3.tar.gz"
checksum = "sha256:0000000000000000000000000000000000000000000000000000000000000000"
vendored = "vendor/bridge"   # opcional

[binding.generated]
"bindings/bridge/bridge.d.pengu" = "sha256:0000000000000000000000000000000000000000000000000000000000000000"
```

Campos obligatorios de `[binding]`:

- **`upstream`**: nombre exacto del upstream (`raylib`, `raygui`, `sqlite`,
  `webui`…), sin rebautizarlo como librería pura;
- **`version`**: versión o tag del upstream que se enlaza;
- **`source`**: URL, commit o paquete del que procede;
- **`checksum`**: SHA-256 en formato `sha256:<64 hex>`.

Campos opcionales:

- **`vendored`**: directorio relativo con la fuente upstream copiada en el
  paquete. No se admiten rutas absolutas ni `..`, y el directorio debe ser real,
  no un enlace simbólico.

`[binding.generated]` es obligatorio y declara al menos un `.d.pengu`
comprometido. Cada clave es una ruta relativa terminada en `.d.pengu` y cada
valor su SHA-256.

### Qué verifica `pengu audit` y qué es declarativo

- **Con `vendored`**, `checksum` es el checksum del **árbol vendorizado**, con
  el mismo algoritmo determinista que `pengu.lock`. `pengu audit` recalcula el
  árbol y falla con E0326 si cambió. Esto fija exactamente la fuente que se
  compila, no solo una URL.
- **Sin `vendored`**, `checksum` es el checksum publicado del artefacto
  upstream. `pengu audit` **no descarga** la fuente y no puede verificarlo:
  valida el formato y lo reporta como **declarativo**. La honestidad del valor
  depende del binding; el audit no la convierte en una garantía.
- **`[binding.generated]`** se verifica siempre que la tabla exista: el archivo
  debe existir, ser un archivo regular (no un enlace) y coincidir byte a byte
  con su SHA-256. Si falta o cambió, E0326 con el esperado y el actual.
- `pengu audit` **no regenera** los enlaces: para eso está
  `pengu bindgen --check`. Tampoco inspecciona la cabecera, el ABI, los símbolos
  de una `.so`/`.dll` ni las flags de compilación.

El lock del paquete sigue protegiendo el contenido del binding (incluido su
`pengu.toml`, la fuente vendorizada y los `.d.pengu`); `[binding]` añade la
fijación del upstream. Un paquete `kind = "cpp"` que no declare `[binding]` no
se considera un binding auditado: el compilador no puede adivinar si es un
binding o una librería nativa propia.

Para actualizar un binding: regenera el `.d.pengu`, recalcula su SHA-256
(`sha256sum <archivo>`), actualiza `[binding.generated]`, ejecuta `pengu install`
para refrescar el hash del manifiesto en el lock y termina con `pengu audit` y
`pengu bindgen --check`. Si el árbol vendorizado cambió, `pengu audit` muestra
el valor `actual:` que debe fijarse en `checksum`.


### 2.1 Bindings agregados: varios upstreams

`tinta` no envuelve una sola biblioteca: su capa nativa usa hoy OpenSSL,
llhttp y zlib, y el contrato reserva libuv, nghttp2, nghttp3, ngtcp2 y,
opcionalmente, Brotli, Zstandard y c-ares. Un único `[binding].checksum` no
puede representar ese árbol: ocultaría
qué versión de qué upstream se compila. F11.B.1.1 implementa la forma agregada,
compatible con el parser TOML actual y con `pengu audit`.

#### Forma implementada

```toml
[package]
name = "tinta"
version = "0.2.0"
type = "lib"
kind = "hybrid"
license = "Apache-2.0 AND MIT AND BSD-3-Clause AND Zlib"
entry = "src/tinta.pengu"

[binding]
# Sin upstream único: los upstreams viven en subtablas con nombre.

[binding.upstreams.openssl]
upstream = "openssl"
version = "3.6.5"
source = "https://github.com/openssl/openssl/releases/tag/openssl-3.6.5"
checksum = "sha256:<64 hex verificados en B.1>"
license = "Apache-2.0"
vendored = "vendor/openssl"

[binding.upstreams.libuv]
upstream = "libuv"
version = "1.53.0"
source = "https://github.com/libuv/libuv/releases/tag/v1.53.0"
checksum = "sha256:<64 hex verificados en B.1>"
license = "MIT"
vendored = "vendor/libuv"

[binding.upstreams.llhttp]
upstream = "llhttp"
version = "9.5.0"
source = "https://github.com/nodejs/llhttp/releases/tag/release/v9.5.0"
checksum = "sha256:<64 hex verificados en B.1>"
license = "MIT"

[binding.generated]
"bindings/tinta/tinta.d.pengu" = "sha256:<64 hex del archivo generado>"
```

Los valores entre `<>` son marcadores de esquema, **no checksums publicados**.
La metadata multi-upstream ya es válida en el manifiesto, pero `tinta` no
declara esta tabla hasta que exista su código nativo en B.1.2 y cada entrada
tenga su tag/commit y su SHA-256 real.

#### Reglas de esquema

- Se usan subtablas con nombre (`[binding.upstreams.<id>]`) y no arrays de
  tablas (`[[binding.upstreams]]`): el parser de `pengu.toml` solo admite el
  subconjunto TOML documentado en `docs/packages.md`, y una lista de tablas
  quedaría fuera de él.
- El `<id>` es estable, en minúsculas, y no sustituye al campo `upstream`: es
  la clave de la tabla y el nombre legible del upstream. El campo `upstream`
  conserva el nombre oficial. Un `<id>` vacío o con caracteres fuera de
  `[a-z0-9_-]` es E0310; un id repetido lo rechaza el parser TOML con E0309
  porque una tabla no se puede definir dos veces.
- Cada entrada exige `upstream`, `version`, `source`, `checksum` y `license`.
  `vendored` sigue siendo opcional y relativo al paquete.
- Cada `checksum` es independiente. No existe un campo `checksum` agregado ni
  un checksum que cubra varios upstreams; el checksum de cada árbol es el que
  `pengu audit` recalcula.
- `license` es un identificador SPDX de la lista cerrada de
  [`docs/libraries.md`](libraries.md#93-política-de-licencias): `MIT`,
  `BSD-2-Clause`, `BSD-3-Clause`, `Apache-2.0`, `ISC` o `Zlib`. Cualquier otro
  valor es E0310. Si un upstream es dual, se declara la opción elegida:
  Zstandard se fija como `BSD-3-Clause`, nunca como `GPL-2.0`.
- `upstream`, `version`, `source` y `license` no pueden estar vacíos;
  `checksum` debe ser `sha256:<64 hex en minúscula>`. `pengu audit` no descarga
  `source`, solo valida su presencia.
- `[binding.generated]` sigue siendo global al paquete: un `.d.pengu` puede
  declarar símbolos de varios upstreams y se verifica una sola vez. Si en el
  futuro un upstream necesitara su propio `.d.pengu`, se añadirá una ruta más a
  la misma tabla, no un checksum opaco.
- El paquete declara `license` con una expresión SPDX agregada
  (`Apache-2.0 AND MIT AND BSD-3-Clause AND Zlib`). Esa expresión describe el
  conjunto; la licencia concreta de cada upstream queda en su subtabla.

#### Compatibilidad y ambigüedad

Hay exactamente dos formas válidas:

1. **Binding simple (compatibilidad):** `[binding]` con `upstream`, `version`,
   `source` y `checksum`, sin `[binding.upstreams]`. Es la forma actual y sigue
   funcionando sin cambios.
2. **Binding agregado:** `[binding]` sin campos de upstream y al menos una
   subtabla `[binding.upstreams.<id>]`.

Es `E0310` (manifiesto inválido) mezclar las dos formas en el mismo binding,
declarar un binding agregado sin ningún upstream, dejar una entrada sin
`checksum`/`license`, usar una `license` fuera de la lista o un `<id>` inválido
o vacío. Un id repetido se detecta antes, en el parser TOML, con `E0309`. Un
checksum con formato incorrecto sigue siendo `E0310`; una discrepancia con el
disco sigue siendo `E0326` (integridad del binding). No se añaden códigos nuevos
para esta metadata.

#### Qué hace `pengu audit`

- Recorre cada entrada de `[binding.upstreams.<id>]` por separado y recalcula el
  árbol vendorizado de cada una.
- Reporta el resultado por upstream:
  `binding multi-upstream: openssl 3.6.5 (árbol vendorizado íntegro); libuv
  1.53.0 (checksum de upstream declarativo (no se descarga)); …; N/N archivo(s)
  generado(s) íntegro(s)`.
- Falla con `E0326` indicando el `<id>` y el upstream afectado si falta el
  árbol, cambió el checksum o el `.d.pengu` no coincide.
- No descarga fuentes ni convierte un checksum declarativo en una garantía.
  La diferencia entre “vendorizado” y “declarativo” se conserva por upstream.
- Mantiene el comportamiento y el resumen actuales para bindings simples: los
  paquetes existentes (`bruma-yaml`, `sello-aes`, `sello-sign`, `sello-tls`) no
  cambian.

#### Atribución y licencias

Cada upstream conserva su `LICENSE` en el árbol vendorizado o en
`licenses/<id>.txt`. OpenSSL exige además `NOTICE`. El paquete publica un
`NOTICE` agregado con la atribución visible y el README enumera upstream,
versión, licencia y rol. `pengu audit` verifica checksums y árboles; la
presencia y la compatibilidad de `LICENSE`/`NOTICE` es una puerta de revisión y
de tests, no una promesa que el audit actual ya implemente.

#### Estado de implementación

F11.B.1.1 implementa el parseo, la validación y la auditoría por upstream de
`[binding.upstreams.<id>]`; los tests cubren manifiesto válido, mezcla de
formas, licencia, checksum, ids, árbol vendorizado, fuente ausente y checksum
declarativo. F11.B.1.2a convierte `tinta` en un paquete híbrido con un shim TCP
propio sobre sockets POSIX. F11.B.1.2b añade el shim TLS cliente y declara
`[binding.upstreams.openssl]` con OpenSSL 3.0.0, licencia Apache-2.0 y el mismo
checksum declarativo que `sello-tls`; no hay árbol vendorizado. F11.B.1.2c
añade el shim de servidor `tinta_server.c` sobre sockets POSIX: solo liga,
acepta y transporta bytes, con handles opacos y timeouts. Los `.d.pengu` de los
tres shims iniciales viven en `bindings/tinta/`, se verifican con `pengu bindgen
--check` y se fijan en `[binding.generated]`. F11.B.1.2d añade keep-alive
secuencial, HTTP/1.0 mínimo, timeout idle, límite de peticiones y chunked con
extensiones y trailers; el parser sigue en PenguScript y el shim C solo
transporta bytes. F11.B.2a añade `RedirectPolicy` en el núcleo portable y el
bucle de redirects en el cliente C++. F11.B.2b añade el shim
`tinta_zlib.c` sobre zlib: decodifica gzip y deflate con handles opacos,
verifica CRC/tamaño de gzip y aplica `max_body` al cuerpo descomprimido. El
cuarto `.d.pengu`, `bindings/tinta/tinta_zlib.d.pengu`, también se verifica y se
fija en `[binding.generated]`. `[binding.upstreams.zlib]` declara zlib 1.4,
licencia `Zlib`, URL oficial y el SHA-256 real del tarball; se enlaza la zlib
del sistema con `links = ["z"]` y no hay árbol vendorizado. F11.B.2c añade
cookies portables (`Cookie`, `CookieJar`, `SameSite`, parser `Set-Cookie`) y
`ClientSession` sobre el cliente C++; no introduce código nativo, upstream ni
`.d.pengu` nuevos. F11.B.2d añade el pool de conexiones keep-alive de
`ClientSession`: reutiliza handles ya abiertos de `tinta_tcp.c` y
`tinta_tls.c`, los valida por generación y los cierra de forma idempotente. No
expone punteros, `raw<T>` ni `unsafe`, no añade shims, upstreams ni `.d.pengu`,
y no promete seguridad sobre el socket nativo. F11.B.2e añade streaming de
respuesta: `ResponseStream` conserva el token opaco del handle y `HttpStream`
expone `detach()` para transferir la conexión al pool sin cerrarla; el parser
incremental (`client_stream.pengu`) sigue en PenguScript y no añade shims,
upstreams ni `.d.pengu`. El pool usa el mismo contrato de handles y no comparte
el socket con otra sesión. F11.B.2f añade el proxy HTTP para `http://`: conecta
con `tinta_tcp.c`, envía el request-target absoluto y conserva el `Host` del
destino; no añade `CONNECT`, TLS contra el proxy, autenticación de proxy ni
variables de entorno. F11.B.2g añade el túnel `CONNECT` para `https://`: el
shim TCP transfiere el descriptor conectado al shim TLS
(`tinta_tcp_detach_fd`, interno), el shim TLS hace SNI y verificación de cadena
y nombre igual que en una conexión directa (`tinta_tls_connect_adopted`) y es
el único dueño del descriptor. Si el handshake falla, el shim TLS cierra el
socket; un handle TCP inventado o ya transferido devuelve `closed` sin
desreferenciar. TLS contra el proxy (`Https`) devuelve `proxy_tls_unsupported`;
`Proxy-Authorization` sigue rechazado. El servidor no añade
ningún upstream externo: no hay TLS servidor, event loop ni pool. No se publica
un checksum agregado ni se presenta la capa nativa como código puro. `NOTICE`,
`licenses/openssl.txt` y `licenses/zlib.txt` conservan la atribución de cada
upstream. F11.B.2h añade `[binding.upstreams.llhttp]` con llhttp 9.5.0, licencia
`MIT` y `vendored = "third_party/llhttp"`; es el primer upstream de `tinta`
que se audita como árbol vendorizado íntegro, no como checksum declarativo. El
shim `native/src/tinta_http.c` parsea la línea inicial y las cabeceras de
cliente y servidor con llhttp y se fija en
`bindings/tinta/tinta_http.d.pengu`; el cuerpo y el chunked siguen en
PenguScript en este corte. `licenses/llhttp.txt` y `NOTICE` conservan la
atribución. F11.B.3a añade al shim `tinta_server.c` colas acotadas con
`pthread_mutex`/`cond`, un acceptor `poll` y cierre forzado que despierta
lecturas con `shutdown`; F11.B.3b no añade shims. No se incorpora libuv ni un
upstream nuevo: el reactor no bloqueante completo sigue pendiente y se
documenta como límite. `bindings/tinta/tinta_server.d.pengu` se regenera con
`pengu bindgen` y su SHA-256 se actualiza en `[binding.generated]`; la API
pública no expone `raw<T>`, `unsafe` ni `extern`. F11.B.4a añade
`[binding.upstreams.nghttp2]` con nghttp2 1.71.0, licencia `MIT` y
`vendored = "third_party/nghttp2"`; se audita como árbol vendorizado íntegro.
El shim `native/src/tinta_h2.c` usa nghttp2 para HEADERS/DATA, HPACK, SETTINGS,
flow control, trailers, GOAWAY y RST_STREAM, y se fija en
`bindings/tinta/tinta_h2.d.pengu`. Desde B.4c la misma cabecera expone
`tinta_h2_server_attach`, `tinta_h2_server_next`, `tinta_h2_server_field`,
`tinta_h2_server_respond`, `tinta_h2_server_goaway` y
`tinta_h2_server_transport_closing`; las sesiones se validan por generación y
se liberan con el cierre de la conexión. El shim de transporte incluye
`tinta_h2.h` para liberar la sesión al cerrar el socket, sin exponer punteros. El shim TLS amplía su resultado con el ALPN
negociado y una función `tinta_tls_connect_negotiated` para exigir `h2` o
aceptar `h2,http/1.1`; el ALPN `http/1.1` histórico se conserva. La release
oficial de nghttp2 espera un `config.h` generado; `third_party/nghttp2/nghttp2_posix.c`
es un envoltorio de build de este paquete que declara las funciones POSIX de
red que ese `config.h` habría activado, sin modificar las fuentes de `lib/`.
`licenses/nghttp2.txt`, `COPYING` y `NOTICE` conservan la atribución. F11.B.5d1
no añade funciones al shim: la escritura incremental HTTP/1.1 usa
`tinta_server_write` con el handle de la conexión y el estado/framing se
mantiene en PenguScript. F11.B.5d2 sí amplía `tinta_h2.h` con el proveedor DATA
diferido y las tres operaciones de respuesta por bloques; `tinta_h2.d.pengu`
se regenera con `pengu bindgen` y su SHA-256 se actualiza en
`[binding.generated]`. F11.B.5d4 amplía la misma cabecera con
`tinta_h2_client_submit_stream`, `tinta_h2_client_write_stream` y
`tinta_h2_client_end_stream`, y declara
`TINTA_H2_CLIENT_REQUEST_STREAMING_ENABLED = 1`. La petición usa un único
proveedor DATA diferido por stream: el bloque del llamador solo vive durante la
llamada síncrona, no hay cola de aplicación y nghttp2 aplica flow control y
`SETTINGS_MAX_FRAME_SIZE`. `tinta_h2.d.pengu` se regenera con
`pengu bindgen` y su SHA-256 se actualiza en `[binding.generated]`. El shim
compila con `-Wall -Wextra -Werror`; el streaming h2 de respuesta y de petición
se ejecuta contra nghttp2 y no se simula. La API pública no expone punteros,
`raw<T>`, `unsafe` ni `extern`; los handles se validan por generación y se
liberan con `tinta_h2_close`/`tinta_h2_client_close`.

F11.B.6a amplía `tinta_zlib.h`/`tinta_zlib.c` sin cambiar sus firmas: el enum
de codificación añade `TINTA_ZLIB_BROTLI = 3` y `TINTA_ZLIB_ZSTD = 4`. El shim
sigue entregando handles opacos y buffers hexadecimales; no se exponen
punteros, `raw<T>`, `unsafe` ni `extern` nuevos. Brotli 1.2.1 (MIT) se
vendoriza en `third_party/brotli` y Zstandard 1.6.0 (BSD-3-Clause, nunca
GPL-2.0) en `third_party/zstd`; de cada árbol solo se compilan las fuentes de
decodificación. `[binding.upstreams.brotli]` y `[binding.upstreams.zstd]` fijan
versión, fuente, licencia y checksum del árbol vendorizado; `licenses/brotli.txt`,
`licenses/zstd.txt`, los `LICENSE` vendorizados y `NOTICE` conservan la
atribución. Se compilan las fuentes vendorizadas en lugar de enlazar las
bibliotecas del sistema para que CI no dependa de headers de desarrollo
externos; no se ejecuta ningún script de instalación. El único parche de build
es `ZSTD_DISABLE_ASM` en `portability_macros.h`, documentado en
`TINTA-VENDOR.md`, porque el plan nativo solo compila `.c` y no la variante
`.S`. `[binding.generated]` no cambia porque las firmas del shim no cambian;
`pengu bindgen --check` y `pengu audit` lo verifican.

F11.B.6d amplía la misma frontera con `tinta_zlib_compress`: recibe la
codificación, el nivel y un `max_out` duro, y devuelve un handle opaco con el
búfer comprimido. No expone punteros, `raw<T>`, `unsafe` ni `extern` nuevos;
`tinta_zlib.d.pengu` se regenera con `pengu bindgen` y su SHA-256 se actualiza
en `[binding.generated]`. Se añaden a `[native].c_sources` las fuentes de
codificación de Brotli 1.2.1 y Zstandard 1.6.0 que ya estaban vendorizadas en
`third_party/`; no se enlazan bibliotecas del sistema, no se descargan fuentes
y no se ejecuta ningún script de instalación. gzip/deflate usan zlib 1.4 con
envoltorio RFC 1952/1950, Brotli usa RFC 7932 con ventana 22 y Zstandard usa
RFC 8878 con ventana 20 para que el propio decodificador acotado por
`max_out` acepte el frame. `pengu audit`, `pengu bindgen --check` y la
compilación del shim con `-Wall -Wextra -Werror` cierran la frontera.

F11.B.6e añade a `tinta_server.h` una cola de eventos de observabilidad
acotada y no bloqueante: `tinta_server_queue_push_event` copia como máximo 15
bytes de nombre de protocolo, `tinta_server_queue_dropped` expone los descartes
y `tinta_server_connection_observe` fija el protocolo de una conexión para el
evento de cierre. El acceptor recibe `event_queue` en
`tinta_server_accept_loop_start`; los workers y el despachador PenguScript
drenan la cola. No hay callback de C a PenguScript ni se pasan `function<...>`
por la frontera. `tinta_server.d.pengu` se regenera con `pengu bindgen`, su
SHA-256 se actualiza en `[binding.generated]` y el shim compila con
`-Wall -Wextra -Werror`. Un empuje fallido por cola llena no se silencia: el
contador de descartes se convierte en un evento `event_overflow` en el
despachador.

## 3. `.d.pengu` reproducible y `bindgen --check`

El archivo generado es parte del contrato, no un artefacto desechable:

- se genera desde una cabecera concreta y se **compromete en el repositorio**;
- su SHA-256 se declara en `[binding.generated]` y `pengu audit` lo verifica;
- dos ejecuciones con la misma cabecera, clang, plataforma, `--realm`,
  `--link`, `--base` y `--base-module` deben producir **bytes idénticos**;
- el archivo lleva la cabecera de origen y una línea
  `-- Plataforma: <os> <arch> (LP64)`;
- `pengu bindgen <cabecera> --out <archivo.d.pengu> --check` regenera en
  memoria, no escribe y sale con código 1 si el archivo no existe, está
  desactualizado o se generó en otra plataforma;
- el informe final lista funciones, constantes y omisiones con su motivo.

La reproducibilidad se prueba en
`tests/bindgen/reproducibility.test.ts`: el fixture
`tests/fixtures/native/bridge.h` mezcla callback, buffer `char *`, unión,
struct, bitfields, array y constantes; el test ejecuta bindgen dos veces y
compara el texto byte a byte, y después manipula el `.d.pengu` para comprobar
que `--check` detecta la deriva sin reescribirlo.

`pengu ts-bindgen` sigue la misma regla para el catálogo del navegador: salida
determinista y `--check`. Su frontera no es ABI de C, sino objetos del host
JavaScript; los límites están en `docs/javascript.md`. La reproducibilidad se
prueba en `tests/tsbindgen/reproducibility.test.ts`: dos procesos con distinto
directorio de trabajo, `TZ` y `LANG` generan el fixture
`tests/fixtures/tsbindgen/browser_subset.d.ts` y el catálogo real
`lib.dom.d.ts` byte a byte; el archivo solo nombra el `.d.ts` de origen (sin
rutas absolutas ni fechas), el texto ya está en el formato canónico del
formatter y `--check` detecta la deriva con E0906 sin reescribirlo (E0905 si
falta). El fixture cubre herencia, índices, namespaces, globales, `declare`,
alias y tipos omitidos; el catálogo del DOM cubre los 1 123 tipos del
navegador.

## 4. Sondas de ABI

Cada binding debe probar el ABI de los tipos que cruzan por valor o por
referencia. La sonda no es opcional: que el checker acepte una firma no
demuestra que el layout coincida con el compilador nativo.

Patrón mínimo, ya usado por `tests/bindgen/abi.test.ts`:

1. se declaran las consultas (`tipo`, campos no-bitfield) y
   `tests/bindgen/abi_probe.ts` genera un programa C++ que incluye la cabecera
   real y imprime `sizeof`, `alignof` y `offsetof` con el compilador que
   ejecuta la prueba;
2. un programa PenguScript declara los mismos tipos y `pengu size` los mide con
   ese mismo compilador;
3. el test compara ambos resultados; no hay tamaños ni desplazamientos
   hardcodeados, así que un cambio de plataforma o compilador mueve los dos
   lados a la vez;
4. además, se cruza una llamada real por valor, por puntero y por callback en
   ambos sentidos.

El fixture `tests/fixtures/native/bridge.h` cubre struct con array, unión
(`meld`), bitfields, callback y punteros (`char *`/`const char *`). La prueba
genera el `.d.pengu` con `pengu bindgen`, mide sus declaraciones de tipo y las
compara con la cabecera, y después enlaza una implementación C del fixture para
comprobar el callback, el buffer `char *` y el struct por valor. Un bitfield no
admite `offsetof`: su cobertura es el tamaño total del struct y los anchos que
reporta `pengu size`.

El fixture debe incluir, cuando el binding los use:

- structs con campos primitivos, arrays y otros structs;
- uniones (`meld`);
- bitfields (`bits N`);
- enums y typedefs;
- callbacks con la firma exacta.

Reglas vigentes:

- `array<T, N>` comparte layout con `T[N]`;
- un `rune` sigue el orden y la alineación de C++;
- un `meld` usa el tamaño del miembro mayor y la alineación máxima;
- los enums usan `enum class` con el tipo declarado (`int`, `uint64_t` o
  `flags`);
- los bitfields tienen layout *implementation-defined*; la paridad está
  verificada con GCC/Clang en LP64, no con MSVC;
- `long` se traduce a `int64_t` en LP64 y `unsigned long` a `uint64_t`;
- los agregados anónimos que no se pueden reproducir se omiten y se reportan.

Si un binding solo se publica para Linux x86-64, debe decirlo. Un `.d.pengu`
generado en otra plataforma no se considera verificado hasta regenerarlo y
repetir las sondas allí.

## 5. Propiedad, vida y nulabilidad

La documentación del binding debe responder, para cada puntero o buffer:

- **quién asigna** y **quién libera**;
- **cuánto vive** el valor y si la biblioteca puede retenerlo;
- **si puede ser `nullptr`** y qué significa;
- **si la función lo muta** o solo lo lee;
- **qué pasa si la llamada falla**.

Reglas del lenguaje:

- `raw<T>` es un puntero sin comprobaciones: se crea con `raw<T>(ref(x))` o
  `nullptr` y se desreferencia dentro de `unsafe`;
- `ref<T>` es una referencia C++ (`T&`) y no demuestra que el préstamo dure lo
  suficiente;
- un retorno `string` se convierte desde `const char*`, y `NULL` se lee como
  cadena vacía;
- un `char*` de retorno sigue como `raw<char>` porque la propiedad es de la
  biblioteca;
- un `char*` dentro de un callback o de un campo de `rune` sigue como
  `raw<char>`;
- PenguScript no libera automáticamente memoria nativa.

Un binding no puede afirmar que un préstamo es seguro solo porque `E0605`
acepte su origen. La duración real es responsabilidad del contrato documentado
y del código nativo.

## 6. Callbacks y capturas

Un callback solo puede ser:

- una función de nivel superior con la firma exacta; o
- un `const` de nivel superior con la firma exacta; o
- `nullptr`.

No cruza una closure con capturas ni un valor local de tipo `function<...>`.
El codegen inserta un adaptador sin captura que respeta la ABI C y convierte
`string`/`const char*`.

El binding debe documentar:

- si el callback se llama durante la llamada o más tarde;
- si la biblioteca guarda el puntero y durante cuánto tiempo;
- en qué hilo se invoca;
- qué pasa si el callback lanza o falla;
- si se puede pasar `nullptr` y qué efecto tiene.

No hay trampolines: si la biblioteca nativa necesita un cierre C++, hace falta
una función C intermedia. Un callback que la biblioteca retiene después de que
su contexto muera es un bug del binding, aunque el checker lo acepte.

## 7. Buffers, `char *` y `ffi::CString`

Un `char *` escribible en un parámetro de función externa se traduce a
`mut buffer: ref<ffi::CString>`:

- el llamador crea el buffer con `ffi::cstring(texto, capacidad)`;
- el `mut ref(buffer)` expresa que C puede escribir;
- el codegen pasa `.ptr()` sin exigir `unsafe` en el sitio de uso;
- `ffi::CString` guarda un `vector<char>` terminado en NUL y ofrece `ptr()`,
  `text()`, `len()`, `capacity()`, `clear()` y `set()`.

Un `const char *` de entrada cruza como `string`. Un `char *` de retorno o
dentro de un callback/campo cruza como `raw<char>`.

El binding debe documentar la capacidad mínima, si C escribe el terminador NUL,
si trunca, si devuelve longitud y quién es dueño del resultado. Un buffer
demasiado pequeño es un error del contrato, no algo que el checker pueda
detectar.

## 8. Frontera `unsafe` explícita

La frontera debe verse en la API:

- `raw<T>` exige `unsafe` para crearse y desreferenciarse;
- leer un campo de `meld` exige `unsafe`;
- los punteros que C crea o retiene no se pueden validar desde PenguScript;
- una función externa puede escribir en memoria que el binding no controla.

Un binding puede exponer `raw<T>`, `unsafe` o funciones que requieren cuidado;
lo que no puede es presentar esa superficie como si fuera segura. La parte
PenguScript debe ser explicable, y cada requisito de `unsafe` debe tener una
nota que diga por qué y qué invariantes debe mantener el llamador.

## 9. Plataformas y documentación de versión

El README de un binding debe incluir una tabla o lista con:

- upstream, versión/tag y checksum;
- sistema operativo, arquitectura y compilador probados;
- versión de la biblioteca nativa y cómo se instaló (paquete del sistema,
  artefacto del proyecto, etc.);
- flags de compilación y enlace;
- limitaciones conocidas (bitfields en MSVC, callbacks en hilos, símbolos
  ausentes, plataformas no probadas);
- comandos exactos para regenerar los enlaces y ejecutar las pruebas.

El `.d.pengu` generado anota la plataforma de generación. `--check` avisa si
el archivo se generó en otra. Eso no sustituye a probar el binding en esa
plataforma: solo evita comparar artefactos incompatibles.

## 10. Verificación mínima

Antes de publicar o actualizar un binding:

```sh
# 1. Regenerar y comprobar que el archivo comprometido sigue al día.
pengu bindgen cabecera.h --realm nombre --link biblioteca \
  --out bindings/nombre/nombre.d.pengu --check

# 2. Reproducibilidad y deriva del generador.
bun test tests/bindgen/reproducibility.test.ts

# 3. ABI y cruce real de llamadas.
bun test tests/bindgen/abi.test.ts

# 4. Checker, compilación y ejecución real del ejemplo o e2e.
pengu check examples/<binding>/main.pengu
pengu run examples/<binding>/main.pengu

# 5. Metadata del upstream, árbol vendorizado y .d.pengu generados.
pengu audit

# 6. Cierre de fase.
bun run typecheck
bun run test:docs
bun run test
```

Además:

- no se ejecutan scripts de instalación del upstream;
- no se publica con CI en rojo;
- no se ocultan warnings del compilador C/C++;
- no se acepta un binding sin pruebas de ciclo de vida, callbacks, buffers,
  errores y plataforma.

## 11. Límites actuales

- `pengu audit` verifica `[binding]` o cada `[binding.upstreams.<id>]`, los
  árboles `vendored` y los `.d.pengu` declarados; no inspecciona cabeceras
  nativas, ABI ni símbolos.
- La metadata `[binding.upstreams.<id>]` está implementada en F11.B.1.1 y
  `tinta` la usa desde F11.B.1.2b para OpenSSL 3, desde F11.B.2b para zlib,
  desde F11.B.2h para llhttp, desde F11.B.4a para nghttp2 y desde F11.B.6a
  para Brotli y Zstandard; el checksum de OpenSSL y zlib es declarativo porque
  no hay árbol vendorizado, y el de llhttp, nghttp2, Brotli y Zstandard es el
  árbol vendorizado real.
- Sin `vendored`, el checksum del upstream es declarativo: no se descarga ni se
  verifica contra el artefacto remoto.
- El checksum del árbol usa el mismo recorrido que `pengu.lock`: excluye
  `.git`, `.pengu-cache`, `node_modules` y `pengu.lock`, y no sigue enlaces
  simbólicos internos.
- `pengu audit` no regenera enlaces; la deriva del generador se detecta con
  `pengu bindgen --check`.
- Las sondas de ABI se declaran a mano por binding; `abi_probe.ts` genera el
  programa C++ de medición, pero no extrae consultas automáticamente de una
  cabecera cualquiera.
- Las sondas requieren un compilador C++ (`c++`, `g++` o `clang++`) y, para el
  `.d.pengu`, clang. Si faltan, la suite omite la prueba: no se convierte una
  máquina sin toolchain en una garantía de ABI.
- El layout de bitfields es *implementation-defined* y solo está verificado en
  GCC/Clang LP64. La sonda lo comprueba en la plataforma que ejecuta la prueba;
  no extrapola ese resultado a MSVC.
- `ts-bindgen` comparte la reproducibilidad y `--check`, pero su contrato es de
  objetos del host JavaScript, no de ABI de C.
- No hay firma criptográfica de binarios nativos ni verificación de símbolos de
  una `.so`/`.dll` ya compilada.

Estos límites no se tapan con documentación optimista: si una garantía no está
implementada, se dice.

## 12. Referencias

- [`docs/ffi.md`](ffi.md): mecánica de `.d.pengu`, `pengu bindgen`, ABI,
  punteros y buffers.
- [`docs/libraries.md`](libraries.md): decisión entre librería pura, binding e
  híbrido, nombres y admisión.
- [`docs/javascript.md`](javascript.md): backend JavaScript y `ts-bindgen`.
- [`docs/packages.md`](packages.md): manifiesto, lock, checksums y registro.
- [`docs/errors.md`](errors.md): códigos de diagnóstico estables.
- `tests/bindgen/reproducibility.test.ts`: reproducibilidad y `--check`.
- `tests/bindgen/abi.test.ts`: sondas `sizeof`/`alignof`/`offsetof` y cruce de
  callback, buffer y struct.
- `tests/bindgen/abi_probe.ts`: generador de la sonda C++ contra una cabecera.
