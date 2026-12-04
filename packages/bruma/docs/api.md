<!-- Generado por pengu doc. No editar a mano. -->

# API de `bruma`

JSON, TOML y CSV en PenguScript puro: modelo de documentos, parseo y esquemas

- **Versión:** `0.1.0`
- **Tipo:** `lib`
- **Kind:** `pengu`
- **Entrada:** `src/bruma.pengu`
- **Licencia:** `MIT`

Esta referencia se genera a partir del AST. El parser descarta los
comentarios `--`, así que no hay descripciones por símbolo: el bloque de
comentarios al inicio de cada archivo se usa como resumen del módulo.
Todo símbolo de nivel superior es público; el prefijo `_` es solo una
convención.

## `benchmarks/bench.pengu`

### Constantes y estado

- const json_text
- const toml_text
- const csv_text

### Funciones

- measure(nombre: string, vueltas: int, trabajo: function<() -> int>) -> int
- bench_json() -> int
- bench_toml() -> int
- bench_csv() -> int
- bench_stringify() -> int
- main() -> void

## `examples/demo.pengu`

### Funciones

- main() -> void

## `src/bruma.pengu`

Realm: `bruma`.

### Funciones

- parse(texto: string, formato: Format, opciones: ParseOptions = …) -> Result
- stringify(valor: Value, formato: Format, pretty: bool = false) -> StringResult

## `src/csv.pengu`

Realm: `bruma`.

### Funciones

- rows_from(filas: vector<vector<string>>, inicio: size_t) -> vector<vector<string>>
- validate_csv_options(opciones: CsvOptions) -> bool
- parse_csv(texto: string, opciones: CsvOptions = …) -> TableResult
- quote_csv_field(campo: string, opciones: CsvOptions) -> string
- stringify_csv(tabla: Table, opciones: CsvOptions = …) -> string
- to_csv(tabla: Table, opciones: CsvOptions = …) -> string

## `src/json.pengu`

Realm: `bruma`.

### Funciones

- parse_json(texto: string, opciones: ParseOptions = …) -> Result
- escribir_numero(numero: double) -> string
- escribir_valor(valor: Value) -> string
- sangria(nivel: int) -> string
- escribir_bonito(valor: Value, nivel: int) -> string
- stringify_json(valor: Value, pretty: bool = false) -> string
- to_json(valor: Value, pretty: bool = false) -> string
- compact(valor: Value) -> string
- pretty(valor: Value) -> string

### Runes

- `rune JsonParser` — campos: `texto: string`, `indice: size_t`, `profundidad: int`, `opciones: ParseOptions`, `fallado: bool`, `clase: ErrorKind`, `mensaje: string`, `posicion: size_t`, `ruta: string`, `ruta_error: string`; constructor `JsonParser(contenido: string, opciones: ParseOptions)`

### Métodos (enchantings)

- `enchanting JsonParser` — `mut fallar(clase: ErrorKind, mensaje: string) -> void`, `mut fallar_en(clase: ErrorKind, mensaje: string, posicion: size_t) -> void`, `terminado() -> bool`, `actual() -> char`, `mut avanzar() -> void`, `mut saltar() -> void`, `mut esperar(c: char) -> bool`, `digito_hex(c: char) -> int`, `mut leer_hex4() -> int?`, `mut parsear_texto() -> string?`, `mut parsear_numero() -> Value?`, `mut parsear_literal(texto: string, valor: Value) -> Value?`, `mut parsear_objeto(profundidad: int) -> Value?`, `mut parsear_vector(profundidad: int) -> Value?`, `mut parsear_valor(profundidad: int) -> Value?`, `finalizar() -> Error`

## `src/text.pengu`

Realm: `bruma`.

### Funciones

- codepoint_text(punto: int) -> string
- json_escape(texto: string) -> string

## `src/toml.pengu`

Realm: `bruma`.

### Funciones

- parse_toml(texto: string, opciones: ParseOptions = …) -> Result
- toml_key(texto: string) -> string
- toml_float(numero: double) -> string
- toml_value(valor: Value) -> StringResult
- stringify_toml(valor: Value) -> StringResult
- to_toml(valor: Value) -> StringResult

### Runes

- `rune TomlParser` — campos: `texto: string`, `indice: size_t`, `opciones: ParseOptions`, `fallado: bool`, `clase: ErrorKind`, `mensaje: string`, `posicion: size_t`, `ruta_error: string`, `root: Value`, `actual_path: vector<string>`, `explicitas: vector<string>`, `arreglos: vector<string>`; constructor `TomlParser(contenido: string, opciones: ParseOptions)`

### Métodos (enchantings)

- `enchanting TomlParser` — `mut fallar(clase: ErrorKind, mensaje: string) -> void`, `terminado() -> bool`, `actual() -> char`, `mut avanzar() -> void`, `mut saltar_espacios() -> void`, `mut saltar_comentario() -> void`, `mut saltar_blancos() -> void`, `mut fin_instruccion() -> bool`, `mut parsear_texto_basico() -> string?`, `mut parsear_texto_multilinea_basico() -> string?`, `mut parsear_texto_literal() -> string?`, `mut parsear_texto_multilinea_literal() -> string?`, `mut parsear_segmento() -> string?`, `mut parsear_ruta() -> vector<string>?`, `mut parsear_array(profundidad: int) -> Value?`, `mut parsear_inline(profundidad: int) -> Value?`, `mut parsear_bare() -> string`, `mut parsear_valor(profundidad: int) -> Value?`, `mut parsear_cabecera() -> void`, `mut parsear_clave_valor() -> void`, `finalizar() -> Error`

## `src/toml_support.pengu`

Realm: `bruma`.

### Funciones

- slice_from(segmentos: vector<string>, inicio: size_t) -> vector<string>
- path_key(segmentos: vector<string>) -> string
- last_object(elementos: vector<Value>) -> Value?
- get_at(nodo: Value, ruta: vector<string>) -> Value?
- ensure_object(nodo: Value, ruta: vector<string>) -> Value?
- set_at(nodo: Value, ruta: vector<string>, hijo: Value) -> Value?
- append_at(nodo: Value, ruta: vector<string>) -> Value?
- all_digits(texto: string) -> bool
- number_part(texto: string) -> int?
- is_date(texto: string) -> bool
- is_time(texto: string) -> bool
- is_offset(texto: string) -> bool
- canonical_datetime(texto: string) -> string?
- is_bare_key_char(c: char) -> bool
- remove_underscores(texto: string) -> string
- parse_toml_integer(texto: string) -> int?
- parse_toml_number(texto: string) -> Value?

## `src/value.pengu`

Realm: `bruma`.

### Constantes y estado

- const DEFAULT_PARSE_OPTIONS: ParseOptions
- const DEFAULT_CSV_OPTIONS: CsvOptions

### Funciones

- null_value() -> Value
- bool_value(valor: bool) -> Value
- int_value(valor: int) -> Value
- float_value(valor: double) -> Value
- text_value(valor: string) -> Value
- datetime_value(valor: string) -> Value
- array_value(elementos: vector<Value>) -> Value
- object_value(miembros: vector<Member>) -> Value
- empty_object() -> Value
- empty_array() -> Value
- member(clave: string, valor: Value) -> Member
- is_null(valor: Value) -> bool
- as_bool(valor: Value) -> bool?
- as_int(valor: Value) -> int?
- as_float(valor: Value) -> double?
- as_number(valor: Value) -> double?
- as_text(valor: Value) -> string?
- as_datetime(valor: Value) -> string?
- as_array(valor: Value) -> vector<Value>?
- as_object(valor: Value) -> vector<Member>?
- get(valor: Value, clave: string) -> Value?
- at(valor: Value, indice: int) -> Value?
- length(valor: Value) -> size_t
- type_name(valor: Value) -> string
- object_index(valor: Value, clave: string) -> int?
- object_has(valor: Value, clave: string) -> bool
- object_with(valor: Value, clave: string, hijo: Value) -> Value
- object_remove(valor: Value, clave: string) -> Value
- default_parse_options() -> ParseOptions
- default_csv_options() -> CsvOptions
- rfc4180_options() -> CsvOptions
- ok_value(dato: Value) -> Result
- err_value(fallo: Error) -> Result
- ok_table(dato: Table) -> TableResult
- err_table(fallo: Error) -> TableResult
- ok_string(dato: string) -> StringResult
- err_string(fallo: Error) -> StringResult
- field(nombre: string) -> SchemaField
- required(nombre: string) -> SchemaField
- optional(nombre: string) -> SchemaField
- default(nombre: string, valor: Value) -> SchemaField
- schema(campos: vector<SchemaField>) -> Schema
- validate(valor: Value, esquema: Schema) -> Result
- object_get(valor: Value, clave: string) -> Value?

### Runes

- `rune Member` — campos: `_key: string`, `_value: Value`; constructor `Member(clave: string, valor: Value)`
- `rune ParseOptions` — campos: `max_depth: int`, `max_bytes: size_t`, `reject_duplicate_keys: bool`
- `rune Error` — campos: `_kind: ErrorKind`, `_message: string`, `_line: int`, `_column: int`, `_path: string`; constructor `Error(kind: ErrorKind, message: string, line: int, column: int, path: string)`
- `rune CsvOptions` — campos: `delimiter: char`, `quote: char`, `has_header: bool`, `allow_ragged: bool`
- `rune Table` — campos: `header: vector<string>`, `rows: vector<vector<string>>`
- `rune Result` — campos: `_value: Value?`, `_error: Error?`; constructor `Result(value: Value?, error: Error?)`
- `rune TableResult` — campos: `_value: Table?`, `_error: Error?`; constructor `TableResult(value: Table?, error: Error?)`
- `rune StringResult` — campos: `_value: string?`, `_error: Error?`; constructor `StringResult(value: string?, error: Error?)`
- `rune SchemaField` — campos: `_name: string`, `_required: bool`, `_has_default: bool`, `_default: Value`; constructor `SchemaField(nombre: string, obligatorio: bool, con_default: bool, valor: Value)`
- `rune Schema` — campos: `fields: vector<SchemaField>`

### Omens

- `omen Value` — Null; Bool(bool); Int(int); Float(double); Text(string); Datetime(string); Array(vector<Value>); Object(vector<Member>)
- `omen Format` — Json; Toml
- `omen ErrorKind` — Syntax; UnexpectedEnd; InvalidUtf8; DuplicateKey; DepthLimit; SizeLimit; UnsupportedFeature; InvalidNumber; CsvShape

### Métodos (enchantings)

- `enchanting Member` — `key() -> string`, `value() -> Value`
- `enchanting ParseOptions` — `default() -> ParseOptions`
- `enchanting Format` — `name() -> string`
- `enchanting ErrorKind` — `name() -> string`
- `enchanting Error` — `kind() -> ErrorKind`, `message() -> string`, `line() -> int`, `column() -> int`, `path() -> string`, `to_string() -> string`
- `enchanting CsvOptions` — `default() -> CsvOptions`, `rfc4180() -> CsvOptions`
- `enchanting Table` — `row_count() -> int`, `column_count() -> int`, `column_index(nombre: string) -> int?`, `cell(fila: int, columna: int) -> string?`, `row(fila: int) -> vector<string>?`, `to_object_rows() -> vector<Value>`
- `enchanting Result` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Value`, `error() -> Error`, `value_or(respaldo: Value) -> Value`
- `enchanting TableResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> Table`, `error() -> Error`
- `enchanting StringResult` — `is_ok() -> bool`, `is_err() -> bool`, `value() -> string`, `error() -> Error`
- `enchanting SchemaField` — `name() -> string`, `required() -> bool`, `has_default() -> bool`, `default_value() -> Value`
