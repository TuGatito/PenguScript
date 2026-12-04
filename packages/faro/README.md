# faro

Observabilidad en **PenguScript puro**. `faro` es la familia oficial de
métricas y trazas de F11.A: contadores, gauges, histogramas, atributos, spans,
tracer y exportadores JSON/memoria en proceso. No declara `[native]`, no expone
`unsafe`, `raw<T>` ni `extern`, no depende de `tinta` ni de `umbral` y no hay
registro global ni envío de red.

## Problema

Una aplicación necesita medir peticiones, trabajos y latencias, y correlacionar
esas métricas con spans, sin instalar un agente ni repartir el estado en
globales. `faro` crea instrumentos explícitos, los registra en un `Meter`,
redacta atributos sensibles y exporta una foto JSON determinista o la guarda en
memoria para pruebas.

## Uso

```pengu
invoke "std/vector"
invoke "faro"

main = ->
  mut medidor = faro::meter("api")
  mut peticiones = medidor.counter("requests")
  peticiones.inc()
  medidor.record_counter(peticiones)

  mut latencia = medidor.histogram("latency", faro::Unit::Milliseconds, faro::attributes_new())
  latencia.observe(0.2)
  medidor.record_histogram(latencia)

  texto = medidor.export(faro::json_exporter()).value()
```

El ejemplo completo está en [`examples/demo.pengu`](examples/demo.pengu). Se
ejecuta con:

```sh
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
```

La salida es determinista y coincide en C++ y JavaScript.

## API

El contrato de F11.A está en
[`docs/libraries.md`](../../docs/libraries.md#105-faro--observabilidad-pura). La
referencia generada con `pengu doc` está en [`docs/api.md`](docs/api.md).

- `Unit`: `Count`, `Milliseconds`, `Seconds`, `Bytes`, `Ratio`, con `name()`.
- `MetricKind`: `Counter`, `Gauge`, `Histogram`, con `name()`.
- `Attributes`: `get`, `get_all`, `has`, `set`, `add`, `remove`, `keys`, `len`,
  `items` y `redacted`. Se construye con `attributes_new()`; los errores son
  `FaroError?`.
- `Counter`: `inc`, `add`, `value`, `reset`, `name`, `unit`, `attributes`,
  `kind`. `add` exige un delta finito y no negativo.
- `Gauge`: `set`, `add`, `value`, `reset`, `name`, `unit`, `attributes`, `kind`.
- `Histogram`: `observe`, `count`, `sum`, `min`, `max`, `has_observations`,
  `buckets`, `bucket_counts`, `reset`. Los cubos por defecto son
  `0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0`; el último
  cubo acumula los valores mayores.
- `Meter`: `meter(nombre)`, `counter`, `gauge`, `histogram`, `record_counter`,
  `record_gauge`, `record_histogram`, `record_span`, `export`, `flush`,
  `shutdown`, `series_count`, `memory_exports`, `memory_count`,
  `clear_memory`.
- `Span`: `name`, `trace_id`, `span_id`, `parent_id`, `start_millis`,
  `end_millis`, `duration_millis`, `attributes`, `status`, `error_message`,
  `ended`, `attribute`, `end_at`, `end`, `record_error`.
- `Tracer`: `tracer(nombre)`, `start_span`, `start_span_at`, `end_span`,
  `end_span_at`, `record_span`, `spans`, `span_count`, `flush`, `shutdown`.
- `Exporter`: `json_exporter()`, `memory_exporter()`, `kind`, `name`.
- `ExportResult`: `is_ok`, `is_err`, `value`, `error`, `value_or`.
- `FaroErrorKind` / `FaroError`: `invalid_name`, `invalid_attribute`,
  `attribute_limit`, `invalid_value`, `limit_exceeded`, `shutdown`,
  `export_failed`.

### Atributos y redacción

Los atributos conservan el orden de inserción. `redacted()` y la exportación
sustituyen por `[redacted]` los valores de claves que contienen `password`,
`passwd`, `secret`, `token`, `credential`, `authorization`, `api_key`,
`access_key`, `private_key`, `cookie` o `session`. No es un detector de
secretos: `get` devuelve el valor real y la decisión es por nombre de clave.

Los nombres de métricas, spans y atributos se limitan a 128 bytes y no pueden
estar vacíos. `Attributes` limita a 32 pares; `Meter` a 1024 series y `Tracer`
a 1024 spans. Superar un límite devuelve `attribute_limit` o `limit_exceeded`,
nunca trunca en silencio.

### Exportación

`json_exporter` produce una foto determinista:

```json
{"meter":"demo","resource":{...},"metrics":[...],"spans":[...]}
```

Las métricas se ordenan por nombre, tipo y atributos canónicos; las claves de
atributos se ordenan; los spans se ordenan por tiempo de inicio, traza y span.
Los flotantes usan un formato estable y los no finitos se serializan como
`null`. `memory_exporter` guarda el mismo texto en el `Meter` (hasta 128
exportaciones) para tests; no escribe en disco.

### Spans

- Los IDs son deterministas por tracer: 32 hex para la traza y 16 para el span,
  derivados de contadores locales. No se promete unicidad global ni se usa
  entropía.
- `start_span` usa el reloj monótono; `start_span_at` y `end_span_at` permiten
  pruebas exactas sin reloj.
- `end_at` fija el fin una sola vez. `record_error` marca el span como error y
  añade `error=true` y `error.message`.
- `shutdown` es idempotente y bloquea nuevos registros con `shutdown`.

## Límites explícitos

- No hay registro global, recolector automático, sampling, agregación entre
  procesos ni exportador remoto.
- No hay Prometheus, OTLP, StatsD ni agentes. JSON y memoria son los únicos
  exportadores de F11.A.
- No hay `shared<T>`, hilos ni asincronía. Los instrumentos son valores
  mutables explícitos y `Meter` recibe una copia al registrar.
- No se mide el coste de un backend nativo porque no existe.
- `faro` no depende de `tinta` ni de `umbral`.

## Tests y benchmarks

```sh
cd packages/faro
pengu test .
pengu run --target js tests/faro.test.pengu
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
pengu run benchmarks/bench.pengu
pengu audit
```

La suite cubre atributos, límites, redacción, contadores, gauges,
histogramas, spans, IDs deterministas, shutdown, exportador JSON exacto,
memory exporter y paridad C++/JavaScript. El benchmark mide instrumentos,
export y spans en cada máquina; no publica cifras universales.

## Licencia

MIT.
