# bruma

Serialización JSON, TOML y CSV en **PenguScript puro**. `bruma` es la familia
oficial de documentos de F10: no contiene código nativo, no declara `[native]`,
no expone `unsafe`, `raw<T>` ni `extern` y no depende de ningún binding.

YAML **no** forma parte del núcleo puro. Un proyecto que necesite YAML declara
el binding opcional `bruma-yaml`, que conserva la semántica y los límites de
libyaml. Esta separación es deliberada: un parser YAML apresurado sería una
caja negra peor que un binding honesto.

## Problema

Una aplicación necesita leer y escribir documentos sin arrastrar un runtime
nativo ni repartir el modelo de datos entre tres APIs distintas. `bruma` usa un
solo árbol (`Value`) para JSON y TOML, una `Table` explícita para CSV, errores
con línea, columna y ruta, y límites de profundidad y tamaño que el usuario
puede fijar.

## Uso

```pengu
invoke "std/io"
invoke "bruma"

main = ->
  documento = bruma::parse_json("{\"servicio\":\"api\",\"puerto\":8080}")
  if documento.is_err()
    io::eprintln(documento.error().to_string())
  else
    io::println(bruma::to_json(documento.value(), true))
```

El ejemplo completo, con TOML, CSV y esquemas, está en
[`examples/demo.pengu`](examples/demo.pengu). Se ejecuta con:

```sh
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
```

## API

El contrato de F10.0 está en
[`docs/libraries.md`](../../docs/libraries.md#961-bruma--serialización). La
referencia generada con `pengu doc` está en [`docs/api.md`](docs/api.md).

- `Value`: `Null`, `Bool`, `Int`, `Float`, `Text`, `Datetime`, `Array` y
  `Object`. Los objetos conservan el orden de inserción.
- `Member`: par clave/valor con `key()` y `value()`.
- `ParseOptions`: profundidad máxima 128, tamaño máximo 8 MiB y rechazo de
  claves duplicadas por defecto. `ParseOptions::default()` y
  `default_parse_options()` devuelven esos valores; `ParseOptions(...)` permite
  fijar otros.
- `ErrorKind` / `Error`: `syntax`, `unexpected_end`, `invalid_utf8`,
  `duplicate_key`, `depth_limit`, `size_limit`, `unsupported_feature`,
  `invalid_number` y `csv_shape`; el error lleva `line`, `column` y `path`.
- `parse_json`, `stringify_json`, `to_json`, `pretty`, `compact`.
- `parse_toml`, `stringify_toml`, `to_toml`.
- `parse_csv`, `stringify_csv`, `to_csv`; `CsvOptions::default()`,
  `default_csv_options()` y `rfc4180_options()` devuelven la configuración RFC
  4180.
- `parse(text, Format::Json | Format::Toml, options)` y
  `stringify(value, format)`.
- `field`, `required`, `optional`, `default`, `schema` y `validate` para
  validar documentos ya construidos.

`Result` es el resultado concreto de `Value`; `TableResult` y `StringResult` son
los resultados de CSV y de `stringify`. Todos exponen `is_ok`, `is_err`,
`value`, `error` y —cuando aplica— `value_or`. No hay excepciones del lenguaje.

## Límites explícitos

- JSON sigue RFC 8259. Los enteros se guardan como `Int` (32 bits); un entero
  fuera de rango es `invalid_number`. Una fracción o exponente produce
  `Float`.
- TOML sigue TOML 1.0 en el subconjunto documentado: tablas, arrays de tablas,
  claves punteadas, textos básicos/literales y multilínea, números con prefijo,
  `inf`/`nan`, fechas y horas locales y con desplazamiento. `stringify_toml`
  escribe objetos anidados como tablas inline, que son TOML 1.0 válido.
- `Null` no es representable en TOML: `stringify_toml` devuelve
  `unsupported_feature`.
- CSV sigue RFC 4180 con `\r\n` determinista en la salida; las filas
  irregulares se rechazan salvo `allow_ragged`.
- No hay autodetección por extensión: el formato es explícito. La autodetección
  pertenece a `vela`.
- `Datetime` es texto canónico; al releer JSON se convierte en `Text`, como
  exige el contrato. TOML conserva el tipo `Datetime`.
- `std/json` sigue siendo válido y no cambia su contrato. `bruma` no lo
  reemplaza en el núcleo estándar.

## Tests y benchmarks

```sh
cd packages/bruma
pengu test .
pengu run --target js tests/bruma.test.pengu
pengu run benchmarks/bench.pengu
```

Los tests cubren vectores RFC 8259/TOML/CSV, ida y vuelta, UTF-8, claves
duplicadas, límites, números extremos, CSV irregular, esquemas y paridad
C++/JavaScript del ejemplo.

## Licencia

MIT.
