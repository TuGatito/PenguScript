<!-- Generado por pengu doc. No editar a mano. -->

# API de `umbral`

Routing y middleware sobre tinta, sin red ni hilos en el núcleo

- **Versión:** `0.1.0`
- **Tipo:** `lib`
- **Kind:** `hybrid`
- **Entrada:** `src/umbral.pengu`
- **Licencia:** `MIT`

Esta referencia se genera a partir del AST. El parser descarta los
comentarios `--`, así que no hay descripciones por símbolo: el bloque de
comentarios al inicio de cada archivo se usa como resumen del módulo.
Todo símbolo de nivel superior es público; el prefijo `_` es solo una
convención.

## `benchmarks/bench.pengu`

### Funciones

- estatico(c: ref<umbral::Context>) -> tinta::Response
- parametro(c: ref<umbral::Context>) -> tinta::Response
- comodin(c: ref<umbral::Context>) -> tinta::Response
- peticion(metodo: tinta::Method, ruta: string) -> tinta::Request
- main() -> void

## `examples/demo.pengu`

### Funciones

- inicio(c: ref<umbral::Context>) -> tinta::Response
- salud(c: ref<umbral::Context>) -> tinta::Response
- usuario(c: ref<umbral::Context>) -> tinta::Response
- buscar(c: ref<umbral::Context>) -> tinta::Response
- archivos(c: ref<umbral::Context>) -> tinta::Response
- vigia(c: ref<umbral::Context>) -> umbral::MiddlewareDecision
- no_encontrado(c: ref<umbral::Context>) -> tinta::Response
- no_permitido(c: ref<umbral::Context>) -> tinta::Response
- peticion(metodo: tinta::Method, ruta: string) -> tinta::Request
- main() -> void

## `src/context.pengu`

Realm: `umbral`.

### Funciones

- params_new() -> Params
- param(nombre: string, valor: string) -> Param
- handler(accion: function<(ref<Context>) -> tinta::Response>) -> Handler
- handler_call(accion: Handler, contexto: ref<Context>) -> tinta::Response
- middleware(accion: function<(ref<Context>) -> MiddlewareDecision>) -> Middleware
- middleware_call(accion: Middleware, contexto: ref<Context>) -> MiddlewareDecision
- continue_decision() -> MiddlewareDecision
- respond_decision(respuesta: tinta::Response) -> MiddlewareDecision

### Runes

- `rune Param` — campos: `_name: string`, `_value: string`; constructor `Param(name: string, value: string)`
- `rune Params` — campos: `_items: vector<Param>`; constructor `Params(items: vector<Param> = …)`
- `rune Context` — campos: `_request: tinta::Request?`, `_params: Params`, `_query: Params`, `_allowed: vector<tinta::Method>`; constructor `Context(request: tinta::Request, params: Params, query: Params, allowed: vector<tinta::Method>)`

### Omens

- `omen Handler` — Final(function<(ref<Context>) -> tinta::Response>)
- `omen MiddlewareDecision` — Continue; Respond(tinta::Response)
- `omen Middleware` — Callback(function<(ref<Context>) -> MiddlewareDecision>)

### Métodos (enchantings)

- `enchanting Param` — `name() -> string`, `value() -> string`
- `enchanting Params` — `get(nombre: string) -> string?`, `get_all(nombre: string) -> vector<string>`, `has(nombre: string) -> bool`, `keys() -> vector<string>`, `len() -> size_t`, `items() -> vector<Param>`
- `enchanting Context` — `request() -> tinta::Request`, `method() -> tinta::Method`, `path() -> string`, `param(nombre: string) -> string?`, `query(nombre: string) -> string?`, `params() -> Params`, `query_params() -> Params`, `allowed() -> vector<tinta::Method>`, `json(texto: string) -> tinta::Response`, `text(texto: string) -> tinta::Response`, `html(texto: string) -> tinta::Response`, `redirect(destino: string, status: int = 302) -> tinta::Response`, `status(codigo: int) -> tinta::ResponseResult`, `with_header(nombre: string, valor: string) -> tinta::ResponseResult`
- `enchanting MiddlewareDecision` — `name() -> string`

## `src/cpp.pengu`

Realm: `umbral_cpp`.

Sin símbolos públicos.

## `src/js.pengu`

Realm: `umbral_js`.

Sin símbolos públicos.

## `src/route.pengu`

Realm: `umbral`.

### Funciones

- make_error_handler(accion: function<(ref<Context>, RouteError) -> tinta::Response>) -> ErrorHandler

### Runes

- `rune RouteError` — campos: `_kind: RouteErrorKind`, `_path: string`, `_method: string`, `_message: string`; constructor `RouteError(kind: RouteErrorKind, path: string, method: string, message: string)`
- `rune Route` — campos: `_method: tinta::Method`, `_path: string`, `_handler: Handler`, `_middlewares: vector<Middleware>`, `_order: size_t`; constructor `Route(method: tinta::Method, path: string, handler: Handler, middlewares: vector<Middleware>, order: size_t)`
- `rune RouteResult` — campos: `_route: Route?`, `_error: RouteError?`; constructor `RouteResult(route: Route?, error: RouteError?)`
- `rune MatchResult` — campos: `_kind: MatchKind`, `_route: Route?`, `_params: Params`, `_allowed: vector<tinta::Method>`; constructor `MatchResult(kind: MatchKind, route: Route?, params: Params, allowed: vector<tinta::Method>)`

### Omens

- `omen RouteErrorKind` — InvalidPath; InvalidParam; InvalidWildcard; DuplicateRoute; InvalidMiddleware; NotFound; MethodNotAllowed; Internal
- `omen MatchKind` — Found; NotFound; MethodNotAllowed
- `omen ErrorHandler` — Callback(function<(ref<Context>, RouteError) -> tinta::Response>)

### Métodos (enchantings)

- `enchanting RouteErrorKind` — `name() -> string`
- `enchanting RouteError` — `kind() -> RouteErrorKind`, `path() -> string`, `method() -> string`, `message() -> string`, `to_string() -> string`
- `enchanting Route` — `method() -> tinta::Method`, `path() -> string`, `handler() -> Handler`, `middlewares() -> vector<Middleware>`, `order() -> size_t`
- `enchanting RouteResult` — `is_ok() -> bool`, `is_err() -> bool`, `route() -> Route`, `error() -> RouteError`
- `enchanting MatchKind` — `name() -> string`
- `enchanting MatchResult` — `kind() -> MatchKind`, `is_found() -> bool`, `is_not_found() -> bool`, `is_method_not_allowed() -> bool`, `route() -> Route?`, `params() -> Params`, `allowed() -> vector<tinta::Method>`

## `src/router.pengu`

Realm: `umbral`.

### Funciones

- router() -> Router
- handle_error(router: Router, contexto: ref<Context>, fallo: RouteError) -> tinta::Response

### Runes

- `rune Router` — campos: `_routes: vector<Route>`, `_middlewares: vector<Middleware>`, `_prefix: string`, `_not_found: Handler?`, `_method_not_allowed: Handler?`, `_error_handler: ErrorHandler?`, `_next_order: size_t`; constructor `Router(routes: vector<Route> = …, middlewares: vector<Middleware> = …, prefix: string = "", not_found: Handler? = …, method_not_allowed: Handler? = …, error_handler: ErrorHandler? = …, next_order: size_t = 0)`

### Métodos (enchantings)

- `enchanting Router` — `mut add_route(metodo: tinta::Method, camino: string, accion: function<(ref<Context>) -> tinta::Response>) -> RouteResult`, `mut get(camino: string, accion: function<(ref<Context>) -> tinta::Response>) -> RouteResult`, `mut post(camino: string, accion: function<(ref<Context>) -> tinta::Response>) -> RouteResult`, `mut put(camino: string, accion: function<(ref<Context>) -> tinta::Response>) -> RouteResult`, `mut patch(camino: string, accion: function<(ref<Context>) -> tinta::Response>) -> RouteResult`, `mut delete(camino: string, accion: function<(ref<Context>) -> tinta::Response>) -> RouteResult`, `mut head(camino: string, accion: function<(ref<Context>) -> tinta::Response>) -> RouteResult`, `mut options(camino: string, accion: function<(ref<Context>) -> tinta::Response>) -> RouteResult`, `group(prefijo: string) -> Router`, `mut use(accion: function<(ref<Context>) -> MiddlewareDecision>) -> void`, `mut use_middleware(accion: Middleware) -> void`, `mut mount(hijo: Router) -> RouteResult`, `mut not_found(accion: function<(ref<Context>) -> tinta::Response>) -> void`, `mut method_not_allowed(accion: function<(ref<Context>) -> tinta::Response>) -> void`, `mut error_handler(accion: function<(ref<Context>, RouteError) -> tinta::Response>) -> void`, `prefix() -> string`, `routes() -> vector<Route>`, `middlewares() -> vector<Middleware>`, `not_found_handler() -> Handler?`, `method_not_allowed_handler() -> Handler?`, `error_handler_value() -> ErrorHandler?`, `match_request(request: tinta::Request) -> MatchResult`, `dispatch(request: tinta::Request) -> tinta::Response`, `dispatch_wire(request: tinta::Request) -> tinta::Response`, `dispatch_internal(request: tinta::Request, vaciar_head: bool) -> tinta::Response`

## `src/router_support.pengu`

Realm: `umbral`.

### Funciones

- normalize_route_path(camino: string) -> string
- join_prefix(prefijo: string, camino: string) -> string
- pattern_segments(camino: string) -> vector<string>
- path_segments(camino: string) -> vector<string>
- decode_segment(segmento: string) -> string
- valid_param_name(nombre: string) -> bool
- validate_pattern(camino: string) -> RouteError?
- match_segments(patron: vector<string>, camino: vector<string>) -> Params?
- matches_pattern(patron: string, camino: string) -> Params?
- pattern_score(patron: string) -> vector<int>
- compare_score(izquierda: vector<int>, derecha: vector<int>) -> int
- best_routes(rutas: vector<Route>, camino: string) -> vector<Route>
- route_has_method(rutas: vector<Route>, metodo: tinta::Method) -> bool
- find_exact(rutas: vector<Route>, metodo: tinta::Method) -> Route?
- allowed_methods(rutas: vector<Route>) -> vector<tinta::Method>
- allow_value(metodos: vector<tinta::Method>) -> string
- match_routes(rutas: vector<Route>, request: tinta::Request) -> MatchResult
- plus_to_space(texto: string) -> string
- decode_query_component(texto: string) -> string
- query_params(consulta: string) -> Params
- make_route(metodo: tinta::Method, camino: string, accion: function<(ref<Context>) -> tinta::Response>, prefijo: string, orden: size_t, middlewares: vector<Middleware>) -> RouteResult
- same_route(izquierda: Route, derecha: Route) -> bool
- duplicate_route(rutas: vector<Route>, ruta: Route) -> bool
- text_response(status: int, texto: string) -> tinta::Response
- not_found_response() -> tinta::Response
- method_not_allowed_response(permitidos: vector<tinta::Method>) -> tinta::Response
- options_response(permitidos: vector<tinta::Method>) -> tinta::Response
- internal_error_response(fallo: RouteError) -> tinta::Response

## `src/server.pengu`

Realm: `umbral`.

### Funciones

- serve_router(mut servidor: tinta::Server, router: Router, max_requests: int = 0) -> tinta::HttpError?

## `src/umbral.pengu`

Realm: `umbral`.

Sin símbolos públicos.

## `tests/fixtures/serve_router.pengu`

### Funciones

- raiz(c: ref<umbral::Context>) -> tinta::Response
- salud(c: ref<umbral::Context>) -> tinta::Response
- eco(c: ref<umbral::Context>) -> tinta::Response
- main() -> void
