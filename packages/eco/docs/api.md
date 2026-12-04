<!-- Generado por pengu doc. No editar a mano. -->

# API de `eco`

Logs estructurados con niveles, campos, sinks y logger explícito en PenguScript puro

- **Versión:** `0.1.0`
- **Tipo:** `lib`
- **Kind:** `pengu`
- **Entrada:** `src/eco.pengu`
- **Licencia:** `MIT`

Esta referencia se genera a partir del AST. El parser descarta los
comentarios `--`, así que no hay descripciones por símbolo: el bloque de
comentarios al inicio de cada archivo se usa como resumen del módulo.
Todo símbolo de nivel superior es público; el prefijo `_` es solo una
convención.

## `benchmarks/bench.pengu`

### Funciones

- fixed() -> int64_t
- main() -> void

## `examples/demo.pengu`

### Funciones

- fixed() -> int64_t
- main() -> void

## `src/eco.pengu`

Realm: `eco`.

Sin símbolos públicos.

## `src/format.pengu`

Realm: `eco`.

### Funciones

- json_escape(texto: string) -> string
- format_double(numero: double) -> string
- redacted_json(label: string) -> string
- redacted_text(label: string) -> string
- field_value_json(valor: FieldValue) -> string
- field_value_text(valor: FieldValue) -> string
- sorted_fields(campos: vector<Field>) -> vector<Field>
- timestamp_text(millis: int64_t) -> string
- format_text(registro: ref<Record>) -> string
- format_json(registro: ref<Record>) -> string

## `src/logger.pengu`

Realm: `eco`.

### Funciones

- default_sinks() -> vector<Sink>
- logger(objetivo: string, sinks: vector<Sink> = …) -> Logger

### Runes

- `rune Logger` — campos: `_min_level: Level`, `_target: string`, `_fields: vector<Field>`, `_sinks: vector<Sink>`, `_memory_records: vector<Record>`, `_closed: bool`; constructor `Logger(min_level: Level, target: string, fields: vector<Field>, sinks: vector<Sink>, memory_records: vector<Record>, closed: bool)`

### Métodos (enchantings)

- `enchanting Logger` — `level() -> Level`, `target() -> string`, `fields() -> vector<Field>`, `sink_count() -> int`, `is_closed() -> bool`, `enabled(nivel: Level) -> bool`, `with_field(campo: Field) -> Logger`, `with(campo: Field) -> Logger`, `with_fields(campos: vector<Field>) -> Logger`, `with_target(objetivo: string) -> Logger`, `child(nombre: string) -> Logger`, `mut set_level(nivel: Level) -> void`, `mut set_sink(sink: Sink) -> void`, `mut add_sink(sink: Sink) -> void`, `mut log(nivel: Level, mensaje: string, campos: vector<Field>) -> bool`, `mut log_at(nivel: Level, timestamp_millis: int64_t, mensaje: string, campos: vector<Field>) -> bool`, `mut trace(mensaje: string, campos: vector<Field> = …) -> bool`, `mut debug(mensaje: string, campos: vector<Field> = …) -> bool`, `mut info(mensaje: string, campos: vector<Field> = …) -> bool`, `mut warn(mensaje: string, campos: vector<Field> = …) -> bool`, `mut error(mensaje: string, campos: vector<Field> = …) -> bool`, `mut fatal(mensaje: string, campos: vector<Field> = …) -> bool`, `flush() -> bool`, `mut close() -> bool`, `memory_records() -> vector<Record>`, `memory_count() -> int`, `memory_lines() -> vector<string>`, `memory_json_lines() -> vector<string>`, `memory_text() -> string`, `memory_json_text() -> string`, `mut clear_memory() -> void`

## `src/sink.pengu`

Realm: `eco`.

### Funciones

- stderr_sink() -> Sink
- console_sink() -> Sink
- text_sink(write: function<(string) -> bool>) -> Sink
- json_sink(write: function<(string) -> bool>) -> Sink
- format_sink(formato: Format, write: function<(string) -> bool>) -> Sink
- file_sink(ruta: string) -> SinkResult
- memory_sink() -> Sink
- multi_sink(sinks: vector<Sink>) -> Sink

## `src/types.pengu`

Realm: `eco`.

### Funciones

- level_from_text(texto: string) -> Level?
- field(key: string, value: FieldValue) -> Field
- null_value() -> FieldValue
- bool_value(valor: bool) -> FieldValue
- int_value(valor: int) -> FieldValue
- float_value(valor: double) -> FieldValue
- text_value(valor: string) -> FieldValue
- redacted(label: string) -> FieldValue
- list_value(valores: vector<FieldValue>) -> FieldValue
- validate_fields(campos: vector<Field>) -> eco::Error?
- append_field(campos: vector<Field>, campo: Field) -> vector<Field>
- append_fields(campos: vector<Field>, nuevos: vector<Field>) -> vector<Field>
- merge_field(campos: vector<Field>, campo: Field) -> vector<Field>
- merge_fields(campos: vector<Field>, nuevos: vector<Field>) -> vector<Field>
- ok_sink(sink: Sink) -> SinkResult
- err_sink(fallo: eco::Error) -> SinkResult

### Runes

- `rune Error` — campos: `_kind: ErrorKind`, `_message: string`, `_sink: string`; constructor `Error(kind: ErrorKind, message: string, sink: string)`
- `rune Field` — campos: `_key: string`, `_value: FieldValue`; constructor `Field(key: string, value: FieldValue)`
- `rune Record` — campos: `timestamp_millis: int64_t`, `level: Level`, `target: string`, `message: string`, `fields: vector<Field>`; constructor `Record(timestamp_millis: int64_t, level: Level, target: string, message: string, fields: vector<Field>)`
- `rune Sink` — campos: `_name: string`, `_write: SinkWriter`, `_flush: SinkFlusher`, `_memory: bool`; constructor `Sink(name: string, write: function<(ref<Record>) -> bool>, flush: function<() -> bool>, memory: bool)`
- `rune SinkResult` — campos: `_value: Sink?`, `_error: eco::Error?`; constructor `SinkResult(value: Sink?, error: eco::Error?)`

### Omens

- `omen Level` — Trace; Debug; Info; Warn; Error; Fatal; Off
- `omen ErrorKind` — SinkFailed; InvalidLevel; InvalidField; Io
- `omen FieldValue` — Null; Bool(bool); Int(int); Float(double); Text(string); Redacted(string); List(vector<FieldValue>)
- `omen Format` — Text; Json
- `omen SinkWriter` — Callback(function<(ref<Record>) -> bool>)
- `omen SinkFlusher` — Callback(function<() -> bool>)

### Métodos (enchantings)

- `enchanting Level` — `name() -> string`, `severity() -> int`
- `enchanting ErrorKind` — `name() -> string`
- `enchanting Error` — `kind() -> ErrorKind`, `message() -> string`, `sink() -> string`, `to_string() -> string`
- `enchanting FieldValue` — `type_name() -> string`, `is_redacted() -> bool`, `as_bool() -> bool?`, `as_int() -> int?`, `as_float() -> double?`, `as_text() -> string?`, `as_redacted() -> string?`, `as_list() -> vector<FieldValue>?`
- `enchanting Field` — `key() -> string`, `value() -> FieldValue`, `is_valid() -> bool`, `error() -> eco::Error?`
- `enchanting Record` — `field(clave: string) -> FieldValue?`, `has(clave: string) -> bool`, `with_field(campo: Field) -> Record`, `with_fields(campos: vector<Field>) -> Record`
- `enchanting Format` — `name() -> string`
- `enchanting Sink` — `name() -> string`, `write(registro: ref<Record>) -> bool`, `flush() -> bool`, `captures_memory() -> bool`
- `enchanting SinkResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Sink`, `error() -> eco::Error`
