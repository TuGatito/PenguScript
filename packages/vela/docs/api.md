<!-- Generado por pengu doc. No editar a mano. -->

# API de `vela`

Configuración por capas, entorno y accesos tipados en PenguScript puro

- **Versión:** `0.1.0`
- **Tipo:** `lib`
- **Kind:** `pengu`
- **Entrada:** `src/vela.pengu`
- **Licencia:** `MIT`

Esta referencia se genera a partir del AST. El parser descarta los
comentarios `--`, así que no hay descripciones por símbolo: el bloque de
comentarios al inicio de cada archivo se usa como resumen del módulo.
Todo símbolo de nivel superior es público; el prefijo `_` es solo una
convención.

## `benchmarks/bench.pengu`

### Constantes y estado

- const iteraciones

### Funciones

- main() -> void

## `examples/demo.pengu`

### Funciones

- main() -> void

## `src/config.pengu`

Realm: `vela`.

### Funciones

- ok_config(valor: Config) -> ConfigResult
- err_config(fallo: ConfigError) -> ConfigResult
- load(layers: vector<Layer>, options: LoadOptions = …) -> ConfigResult
- merge(base: Config, capa: Layer) -> ConfigResult
- get(config: Config, ruta: string) -> bruma::Value?
- get_string(config: Config, ruta: string) -> string?
- get_int(config: Config, ruta: string) -> int?
- get_float(config: Config, ruta: string) -> double?
- get_bool(config: Config, ruta: string) -> bool?
- get_list(config: Config, ruta: string) -> vector<bruma::Value>?
- get_table(config: Config, ruta: string) -> vector<bruma::Member>?
- require(config: Config, ruta: string) -> ValueResult
- require_string(config: Config, ruta: string) -> TextResult
- require_int(config: Config, ruta: string) -> IntResult
- require_float(config: Config, ruta: string) -> FloatResult
- require_bool(config: Config, ruta: string) -> BoolResult
- require_list(config: Config, ruta: string) -> ListResult
- require_table(config: Config, ruta: string) -> MembersResult
- default(config: Config, ruta: string, respaldo: bruma::Value) -> bruma::Value
- has(config: Config, ruta: string) -> bool
- keys(config: Config, ruta: string = "") -> vector<string>
- provenance(config: Config, ruta: string) -> Source?
- validate(config: Config, required: vector<string> = …) -> ConfigResult
- type_name(valor: bruma::Value) -> string
- to_string(config: Config) -> string

### Runes

- `rune Config` — campos: `layers: vector<Layer>`; constructor `Config(layers: vector<Layer>)`
- `rune ConfigResult` — campos: `_value: Config?`, `_error: ConfigError?`; constructor `ConfigResult(value: Config?, error: ConfigError?)`

### Métodos (enchantings)

- `enchanting ConfigResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Config`, `error() -> ConfigError`
- `enchanting Config` — `to_value() -> bruma::Value`, `get(ruta: string) -> bruma::Value?`, `has(ruta: string) -> bool`, `keys(ruta: string = "") -> vector<string>`, `get_string(ruta: string) -> string?`, `get_int(ruta: string) -> int?`, `get_float(ruta: string) -> double?`, `get_bool(ruta: string) -> bool?`, `get_list(ruta: string) -> vector<bruma::Value>?`, `get_table(ruta: string) -> vector<bruma::Member>?`, `require(ruta: string) -> ValueResult`, `require_string(ruta: string) -> TextResult`, `require_int(ruta: string) -> IntResult`, `require_float(ruta: string) -> FloatResult`, `require_bool(ruta: string) -> BoolResult`, `require_list(ruta: string) -> ListResult`, `require_table(ruta: string) -> MembersResult`, `default(ruta: string, respaldo: bruma::Value) -> bruma::Value`, `provenance(ruta: string) -> Source?`, `to_redacted_value() -> bruma::Value`, `to_string() -> string`

## `src/layers.pengu`

Realm: `vela`.

### Funciones

- priority_for(source: Source) -> int
- defaults(value: bruma::Value) -> Layer
- layer(source: Source, value: bruma::Value) -> Layer
- source_description(source: Source) -> string
- parse_layer(texto: string, formato: bruma::Format, source: Source) -> LayerResult
- from_text(texto: string, formato: bruma::Format, source: Source = …) -> LayerResult
- from_json(texto: string, nombre: string = "<json>") -> LayerResult
- from_toml(texto: string, nombre: string = "<toml>") -> LayerResult
- from_file(ruta: string) -> LayerResult
- no_names() -> vector<string>
- env_segments(sufijo: string) -> vector<string>
- parse_scalar(texto: string, activo: bool) -> bruma::Value
- from_env_values(prefix: string, values: vector<EnvValue>, options: LoadOptions = …) -> Layer
- from_env(prefix: string, names: vector<string> = …, options: LoadOptions = …) -> Layer
- from_args(arguments: vector<string>) -> LayerResult

### Runes

- `rune EnvValue` — campos: `name: string`, `value: string`; constructor `EnvValue(name: string, value: string)`

## `src/path.pengu`

Realm: `vela`.

### Funciones

- parse_path(ruta: string) -> PathResult
- format_path(segmentos: vector<string>) -> string
- es_indice(segmento: string) -> bool
- escapar_clave(clave: string) -> string
- lookup(valor: bruma::Value, segmentos: vector<string>) -> bruma::Value?
- put_path(valor: bruma::Value, segmentos: vector<string>, hoja: bruma::Value) -> bruma::Value

## `src/support.pengu`

Realm: `vela`.

### Funciones

- sort_layers(layers: vector<Layer>) -> vector<Layer>
- merge_values(base: bruma::Value, encima: bruma::Value) -> bruma::Value
- type_error(ruta: string, esperado: string, valor: bruma::Value) -> ConfigError
- sensitive_key(clave: string) -> bool
- redact_value(valor: bruma::Value, sensible: bool) -> bruma::Value

## `src/types.pengu`

Realm: `vela`.

### Constantes y estado

- const DEFAULT_LOAD_OPTIONS: LoadOptions

### Funciones

- source_name(source: Source) -> string
- source_label(source: Source) -> string
- source_defaults() -> Source
- source_file(ruta: string) -> Source
- source_env(prefijo: string) -> Source
- source_json(nombre: string) -> Source
- source_toml(nombre: string) -> Source
- source_args() -> Source
- default_load_options() -> LoadOptions
- ok_path(valor: vector<string>) -> PathResult
- err_path(fallo: ConfigError) -> PathResult
- ok_layer(valor: Layer) -> LayerResult
- err_layer(fallo: ConfigError) -> LayerResult
- ok_bruma_value(valor: bruma::Value) -> ValueResult
- err_bruma_value(fallo: ConfigError) -> ValueResult
- ok_text(valor: string) -> TextResult
- err_text(fallo: ConfigError) -> TextResult
- ok_int(valor: int) -> IntResult
- err_int(fallo: ConfigError) -> IntResult
- ok_float(valor: double) -> FloatResult
- err_float(fallo: ConfigError) -> FloatResult
- ok_bool(valor: bool) -> BoolResult
- err_bool(fallo: ConfigError) -> BoolResult
- ok_list(valor: vector<bruma::Value>) -> ListResult
- err_list(fallo: ConfigError) -> ListResult
- ok_members(valor: vector<bruma::Member>) -> MembersResult
- err_members(fallo: ConfigError) -> MembersResult

### Runes

- `rune ConfigError` — campos: `_kind: ConfigErrorKind`, `_path: string`, `_message: string`; constructor `ConfigError(kind: ConfigErrorKind, path: string, message: string)`
- `rune Layer` — campos: `_source: Source`, `_value: bruma::Value`, `_priority: int`; constructor `Layer(source: Source, value: bruma::Value, priority: int)`
- `rune LoadOptions` — campos: `env_prefix: string`, `parse_env_scalars: bool`, `required: bool`
- `rune PathResult` — campos: `_value: vector<string>?`, `_error: ConfigError?`; constructor `PathResult(value: vector<string>?, error: ConfigError?)`
- `rune LayerResult` — campos: `_value: Layer?`, `_error: ConfigError?`; constructor `LayerResult(value: Layer?, error: ConfigError?)`
- `rune ValueResult` — campos: `_value: bruma::Value?`, `_error: ConfigError?`; constructor `ValueResult(value: bruma::Value?, error: ConfigError?)`
- `rune TextResult` — campos: `_value: string?`, `_error: ConfigError?`; constructor `TextResult(value: string?, error: ConfigError?)`
- `rune IntResult` — campos: `_value: int?`, `_error: ConfigError?`; constructor `IntResult(value: int?, error: ConfigError?)`
- `rune FloatResult` — campos: `_value: double?`, `_error: ConfigError?`; constructor `FloatResult(value: double?, error: ConfigError?)`
- `rune BoolResult` — campos: `_value: bool?`, `_error: ConfigError?`; constructor `BoolResult(value: bool?, error: ConfigError?)`
- `rune ListResult` — campos: `_value: vector<bruma::Value>?`, `_error: ConfigError?`; constructor `ListResult(value: vector<bruma::Value>?, error: ConfigError?)`
- `rune MembersResult` — campos: `_value: vector<bruma::Member>?`, `_error: ConfigError?`; constructor `MembersResult(value: vector<bruma::Member>?, error: ConfigError?)`

### Omens

- `omen Source` — Defaults; File(string); Env(string); Json(string); Toml(string); Args
- `omen ConfigErrorKind` — Missing; TypeMismatch; Parse; DuplicateLayer; InvalidPath; UnsupportedFormat; Io

### Métodos (enchantings)

- `enchanting Source` — `name() -> string`, `label() -> string`
- `enchanting ConfigErrorKind` — `name() -> string`
- `enchanting ConfigError` — `kind() -> ConfigErrorKind`, `path() -> string`, `message() -> string`, `to_string() -> string`
- `enchanting Layer` — `source() -> Source`, `value() -> bruma::Value`, `priority() -> int`
- `enchanting LoadOptions` — `default() -> LoadOptions`
- `enchanting PathResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<string>`, `error() -> ConfigError`, `value_or(respaldo: vector<string>) -> vector<string>`
- `enchanting LayerResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Layer`, `error() -> ConfigError`
- `enchanting ValueResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> bruma::Value`, `error() -> ConfigError`, `value_or(respaldo: bruma::Value) -> bruma::Value`
- `enchanting TextResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> string`, `error() -> ConfigError`, `value_or(respaldo: string) -> string`
- `enchanting IntResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> int`, `error() -> ConfigError`, `value_or(respaldo: int) -> int`
- `enchanting FloatResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> double`, `error() -> ConfigError`, `value_or(respaldo: double) -> double`
- `enchanting BoolResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> bool`, `error() -> ConfigError`, `value_or(respaldo: bool) -> bool`
- `enchanting ListResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<bruma::Value>`, `error() -> ConfigError`, `value_or(respaldo: vector<bruma::Value>) -> vector<bruma::Value>`
- `enchanting MembersResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<bruma::Member>`, `error() -> ConfigError`

## `src/vela.pengu`

Realm: `vela`.

Sin símbolos públicos.
