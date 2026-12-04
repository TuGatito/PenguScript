# bruma-yaml

**Binding opcional de YAML sobre [libyaml](https://github.com/yaml/libyaml)
(MIT) para `bruma`.** No es una librería pura: el parser es código nativo y el
paquete solo entra en el plan de compilación si el proyecto lo declara.

`bruma` cubre JSON, TOML y CSV en PenguScript puro. YAML no se porta en F10:
anclas, alias, etiquetas, claves de fusión, tipado implícito y documentos
múltiples forman una superficie adversarial enorme. `bruma-yaml` envuelve
libyaml con límites explícitos y devuelve el mismo `bruma::Value`; no promete
memoria segura ni YAML 1.2 completo.

## Problema

Una aplicación necesita leer configuración YAML sin repartir el modelo de
datos entre dos APIs. `bruma-yaml` parsea con libyaml, aplica límites antes de
reservar memoria y entrega un `bruma::Value` que se puede consultar, validar y
volver a serializar con las funciones de `bruma`.

## Uso

```pengu
invoke "std/io"
invoke "bruma"
invoke "bruma-yaml"

main = ->
  documento = bruma_yaml::parse_yaml("servicio: api\npuerto: 8080\n")
  if documento.is_err()
    io::eprintln(documento.error().to_string())
  else
    io::println(bruma::to_json(documento.value()))
    io::println(bruma_yaml::to_yaml(documento.value()).value())
```

El ejemplo completo está en [`examples/demo.pengu`](examples/demo.pengu):

```sh
pengu run examples/demo.pengu
pengu run examples/vela_integration.pengu   # YAML -> bruma -> vela + eco + sello
```

Este paquete es `kind = "cpp"`: no tiene paridad JavaScript. Un proyecto
`--target js` no puede invocarlo (E0812); la divergencia está registrada en
[`docs/javascript.md`](../../docs/javascript.md).

## API

La referencia generada con `pengu doc` está en [`docs/api.md`](docs/api.md).
El contrato de F10.0 está en
[`docs/libraries.md`](../../docs/libraries.md#961-bruma--serialización).

- `YamlOptions`: `max_depth` (128), `max_bytes` (8 MiB), `max_nodes`
  (100000), `max_aliases` (1000), `max_anchors` (1000) y
  `reject_duplicate_keys` (`true`). `YamlOptions::safe()` y
  `default_options()` devuelven esos valores.
- `parse_yaml(text, options) -> bruma::Result`: exactamente un documento.
- `parse_all_yaml(text, options) -> DocumentsResult`: todos los documentos del
  flujo, como vector de `bruma::Value`.
- `to_yaml(value) -> bruma::StringResult`: YAML de bloque determinista.
- `validate_yaml(text, options) -> bruma::Error?`: `none` si el documento es
  válido.
- `parse`, `parse_all` y `stringify`: alias de los nombres del contrato F10.0.
- `DocumentsResult`: `is_ok`, `is_err`, `value`, `error`.

`to_yaml` escribe escalares con la representación JSON de `bruma`, que es un
subconjunto válido de YAML. Las claves y los textos se entrecomillan; el orden
de los objetos se conserva. El programa consumidor debe invocar también
`bruma` para usar `bruma::Value`, `bruma::Result` y sus métodos.

## Límites y semántica

- **Un documento por `parse_yaml`.** `parse_all_yaml` acepta varios.
- **Profundidad, nodos, anclas, alias y tamaño** se comprueban en el shim
  nativo antes de construir el `Value`. La expansión de alias cuenta nodos y
  bytes, así que una bomba de alias falla con `size_limit`.
- **Tamaño de salida acotado** a `8 * max_bytes + 4 KiB` para que las secuencias
  de escape y la expansión de alias no crezcan sin control.
- **Claves duplicadas** se rechazan por defecto (`duplicate_key`). Se pueden
  permitir con `reject_duplicate_keys = false`, pero `bruma::Value` conserva
  ambas entradas y la última gana en `get`.
- **Etiquetas**: se aceptan `!!str`, `!!int`, `!!float`, `!!bool`, `!!null`,
  `!!timestamp`, `!!seq` y `!!map`. Cualquier etiqueta local o desconocida es
  `unsupported_feature`. `!!timestamp` se entrega como `Text`, no como
  `Datetime`.
- **Claves complejas y claves de fusión (`<<`)** se rechazan con
  `unsupported_feature`; no hay resolución de merges.
- **Alias recursivos** no se resuelven: un alias debe apuntar a un ancla ya
  cerrada.
- **Tipado implícito YAML 1.1** para escalares planos: `null`, booleanos
  (`true/yes/on` y sus variantes), enteros decimales/hex/bin/octal y flotantes.
  `.inf`, `.nan` y números fuera del rango de `bruma::Int` no se inventan como
  tipos seguros: los infinitos y NaN son `invalid_number`; un entero demasiado
  grande se entrega como `Float`.
- No se resuelven los escalares sexagesimales de YAML 1.1 (`1:20`): se tratan
  como texto. Tampoco se soportan `!!binary`, `!!set`, `!!omap` ni `!!pairs`;
  sus etiquetas caen en `unsupported_feature`.
- La semántica de parseo es la de libyaml 0.2.5, no una promesa de YAML 1.2.

## Frontera nativa

- libyaml es código nativo y puede retener memoria o violar sus propias reglas.
  PenguScript no promete seguridad sobre libyaml.
- El shim asigna y libera toda la memoria nativa. PenguScript copia el JSON a un
  `ffi::CString`; no se expone ningún puntero, `raw<T>` ni `extern` en la API
  pública.
- La API no ejecuta callbacks, no abre hilos y no conserva punteros después de
  la llamada.
- Un fallo de libyaml se convierte en `bruma::Error` con `line` y `column`. El
  mensaje es estable y en español; el texto nativo de libyaml no cruza la API.
- Plataforma probada: Linux x86-64 con GCC/Clang (LP64). No se ha validado
  MSVC ni otras arquitecturas; el `.d.pengu` anota la plataforma de generación.

## Metadata del upstream

- Upstream: `libyaml`, versión `0.2.5`.
- Fuente:
  `https://github.com/yaml/libyaml/archive/refs/tags/0.2.5.tar.gz`.
- Árbol vendorizado: `vendor/libyaml` (incluye `License` y `ReadMe.md`).
- Checksum del árbol y del `.d.pengu`: fijados en [`pengu.toml`](pengu.toml) y
  verificados por `pengu audit`.
- `bindings/bruma_yaml/bruma_yaml.d.pengu` se genera con `pengu bindgen` desde
  `native/include/bruma_yaml.h` y el realm nativo interno
  `bruma_yaml_native`:

  ```sh
  pengu bindgen native/include/bruma_yaml.h \
    --out bindings/bruma_yaml/bruma_yaml.d.pengu \
    --realm bruma_yaml_native --check
  ```

  La API pública se queda en el realm `bruma_yaml`; el realm nativo existe para
  que el `extern "C"` del shim no forme parte de la superficie que usa el
  programa.

Para actualizar libyaml: sustituye `vendor/libyaml`, actualiza `[binding]`
(versión, fuente y checksum del árbol), regenera el `.d.pengu`, refresca
`[binding.generated]`, ejecuta `pengu install` y termina con `pengu audit` y
`pengu bindgen --check`.

## Tests y benchmarks

```sh
cd packages/bruma-yaml
pengu test .
pengu run examples/demo.pengu
pengu run benchmarks/bench.pengu
pengu audit
```

Los tests cubren bloques y flujo, multilínea, anclas/alias, etiquetas, claves
duplicadas, entrada mal formada, límites de profundidad/tamaño/alias/nodos,
bombas de alias, varios documentos, documento vacío, validación e ida y vuelta.

## Dependencia de `bruma`

En este monorepositorio, `src/lib.pengu` invoca `../../bruma/src/bruma` para
reutilizar `bruma::Value` sin duplicar el modelo. Un checkout Git de este
repositorio por el subpath `packages/bruma-yaml` contiene también
`packages/bruma`, así que la ruta relativa funciona. Una copia aislada de solo
`packages/bruma-yaml`, en cambio, no incluye `bruma`; para una publicación
fuera del monorepositorio hará falta declarar `bruma` como dependencia y
ajustar el `invoke`. `bruma` no depende de este binding y no se duplica código
nativo en la familia pura.

## Licencia

MIT. libyaml conserva su licencia MIT en `vendor/libyaml/License`; la
atribución está en [`NOTICE`](NOTICE).
