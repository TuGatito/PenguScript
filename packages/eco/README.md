# eco

Logs estructurados en **PenguScript puro**. `eco` es la familia oficial de
logs y eventos de F10: no contiene código nativo, no declara `[native]`, no
expone `unsafe`, `raw<T>` ni `extern` y no depende de ningún binding.

No hay logger global. Cada aplicación crea su `Logger`, decide sus sinks y lo
pasa explícitamente. El núcleo es síncrono, no abre hilos y no bufferea en
segundo plano.

## Problema

Una aplicación necesita registrar eventos con nivel, objetivo, campos y sinks
distintos sin repartir el estado en variables globales ni depender de una
librería nativa. `eco` da un `Record` explícito, un logger que se puede clonar
y configurar, filtros por nivel, campos ordenados y sinks de texto, JSON,
archivo, memoria y composición. Un fallo de sink devuelve `false`; no se
silencia.

## Uso

```pengu
invoke "std/io"
invoke "std/vector"
invoke "eco"

main = ->
  mut log = eco::logger("api", vector<eco::Sink>[eco::memory_sink()])
  log = log.with_field(eco::field("servicio", eco::text_value("api")))

  log.info("arranque", vector<eco::Field>[
    eco::field("puerto", eco::int_value(8080))
  ])

  for registro in log.memory_records()
    io::println(eco::format_text(ref(registro)))
```

El ejemplo completo, con logger hijo, nivel de filtro, `redacted` y JSON, está
en [`examples/demo.pengu`](examples/demo.pengu). Se ejecuta con:

```sh
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
```

La salida del ejemplo es determinista y coincide en C++ y JavaScript.

## API

El contrato de F10.0 está en
[`docs/libraries.md`](../../docs/libraries.md#963-eco--logs-y-eventos). La
referencia generada con `pengu doc` está en [`docs/api.md`](docs/api.md).

- `Level`: `Trace`, `Debug`, `Info`, `Warn`, `Error`, `Fatal` y `Off`, con
  `name()`, `severity()` y `level_from_text(texto)`.
- `FieldValue`: `Null`, `Bool`, `Int`, `Float`, `Text`, `Redacted` y `List`,
  con `type_name()`, `is_redacted()` y accesos `as_*`.
- `Field`: `key()`, `value()`, `is_valid()` y `error()`; se construye con
  `field(clave, valor)`. Una clave vacía es `InvalidField`.
- `Record`: `timestamp_millis`, `level`, `target`, `message` y `fields`, con
  `field`, `has`, `with_field` y `with_fields`.
- `Sink`: `name()`, `write(ref<Record>)`, `flush()` y `captures_memory()`.
- `Logger`: `with_field`, `with`, `with_fields`, `with_target`, `child`,
  `enabled`, `log`, `log_at`, `trace`, `debug`, `info`, `warn`, `error`,
  `fatal`, `flush`, `close`, `set_level`, `level`, `set_sink`, `add_sink`,
  `memory_records`, `memory_lines`, `memory_json_lines`, `memory_text`,
  `memory_json_text`, `memory_count` y `clear_memory`.
- Constructores y helpers: `logger(objetivo, sinks = stderr)`,
  `null_value`, `bool_value`, `int_value`, `float_value`, `text_value`,
  `redacted(label)` y `list_value`.
- Sinks: `stderr_sink()`, `console_sink()`, `text_sink(write)`,
  `json_sink(write)`, `format_sink(Format, write)`, `file_sink(ruta)`,
  `memory_sink()` y `multi_sink(sinks)`.
- `Format`: `Text` y `Json`, con `name()`.
- `ErrorKind` / `Error`: `sink_failed`, `invalid_level`, `invalid_field` e
  `io`; el error conserva el sink afectado.

`file_sink` devuelve `SinkResult` (`is_ok`, `is_err`, `value`, `error`). No hay
excepciones del lenguaje.

### Formato de texto

```text
2023-11-14 15:13:20.123 WARN api: "hola \"mundo\"" b=2 a="x"
```

El timestamp es local, con milisegundos; el nivel va en mayúsculas; el mensaje
y los textos se escapan como JSON. Los campos conservan el orden de inserción.
`Redacted(label)` se emite como `[redacted:label]`. Las listas usan `[a, b]`.

### Formato JSON

Un objeto por registro, con las claves de `fields` ordenadas:

```json
{"timestamp_millis":1700000000123,"level":"warn","target":"api","message":"hola \"mundo\"","fields":{"a":"x","b":2}}
```

`Redacted(label)` se emite como la cadena `"<redacted:label>"`. Los flotantes
usan hasta 15 decimales y los valores no finitos se serializan como `null`.
El timestamp JSON es un entero de milisegundos, no una fecha con zona horaria.

## Semántica

- `logger(objetivo)` usa `stderr` por defecto. `logger(objetivo, sinks)` fija
  los sinks y `vector<eco::Sink>[]` desactiva la salida hasta `add_sink`.
- `Info` es el nivel mínimo por defecto. `set_level(Off)` desactiva todo;
  `enabled(nivel)` responde sin escribir.
- `log` devuelve `true` cuando el evento se filtra: filtrar no es un error.
  Devuelve `false` solo si un campo es inválido o algún sink falla.
- `log_at` permite fijar el timestamp; `log` usa el reloj del sistema.
- Los campos del logger se aplican a todos los registros. `with_field` y
  `with_fields` conservan la primera clave y no duplican campos; `Record` y
  `log` actualizan el valor de una clave existente.
- `child(nombre)` añade un segmento al objetivo (`api` + `worker` →
  `api.worker`). El hijo hereda nivel, campos, sinks y memoria del padre.
- `close` hace `flush` y marca el logger como cerrado; es idempotente y los
  registros posteriores se filtran. `flush` devuelve `false` si algún sink
  falla.
- `multi_sink` intenta todos los sinks aunque uno falle y devuelve el AND de
  sus resultados.

## Diferencias de forma respecto al contrato F10.0

El codegen actual impone dos detalles que no cambian la semántica:

- Los métodos de un omen con argumentos se emiten como funciones libres en
  C++. Por eso `Level::from_text(texto)` se expone como
  `level_from_text(texto)`, igual que `sello` documenta `digest_from_hex`.
- `Sink` guarda sus callbacks en los omens internos `SinkWriter` y
  `SinkFlusher`. La API pública mantiene `Sink(nombre, write, flush, memory)`
  y `write`/`flush`; el envoltorio permite que el backend JavaScript llame al
  valor de función sin una llamada a método de campo.
- Un sink de memoria es una **marca** que el logger reconoce. Los registros
  viven en el `Logger` (`memory_records`, `memory_lines`, `memory_json_lines`)
  y no en el sink. Así no se usa `shared<T>`, no hay estado global y la
  paridad C++/JavaScript es completa.
- Los métodos de registro (`log`, `trace`, `info`, …) son `mut` porque un
  logger con sink de memoria conserva el registro. Declara `mut log`.

## Límites explícitos

- No hay buffering asíncrono, rotación, sampling, syslog, journald,
  compresión ni envío de red. Tampoco hay hilos ni logger global.
- `redacted` es una marca del usuario, no un detector de secretos. No se deben
  registrar claves, contraseñas ni tokens sin `redacted`.
- `file_sink` abre en modo append, comprueba la apertura y escribe una línea
  por registro; no mantiene un descriptor abierto ni ofrece rotación.
- La memoria del sink de memoria crece con cada registro hasta
  `clear_memory`; no hay límite automático.
- Los sinks reciben un `ref<Record>` válido solo durante la llamada. Si se
  necesita conservarlo, se copia el registro.
- El texto usa la zona horaria local del proceso. El JSON usa milisegundos
  Unix y no depende de la zona horaria.
- `eco` no depende de `bruma` ni de un parser JSON; su escape y su orden son
  propios y estables.

## Tests y benchmarks

```sh
cd packages/eco
pengu test .
pengu run --target js tests/eco.test.pengu
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
pengu run benchmarks/bench.pengu
pengu audit
```

La suite cubre niveles, gravedad, filtros, `Off`, orden y duplicados de
campos, logger hijo, formato de texto/JSON, escapes de control, `Redacted`,
listas, sinks de texto/JSON/archivo/memoria/multi, fallo de sink, flush, close
idempotente, `set_sink`, `add_sink`, campos inválidos y paridad C++/JavaScript.

## Licencia

MIT.
