# umbral

Routing y middleware en **PenguScript**. `umbral` es la familia oficial de
routing de F11: router síncrono, params, query, middleware y dispatch sin red,
sin hilos y sin servidor en el núcleo. En F11.B el paquete es `kind = "hybrid"`
porque depende de `tinta` híbrida; conserva la API portable de F11.A, no declara
`[native]`, no expone `unsafe`, `raw<T>` ni `extern` y el código nativo vive en
`tinta`. Desde F11.B.3b, `umbral::serve_router(server, router, max_requests)`
conecta el router con el servidor nativo de `tinta`; el núcleo de routing sigue
siendo síncrono y sin red.

## Problema

Una aplicación necesita resolver una petición HTTP en memoria, con rutas
estáticas, parámetros y wildcards, sin levantar un servidor ni repartir el
matching en condiciones sueltas. `umbral` aplica una prioridad explícita
(estático > parámetro > wildcard), separa 404 de 405, cae HEAD sobre GET,
genera OPTIONS automático y ejecuta middleware en orden.

## Uso

```pengu
invoke "std/vector"
invoke "tinta"
invoke "umbral"

inicio = (c: ref<umbral::Context>) -> tinta::Response
  c.text("hola")

main = ->
  mut router = umbral::router()
  router.get("/", inicio)
  router.get("/users/:id", (c: ref<umbral::Context>) -> tinta::Response
    c.json("{\"id\":\"#{c.param("id").value_or("")}\"}")
  )

  pedido = tinta::request_new(tinta::Method::Get, tinta::url_parse("http://local/users/42").value())
  respuesta = router.dispatch(pedido)
```

Para servirlo con `tinta`, el programa debe importar la capa C++ de ambos
paquetes y pasar un `Server` ya ligado:

```pengu
invoke "tinta/cpp"
invoke "umbral/cpp"

main = -> void
  mut servidor = tinta::server(tinta::server_config().with_port(8080))
  fallo = servidor.bind()
  if fallo.is_some()
    return
  mut router = umbral::router()
  router.get("/", inicio)
  error = umbral::serve_router(mut servidor, router, 0)
  servidor.shutdown(1000)
```

`dispatch_wire` conserva el cuerpo de un HEAD sobre GET para que el servidor
calcule `Content-Length`; `dispatch` sigue vaciándolo en la API pura.
`serve_router` es solo C++ y responde `E0812` en JavaScript.

El ejemplo completo está en [`examples/demo.pengu`](examples/demo.pengu). Se
ejecuta con:

```sh
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
```

La salida es determinista y coincide en C++ y JavaScript.

## API

El contrato de F11.A está en
[`docs/libraries.md`](../../docs/libraries.md#104-umbral--routing-y-middleware-puros).
La referencia generada con `pengu doc` está en [`docs/api.md`](docs/api.md).

- `Router`: `router()`, `get/post/put/patch/delete/head/options(ruta, handler)`,
  `group(prefijo)`, `use(middleware)`, `use_middleware`, `mount(hijo)`,
  `not_found`, `method_not_allowed`, `error_handler`, `routes`,
  `match_request(request)` y `dispatch(request)`.
- `Route`: método, patrón, handler, middleware de ruta y orden.
- `Params`: pares ordenados con `get`, `get_all`, `has`, `keys`, `len` e
  `items`. `param` y `params_new` son constructores libres.
- `Context`: `request`, `method`, `path`, `param`, `query`, `params`,
  `query_params`, `allowed`, `json`, `text`, `html`, `redirect`, `status` y
  `with_header`.
- `Handler`: `Final`; se construye con `handler(accion)` y se invoca con
  `handler_call`.
- `Middleware`: `Callback`; se construye con `middleware(accion)` y se invoca
  con `middleware_call`. Devuelve `MiddlewareDecision` (`Continue` o
  `Respond(respuesta)`); `continue_decision()` y `respond_decision(respuesta)`
  son atajos.
- `RouteErrorKind` / `RouteError`: `invalid_path`, `invalid_param`,
  `invalid_wildcard`, `duplicate_route`, `invalid_middleware`, `not_found`,
  `method_not_allowed` e `internal`.
- `RouteResult`: `is_ok`, `is_err`, `route`, `error`.
- `MatchKind` / `MatchResult`: `found`, `not_found`, `method_not_allowed`, con
  `route`, `params` y `allowed`.
- `ErrorHandler`: `Callback`; se configura con `error_handler` y se invoca con
  `handle_error(router, contexto, error)`.

### Diferencias de forma respecto al contrato F11.A.0

- `match` es palabra clave del lenguaje; el método de matching se llama
  `match_request`.
- `get/post/...` aceptan directamente un `function<(ref<Context>) ->
  tinta::Response>` y lo envuelven en `Handler`; `not_found`,
  `method_not_allowed` y `use` aceptan la función correspondiente.
- `Router()` no se usa directamente porque los constructores con argumentos
  por defecto no se resuelven en C++; `router()` es el constructor estable.
- El middleware de F11.A es un guardián previo, no una cadena “onion” con
  `next`. Devuelve `Continue` para seguir o `Respond(respuesta)` para cortar.
  Así no se captura estado mutable por referencia y la regla es explicable.

### Matching y prioridad

- Prioridad: **estático > parámetro > wildcard**, comparando segmento a
  segmento y, en empate, por orden de registro.
- `:id` captura un segmento no vacío. `*ruta` captura el resto (cero o más) y
  debe ser el último. Los valores se decodifican con `tinta::url_decode`.
- Una ruta más específica gana aunque su método no coincida; el resultado es
  405, no un fallback a una ruta menos específica.
- Se ignoran las barras finales sobrantes para comparar; el matching estático
  es case-sensitive.
- `HEAD` cae sobre `GET` si no hay `HEAD` explícito. La respuesta conserva
  estado y cabeceras pero nunca devuelve cuerpo.
- `OPTIONS` automático devuelve 204 con `Allow`; una ruta `OPTIONS` explícita
  tiene prioridad.
- 404 y 405 son estados distintos. 405 incluye `Allow` con los métodos del
  patrón más específico.
- `group(prefijo)` devuelve un router hijo con el prefijo compuesto y copia del
  middleware actual; `mount` incorpora sus rutas y detecta duplicados.

### Límites explícitos

- El núcleo no tiene servidor, sockets, TLS, red, hilos ni asincronía. La
  integración `serve_router` delega el transporte y los hilos en `tinta`; el
  handler se ejecuta serializado en el hilo de `serve` de `tinta`. `dispatch` no hace
  E/S ni consulta el reloj.
- No hay regex en rutas, restricciones por tipo de segmento, rutas opcionales
  ni parámetros con nombre repetido en el mismo patrón.
- No hay middleware “onion”, inyección de dependencias, sesiones, cookies ni
  autenticación.
- El router no muta el `Context`: los handlers devuelven `tinta::Response`.
- No hay límite oculto de rutas; el usuario decide su cardinalidad.

## Tests y benchmarks

```sh
cd packages/umbral
pengu test .
pengu run --target js tests/umbral.test.pengu
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
pengu run benchmarks/bench.pengu
pengu audit
```

La suite cubre prioridad, params y query, middleware en orden y cortocircuito,
404/405, HEAD/OPTIONS, grupos, mount, errores de registro y paridad
C++/JavaScript. El benchmark mide matching, dispatch y query en cada máquina;
no publica cifras universales.

## Licencia

MIT.
