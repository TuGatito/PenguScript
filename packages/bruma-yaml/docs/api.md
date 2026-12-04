<!-- Generado por pengu doc. No editar a mano. -->

# API de `bruma-yaml`

Binding opcional de YAML para bruma sobre libyaml (MIT), con límites de seguridad

- **Versión:** `0.1.0`
- **Tipo:** `lib`
- **Kind:** `cpp`
- **Entrada:** `src/lib.pengu`
- **Licencia:** `MIT`

Esta referencia se genera a partir del AST. El parser descarta los
comentarios `--`, así que no hay descripciones por símbolo: el bloque de
comentarios al inicio de cada archivo se usa como resumen del módulo.
Todo símbolo de nivel superior es público; el prefijo `_` es solo una
convención.

## `benchmarks/bench.pengu`

### Constantes y estado

- const yaml_text
- const objeto_text

### Funciones

- measure(nombre: string, vueltas: int, trabajo: function<() -> int>) -> int
- bench_parse() -> int
- bench_alias() -> int
- bench_emit() -> int
- bench_validate() -> int
- main() -> void

## `bindings/bruma_yaml/bruma_yaml.d.pengu`

Enlaces generados por «pengu bindgen» desde bruma_yaml.h. Plataforma: linux x64 (LP64). No edites este archivo a mano: vuelve a ejecutar bindgen.

Realm: `bruma_yaml_native`.

### Runes

- `rune bruma_yaml_status` — campos: `ok: int`, `kind: int`, `line: int`, `column: int`, `needed: size_t`, `documents: int`

## `examples/demo.pengu`

### Funciones

- main() -> void

## `src/lib.pengu`

Realm: `bruma_yaml`.

### Constantes y estado

- const YAML_OK
- const YAML_SYNTAX
- const YAML_UNEXPECTED_END
- const YAML_INVALID_UTF8
- const YAML_DUPLICATE_KEY
- const YAML_DEPTH_LIMIT
- const YAML_SIZE_LIMIT
- const YAML_UNSUPPORTED_FEATURE
- const YAML_INVALID_NUMBER
- const SAFE_YAML_OPTIONS: YamlOptions

### Funciones

- default_options() -> YamlOptions
- ok_documents(valores: vector<bruma::Value>) -> DocumentsResult
- err_documents(fallo: bruma::Error) -> DocumentsResult
- bool_to_int(valor: bool) -> int
- error_kind_for(kind: int) -> bruma::ErrorKind
- error_message_for(kind: int) -> string
- error_from_status(estado: bruma_yaml_native::bruma_yaml_status) -> bruma::Error
- measure(texto: string, opciones: YamlOptions) -> bruma_yaml_native::bruma_yaml_status
- validate_yaml(texto: string, opciones: YamlOptions = …) -> bruma::Error?
- parse_all_yaml(texto: string, opciones: YamlOptions = …) -> DocumentsResult
- parse_yaml(texto: string, opciones: YamlOptions = …) -> bruma::Result
- parse(texto: string, opciones: YamlOptions = …) -> bruma::Result
- parse_all(texto: string, opciones: YamlOptions = …) -> DocumentsResult
- indent(nivel: int) -> string
- scalar_yaml(valor: bruma::Value) -> string
- emit_value(valor: bruma::Value, nivel: int) -> string
- emit_block(valor: bruma::Value, nivel: int) -> string
- to_yaml(valor: bruma::Value) -> bruma::StringResult
- stringify(valor: bruma::Value) -> bruma::StringResult

### Runes

- `rune YamlOptions` — campos: `max_depth: int`, `max_bytes: size_t`, `max_nodes: int`, `max_aliases: int`, `max_anchors: int`, `reject_duplicate_keys: bool`
- `rune DocumentsResult` — campos: `_value: vector<bruma::Value>?`, `_error: bruma::Error?`; constructor `DocumentsResult(value: vector<bruma::Value>?, error: bruma::Error?)`

### Métodos (enchantings)

- `enchanting YamlOptions` — `safe() -> YamlOptions`
- `enchanting DocumentsResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> vector<bruma::Value>`, `error() -> bruma::Error`
