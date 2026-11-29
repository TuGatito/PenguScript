# Plantillas oficiales

`pengu new <nombre>` crea un directorio nuevo y `pengu init [directorio]`
rellena uno existente. Ninguna plantilla sobrescribe archivos: si ya hay un
`pengu.toml`, el comando falla con código 1.

| Plantilla | Tipo | Target principal |
|---|---|---|
| `bin` | aplicación | `cpp` (también `js`) |
| `pengu-lib` | librería portable | `cpp` y `js` |
| `cpp-lib` | librería nativa | `cpp` |
| `js-lib` | librería de navegador | `js` |
| `hybrid-lib` | núcleo + capas | `cpp` y `js` |

## `bin`

```sh
pengu new mi-app
pengu new mi-app --template bin
```

```text
mi-app/
  pengu.toml
  src/main.pengu
  README.md
  .gitignore
```

`pengu.toml` es un `bin`/`pengu` con `entry = "src/main.pengu"`. El ejemplo
imprime un saludo con `std/io`.

```sh
cd mi-app
pengu run src/main.pengu
pengu build --release src/main.pengu
```

## `pengu-lib`

```sh
pengu new mi-lib --template pengu-lib
```

```text
mi-lib/
  pengu.toml
  src/lib.pengu
  examples/demo.pengu
  README.md
  .gitignore
```

El manifiesto es `type = "lib"`, `kind = "pengu"`. No declara `[native]` ni
`[targets.*]`: es portable y compila con ambos backends.

```sh
cd mi-lib
pengu check --target cpp
pengu check --target js
pengu run examples/demo.pengu
```

## `cpp-lib`

```sh
pengu new mi-cpp --template cpp-lib
```

```text
mi-cpp/
  pengu.toml
  src/lib.pengu
  native/include/demo.h
  native/demo.d.pengu
  native/src/demo.c
  examples/demo.pengu
  README.md
  .gitignore
```

El manifiesto usa `kind = "cpp"` y `[native]` con `include_dirs` y
`c_sources`. El envoltorio `src/lib.pengu` importa `native/demo.d.pengu`; el
ejemplo llama a la función nativa. Requiere `cc`/`gcc`/`clang` y un compilador
de C++20 para ejecutar.

```sh
cd mi-cpp
pengu check
pengu run examples/demo.pengu
```

## `js-lib`

```sh
pengu new mi-js --template js-lib
```

```text
mi-js/
  pengu.toml
  src/lib.pengu
  examples/demo.pengu
  README.md
  .gitignore
```

El manifiesto usa `kind = "js"` y `[targets.js].entry`. La librería importa
`std/js/dom`; el ejemplo usa `std/js/console` para poder ejecutarse en Bun.

```sh
cd mi-js
pengu check --target js
pengu run --target js examples/demo.pengu
```

Con `--target cpp` la capa JS se rechaza con E0518/E0812.

## `hybrid-lib`

```sh
pengu new mi-hybrid --template hybrid-lib
```

```text
mi-hybrid/
  pengu.toml
  src/core.pengu
  src/cpp.pengu
  src/js.pengu
  native/include/demo.h
  native/demo.d.pengu
  native/src/demo.c
  examples/app_cpp.pengu
  examples/app_js.pengu
  README.md
  .gitignore
```

`pengu.toml` declara `kind = "hybrid"`, `entry = "src/core.pengu"`,
`[targets.cpp].entry = "src/cpp.pengu"` y
`[targets.js].entry = "src/js.pengu"`. El núcleo es portable; la capa C++ usa
FFI y la capa JS usa `std/js/*`.

```sh
cd mi-hybrid
pengu check --target cpp examples/app_cpp.pengu
pengu check --target js examples/app_js.pengu
pengu run examples/app_cpp.pengu
pengu run --target js examples/app_js.pengu
```

Los consumidores importan el núcleo con `invoke "mi-hybrid"`, o una capa con
`invoke "mi-hybrid/cpp"` / `invoke "mi-hybrid/js"`. Una capa solo se acepta con
su target.

## Después de generar

- Revisa `pengu.toml` y cambia `name`, `version`, `description` o `license`.
- Añade dependencias con `pengu add` y ejecuta `pengu install`.
- `pengu check` valida sin escribir código; `pengu build` y `pengu run` eligen
  `--target cpp` por defecto.
- Las plantillas `cpp-lib` y `hybrid-lib` incluyen `native/`; si cambias la
  cabecera, regenera el binding con `pengu bindgen`.
