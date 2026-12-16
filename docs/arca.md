# Arca: recursos embebidos

Arca empaqueta una carpeta de recursos dentro del ejecutable. El programa
accede a ellos con `std/arca` sin abrir archivos en runtime: un solo binario
para host y Android, y un bundle JS/WASM sin recursos externos para
Emscripten.

## Configuración

```toml
[arca]
dir = "resources"
exclude = ["**/*.psd", "**/.tmp", "**/.DS_Store"]
compress = "auto"
```

- `dir` es relativo al proyecto y por defecto es `resources`.
- `exclude` acepta `*`, `?` y `**`. Un patrón sin `/` se aplica al nombre base
  en cualquier profundidad.
- `compress` elige el modo de compresión: `none` (por defecto), `auto` o
  `max`.
- `[arca]` solo se admite en el proyecto raíz. Una dependencia que lo declare
  produce `E0814`.
- No existe `embed = false`: Arca siempre embebe. El objetivo es un ejecutable
  sin recursos externos.

### Compresión

| Modo | Algoritmo | Cuándo usarlo |
|---|---|---|
| `none` | Ninguno | Zero-copy estricto, embedded, mínimo tiempo de build |
| `auto` | LZ4 | Uso normal; comprime texto/JSON/HTML si ahorra al menos 16 bytes |
| `max` | DEFLATE | Cuando el tamaño del binario importa más que el build |

`auto` y `max` nunca inflan un recurso: si el resultado no es más pequeño, se
guarda el original. Los PNG, JPEG, MP3 y otros formatos ya comprimidos suelen
quedarse intactos; en ese caso `view()` sigue siendo zero-copy.

`max` usa DEFLATE (zlib en el build) y genera un decoder C++ propio en
`arca_codec.cpp`. Ese archivo solo contiene el decoder completo cuando el
proyecto tiene al menos un recurso DEFLATE; en caso contrario se genera un
stub mínimo. El decoder no enlaza zlib ni añade dependencias nativas.

El decoder DEFLATE ocupa varios kilobytes en el binario. Para recursos pequeños
o medianos, `auto` puede producir un ejecutable más pequeño que `max`; `max`
compensa cuando hay recursos grandes y muy comprimibles. Mide con
`bun run bench:build` si el tamaño es crítico.

## API

```pengu
invoke "std/arca"

main = -> void
  const indice = arca::find("ui/index.html")
  if indice.is_some()
    const asset = indice.value()
    io::println(asset.name().value_or("?"))
    io::println(asset.text().value_or("no es UTF-8"))
  0
```

`seal Asset = int` representa una entrada del catálogo:

| Método | Resultado |
|---|---|
| `name()` | `string?` con la ruta lógica |
| `size()` | `size_t?` en bytes |
| `text()` | `string?` solo si el contenido es UTF-8 válido |
| `view()` | `string_view?` de solo lectura; zero-copy si no está comprimido |
| `bytes()` | `vector<uint8_t>?` con una copia propietaria |
| `valid()` | `bool` |

`arca::assets()` devuelve todas las entradas ordenadas por nombre UTF-8.
`arca::find(nombre)` hace búsqueda binaria. Un `Asset` forjado, por ejemplo
`Asset(999)`, devuelve `none`/`false`; no hay acceso fuera de rango.

Los datos embebidos son inmutables y viven durante todo el proceso. `view()`
no se puede escribir. En recursos comprimidos, `view()` descomprime la primera
vez y conserva el resultado en una caché interna protegida por mutex; las
llamadas siguientes reutilizan la misma vista. `text()` y `bytes()` descomprimen
en local y no retienen memoria en esa caché. Si un bloque está corrupto,
devuelven `none`, nunca producen UB.

### Ejecutar un recurso

Arca puede guardar cualquier archivo regular, incluidos scripts con shebang y
ejecutables ELF de Linux. Para ejecutarlo desde el programa:

```pengu
invoke "std/arca"
invoke "std/io"
invoke "std/process"
invoke "std/vector"

main = -> void
  const tool = arca::find("tools/cli").value()
  const resultado = arca::run(tool, vector<string>["--json", "entrada.txt"])
  if not resultado.is_ok()
    io::println("falló: #{resultado.code} #{resultado.error}")
  0
```

`arca::run(asset, args)` devuelve un `process::CommandResult` (hay que invocar
también `std/process` para usar sus tipos). Si el recurso no existe, está
corrupto, no se puede extraer o el programa no arranca, devuelve
`started = false`, `code = -1` y un `error` explicativo. El ejecutable se lanza
con `argv` explícito, **sin shell**, por lo que los argumentos no se interpretan
ni se interpolan.

Internamente, Arca:

1. crea un directorio temporal privado `0700` bajo `$TMPDIR` (o `/tmp`);
2. escribe el recurso con un nombre fijo, sin usar nunca su nombre lógico como
   ruta, con `O_CREAT | O_EXCL | O_NOFOLLOW`;
3. marca solo ese archivo extraído como ejecutable `0700` — no depende del bit
   ejecutable del archivo original;
4. espera al proceso capturando stdout y stderr por separado;
5. borra el archivo y el directorio temporales siempre, tanto si el proceso
   termina bien como si falla.

Si el proceso muere por una señal, `code` es `128 + señal`. Si el directorio
temporal está montado con `noexec`, `started` es `false` y `error` indica el
fallo de `execvp`. Windows y Emscripten no ejecutan recursos Arca: devuelven un
resultado con `started = false` y error claro. La extracción temporal es la
estrategia inicial; no usa `memfd_create` ni expone la ruta temporal en la API
pública.

Para liberar la memoria de un recurso comprimido, usa `bytes()` en lugar de
`view()` y deja que el vector muera. Para zero-copy estricto, usa
`compress = "none"`.

Para una API C que necesite un puntero:

```pengu
invoke "std/arca"
invoke "std/ffi"

unsafe
  const asset = arca::find("textures/hero.png").value()
  const data = ffi::bytes_ptr(asset.view().value())
  const size = asset.size().value()
  const image = LoadImageFromMemory(".png", data, size)
```

`ffi::bytes_ptr` devuelve `raw<uint8_t>`; el llamador debe usar `unsafe` y la
API C no debe escribir ni liberar el puntero. Arca no expone `raw` ni `unsafe`
en su API normal.

## CLI

```sh
pengu arca list
pengu arca list --json
pengu arca check
```

- `list` muestra nombre, tamaño, SHA-256 y el modo de compresión.
- `list --json` devuelve `ok`, `dir`, `compress`, `count`, `digest` y
  `assets`.
- `check` valida configuración, rutas, symlinks, colisiones, exclusiones y el
  valor de `compress`.

No hay `pengu arca generate`: el compilador integra el catálogo y el archivo
`.pengu` generado ya no existe.

## Cómo se embebe

1. Se escanea `dir` sin seguir symlinks.
2. Se rechazan rutas fuera del proyecto, archivos especiales, nombres no
   UTF-8, duplicados y colisiones que solo cambian mayúsculas/minúsculas.
3. Los nombres lógicos se normalizan a NFC y se ordenan por bytes UTF-8.
4. Cada archivo se copia a una instantánea en caché y se verifica su SHA-256.
   Si `compress` es `auto` o `max`, la instantánea guarda el resultado
   comprimido; si no ahorra, guarda el original.
5. Se genera `arca_assets.cpp` con el catálogo (tamaño original, tamaño
   almacenado y códec), `arca_assets.s` con `.incbin` y `arca_codec.cpp` con el
   decoder necesario.
6. El hash del catálogo, el modo de compresión, la versión del códec y, para
   `max`, la versión de zlib entran en la clave de caché.

Secciones del assembly:

| Destino | Sección |
|---|---|
| ELF / Android | `.rodata` |
| Mach-O | `__TEXT,__const` |
| COFF | `.rdata` |
| wasm / Emscripten | `.rodata` |

Los archivos vacíos reciben un byte dummy para que `string_view(ptr, 0)` sea
válido. Los NUL y cualquier byte binario se conservan por tamaño.

## `emit-cpp`

`pengu emit-cpp` copia `module.cpp`, `pengu_rt.hpp`, `arca_assets.cpp`,
`arca_codec.cpp`, `arca_assets.s` y la carpeta `arca/`. Para compilar a mano:

```sh
g++ -std=c++20 module.cpp arca_assets.cpp arca_codec.cpp arca_assets.s -o program
```

El `.s` usa rutas relativas a `arca/`, así que el bloque se puede mover junto.
Usa `--platform emscripten` para generar la sección wasm o `--platform android`
para ELF.

## Límites actuales

- `max` añade el decoder DEFLATE a `arca_codec.cpp`; `auto` solo añade LZ4.
- `view()` de un recurso comprimido retiene su descompresión hasta el final
  del proceso. Usa `bytes()` si necesitas liberar memoria.
- Sin backend JavaScript: `--target js` produce `E0817`.
- `arca::run` requiere un sistema POSIX con `fork`/`execvp`; en la práctica
  Linux y macOS. Windows/Emscripten devuelven error; Android depende de que la
  app pueda ejecutar un binario desde su directorio temporal.
- El archivo se extrae en cada llamada; no hay caché persistente de ejecutables.
- Solo el proyecto raíz; las dependencias no pueden declarar `[arca]`.
- No hay APK/AAR/JNI/Gradle automático; `emit-cpp` es la vía para un proyecto
  Android propio.
- Los bindings existentes (`tinta`, `raylib`, etc.) no se cross-compilan por
  declarar Arca.
- `text()` no convierte binario a texto: devuelve `none` si el UTF-8 no es
  válido. Usa `view()` o `bytes()`.
- Los symlinks se rechazan, incluso si apuntan dentro del proyecto, para que el
  catálogo sea determinista.
