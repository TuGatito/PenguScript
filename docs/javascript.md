# Backend JavaScript (`--target js`)

PenguScript compila a C++20 por defecto. Con `--target js` el mismo programa se
emite como **módulos ES2022** (`.mjs`) que se pueden importar desde cualquier
proyecto de Bun, Node.js o el navegador:

```bash
pengu build --target js examples/010_hello/main.pengu
pengu run --target js examples/010_hello/main.pengu
pengu build --target js --out dist examples/010_hello/main.pengu
```

La salida es un `.mjs` por `realm`, un `pengu_rt.mjs` con el runtime mínimo y un
`index.mjs` que arranca el programa. Solo se emiten los símbolos alcanzables
desde `main`, así que el resultado se lee como código escrito a mano.

## Forma del código emitido

- Un `rune` sin comportamiento (sin `constructor`, `destructor`, `heir` ni
  `enchanting`) es una **fábrica de objetos planos**:

  ```js
  export function Punto(x, y) {
    return { x, y };
  }
  ```

  Es estructuralmente una `interface` y se serializa directo con
  `JSON.stringify`.

- Un `rune` con comportamiento es una **clase ES2022** con `extends`, `super`,
  `this` y `_clone()` para las copias por valor.
- `omen` unitarias y `flags` son objetos congelados de enteros (`Color.Red`);
  las algebraicas son `{ tag, _0, … }` creadas por funciones congeladas.
- `seal` y `echo` desaparecen en runtime (cuestan cero).
- Las funciones de `enchanting` son funciones libres con *name mangling*
  (`string__to_upper`, `abs__int8_t`), nunca parches de `prototype`.
- Un `rune` con `destructor` emite `_destroy()` y **los bloques que declaran
  locales de ese tipo se envuelven en `try/finally`**, así que el destructor
  corre al salir del ámbito, en cada iteración de un bucle y también al volver
  antes de tiempo:

  ```js
  export function main() {
    let c;
    try {
      c = new Caja("uno");
      println("dentro");
    } finally {
      c?._destroy();
    }
  }
  ```

  Limitación conocida: un **temporal** con destructor que no se guarda en una
  variable no se destruye (C++ sí lo haría al final de la expresión).

## Semántica que se conserva

- **Valor vs. referencia**: asignar un `rune` o un contenedor sin `ref<T>`
  copia (`rt.clone`), igual que el backend C++.
- **Enteros**: `int64_t` y `uint64_t` usan `BigInt` (con `--int64 number` para
  IEEE 754, más rápido y con pérdida por encima de 2⁵³); la división entera es
  `Math.trunc(a / b)`. Los algoritmos de 64 bits de `sello` (SHA-512,
  SHA3-256 y los KDF con SHA-512) solo prometen paridad en el modo `bigint`;
  con `--int64 number` no se anuncia corrección criptográfica.
- **Formato de dobles**: `echo`/`println` de un `double` reproduce el `%g` de
  C++ (6 cifras significativas), no el `Number#toString` de JavaScript.
- **`match` exhaustivo**: un `match` sin variante que coincida termina con
  `rt.panic("match sin variante")`, como el `::pengu::panic` de C++.
- **`async`/`await`**: `future<T>` se emite como `Promise<T>`; las IIFEs que
  contienen un `await` se vuelven `await (async () => { … })()`.

## Diferencias conocidas frente a C++20

| Tema | C++20 | JavaScript |
|------|-------|------------|
| `#texto` | bytes UTF-8 | unidades UTF-16 |
| Captura de closures | copia al crear | instantánea de la variable; un objeto conserva su identidad |
| Iteración de `map`/`set` | ordenada | orden de inserción |
| `int64_t` | exacto | `BigInt` (o `number` con `--int64 number`) |
| `os::arch()` | `x86_64`, `aarch64`, `armv7`, `x86`, `wasm32` | se traduce desde Node |
| `random` | `std::mt19937_64` | xorshift128+ |
| `async`/`await` | `Task<T>` eager (`.get()` al hacer `await`) | `Promise` |
| `size`, `bindgen`, FFI, `thread`, `meld` | sí | no (solo `--target cpp`) |

Las diferencias están cubiertas por `tests/e2e/js_parity.test.ts` y
`tests/e2e/js_std_parity.test.ts`, que compilan el mismo fuente con los dos
backends y comparan la salida byte a byte.

### Server-Sent Events en `tinta`

El parser y el formateador de `text/event-stream` de F11.B.5b (`SseParser`,
`SseEvent`, `sse_format_event`, `sse_format_events` y
`sse_response_headers`) son portables y compilan con `--target js`. El cliente
de red `EventStream` y `EventStream.connect` son exclusivos de C++ porque usan
el transporte nativo; con `--target js` el selector de `tinta/cpp` responde
`E0812`. No se implementa un `EventSource` simulado con `fetch`: si se necesita
SSE en JavaScript, el host debe usar su propia API o `fetch` directamente, sin
prometer la misma semántica de reconexión, `Last-Event-ID` y límites.
`tests/packages/tinta_sse.test.ts` compara el parser/formateador C++ y JS y
comprueba la divergencia del cliente nativo.

### `multipart/form-data` en `tinta`

El parser (`multipart_parse`), el constructor (`multipart_new`,
`multipart_with_boundary`, `add_field`, `add_file`, `finish`) y los helpers de
`Request` (`multipart_from_request`, `multipart_request`, `multipart_attach`)
de F11.B.5c son portables y compilan con `--target js`. Comparten el mismo
framing, límites, errores estables y roundtrip que C++, incluidos cuerpos
binarios, nombres duplicados y validación de CRLF/NUL. No se simula
`FormData` del navegador ni se ofrece transporte nativo en JavaScript: el
servidor y el cliente de red siguen siendo exclusivos de C++ y responden
`E0812` a través de `tinta/cpp`. `tests/packages/tinta_multipart.test.ts`
compara la salida C++/JS y prueba los helpers de red con el backend nativo.

Las closures capturan por copia en ambos backends. En JavaScript la captura se
materializa con una IIFE que recibe los valores al crear la closure; para
primitivos coincide con C++. Un objeto capturado conserva su identidad porque
JavaScript no tiene objetos por valor: mutarlo después desde fuera también se
verá dentro de la closure. No uses esa vía para compartir estado mutable; usa
`shared<T>` y sincronización explícita.

## Rendimiento

`scripts/bench_backends.sh` compila el mismo bucle aritmético de 10⁶
iteraciones con los dos backends y mide el mínimo de cinco ejecuciones
(incluye el arranque del proceso):

| Backend | Tiempo |
|---------|--------|
| C++20 (`-O1`) | ≈3 ms |
| JavaScript en Bun | ≈36 ms |

Es decir, **≈12× más lento** en un bucle numérico apretado; el arranque de Bun
es de ≈3 ms, así que casi todo el tiempo es el bucle. Es el precio de la
aritmética dinámica: el backend JavaScript prioriza legibilidad y corrección
semántica sobre velocidad en bucles calientes. Para código intensivo en
cómputo, `--target cpp`.

La aritmética entera emitida a JavaScript también es comprobada: suma, resta,
multiplicación, división, módulo, negación y desplazamientos llaman a
`rt.checked_int` y terminan en panic ante overflow o rango inválido, igual que
C++. `T::try_from` usa `rt.try_int` y devuelve `null` fuera de rango (incluidos
enteros no finitos), sin normalizar en silencio; `T::wrapping_*` sigue siendo
la única operación con wrap modular explícito.

## Navegador: `std/js/*`

Los módulos `std/js/*` describen objetos que solo existen en un host
JavaScript (DOM, Canvas, `localStorage`, `fetch`…). Se declaran con `host` y
solo compilan con `--target js`; usar cualquiera de ellos con `--target cpp`
informa **E0518** antes de generar código.

```pengu
invoke "std/js/types"
invoke "std/js/dom"
invoke "std/js/canvas"
invoke "std/js/console"

main = ->
  document.title = "Hola, DOM"
  mut lienzo = document.createElement("canvas") as js::HTMLCanvasElement
  lienzo.width = 320
  mut ctx = lienzo.getContext("2d")
  ctx.fillStyle = "rojo"
  ctx.fillRect(0.0, 0.0, 10.0, 10.0)
  console.log(lienzo.width)
```

Se emite exactamente lo que se escribe (`new Point(...)`, `document.title = …`,
`Math.max(...)`): los objetos del host nunca se clonan ni se cajan en `any`.
`js::String`, `js::Number` y `js::Boolean` son `echo` sobre `string`, `double` y
`bool`, así que los literales nativos pasan sin conversión; `js_array_from` y
`js_to_vector` copian explícitamente en la frontera para no compartir la
posesión. Los `future<T>` de `std/js/fetch` y compañía se esperan con `await`.

Catálogo actual: `types`, `number`, `string`, `boolean`, `array`, `object`,
`map`, `set`, `promise`, `console`, `timers`, `events`, `dom`, `canvas`,
`fetch`, `storage`, `performance`, `math` y `url`.

Además hay tres módulos **generados** con `pengu ts-bindgen`, que no se editan
a mano (`bun run gen:std-js` los regenera y `--check` falla si están viejos).
La reproducibilidad byte a byte se prueba en
`tests/tsbindgen/reproducibility.test.ts`, que ejecuta el CLI dos veces desde
directorios, zonas horarias y locales distintos y comprueba que no aparecen
rutas absolutas ni fechas:

| Módulo | Tipos | Para qué |
|--------|-------|----------|
| `std/js/dom_generated.d.pengu` | 1 123 | todo `lib.dom.d.ts`: DOM, eventos, canvas, storage, fetch, performance |
| `std/js/es5_generated.d.pengu` | 72 | `lib.es5.d.ts` |
| `std/js/{fetch,storage,performance}_generated.d.pengu` | 34 / 13 / 23 | solo ese dominio, para quien quiera un archivo pequeño |

Un programa con `invoke "std/js/dom_generated"` y nada más ya puede crear
lienzos, pintar, registrar eventos, usar `localStorage` y esperar `fetch`:

```pengu
invoke "std/js/dom_generated"
invoke "std/js/types"

main = ->
  mut lienzo = document.createElement("canvas") as js::HTMLCanvasElement
  lienzo.width = 320
  mut ctx = lienzo.getContext("2d").value()
  ctx.fillStyle = "#123456"
  ctx.fillRect(0.0, 0.0, 320.0, 200.0)
  console.log("listo")
```

### WebGL, WebAudio y WebGPU

`std/js/dom_generated.d.pengu` incluye también `WebGLRenderingContext` (y sus
tipos: shaders, programas, buffers), `AudioContext` y compañía: el cierre de
dependencias de esos dominios es 757 y 790 de los 1 123 tipos, así que generar
archivos propios solo duplicaría el catálogo. Un programa con shaders se
escribe y se ejecuta tal cual:

```pengu
mut gl = lienzo.getContext("webgl").value() as js::WebGLRenderingContext
const programa = gl.createProgram()
const vertice = gl.createShader(gl.VERTEX_SHADER)
gl.shaderSource(vertice, VERTICE)
gl.compileShader(vertice)
gl.attachShader(programa, vertice)
gl.linkProgram(programa)
gl.useProgram(programa)
gl.viewport(0, 0, 320, 240)
gl.drawArrays(gl.TRIANGLES, 0, 3)
```

**WebGPU no está en `lib.dom.d.ts` (TypeScript 5.7)**: su dominio existe en
`src/tsbindgen/domain.ts`, pero genera 0 tipos y lo informa en las omisiones.
Para tenerlo hará falta un `.d.ts` externo (`@webgpu/types`) en
`third_party/dts`; es la única pieza del navegador que queda fuera del catálogo.

La referencia de cada módulo del catálogo (tipos, miembros, globales) está en
[`stdlib_js.md`](stdlib_js.md), generada desde los `.d.pengu` con
`bun run gen:std-js-docs`.

Los parches declarativos de `src/tsbindgen/overrides.ts` corrigen lo que el
`.d.ts` no puede expresar (uniones que acaban en `js::Any`, `getElementById`
devolviendo `js::HTMLElement?`, `setTimeout` devolviendo `int`, etc.); el
informe de `pengu ts-bindgen --report` lista cuántos miembros se parchearon.

Los **namespaces** del host (`Math`, `JSON`…) se usan con `::`:

```pengu
const raiz: double = Math::sqrt(144.0)   -- Math.sqrt(144)
const pi: double = Math::PI              -- Math.PI
```

Construir un objeto del host es llamar a su tipo (`js::URL("...")`), que se
emite como `new URL(...)`; los `future<T>` de `std/js/fetch` y `std/js/timers`
se esperan con `await`, y los callbacks (`set_timeout(() -> …, 10)`) se pasan
como funciones de JavaScript sin envolver.

## Bindings nativos y F10

Un paquete `kind = "cpp"` depende del plan nativo de C++ y no se compila con
`--target js`: intentarlo es E0812. Esto incluye `bruma-yaml`, el binding
opcional de YAML sobre libyaml, `sello-tls` (cliente TLS sobre OpenSSL),
`sello-aes` (AES-256-GCM sobre OpenSSL) y `sello-sign` (firmas Ed25519 sobre
OpenSSL). No hay paridad JavaScript de esos paquetes ni se promete: `[native]`
se ignora en el target JS, pero el paquete `cpp` no entra en el grafo de un
programa JavaScript. Las familias puras `bruma` (JSON, TOML
y CSV), `sello` (hashes, HMAC, KDF, entropía y UUID) y `eco` (logs
estructurados, campos, sinks y logger explícito) sí mantienen paridad
C++/JavaScript. `eco` no usa `shared<T>`: el sink de memoria conserva los
registros en el propio `Logger` y sus métodos de registro son `mut`.

## F11.B: `tinta` híbrida en JavaScript

En F11.B `tinta` pasa a `kind = "hybrid"` y separa el transporte por backend.
El núcleo portable (`src/tinta.pengu`) mantiene `Method`, `Url`, `Headers`,
`Body`, `Request`, `Response` y sus errores con paridad C++/JavaScript. En
**F11.B.1.2a** la capa JS (`src/js.pengu`) solo expone ese núcleo: el cliente
HTTP/1.1 nativo es exclusivo de C++ y se pide con `invoke "tinta/cpp"`. En
**F11.B.1.2b** ese cliente añade TLS sobre OpenSSL 3, también solo C++. En
**F11.B.1.2c** la capa C++ añade un servidor HTTP/1.1 básico con el shim POSIX
`tinta_server.c`; sigue siendo exclusivo de C++ y no tiene callback C ni
equivalente JavaScript. **F11.B.1.2d** añade keep-alive secuencial,
HTTP/1.0 mínimo, timeout idle, límite de peticiones y chunked de entrada/salida
con extensiones y trailers, todo en la capa C++. **F11.B.2a** añade
`RedirectPolicy` al núcleo portable (el tipo y sus helpers compilan en ambos
backends), pero el cliente que los aplica sigue siendo exclusivo de C++.
**F11.B.2b** añade gzip/deflate al cliente C++ con el shim zlib; el núcleo
portable solo añade el nombre de error `unsupported_encoding`. **F11.B.2c**
añade `SameSite`, `Cookie` y `CookieJar` al núcleo portable con paridad
C++/JavaScript: el parser `Set-Cookie`, el matching de dominio/path/secure y la
expiración no dependen de sockets. La sesión que envía y guarda cookies
(`ClientSession`) es exclusiva de C++ porque usa el cliente HTTP nativo; no hay
un `ClientSession` JavaScript ni un jar global. **F11.B.2d** añade `PoolOptions`
al núcleo portable (opciones y validación compilan en C++ y JavaScript), pero
el pool de conexiones keep-alive vive dentro de `ClientSession` y es exclusivo
de C++: no hay conexiones, handles ni pool en JavaScript. `Client` sigue sin
pool y abre una conexión por petición. **F11.B.2e** añade `ResponseStream` y
`open_stream` al cliente C++ nativo: `Content-Length`, chunked incremental y
cuerpos hasta cierre, con `max_body` acumulado y devolución al pool al EOF.
Esta API no existe en JavaScript: `Client.open_stream`, `ClientSession`,
`ResponseStream` y el resto del transporte responden `E0812` porque
`invoke "tinta/cpp"` no compila con `--target js`. La alternativa documentada
es `fetch`/`Promise` y los streams del host (Node, Bun o navegador), sin
`ResponseStream` de `tinta` ni pool controlable. La capa JS conserva el error
`tls_unsupported` del núcleo; F11.B cierra **sin** un wrapper de cliente
`fetch`/`Promise` de `tinta`, así que la aplicación usa el `fetch` del host
directamente y no se promete la semántica de `tinta`. **F11.B.2f** añade `Proxy` al núcleo portable
(`None`, `Http(Url)`, `Https(Url)` y `NoProxy(vector<string>)`) con
`proxy_name`, `proxy_url`, `proxy_mode`, `proxy_bypasses` y `validate_proxy`;
el tipo y el matching compilan en JavaScript, pero el transporte que aplica el
proxy sigue siendo exclusivo de C++. No se leen variables de entorno: la
configuración es explícita con `Client.with_proxy`. `NoProxy` usa matching
exacto o por sufijo con punto y no interpreta comodines ni puertos. Un programa
que use `Client`/`ClientSession` con proxy y `--target js` responde `E0812`.
**F11.B.2g** añade `CONNECT` y TLS de extremo a extremo para `https://` sobre
un proxy HTTP, pero solo en el transporte C++; el tipo `Proxy` y su matching
siguen compilando en JavaScript. Un programa que use el cliente C++ con proxy
sigue respondiendo `E0812` con `--target js`; no hay un `CONNECT` JavaScript ni
se simula TLS en el navegador. **F11.B.2h** añade llhttp 9.5.0 solo al
transporte C++; el núcleo portable y el backend JavaScript no cambian.
**F11.B.4a** añade el cliente HTTP/2 nativo sobre nghttp2 1.71.0, también solo
en C++. `Http2Mode`, `Http2Options`, `Client.with_http2`, `Client.http2`,
`Response.trailers`, `Response.trailer` y el transporte HTTP/2 no existen en
JavaScript: un programa que pida `invoke "tinta/cpp"` con `--target js`
responde `E0812` antes del codegen. No hay h2c, ALPN, multiplexación ni un
cliente HTTP/2 simulado en el navegador; la alternativa documentada es
`fetch`/`Promise`, que negocia lo que el host permita sin exponer trailers ni
streams de `tinta`. El núcleo portable conserva los nombres de error
`http2_unsupported`, `http2_goaway` y `http2_stream_reset` y el campo de
trailers de `Response`, pero no implementa transporte. **F11.B.4b** añade TLS
servidor (`ServerTlsOptions`, `server_tls`, `server_tls_mutual`,
`ServerConfig.with_tls`) solo a la capa C++ sobre OpenSSL 3; no hay servidor
TLS, certificados, mTLS ni ALPN en JavaScript. El núcleo portable conserva los
nombres de error `tls_certificate_invalid` y `tls_client_auth_failed`, pero
ningún programa JavaScript puede abrir un listener TLS. **F11.B.4c** añade el
servidor HTTP/2 (ALPN `h2` y h2c de conocimiento previo) solo a la capa C++;
`ServerConfig.with_http2_prior_knowledge`, el servidor h2 y las sesiones
nghttp2 son exclusivos de C++. No hay servidor HTTP/2, h2c, SETTINGS, GOAWAY ni
streams en JavaScript: los programas que pidan `invoke "tinta/cpp"` con
`--target js` siguen respondiendo `E0812` antes del codegen. El núcleo portable
conserva los nombres de error `http2_goaway`, `http2_stream_reset` y
`http2_unsupported`, pero no implementa transporte.

**F11.B.4d** añade pool y multiplexación HTTP/2 de cliente, también solo a la
capa C++. Una sesión persistente por origen, `ClientSession.send_batch`, el
streaming HTTP/2 con flow control y los reintentos acotados no existen en
JavaScript. `idle_h2_connections`, `idle_http1_connections`, `BatchResult` y
`ResponseStream.trailers` son APIs C++; un programa que pida
`invoke "tinta/cpp"` con `--target js` sigue respondiendo `E0812` antes del
codegen. El núcleo portable conserva los nombres de error
`http2_unsupported`, `http2_goaway` y `http2_stream_reset`, pero no implementa
transporte ni multiplexación. La alternativa documentada es `fetch`/`Promise`,
que negocia lo que permita el host y no expone lotes ni trailers de `tinta`.

**F11.B.6a** añade `Compression` y `CompressionOptions` al núcleo portable:
`Compression::name/is_required/is_optional`, `default_compression_options()`,
`compression_none()`, `with_brotli`/`with_zstd` y `accept_encoding()` compilan
en C++ y JavaScript porque solo describen la política. La decodificación real
de `br` y `zstd` sigue siendo exclusiva del cliente C++ y de su shim nativo:
JavaScript no decodifica esos cuerpos, no finge soporte y no cambia
`fetch`/`Promise` ni la paridad de gzip/deflate del host. Un programa que pida
`invoke "tinta/cpp"` con `--target js` responde `E0812` antes del codegen. El
error estable es `unsupported_encoding` cuando el transporte no acepta la
codificación; no se añade un decodificador JavaScript de Brotli/Zstd.

**F11.B.6d** añade `ServerCompressionOptions`, `server_compression()` y
`validate_server_compression()` al núcleo portable, pero la compresión real de
respuestas y su negociación `Accept-Encoding` viven en la capa C++ y en el shim
zlib/Brotli/Zstandard. No hay servidor JavaScript, ni `ServerConfig` con
compresión efectiva, ni codificador JS de `gzip`/`deflate`/`br`/`zstd` en
`tinta`. Un programa que pida `invoke "tinta/cpp"` con `--target js` sigue
respondiendo `E0812` antes del codegen; la alternativa es la compresión del
host o del proxy, fuera del contrato de `tinta`. La divergencia es explícita:
el servidor comprime solo respuestas bufferizadas y solo en C++.

**F11.B.5a** añade WebSocket RFC 6455 solo a la capa C++: `WebSocket`,
`WebSocketOptions`, `WebSocketMessage`, `WebSocketReceiveResult`,
`websocket_connect`, `websocket_server_accept` y
`Server.accept_websocket` no existen en JavaScript. El códec de frames, el
masking, la fragmentación, ping/pong, close, UTF-8 y los límites viven en el
shim nativo `tinta_ws.c`; el cliente usa TCP/TLS C++ y el servidor el acceptor
HTTP/1.1/TLS existente. No hay `WebSocket` de navegador simulado, ni servidor
WebSocket JavaScript, ni permessage-deflate, subprotocolos, proxy WebSocket o
HTTP/2 extended CONNECT. Un programa que pida `invoke "tinta/cpp"` con
`--target js` responde `E0812` antes del codegen. La alternativa documentada es
la API WebSocket del host (navegador, Node o Bun), que no comparte el parser ni
los límites de `tinta`.

El servidor HTTP no existe en JavaScript. Las APIs de servidor (`server`,
`ServerConfig`, `Server`, `H3Server`, `H3ServerConfig`, `H3Client`,
`Http3Options`, `h3_tls`, `h3_server`, `http3_client`, `http3_options`,
`http3_available`, `accept_request`, `serve`, `serve_until`, `serve_stream`,
`serve_stream_until`, `ResponseWriter`, `shutdown`, `umbral::serve_router` y
`umbral::serve_router_h3`) responderán `E0812` con una nota que indica que el
servidor es exclusivo de C++. Cualquier programa que pida
`invoke "tinta/cpp"` con `--target js` falla con `E0812` antes del codegen. No
hay stubs que acepten peticiones falsas, un `ResponseWriter` simulado ni una
emulación de sockets en el navegador. El streaming de servidor de F11.B.5d1
(HTTP/1.1/TLS) y F11.B.5d2 (HTTP/2 con DATA y flow control), igual que el SSE en
vivo, usa el shim C++ (`tinta_server_write` o `tinta_h2_server_write`); en
JavaScript no se finge un servidor `text/event-stream` con `fetch` ni un
`ResponseWriter` h2. El parser y el formateador SSE siguen siendo portables.

**F11.B.6b/F11.B.6c** añaden servidor y cliente HTTP/3 (`H3Server`,
`H3ServerConfig`, `H3Client`, `Http3Options`, `h3_tls`, `h3_server`,
`http3_client`, `http3_options`, `http3_available` y
`umbral::serve_router_h3`) solo a la capa C++ sobre ngtcp2, nghttp3 y
OpenSSL. No hay cliente HTTP/3, QUIC, UDP, TLS 1.3, QPACK, trailers ni
`curl --http3` en JavaScript; un programa que pida `invoke "tinta/cpp"` con
`--target js` sigue respondiendo `E0812` antes del codegen. El núcleo portable
conserva los nombres `http3_unsupported`, `http3_goaway` y
`http3_stream_reset` para que el código que consulta errores pueda
distinguirlos, pero no se simula un listener UDP, un cliente QUIC ni un
servidor HTTP/3 falso. La alternativa documentada sigue siendo la API HTTP del
host (`fetch`/`Promise`).

**F11.B.6e** añade hooks de observabilidad. `Hooks`, `HookEvent`, `HookKind`,
`HookDirection` y `HookOutcome` son tipos puros y existen en el núcleo
portable, de modo que una aplicación JS puede construir y probar eventos. El
transporte nativo no emite eventos en JavaScript: `Client.with_hooks`,
`ClientSession.set_hooks`, `ServerConfig.with_hooks`,
`H3ServerConfig.with_hooks` y `H3Client.with_hooks` son APIs C++ y un programa
que pida `invoke "tinta/cpp"` con `--target js` responde `E0812` antes del
codegen. No se fabrican eventos de un servidor ni de un cliente que no existen
en JS, ni se conecta un `fetch` del host a un registro global.

**F11.B.6f** cierra F11.B sin añadir capacidad JavaScript nueva. La capa JS
sigue siendo el núcleo portable: no hay cliente de transporte, servidor,
HTTP/2/HTTP/3, WebSocket nativo, SSE de red, compresión nativa, multipart de
red ni hooks de transporte en JS. c-ares se difiere a F12 y el cliente C++
sigue usando `getaddrinfo` bloqueante; no existe `DnsOptions` en la API
implementada. La aplicación JavaScript que necesite red usa el `fetch` del host
y asume sus límites, sin presentarlos como paridad de `tinta`. La superficie
cerrada y sus límites están en
[`docs/libraries.md`](libraries.md#101140-f11b6f--puerta-final-y-cierre-de-f11b).

**F11.B.5d3** añade `open_request`, `BodyFraming`, `RequestWriter` y
`finish_request` al cliente C++ para enviar el cuerpo de una petición HTTP/1.1
por bloques. **F11.B.5d4** extiende el mismo `RequestWriter` a HTTP/2 (DATA
incremental, flow control de envío, END_STREAM, RST_STREAM/GOAWAY y sesiones
persistentes). Son APIs exclusivas de C++: no existen en `src/js.pengu` ni se
simulan con `fetch`. Un programa que pida `invoke "tinta/cpp"` con
`--target js` responde `E0812` antes del codegen. La alternativa JavaScript
documentada es el cuerpo de `fetch`/`Request` del host, sin `RequestWriter` ni
framing controlado por `tinta`; `is_http2()` tampoco existe en JS.

El cliente C++ es bloqueante; `Client` abre una conexión por petición y
`ClientSession` puede reutilizarla con un pool de sesión. `open_stream` entrega
un `ResponseStream` bloqueante: `read(max_bytes)` espera al socket y no hay
`WouldBlock` ni `async/await` en C++. El servidor C++ tiene un acceptor `poll`
y un pool acotado de workers de transporte, pero el handler se ejecuta
serializado en el hilo de `serve`; no hay pool de handlers en JavaScript ni en
C++. Mantiene keep-alive, cierre por `Connection: close`, timeout idle, límite
de peticiones y parada ordenada. No se añade `async/await` a C++. El cliente y el servidor C++
decodifican y emiten respuestas chunked con extensión y trailer; en JavaScript
no existe servidor ni `ResponseStream`, y F11.B cierra sin un wrapper de cliente
`fetch`/`Promise` de `tinta`. Las capacidades del host (Node, Bun o navegador)
se documentan como divergencia, no como paridad total. El contrato de F11.B, la
matriz de paridad y los límites están en
[`docs/libraries.md`](libraries.md#1011-fase-11b--contrato-de-tinta-completa).

## Opciones

| Opción | Efecto |
|--------|--------|
| `--target cpp\|js` | backend (por defecto `cpp`) |
| `--out <ruta>` | directorio de salida de los `.mjs` |
| `--int64 bigint\|number` | representación de los enteros de 64 bits |
| `--jsdoc` | añade `@param`/`@returns` a las funciones emitidas |
| `--release` | modo de optimización del backend C++ |

Con `--target js`, `pengu size` y `pengu bindgen` responden con un error claro:
dependen del modelo de memoria de C++.
