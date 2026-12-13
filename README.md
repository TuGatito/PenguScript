# PenguScript

PenguScript es un lenguaje con bloques por indentación, tipado estático y
compilación a C++20. Este repositorio contiene el compilador, el checker, el
formateador, el servidor LSP y las herramientas de enlace con código nativo,
escritos en TypeScript y ejecutados con [Bun](https://bun.sh).

Versión actual del *toolchain*: **0.1.0**. La especificación del lenguaje es
**0.2.0**; `pengu --version` muestra ambas.

`src/version.ts` es la fuente única de verdad. Los tests de
`tests/docs/version.test.ts` fallan si `package.json`, `pengu.toml`, este
README o la cabecera de `docs/cheatsheet.md` se desincronizan.

## Requisitos

- [Bun](https://bun.sh) ≥ 1.4
- Un compilador de C++20: `g++` o `clang++`
- Opcional, para `pengu bindgen`: `clang`

```bash
bun install
```

## Uso rápido

```bash
bun run src/main.ts --version      # pengu 0.1.0 (PenguScript 0.2.0)
bun run src/main.ts run examples/01_hello/main.pengu
bun run src/main.ts check examples/03_control/main.pengu
bun run src/main.ts fmt examples
bun run src/main.ts lsp            # servidor LSP por stdio
bun run src/main.ts size examples/11_polimorfismo/main.pengu   # tamaños medidos
```

Programa mínimo:

<!-- compile -->
```pengu
invoke "std/io"

main = -> void
  io::println("¡Hola, PenguScript!")
```

Para tener el comando en el `PATH` y la extensión de VS Code instalada:

```bash
./scripts/install.sh        # compila y deja «pengu» en un directorio del PATH
pengu run examples/01_hello/main.pengu

./scripts/vsix.sh           # empaqueta la extensión .vsix y la instala en VS Code
```

Los scripts no editan perfiles de shell: funcionan igual desde bash, zsh o fish.
En Windows hay equivalentes `scripts\install.ps1` y `scripts\vsix.ps1`.
Detalles en [scripts/README.md](scripts/README.md).

### Releases

Los tags `vX.Y.Z` publican binarios standalone para Linux x86-64/ARM64, macOS
x86-64/ARM64 y Windows x86-64, con la biblioteca estándar embebida y checksums
`SHA256SUMS`. La validación del tag contra `src/version.ts`, la matriz de
artefactos, el build local con
`bun run scripts/build_release.ts --target <target>` y los límites (sin firma
ni notarización, binarios cruzados no ejecutados en CI) están en
[docs/releases.md](docs/releases.md).

### Proyectos, plantillas y paquetes

```sh
pengu new mi-app
cd mi-app
pengu add usuario/mi-lib#v1.2.0
pengu install --frozen
pengu run
```

`pengu new` crea un proyecto con una de las cinco plantillas oficiales
(`bin`, `pengu-lib`, `cpp-lib`, `js-lib` y `hybrid-lib`). `pengu add` resuelve
la dependencia Git antes de editar `pengu.toml` y escribe `pengu.lock`;
`pengu install --frozen` verifica la caché sin red; `pengu run` compila y
ejecuta el `entry` del manifiesto.

La referencia completa está en [docs/packages.md](docs/packages.md) y
[docs/templates.md](docs/templates.md).

### Familias oficiales

La biblioteca estándar (`std/`) es el núcleo siempre presente. Las familias
oficiales de la fase 10 —`bruma`, `sello`, `eco` y `vela`— se instalan como
paquetes separados y sus núcleos son puros. `bruma` ya está disponible en
[`packages/bruma`](packages/bruma): JSON, TOML y CSV sin código nativo.
`bruma-yaml` está disponible en [`packages/bruma-yaml`](packages/bruma-yaml)
como binding C++ opcional sobre libyaml 0.2.5, con límites y auditoría.
`sello` está disponible en [`packages/sello`](packages/sello) con hashes,
HMAC, KDF, entropía y UUID puros. `eco` está disponible en
[`packages/eco`](packages/eco) con logs estructurados: niveles, campos, logger
explícito y sinks de texto, JSON, archivo, memoria y multi-sink, con paridad
C++/JavaScript. `vela` está disponible en [`packages/vela`](packages/vela) con
configuración por capas, precedencia explícita, procedencia, entorno con
nombres declarados, argumentos y accesos tipados, también con paridad
C++/JavaScript.
`sello-aes` está disponible en [`packages/sello-aes`](packages/sello-aes) como
binding C++ opcional de AES-256-GCM sobre EVP de OpenSSL 3, con vectores NIST.
`sello-sign` está disponible en [`packages/sello-sign`](packages/sello-sign)
como binding C++ opcional de firmas Ed25519 sobre OpenSSL 3, con vectores
RFC 8032. `sello-tls` está disponible en [`packages/sello-tls`](packages/sello-tls)
como binding C++ opcional de cliente TLS sobre OpenSSL 3: verificación de
cadena y nombre obligatoria, SNI, TLS 1.2/1.3 y ALPN opcional; el servidor TLS
queda para un corte posterior. Cada binding es un paquete independiente: solo
añade código nativo si se declara como dependencia. El contrato de F10.0, la
matriz de cobertura y el orden de entrega están en
[docs/libraries.md](docs/libraries.md#9-fase-10--familias-de-paquetes-oficiales).

F10.7 cierra la integración con flujos ejecutables:
[`examples/f10_integration`](examples/f10_integration) compone `bruma`, `vela`,
`sello` y `eco` con paridad C++/JavaScript; los ejemplos de `bruma-yaml`,
`sello-aes`, `sello-sign` y `sello-tls` muestran cada binding con el núcleo puro;
y `scripts/bench_f10.sh` ejecuta los benchmarks reales de los ocho paquetes.
La puerta de librerías 1.0, las licencias, la fijación de upstreams, el split
puro/binding y los límites conocidos están en
[docs/libraries.md](docs/libraries.md#910-puerta-de-librerías-10-para-f10).
El TLS servidor de `tinta` se entrega en F11.B.4b, el servidor HTTP/2 en
F11.B.4c y el pool/multiplexación de cliente HTTP/2 en F11.B.4d; `tinta`,
`umbral` y `faro` no forman parte de F10.

F11.A está completada: `tinta` es el núcleo HTTP puro sin sockets ni TLS,
`umbral` el router puro que depende de `tinta`, y `faro` la observabilidad
pura sin depender de `tinta`. `examples/f11_integration` compone los tres sin
red con paridad C++/JavaScript, y `scripts/bench_f11.sh` ejecuta sus
benchmarks.

F11.B.0 fijó el contrato de `tinta` completa. F11.B ya está cerrada: `tinta`
sigue siendo una sola librería y pasó a `kind = "hybrid"` con cliente C++
bloqueante, servidor C++ con acceptor `poll` y pool de workers, y núcleo
portable que compila en JavaScript. No hay un wrapper de cliente
`fetch`/`Promise` ni servidor JavaScript: el host usa su propio `fetch` y las
APIs nativas responden `E0812`; `async/await` en C++ queda fuera. La matriz de
paridad frente a Node/Python/Go, los no objetivos, las fases B.0–B.6, los
upstreams con sus licencias y los límites están en
[docs/libraries.md](docs/libraries.md#10-fase-11--red-y-observabilidad), con
el detalle del contrato en
[docs/libraries.md](docs/libraries.md#1011-fase-11b--contrato-de-tinta-completa)
y la puerta final en
[docs/libraries.md](docs/libraries.md#101140-f11b6f--puerta-final-y-cierre-de-f11b);
la metadata multi-upstream y la auditoría, en
[docs/bindings.md](docs/bindings.md#21-bindings-agregados-varios-upstreams).
`umbral` pasó a híbrido en F11.B porque depende de `tinta`; `faro` sigue puro.

F11.B.1.2a entrega el primer corte nativo de `tinta`: `kind = "hybrid"`, shim
TCP POSIX y cliente HTTP/1.1 en claro con GET/POST, cabeceras, `Content-Length`,
timeouts y límites de cabeceras/cuerpo. F11.B.1.2b añade TLS cliente sobre
OpenSSL 3 con verificación de certificado y nombre siempre activa, SNI, CA del
sistema o PEM, ALPN y los mismos timeouts y límites. F11.B.1.2c añade un
servidor HTTP/1.1 básico en C++/POSIX con el shim `tinta_server.c`, modelo
explícito `bind`/`accept_request`/`send_response`/`close`, una conexión por vez,
límites 400/413/431 y `HEAD` sin cuerpo. F11.B.1.2d añade keep-alive secuencial,
HTTP/1.0 mínimo, `Connection: close`, timeout idle, límite de peticiones por
conexión, chunked de entrada/salida con extensiones y trailers y decodificación
chunked en el cliente. F11.B.2a añade redirects configurables en el cliente
(`RedirectPolicy`, resolución relativa, método/cuerpo por estado, límite y
detección de bucles). F11.B.2b añade compresión de respuesta en el cliente:
`Accept-Encoding: gzip, deflate` por defecto, decodificación gzip/deflate con
zlib, `max_body` aplicado al cuerpo descomprimido y `unsupported_encoding` para
codificaciones desconocidas. F11.B.2c añade cookies de cliente: `Cookie`,
`CookieJar` y `SameSite` portables, parser `Set-Cookie`, matching de
dominio/path/secure, expiración y `ClientSession` nativa con un jar explícito;
no hay jar global. F11.B.2d añade un pool de conexiones keep-alive propio de
cada `ClientSession`: reutiliza conexiones por origen solo si la respuesta no
pide `Connection: close`, con límites por origen y total, timeout idle y cierre
ordenado; `Client` sigue sin pool y no hay pool global. F11.B.2f añade proxy
HTTP para peticiones `http://`: `Proxy` portable (`None`, `Http`, `Https`,
`NoProxy`), `Client.with_proxy`, request-target absoluto y `Host` del destino;
`NoProxy` no lee variables de entorno. F11.B.2g añade `CONNECT` y TLS de extremo
a extremo para `https://` sobre un proxy HTTP: la respuesta del túnel se lee con
límite y se exige 2xx, el handshake usa el hostname del destino y verifica
cadena y nombre, el pool reutiliza el túnel y `open_stream` lo comparte.
`Https(proxy)` (TLS contra el proxy) devuelve `proxy_tls_unsupported`. F11.B.2h
vendoriza llhttp 9.5.0 (MIT) y lo usa para parsear la línea inicial y las
cabeceras de cliente y servidor; el parser histórico queda solo como
compatibilidad para formas que llhttp rechaza y `tinta` aceptaba, y el cuerpo,
chunked y framing conservan sus decodificadores probados. F11.B.3a añade un
acceptor `poll`, colas acotadas, pool acotado de workers de transporte y parada
ordenada; el handler se ejecuta serializado en el hilo de `serve`, sin prometer
un pool de handlers. F11.B.3b conecta `umbral::serve_router` con ese servidor
para 404/405, HEAD sobre GET, OPTIONS, middleware y error handler. F11.B.4a
añade un cliente HTTP/2 de un solo stream sobre nghttp2 1.71.0 vendorizado:
ALPN `h2` explícito, fallback opcional a HTTP/1.1, h2c de conocimiento previo,
trailers, SETTINGS, flow control, GOAWAY y RST_STREAM. F11.B.4b añade TLS
servidor sobre OpenSSL 3 al acceptor y a los workers: certificado y clave PEM,
mTLS con CA de cliente explícita, rango TLS 1.2/1.3, timeout de handshake y ALPN
`http/1.1`/`h2`; un handshake fallido cierra solo esa conexión con un error
estable. F11.B.4c añade el servidor HTTP/2 sobre nghttp2: ALPN `h2`, h2c de
conocimiento previo, HEADERS/DATA/trailers, SETTINGS, flow control, RST_STREAM,
GOAWAY y routing con `umbral`; los streams de una conexión se atienden en
secuencia y el handler no es concurrente. F11.B.4d añade el pool de sesiones
HTTP/2 del cliente, multiplexación real de streams, `send_batch` bloqueante,
`open_stream` con flow control y reintento acotado solo para métodos
idempotentes. F11.B.5d3 añade streaming de petición HTTP/1.1 chunked y de
longitud fija con `RequestWriter`, backpressure bloqueante, abort y sin replay;
F11.B.5d4 extiende el mismo escritor a HTTP/2 con DATA incremental, flow
control de envío, END_STREAM, RST_STREAM/GOAWAY y sesiones persistentes.
HTTP/1.1 sigue siendo el protocolo por defecto. F11.B.6a añade Brotli y
Zstandard opt-in al cliente; F11.B.6b entrega el servidor HTTP/3 y F11.B.6c el
cliente HTTP/3 explícito sobre ngtcp2/nghttp3; F11.B.6d comprime respuestas
bufferizadas del servidor en HTTP/1.1, HTTP/2 y HTTP/3; F11.B.6e añade hooks
explícitos de observabilidad. No hay autenticación de proxy, reactor libuv
completo, c-ares/DNS asíncrono ni handlers concurrentes.
`tinta` declara `[binding.upstreams.openssl]` para el TLS nativo,
`[binding.upstreams.zlib]` para gzip/deflate, `[binding.upstreams.llhttp]` para
el parser HTTP/1.1, `[binding.upstreams.brotli]` y `[binding.upstreams.zstd]`
para las codificaciones opcionales, `[binding.upstreams.nghttp2]` para HTTP/2 y
`[binding.upstreams.ngtcp2]`/`[binding.upstreams.nghttp3]` para HTTP/3.
`umbral` queda reclasificado como híbrido y conserva su router portable.

F11.B.6f cierra la fase con la puerta auditada: servidor HTTP/3 probado con
`curl --http3-only` y cliente HTTP/3 contra el servidor B.6b donde el toolchain
expone OpenSSL >= 3.5; compresión h1/h2/h3; hooks h1/h2/h3; auditoría de ocho
upstreams y 8/8 `.d.pengu`; integración local multi-protocolo en
`tests/packages/f11b_integration.test.ts`; y benchmark agregado
`scripts/bench_f11b.sh`. c-ares se difiere a F12 y el cliente sigue usando
`getaddrinfo` bloqueante. Quedan fuera de F11.B el handler concurrente, el
reactor no bloqueante, la multiplexación/pool/0-RTT/migración/push/prioridades/
mTLS de HTTP/3, el streaming de respuesta y petición HTTP/3, WebSocket sobre
HTTP/2/HTTP/3, la compresión incremental y un servidor HTTP en JavaScript. El
detalle y los límites están en
[docs/libraries.md §10.11.40](docs/libraries.md#101140-f11b6f--puerta-final-y-cierre-de-f11b).
El detalle histórico de cada corte está en
[packages/tinta/README.md](packages/tinta/README.md),
[docs/libraries.md](docs/libraries.md#101113-f11b12c--servidor-http11-básico),
[docs/libraries.md](docs/libraries.md#101114-f11b12d--keep-alive-y-chunked),
[docs/libraries.md](docs/libraries.md#101115-f11b2a--redirects-del-cliente),
[docs/libraries.md](docs/libraries.md#101116-f11b2b--gzip-y-deflate-en-el-cliente) y
[docs/libraries.md](docs/libraries.md#101118-f11b2d--pool-de-conexiones-del-cliente),
[docs/libraries.md](docs/libraries.md#101119-f11b2e--streaming-de-respuesta) y
[docs/libraries.md](docs/libraries.md#101120-f11b2f--proxy-http),
[docs/libraries.md](docs/libraries.md#101121-f11b2g--connect-y-tls-sobre-proxy),
[docs/libraries.md](docs/libraries.md#101123-f11b3ab3b--servidor-con-acceptor-pool-y-routing),
[docs/libraries.md](docs/libraries.md#101124-f11b4a--cliente-http2-sobre-nghttp2) y
[docs/libraries.md](docs/libraries.md#101125-f11b4b--tls-servidor-sobre-openssl-3).

```sh
scripts/bench_f10.sh              # los ocho paquetes
scripts/bench_f10.sh bruma vela   # solo los indicados
scripts/bench_f11b.sh             # superficie cerrada de tinta F11.B
```

### Pruebas

`pengu test` descubre los archivos `*.test.pengu` del proyecto, ejecuta cada
uno como un programa completo y resume el resultado con `N pass / M fail`. La
convención de descubrimiento y las aserciones de `std/test` están en
[docs/testing.md](docs/testing.md).

### Documentación de API

`pengu doc` recorre los archivos `.pengu` del proyecto, lee las firmas con el
parser y escribe en stdout una referencia Markdown determinista con los
metadatos del paquete y sus símbolos públicos. `--out <archivo>` la escribe en
un archivo y `--force` permite sobrescribirlo. Los comentarios por símbolo no
existen en el lenguaje: solo el bloque `--` al inicio de cada archivo se usa
como resumen del módulo. Los detalles y los límites están en
[docs/api_docs.md](docs/api_docs.md).

```sh
pengu doc
pengu doc --out docs/API.md
```

## Extensión de VS Code

`editors/vscode/` incluye la extensión completa: resaltado de todo el lenguaje,
diagnósticos del LSP (y opcionalmente `pengu check` al guardar), snippets,
autocompletado de valores, tipos, miembros y `std/`, ayuda de firma, ir a la
definición, referencias y renombrado por proyecto, inlay hints de tipos
inferidos, tokens semánticos, plegado, enlaces y lentes, formato y comandos
para **ejecutar**, **compilar**, **verificar**, **formatear** y **ver el tamaño
del símbolo** bajo el cursor, además de tareas con el *problem matcher*
`$pengu`.

El servidor está pensado para escribir rápido: agrupa los cambios (120 ms),
publica solo los archivos cuyos diagnósticos cambiaron y mide los tamaños en
segundo plano, así que el hover responde en milisegundos aunque el proyecto
cambie.

```bash
./scripts/vsix.sh           # empaqueta e instala la extensión
```

Atajos en archivos `.pengu`: `Ctrl+Alt+R` ejecutar, `Ctrl+Alt+B` compilar,
`Ctrl+Alt+K` verificar. Los detalles (comandos, ajustes, tareas y snippets)
están en [editors/vscode/README.md](editors/vscode/README.md).

## Comandos

| Comando | Descripción |
| --- | --- |
| `pengu run <archivo>` | Compila y ejecuta; admite `--platform android\|emscripten` y lo que sigue a `--` va al programa |
| `pengu build <archivo>` | Compila a nativo (`-o`/`--out`, `--compiler`, `--link`, `--release`, `--emit-cpp`, `--platform`) |
| `pengu check <archivo>` | Solo análisis: lexer, parser y checker (`--target`) |
| `pengu doc [ruta]` | Referencia Markdown determinista de la API pública (`--out`, `--force`) |
| `pengu fmt [ruta]` | Formatea (`--check` para verificar sin escribir) |
| `pengu lsp` | Servidor LSP por stdin/stdout |
| `pengu size [archivo]` | Bytes y alineación medidos (`--json`, `--type`, `--fields`) |
| `pengu bindgen <cabecera>` | Genera `*.d.pengu` desde una cabecera C/C++ |
| `pengu ts-bindgen <archivo.d.ts>` | Genera `*.d.pengu` desde tipos de TypeScript (`--realm`, `--out`, `--check`, `--report`) |
| `pengu init [dir] [--template <tipo>] [--name <paquete>]` | Crea un proyecto o librería con una plantilla oficial |
| `pengu new <nombre> [--template <tipo>]` | Crea el directorio y lo rellena con una plantilla |
| `pengu install [--frozen] [--force]` | Resuelve dependencias Git, escribe `pengu.lock` y extrae los checkouts |
| `pengu add <spec> [--subpath] [--dev] [--name]` | Resuelve antes de editar y añade o reemplaza una dependencia |
| `pengu remove <alias> [--dev]` | Elimina una dependencia y recalcula el lock |
| `pengu update [alias] [--precise <ref>]` | Re-resuelve todas las refs o solo una dependencia |
| `pengu publish --registry <ruta>` | Publica la versión actual en un registro estático local |
| `pengu yank <nombre>@<versión> --registry <ruta>` | Marca una versión del registro como no instalable |
| `pengu doctor` | Toolchain y huella de la stdlib; avisa si el proyecto tiene otra (`--json`) |
| `pengu clean` | Borra las cachés `.pengu-cache` |

Los comandos `build`, `run` y `check` aceptan `--target <cpp|js>`: el backend
por defecto es C++20. El backend JavaScript (ES2022/ESM) emite un `.mjs` por
`realm` más `pengu_rt.mjs` (runtime) e `index.mjs` (lanzador) en
`.pengu-cache/js-<hash>/`, o en el directorio que indique `--out`; el código se
ejecuta con `bun` o `node`. Cubre el lenguaje y la stdlib disponibles para
`--target js`; las divergencias conocidas con C++ están documentadas en
`docs/javascript.md`.

`build` y `run` aceptan `--platform host|android|emscripten`. Android usa el
NDK (r29+) y `adb`, y `--android-abi all` genera un ELF por ABI; Emscripten
genera `.cjs` + `.wasm` para Node o un shell `.html` + `.js` + `.wasm`. En
cross, `[native]` raíz se ignora y solo aplican `[native.android]` y
`[native.emscripten]`. No hay APK, JNI automático, `.mjs` ni bindings nativos
cross-compilados; los detalles y límites están en
[`docs/platforms.md`](docs/platforms.md).

`pengu fmt` reconstruye el texto desde los tokens del lexer con dos espacios por
nivel y como máximo una línea en blanco consecutiva. Normaliza CRLF, espacios
finales y el salto final, conserva el contenido de cadenas e interpolaciones y
escribe cada comentario en su propia línea, en el nivel del bloque que marca su
columna. `--check` no
escribe y sale con 1 si algún archivo cambiaría; el LSP usa el mismo
formateador.

### Dependencias Git

Las dependencias se declaran en `pengu.toml` y se materializan con
`pengu install` en una caché compartida:

```toml
[dependencies.mi-lib]
git = "https://github.com/usuario/mi-lib"
ref = "v1.2.0"
subpath = "."
```

`pengu add <spec>` resuelve el paquete antes de escribir; si falla, el
manifiesto y el lock quedan intactos. `pengu remove <alias>` recalcula el
grafo restante y `pengu update [alias]` conserva los commits de los demás
paquetes. `--precise <ref>` reescribe solo esa ref.

Una vez instalado, el paquete se usa como cualquier módulo:

```pengu
invoke "mi-lib"

main = -> int
  mi_lib::sumar(1, 2)
```

`invoke "mi-lib/src/extra"` resuelve una ruta interna y
`invoke "mi-lib/js"` / `mi-lib/cpp` elige la capa de un paquete híbrido.
`std/` siempre tiene prioridad sobre los alias de dependencia.

`pengu.lock` guarda el commit completo, el checksum del subpath y los
requerimientos de cada paquete. `pengu install --frozen` falla si el
manifiesto o un checkout derivan del lock; `--force` reextrae el paquete
afectado. La caché vive en `PENGU_CACHE_DIR` si está definida, o en
`${XDG_CACHE_HOME:-~/.cache}/pengu` en Linux. `pengu clean` no la borra.

### Registro estático

Sin servidor ni autenticación, un directorio con `index.json` actúa como
registro local. Se configura una vez:

```toml
[registry]
url = "file:///srv/pengu-registry"

[dependencies.mi-lib]
version = "^1.2.0"
```

`pengu publish --registry <ruta>` publica la versión actual desde un repositorio
Git limpio y `pengu yank <nombre>@<versión> --registry <ruta>` retira una
versión de la resolución. El contrato del índice, los checksums y los límites
(sin servidor, firmas ni `unyank`) están en
[docs/packages.md](docs/packages.md#registro-estático).

### Dependencias nativas

Un paquete `cpp` o `hybrid` declara sus artefactos en `[native]`:

```toml
[native]
include_dirs = ["native/include"]
lib_dirs = ["native/lib"]
static_libs = ["native/lib/libdemo.a"]
shared_libs = ["native/lib/libdemo.so"]
c_sources = ["native/src/demo.c"]
links = ["m"]
```

Las rutas son relativas al `pengu.toml`; `[native.linux]`,
`[native.windows]`, `[native.macos]` y sus variantes por arquitectura se
mezclan en orden base → sistema → arquitectura. Las fuentes C se compilan y
cachean en `.pengu-cache/native/`; `pengu build` añade `-L`, objetos, `.a`,
`.so` y `-l`, con `rpath` en Linux/macOS. `pengu build` avisa de las
dinámicas con `  dinámicas:` y `pengu run` prepara `LD_LIBRARY_PATH` (o
`DYLD_LIBRARY_PATH`/`PATH` según el sistema) sin que haya que exportar nada.
`--cc` o `PENGU_CC` eligen el compilador de C.

### Capas y paquetes híbridos

Un paquete `kind = "hybrid"` combina un núcleo portable y dos capas:

```toml
[package]
name = "mi-hybrid"
kind = "hybrid"
entry = "src/core.pengu"

[targets.cpp]
entry = "src/cpp.pengu"

[targets.js]
entry = "src/js.pengu"
```

`invoke "mi-hybrid"` usa solo el núcleo y funciona en ambos targets;
`invoke "mi-hybrid/cpp"` solo compila con `--target cpp` e
`invoke "mi-hybrid/js"` solo con `--target js`. El núcleo no puede importar
`std/js/*`, declarar `extern "C"`, usar `meld` ni usar `link`: esos usos pertenecen a una
capa y se reportan como E0812/E0518/E0807 antes del codegen. Un paquete `cpp`
consumido desde JS, o un `js` desde C++, también falla con E0812.

Los módulos `std/js/*` describen objetos del navegador (DOM, Canvas,
`localStorage`, `fetch`…) y solo existen con `--target js`: compilar con
`--target cpp` un programa que los invoque informa `E0518`. Junto al catálogo
escrito a mano hay archivos **generados** desde los `.d.ts` del navegador con
`pengu ts-bindgen` (`std/js/dom_generated.d.pengu` trae 1 123 tipos y 9 534
miembros de `lib.dom.d.ts`); se regeneran con `bun run gen:std-js` y la suite
falla si se quedan viejos.

## Si el LSP marca errores que `pengu check` no ve

Casi siempre hay dos copias distintas de `std/` en juego (el binario instalado
trae una empotrada y el proyecto puede tener la suya). Ejecuta `pengu doctor`:

```
std 44 archivo(s) · 732383169c004163
proyecto /home/tu/proyecto
  std/ del proyecto 44 archivo(s) · 732383169c004163 (coincide con el binario)
```

Si dice **NO coincide**, reinstala el compilador (`bash scripts/install.sh`) y
recarga el editor. Si el proyecto tiene su propio `std/` y no hay `pengu.toml`
en la raíz, el LSP no puede saber que es del proyecto: crea el manifiesto con
`pengu init`. Los detalles están en `docs/errors.md`.

## Estructura

```
src/
  frontend/    lexer, parser y AST
  semantic/    checker de tipos, scopes, entornos
  codegen/     emisión de C++20 y runtime (`pengu_rt.hpp`)
  driver/      compilación, toolchain y caché
  project/     resolución de módulos e `invoke`
  formatter/   formateador de código
  lsp/         protocolo, transporte y servidor
  bindgen/     lectura del AST de clang y generación de enlaces
  cli/         comandos de la línea de órdenes
  diagnostics/ códigos, diagnósticos y render con caret
std/           biblioteca estándar: firmas `*.d.pengu` que declara el bloque `declare`
examples/      programas de ejemplo, de `01_hello` a `16_herramienta`
editors/vscode extensión de VS Code (gramática, snippets, comandos y LSP)
scripts/       instalación del ejecutable y empaquetado del .vsix (sh + ps1)
tests/         lexer, parser, checker, formatter, lsp, bindgen, extensión y e2e
docs/          especificación del lenguaje (cheatsheet y stdlib)
```

El `pengu.toml` de la raíz marca el repositorio como proyecto: así `std/` es
la biblioteca del repositorio (y no la copia empotrada en el binario `pengu`).
Sin manifiesto, la raíz es el directorio del archivo y una importación desde
`src/` no resolvería.

La biblioteca estándar se escribe en `std/*.pengu` (con un bloque `declare`
para lo intrínseco); las firmas generadas se documentan en
`docs/stdlib_api.md`; el catálogo del navegador tiene la suya en
`docs/stdlib_js.md`.
(el runtime en C++ las implementa). `io`, `format` y `log` son módulos
`.pengu` que envuelven intrínsecos sobre `vector<any>`: las funciones
variádicas aceptan cualquier valor que implemente `Display`.

El estilo del propio compilador sigue las convenciones de PenguScript:
`snake_case` para valores y archivos, `PascalCase` para tipos, sin clases,
funciones puras y módulos pequeños de una sola responsabilidad.

## Ejemplos

- `examples/01_hello` — hola mundo e `invoke`.
- `examples/02_variables` — `mut`, `const`, interpolación.
- `examples/03_control` — `if`, `switch`, bucles, comprensiones.
- `examples/04_functions` — funciones, valores por defecto, recursión.
- `examples/05_runes` — runes, `enchanting` y operadores.
- `examples/06_omens` — omens unitarios, flags y algebraicos con `match`.
- `examples/07_seal` — `echo`, `seal` y métodos.
- `examples/08_modules` — varios archivos, `realm`, `invoke` selectivo.
- `examples/09_stdlib` — vectores, mapas, conjuntos, opcionales, `math` y `format`.
- `examples/10_ownership` — `unique<T>`, movimiento y `use after move`.
- `examples/11_polimorfismo` — herencia, `parent`, operadores y despacho estático.
- `examples/12_colecciones` — `std/string`, `vector`, `map`, `set`, `optional` e `int` enhechizados.
- `examples/13_enchanting` — `enchanting`: métodos que añaden los módulos de `std/` a tipos incorporados.
- `examples/14_geometria` — `std/geometry`: vectores, rectángulos, intersecciones y transformaciones.
- `examples/15_juego` — física, easing y color en un bucle de juego.
- `examples/16_herramienta` — `std/cli`, `std/hash` y `std/json` en una herramienta de línea de comandos.

## Recetas

Tres programas de una pantalla que muestran lo que ya se puede escribir hoy.
Todos se compilan y ejecutan con `pengu run` y usan solo la biblioteca estándar.

**Física de un cuerpo** (`std/physics`, `std/easing` y `std/color`):

```coffee
invoke "std/color"
invoke "std/easing"
invoke "std/geometry"
invoke "std/io"
invoke "std/physics"

main = -> void
  mut cuerpo = physics::body_moving(geometry::vec2(0.0, 0.0), geometry::vec2(12.0, 0.0))
  gravedad = geometry::vec2(0.0, 9.81)
  for paso in 1..240
    cuerpo = physics::step(cuerpo, gravedad, 0.0, 0.05)
    if cuerpo.position.y >= 20.0
      break
  t = easing::bounce_out(0.5)
  io::println("impacto: #{cuerpo.position} velocidad: #{cuerpo.speed()}")
  io::println("color de impacto: #{(color::rgb(1.0, t, 0.5)).to_hex()}")
```

**Una CLI con flags y JSON** (`std/cli`, `std/json` y `std/hash`):

```coffee
invoke "std/cli"
invoke "std/hash"
invoke "std/io"
invoke "std/json"
invoke "std/os"
invoke "std/vector"

main = -> void
  banderas = vector<cli::Flag>[cli::short_option("nombre", "n", "a quién saludar"), cli::short_flag("seco", "s", "sin mayúsculas")]
  argv = os::args()
  opciones = cli::parse(ref(banderas), ref(argv))
  if !opciones.is_ok()
    io::println(cli::usage("saluda", ref(banderas)))
    os::exit(1)
  nombre = opciones.value_or("nombre", "mundo")
  saludo = if opciones.has("seco") then "hola, #{nombre}" else "Hola, #{nombre}"
  claves = vector<string>["saludo", "huella"]
  valores = vector<json::Value>[json::text_value(saludo), json::text_value(hash::fnv1a32_hex(saludo))]
  datos = json::object_value(claves, valores)
  io::println(json::stringify(datos))
```

**Tiro parabólico** (`std/geometry` y `std/math`):

```coffee
invoke "std/geometry"
invoke "std/io"
invoke "std/math"

main = -> void
  mut velocidad = geometry::vec2(8.0, 12.0)
  mut posicion = geometry::zero_vec2()
  mut altura_maxima = 0.0
  for paso in 1..60
    velocidad = velocidad + geometry::vec2(0.0, -9.81 * 0.05)
    posicion = posicion + velocidad * 0.05
    if posicion.y > altura_maxima
      altura_maxima = posicion.y
  io::println("caída en: #{posicion.x} m, altura máxima: #{altura_maxima} m")
```

## Enlaces con C

```bash
pengu bindgen include/demo.h --realm demo --out demo.d.pengu
gcc -c -O1 -o demo.o demo.c
pengu build main.pengu --link demo.o
```

`bindgen` traduce también los **tipos** de la cabecera: `omen` para los enums,
`rune` para los structs, `meld` para las uniones, `bits` para los bitfields,
`echo` para los typedefs y `opaque` para los records incompletos. El orden
respeta las dependencias y un record con un campo no traducible se omite con
motivo. Las firmas las valida el checker y el layout coincide con C:
`pengu size --fields` muestra los mismos bytes, alineación y desplazamientos.

Las **macros constantes** también se traducen: enteros y decimales como
`define`, colores como `const Color`, alias de enums con su valor. Las macros
de función y las de plataforma se omiten con motivo en el informe.

Con `raylib` instalada, `pengu bindgen /usr/include/raylib.h --realm raylib
--out raylib.d.pengu --link raylib` genera 619 funciones y 40 constantes
(colores, versión, `PI`, `DEG2RAD`…), listas para compilar y enlazar.

Los bindings completos de raylib, raymath, rcamera, rlgl y raygui se mantienen
en el repositorio satélite
[raylib-penguscript](https://github.com/TuGatito/raylib-penguscript); los de
WebUI, en [webui-penguscript](https://github.com/TuGatito/webui-penguscript).
Este repositorio no conserva copias: genera el `.d.pengu` en el proyecto que lo
consume.

```bash
pengu bindgen /usr/include/raylib.h --realm raylib --link raylib \
  --out raylib.d.pengu
pengu bindgen ../raylib-pengu/include/raygui.h -I ../raylib-pengu/include \
  --base /usr/include/raylib.h --base-realm raylib --base-module ../raylib/raylib.d \
  --realm raygui --link raylib --out raygui.d.pengu
```

Añade `--check` para fallar si el archivo está desactualizado. `--base`
reutiliza otra cabecera: sus tipos se cualifican (`raylib::Rectangle`) y no se
repiten, así que `raygui.d.pengu` solo declara las 61 funciones `Gui*` y sus 6
constantes. Si la cabecera da por hecho que otra ya está incluida (raygui y
rcamera esperan `raylib.h`), `--include raylib.h` la pre-incluye con clang sin
re-emitir sus tipos. Cada satélite mantiene sus propios ejemplos y su
`scripts/verify.sh`.

## Enlaces con TypeScript

`ts-bindgen` es el hermano del anterior para el navegador: parte de un `.d.ts`
y produce un `.d.pengu` con bloques `host`.

```bash
pengu ts-bindgen third_party/dts/lib.dom.d.ts --realm js_dom --out dom.d.pengu
pengu ts-bindgen mi-libreria.d.ts --realm js_mi_lib --check   # en la suite
```

Traduce interfaces y clases a `host js::Nombre` (con `heir` para la herencia,
`mut` para las propiedades escribibles, `constructor`, `static` e índices),
`declare var` a `host global`, `declare namespace` a `host namespace`,
`declare function` a `declare`, y los typedefs simples a `echo`/`seal`. Lo que
no se puede escribir se omite con motivo (`--report` o `--json` lo detallan) y
las sobrecargas se colapsan en la primera firma. La salida es determinista, así
que `--check` sirve para el catálogo comprometido (`bun run gen:std-js`).

Estos enlaces describen objetos de JavaScript: compilar un archivo que invoque
`std/js/*` (o un catálogo generado) con `--target cpp` da **E0518**.

## Documentación

- [`docs/cheatsheet.md`](docs/cheatsheet.md): referencia del lenguaje.
- [`docs/stdlib.md`](docs/stdlib.md): biblioteca estándar por capas.
- [`docs/stdlib_api.md`](docs/stdlib_api.md): referencia generada desde el código (firmas exactas).
- [`docs/stdlib_js.md`](docs/stdlib_js.md): catálogo del navegador (`std/js/`), también generado.
- [`docs/ffi.md`](docs/ffi.md): enlaces con C, ABI, `.d.pengu` y `pengu bindgen`.
- [`docs/bindings.md`](docs/bindings.md): contrato de confianza de un binding: upstream fijado, reproducibilidad, ABI, callbacks, buffers y límites.
- [`docs/lsp.md`](docs/lsp.md): capacidades del servidor LSP y ajustes de la extensión.
- [`docs/javascript.md`](docs/javascript.md): backend JavaScript (`--target js`), forma del código emitido y diferencias con C++20.
- [`docs/releases.md`](docs/releases.md): tags, artefactos standalone, CI multiplataforma y límites de publicación.
- [`docs/testing.md`](docs/testing.md): `pengu test` y la convención `*.test.pengu`.
- [`docs/api_docs.md`](docs/api_docs.md): `pengu doc`, la referencia Markdown de la API de un proyecto y sus límites.
- [`docs/libraries.md`](docs/libraries.md): política de librerías puras, bindings, híbridos, nombres mágicos y contrato de las familias oficiales F10.
- [`docs/cheatsheet.md`](docs/cheatsheet.md): chuleta del lenguaje, con las secciones de objetos del host y de funciones `async`.
- `docs/errors.md`: catálogo de códigos de diagnóstico.
- [`scratch/plan_typescript.md`](scratch/plan_typescript.md): plan por fases.
- [`scratch/plan_extension_vscode.md`](scratch/plan_extension_vscode.md): auditoría y fases de la extensión.
- [`scratch/plan_lsp_intellisense.md`](scratch/plan_lsp_intellisense.md): plan de IntelliSense, tamaños e inlay hints.
