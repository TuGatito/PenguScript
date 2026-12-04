# vela

Configuración por capas en **PenguScript puro**. `vela` es la familia oficial de
configuración de F10: no contiene código nativo, no declara `[native]`, no
expone `unsafe`, `raw<T>` ni `extern` y no depende de ningún binding. Usa
`bruma` para el modelo de documentos y deja YAML al binding opcional
`bruma-yaml`.

## Problema

Una aplicación necesita componer valores por defecto, un archivo, variables de
entorno y argumentos de línea de órdenes sin repartir la precedencia en `if`s
sueltos ni leer el entorno de forma implícita. `vela` construye capas
explícitas, las ordena por prioridad, fusiona objetos en profundidad y ofrece
accesos tipados con errores en español.

La precedencia es siempre:

```
Defaults < File / Json / Toml < Env < Args
```

Dentro de la misma prioridad gana la última capa declarada. `provenance` dice
de qué fuente salió el valor efectivo.

## Uso

```pengu
invoke "std/vector"
invoke "bruma"
invoke "vela"

main = ->
  base = vela::defaults(bruma::parse_json("{\"servidor\":{\"puerto\":80}}").value())
  archivo = vela::from_json("{\"servidor\":{\"puerto\":9000}}", "app.json").value()
  entorno = vela::from_env_values("APP_", vector<vela::EnvValue>[
    vela::EnvValue("APP_SERVIDOR__PUERTO", "7000")
  ], vela::LoadOptions("", true, false))
  argumentos = vela::from_args(vector<string>["--servidor.puerto=6000"]).value()

  config = vela::load(vector<vela::Layer>[base, archivo, entorno, argumentos]).value()
  puerto = config.require_int("servidor.puerto").value()   -- 6000
  origen = config.provenance("servidor.puerto").value().name() -- "args"
```

El ejemplo completo está en [`examples/demo.pengu`](examples/demo.pengu). Se
ejecuta con:

```sh
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
```

La salida es determinista y coincide en C++ y JavaScript.

## API

El contrato de F10.0 está en
[`docs/libraries.md`](../../docs/libraries.md#964-vela--configuración). La
referencia generada con `pengu doc` está en [`docs/api.md`](docs/api.md).

### Tipos

- `Source`: `Defaults`, `File(ruta)`, `Env(prefijo)`, `Json(nombre)`,
  `Toml(nombre)` y `Args`. `source_name`/`source_label` leen su nombre y su
  etiqueta sin depender de llamar a un método sobre una variante recién
  construida. También existen `source_defaults`, `source_file`, `source_env`,
  `source_json`, `source_toml` y `source_args` como constructores estables.
- `Layer`: fuente, `bruma::Value` y prioridad. Se construye con `defaults`,
  `layer`, `from_text`, `from_json`, `from_toml`, `from_file`, `from_env`,
  `from_env_values` o `from_args`.
- `Config`: vector de capas. Los métodos `get*` devuelven opcionales; los
  `require_*` devuelven un resultado con error `Missing` o `TypeMismatch`.
- `LoadOptions`: `env_prefix`, `parse_env_scalars` y `required`.
- `EnvValue`: par `name`/`value` para inyectar entorno determinista con
  `from_env_values`.
- `ConfigErrorKind` / `ConfigError`: `missing`, `type_mismatch`, `parse`,
  `duplicate_layer`, `invalid_path`, `unsupported_format` e `io`.
- Resultados concretos: `PathResult`, `LayerResult`, `ConfigResult`,
  `ValueResult`, `TextResult`, `IntResult`, `FloatResult`, `BoolResult`,
  `ListResult` y `MembersResult`, todos con `is_ok`, `is_err`, `value` y
  `error`.

### Funciones y métodos

- Capas: `defaults`, `layer`, `from_text`, `from_json`, `from_toml`,
  `from_file`, `from_env`, `from_env_values`, `from_args`.
- Composición: `load`, `merge`, `validate`.
- Acceso libre: `get`, `get_string`, `get_int`, `get_float`, `get_bool`,
  `get_list`, `get_table`, `require`, `require_string`, `require_int`,
  `require_float`, `require_bool`, `require_list`, `require_table`, `default`,
  `has`, `keys`, `provenance`.
- Rutas: `parse_path`, `format_path`. Los índices se escriben `[n]`, los puntos
  se escapan con `\.` y una barra invertida con `\\`.
- Utilidades: `type_name`.

`Config` ofrece los mismos accesos como métodos. `get_int` no convierte texto a
número: un JSON `"8080"` no es un `int`. Para que la capa de entorno convierta
`"8080"` o `"true"`, se construye con `parse_env_scalars = true`. Los
argumentos siempre interpretan escalares.

## Entorno explícito

`from_env(prefix, names, options)` lee solo los nombres que recibe:

```pengu
entorno = vela::from_env("APP_", vector<string>[
  "APP_SERVIDOR__PUERTO",
  "APP_SERVIDOR__HOST"
], vela::LoadOptions("", true, false))
```

`__` separa niveles: `APP_SERVIDOR__PUERTO` produce `servidor.puerto`. El
prefijo vacío no lee nada; `options.env_prefix` es la alternativa cuando el
primer argumento está vacío. `from_env_values` permite inyectar pares de forma
determinista y es la vía recomendada para tests.

**Límite explícito:** el núcleo estándar actual solo expone `os::get_env`, no
la enumeración completa del entorno. Por eso `vela` no puede descubrir
variables por prefijo sin conocer sus nombres. La alternativa deliberada es
pasar la lista de nombres; no se ejecuta `env`, no se lanza un shell y no se
inventa una lectura implícita.

## Archivos, YAML y secretos

`from_file(ruta)` acepta `.json` y `.toml`, conserva la fuente `File(ruta)` y
devuelve `io` si no puede leer. `.yaml`/`.yml` devuelve `unsupported_format`:
el núcleo puro no incluye YAML. Un proyecto que lo necesite usa el binding
`bruma-yaml` y construye la capa con `layer(source_file(ruta), valor)`.

`to_string()` genera JSON compacto con las claves sensibles sustituidas por
`[redacted]`. Se consideran sensibles, por nombre de clave, las que contienen
`password`, `passwd`, `passphrase`, `secret`, `token`, `credential`,
`authorization`, `private_key`, `api_key`, `apikey`, `access_key`, `cookie` o
`session`. Es una defensa para logs y depuración, **no** un detector de
secretos: `to_value()` y los `get*` devuelven el valor real.

## Límites explícitos

- No hay includes, interpolación, recarga en caliente, fuentes remotas,
  gestor de secretos, esquema DSL ni lectura implícita de variables.
- La fusión es profunda para objetos; un array de una capa superior reemplaza
  al array completo, no se concatena.
- `keys` devuelve las claves de un objeto; no inventa índices para arrays.
- `validate(config, rutas)` comprueba que las rutas requeridas existan. Las
  comprobaciones de tipo se hacen con `require_*`.
- No se serializan ni reescriben archivos.
- `merge` y `load` devuelven configuraciones nuevas; no mutan la base.

## Tests y benchmarks

```sh
cd packages/vela
pengu test .
pengu run --target js tests/vela.test.pengu
pengu run examples/demo.pengu
pengu run --target js examples/demo.pengu
pengu run benchmarks/bench.pengu
```

La suite cubre precedencia, orden estable, procedencia, ausencias, tipos
estrictos, listas, tablas, rutas y escapes, entorno con prefijo y escalares,
argumentos, carga JSON/TOML, errores de archivo, `load`/`merge`/`validate` sin
mutación y redacción de secretos, con paridad C++/JavaScript.

## Licencia

MIT.
