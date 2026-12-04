<!-- Generado por pengu doc. No editar a mano. -->

# API de `faro`

Métricas, spans y exportadores deterministas en PenguScript puro

- **Versión:** `0.1.0`
- **Tipo:** `lib`
- **Kind:** `pengu`
- **Entrada:** `src/faro.pengu`
- **Licencia:** `MIT`

Esta referencia se genera a partir del AST. El parser descarta los
comentarios `--`, así que no hay descripciones por símbolo: el bloque de
comentarios al inicio de cada archivo se usa como resumen del módulo.
Todo símbolo de nivel superior es público; el prefijo `_` es solo una
convención.

## `benchmarks/bench.pengu`

### Funciones

- main() -> void

## `examples/demo.pengu`

### Funciones

- main() -> void

## `src/base.pengu`

Realm: `faro`.

### Funciones

- attributes_new() -> Attributes
- attribute(clave: string, valor: string) -> Attribute

### Runes

- `rune Attribute` — campos: `_key: string`, `_value: string`; constructor `Attribute(key: string, value: string)`
- `rune Attributes` — campos: `_items: vector<Attribute>`; constructor `Attributes(items: vector<Attribute> = …)`

### Métodos (enchantings)

- `enchanting Attribute` — `key() -> string`, `value() -> string`
- `enchanting Attributes` — `get(clave: string) -> string?`, `get_all(clave: string) -> vector<string>`, `has(clave: string) -> bool`, `mut set(clave: string, valor: string) -> FaroError?`, `mut add(clave: string, valor: string) -> FaroError?`, `mut remove(clave: string) -> bool`, `keys() -> vector<string>`, `len() -> size_t`, `items() -> vector<Attribute>`, `redacted() -> Attributes`

## `src/errors.pengu`

Realm: `faro`.

### Constantes y estado

- const MAX_NAME_BYTES
- const MAX_ATTRIBUTES
- const MAX_SERIES
- const MAX_SPANS
- const MAX_MEMORY_EXPORTS

### Funciones

- faro_error(kind: FaroErrorKind, message: string) -> FaroError
- faro_error_detail(kind: FaroErrorKind, message: string, detail: string) -> FaroError
- valid_name(nombre: string) -> bool
- attribute_error(nombre: string) -> FaroError?
- sensitive_key(clave: string) -> bool
- validate_metric_name(nombre: string) -> FaroError?
- validate_metric_value(valor: double) -> FaroError?
- default_buckets() -> vector<double>
- zero_counts(cantidad: size_t) -> vector<size_t>

### Runes

- `rune FaroError` — campos: `_kind: FaroErrorKind`, `_message: string`, `_detail: string`; constructor `FaroError(kind: FaroErrorKind, message: string, detail: string)`

### Omens

- `omen Unit` — Count; Milliseconds; Seconds; Bytes; Ratio
- `omen MetricKind` — Counter; Gauge; Histogram
- `omen FaroErrorKind` — InvalidName; InvalidAttribute; AttributeLimit; InvalidValue; LimitExceeded; Shutdown; ExportFailed

### Métodos (enchantings)

- `enchanting Unit` — `name() -> string`
- `enchanting MetricKind` — `name() -> string`
- `enchanting FaroErrorKind` — `name() -> string`
- `enchanting FaroError` — `kind() -> FaroErrorKind`, `message() -> string`, `detail() -> string`, `to_string() -> string`

## `src/export.pengu`

Realm: `faro`.

### Funciones

- attribute_json(item: Attribute) -> string
- sorted_attributes(atributos: Attributes) -> vector<Attribute>
- attributes_json(atributos: Attributes) -> string
- counter_key(valor: Counter) -> string
- gauge_key(valor: Gauge) -> string
- histogram_key(valor: Histogram) -> string
- sorted_counters(valores: vector<Counter>) -> vector<Counter>
- sorted_gauges(valores: vector<Gauge>) -> vector<Gauge>
- sorted_histograms(valores: vector<Histogram>) -> vector<Histogram>
- counter_json(valor: Counter) -> string
- gauge_json(valor: Gauge) -> string
- size_vector_json(valores: vector<size_t>) -> string
- double_vector_json(valores: vector<double>) -> string
- histogram_json(valor: Histogram) -> string
- metric_json(valor: Counter) -> string
- span_key(valor: Span) -> string
- sorted_spans(valores: vector<Span>) -> vector<Span>
- span_end_json(valor: Span) -> string
- span_duration_json(valor: Span) -> string
- span_json(valor: Span) -> string
- export_json(nombre: string, atributos: Attributes, counters: vector<Counter>, gauges: vector<Gauge>, histograms: vector<Histogram>, spans: vector<Span>) -> string

## `src/faro.pengu`

Realm: `faro`.

Sin símbolos públicos.

## `src/format.pengu`

Realm: `faro`.

### Funciones

- json_escape(texto: string) -> string
- format_double(numero: double) -> string
- hex_id(valor: uint64_t, ancho: size_t) -> string

## `src/instruments.pengu`

Realm: `faro`.

### Funciones

- counter_instrument(name: string, unit: Unit, attributes: Attributes) -> Counter
- gauge_instrument(name: string, unit: Unit, attributes: Attributes) -> Gauge
- histogram_instrument(name: string, unit: Unit, attributes: Attributes) -> Histogram

### Runes

- `rune Counter` — campos: `_name: string`, `_unit: Unit`, `_attributes: Attributes`, `_value: double`; constructor `Counter(name: string, unit: Unit, attributes: Attributes, value: double)`
- `rune Gauge` — campos: `_name: string`, `_unit: Unit`, `_attributes: Attributes`, `_value: double`; constructor `Gauge(name: string, unit: Unit, attributes: Attributes, value: double)`
- `rune Histogram` — campos: `_name: string`, `_unit: Unit`, `_attributes: Attributes`, `_buckets: vector<double>`, `_bucket_counts: vector<size_t>`, `_count: size_t`, `_sum: double`, `_min: double`, `_max: double`, `_seen: bool`; constructor `Histogram(name: string, unit: Unit, attributes: Attributes, buckets: vector<double>, bucket_counts: vector<size_t>, count: size_t, sum: double, min_value: double, max_value: double, seen: bool)`

### Métodos (enchantings)

- `enchanting Counter` — `name() -> string`, `unit() -> Unit`, `attributes() -> Attributes`, `value() -> double`, `kind() -> MetricKind`, `mut inc() -> FaroError?`, `mut add(delta: double) -> FaroError?`, `mut reset() -> void`
- `enchanting Gauge` — `name() -> string`, `unit() -> Unit`, `attributes() -> Attributes`, `value() -> double`, `kind() -> MetricKind`, `mut set(valor: double) -> FaroError?`, `mut add(delta: double) -> FaroError?`, `mut reset() -> void`
- `enchanting Histogram` — `name() -> string`, `unit() -> Unit`, `attributes() -> Attributes`, `kind() -> MetricKind`, `count() -> size_t`, `sum() -> double`, `min() -> double`, `max() -> double`, `has_observations() -> bool`, `buckets() -> vector<double>`, `bucket_counts() -> vector<size_t>`, `mut observe(valor: double) -> FaroError?`, `mut reset() -> void`

## `src/meters.pengu`

Realm: `faro`.

### Funciones

- json_exporter() -> Exporter
- memory_exporter() -> Exporter
- meter(name: string) -> Meter

### Runes

- `rune Exporter` — campos: `_kind: ExporterKind`; constructor `Exporter(kind: ExporterKind)`
- `rune ExportResult` — campos: `_text: string?`, `_error: FaroError?`; constructor `ExportResult(text: string?, error: FaroError?)`
- `rune Meter` — campos: `_name: string`, `_attributes: Attributes`, `_counters: vector<Counter>`, `_gauges: vector<Gauge>`, `_histograms: vector<Histogram>`, `_spans: vector<Span>`, `_exports: vector<string>`, `_shutdown: bool`, `_max_series: size_t`; constructor `Meter(name: string, attributes: Attributes, counters: vector<Counter>, gauges: vector<Gauge>, histograms: vector<Histogram>, spans: vector<Span>, exports: vector<string>, shutdown: bool, max_series: size_t)`

### Omens

- `omen ExporterKind` — Json; Memory

### Métodos (enchantings)

- `enchanting ExporterKind` — `name() -> string`
- `enchanting Exporter` — `kind() -> ExporterKind`, `name() -> string`
- `enchanting ExportResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> string`, `error() -> FaroError`, `value_or(respaldo: string) -> string`
- `enchanting Meter` — `name() -> string`, `attributes() -> Attributes`, `counter(name: string, unit: Unit = …, attributes: Attributes = …) -> Counter`, `gauge(name: string, unit: Unit = …, attributes: Attributes = …) -> Gauge`, `histogram(name: string, unit: Unit = …, attributes: Attributes = …) -> Histogram`, `series_count() -> size_t`, `mut record_counter(valor: Counter) -> FaroError?`, `mut record_gauge(valor: Gauge) -> FaroError?`, `mut record_histogram(valor: Histogram) -> FaroError?`, `mut record_span(span: Span) -> FaroError?`, `mut export(exporter: Exporter) -> ExportResult`, `memory_exports() -> vector<string>`, `memory_count() -> size_t`, `mut clear_memory() -> void`, `flush() -> bool`, `mut shutdown() -> bool`

## `src/span.pengu`

Realm: `faro`.

### Funciones

- tracer(name: string) -> Tracer

### Runes

- `rune Span` — campos: `_name: string`, `_trace_id: string`, `_span_id: string`, `_parent_id: string`, `_start_millis: int64_t`, `_end_millis: int64_t?`, `_attributes: Attributes`, `_status: SpanStatus`, `_error_message: string`; constructor `Span(name: string, trace_id: string, span_id: string, parent_id: string, start_millis: int64_t, end_millis: int64_t?, attributes: Attributes, status: SpanStatus, error_message: string)`
- `rune Tracer` — campos: `_name: string`, `_attributes: Attributes`, `_next_trace: uint64_t`, `_next_span: uint64_t`, `_spans: vector<Span>`, `_shutdown: bool`, `_max_spans: size_t`; constructor `Tracer(name: string, attributes: Attributes, next_trace: uint64_t, next_span: uint64_t, spans: vector<Span>, shutdown: bool, max_spans: size_t)`

### Omens

- `omen SpanStatus` — Unset; Ok; Error

### Métodos (enchantings)

- `enchanting SpanStatus` — `name() -> string`
- `enchanting Span` — `name() -> string`, `trace_id() -> string`, `span_id() -> string`, `parent_id() -> string`, `start_millis() -> int64_t`, `end_millis() -> int64_t?`, `duration_millis() -> int64_t?`, `attributes() -> Attributes`, `status() -> SpanStatus`, `error_message() -> string`, `ended() -> bool`, `attribute(clave: string, valor: string) -> Span`, `mut end_at(millis: int64_t) -> void`, `mut end() -> void`, `mut record_error(mensaje: string) -> void`, `to_string() -> string`
- `enchanting Tracer` — `name() -> string`, `attributes() -> Attributes`, `mut start_span(nombre: string) -> Span`, `mut start_span_at(nombre: string, millis: int64_t) -> Span`, `mut end_span(span: Span) -> Span`, `end_span_at(span: Span, millis: int64_t) -> Span`, `mut record_span(span: Span) -> FaroError?`, `spans() -> vector<Span>`, `span_count() -> size_t`, `flush() -> bool`, `mut shutdown() -> bool`
