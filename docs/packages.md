# Paquetes y dependencias

PenguScript no usa un registro central: la fuente de verdad es un repositorio
Git y el archivo `pengu.lock`. `pengu install` materializa los checkouts en una
caché compartida; el proyecto no copia las dependencias a su árbol.

## Inicio rápido

```sh
pengu new mi-app
cd mi-app
pengu add usuario/mi-lib#v1.2.0
pengu install --frozen
pengu run
```

`pengu add` resuelve y escribe el lock; `pengu install --frozen` vuelve a
verificar la caché sin descargar ni reescribir nada. `pengu run` sin argumentos
usa el `entry` de `[package]`.

## Manifiesto

Un `pengu.toml` mínimo de aplicación:

```toml
[package]
name = "mi-app"
version = "0.1.0"
type = "bin"
kind = "pengu"
entry = "src/main.pengu"

[dependencies.mi-lib]
git = "https://github.com/usuario/mi-lib"
ref = "v1.2.0"
subpath = "."
```

Las claves de `[package]` son:

| Clave | Tipo | Obligatoria | Regla |
|---|---|---|---|
| `name` | string | sí | minúsculas, números, `-` y `_`; no lleva `/` |
| `version` | string | sí | `1.2.3` o `1.2.3-beta.1` |
| `type` | string | no | `bin` (defecto) o `lib` |
| `kind` | string | no | `pengu` (defecto), `cpp`, `js` o `hybrid` |
| `entry` | string | sí | ruta relativa dentro del paquete |
| `description` | string | no | texto libre |
| `license` | string | no | identificador libre |

`kind = "hybrid"` exige `type = "lib"`, `[targets.cpp].entry` y
`[targets.js].entry`. Un `bin` no puede ser híbrido. Un paquete `cpp` no declara
`[targets.js]`, y uno `js` no declara `[targets.cpp]`.

### Dependencias

```toml
[package]
name = "mi-app"
version = "0.1.0"
type = "bin"
kind = "pengu"
entry = "src/main.pengu"

[dependencies.mi-lib]
git = "https://github.com/usuario/mi-lib"
ref = "main"
subpath = "packages/mi-lib"

[dev-dependencies.mi-test-lib]
git = "ssh://git@github.com/usuario/mi-test-lib"
ref = "v0.3.0"
```

Cada dependencia admite `git`, `ref`, `version` y `subpath`. `ref` y `version`
son opcionales y **excluyentes**: si faltan las dos se usa la rama por defecto;
con `ref` se pide un commit, rama o tag exacto; con `version` se pide un rango
semver. Las dependencias de desarrollo se resuelven igual, pero se separan en
`[root.dev-requires]` del lock.

### Rangos semver

```toml
[package]
name = "mi-app"
version = "0.1.0"
type = "bin"
kind = "pengu"
entry = "src/main.pengu"

[dependencies.mi-lib]
git = "https://github.com/usuario/mi-lib"
version = "^1.2.0"
```

El rango se resuelve contra los tags del mirror Git, sin consultar ninguna API:
se ignoran los tags que no son `vX.Y.Z` ni `X.Y.Z` (incluidas pre-releases y
build metadata), y se elige la versión estable más alta que cumple el rango. El
`ref` y el `version` del lock guardan el tag elegido y la versión normalizada.

Formas admitidas, exactamente:

| Rango | Significado |
|---|---|
| `*` | cualquier versión estable |
| `1.2.3`, `=1.2.3` | exacta |
| `^1.2.3` | mismo major; en `0.x`, mismo minor; en `0.0.x`, exacta |
| `~1.2.3` | mismo major y minor, desde `1.2.3` |
| `>1.2.3`, `>=1.2.3`, `<1.2.3`, `<=1.2.3` | un único comparador |

No se admiten uniones (`||`), intersecciones (`>=1.2.3 <2.0.0`), rangos
parciales (`1.2`, `1.x`), `!=`, espacios internos ni el prefijo `v` en el
rango; se rechazan con E0310. Un rango sin ningún tag que lo cumpla, o dos tags
distintos para la misma versión resuelta (`v1.2.0` y `1.2.0`), falla con E0311.
Un tag que no apunta a un commit falla con E0314.

### Paquetes nativos

`[native]` solo se admite en paquetes `cpp` o `hybrid`:

```toml
[package]
name = "mi-cpp"
version = "0.1.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[native]
include_dirs = ["native/include"]
lib_dirs = ["native/lib"]
static_libs = ["native/lib/libdemo.a"]
shared_libs = ["native/lib/libdemo.so"]
c_sources = ["native/src/demo.c"]
links = ["m"]

[native.linux]
lib_dirs = ["native/lib/linux"]

[native.linux.x86_64]
static_libs = ["native/lib/linux-x86_64/libdemo.a"]
```

Las rutas son relativas al `pengu.toml` que las declara. La mezcla es
`[native]` → `[native.<os>]` → `[native.<os>.<arch>]`; los arrays se concatenan
y se deduplican. Los sistemas son `linux`, `windows` y `macos`; las
arquitecturas base son `x86_64` y `aarch64` (se aceptan `x64`, `amd64` y
`arm64` como alias).

Cuando el target es `js`, `[native]` se ignora por completo y no se exige
compilador de C.

### Paquetes híbridos

```toml
[package]
name = "mi-hybrid"
version = "0.1.0"
type = "lib"
kind = "hybrid"
entry = "src/core.pengu"

[targets.cpp]
entry = "src/cpp.pengu"

[targets.js]
entry = "src/js.pengu"

[native]
include_dirs = ["native/include"]
c_sources = ["native/src/demo.c"]
```

`entry` es el núcleo portable. No puede importar `std/js/*`, declarar
`extern "C"`, usar `link` ni declarar `meld`; esos usos se reportan con E0812
antes de generar código. `invoke "mi-hybrid"` usa el núcleo; `mi-hybrid/cpp` y
`mi-hybrid/js` piden una capa concreta y solo se aceptan con su target.

## `pengu.lock`

El lock es determinista: no guarda rutas de caché, timestamps ni orden de
descubrimiento. Su forma estable es:

```text
lock_version = 1
manifest = "sha256:..."

[root.requires]
mi-lib = "https://github.com/usuario/mi-lib#<commit>:."

[packages."https://github.com/usuario/mi-lib#<commit>:."]
name = "mi-lib"
source = "https://github.com/usuario/mi-lib"
ref = "v1.2.0"
version = "1.2.0"
commit = "<40 hex>"
subpath = "."
checksum = "sha256:<64 hex>"
kind = "pengu"
```

El `manifest` es el SHA-256 del `pengu.toml` que produjo el lock. Cada paquete
guarda su id canónico `source#commit:subpath`, el checksum del subárbol
(excluyendo `.git`, `.pengu-cache`, `node_modules` y `pengu.lock`) y sus propios
`requires`. `version` solo aparece cuando la dependencia se declaró por rango
semver; los locks anteriores sin ese campo siguen siendo válidos y se leen con
versión vacía. `--frozen` falla con E0312 si falta el lock, si el manifiesto
cambió o si un checkout no coincide con el checksum.

## Comandos

| Comando | Qué hace |
|---|---|
| `pengu add <spec>` | Resuelve antes de escribir y añade o reemplaza `[dependencies.<alias>]`; `--version <rango>` declara semver |
| `pengu remove <alias>` | Elimina la dependencia y recalcula el lock restante |
| `pengu update [alias]` | Re-resuelve todas las refs y rangos o solo uno; conserva los commits de los demás |
| `pengu install` | Resuelve, extrae checkouts y escribe `pengu.lock` |
| `pengu install --frozen` | Verifica sin red y falla ante cualquier deriva |
| `pengu install --force` | Reextrae los checkouts afectados y recalcula checksums |
| `pengu audit` | Verifica `pengu.lock` contra `pengu.toml` y los checksums cacheados, sin red ni escrituras |

Especificaciones aceptadas:

```text
usuario/repo
usuario/repo@v1.2.0
usuario/repo@<sha>
github:usuario/repo#v1.2.0
https://github.com/usuario/repo.git#main
ssh://git@github.com/usuario/repo.git
git@github.com:usuario/repo.git
file:///ruta/al/repo#v1.0.0
```

`#ref` y `@ref` son equivalentes; `#` tiene prioridad. `--name` cambia el alias,
`--subpath` elige un directorio dentro del repo y `--dev` usa
`[dev-dependencies]`. Un spec con `http://`, `git://`, `ext::`, credenciales
embebidas, `..` o una ref que empieza por `-` se rechaza con E0311.

Para declarar un rango semver usa `pengu add usuario/mi-lib --version "^1.2.0"`;
una ref en el spec (`#`/`@`) sigue siendo un tag, rama o commit exacto y no se
puede combinar con `--version`. `pengu update <alias> --precise <ref>` solo
reescribe dependencias por `ref`; para una dependencia por rango edita
`version` en el manifiesto.

## Caché

La caché vive en `PENGU_CACHE_DIR` si está definida. Si no:

- Linux: `${XDG_CACHE_HOME:-~/.cache}/pengu` — sustituye por la ruta real
- macOS: `~/Library/Caches/pengu`
- Windows: `%LOCALAPPDATA%\pengu\cache`

Dentro hay mirrors bare de Git, checkouts por commit/subpath y locks por id.
Dos proyectos que piden el mismo commit reutilizan el mismo checkout.
`pengu clean` borra `.pengu-cache` del proyecto, no la caché global.

## Resolución

- `invoke "pkg"` usa el `entry` del paquete. En un híbrido usa el núcleo.
- `invoke "pkg/src/archivo"` entra en una ruta interna del paquete.
- `invoke "pkg/cpp"` e `invoke "pkg/js"` eligen capa y target.
- `std/` siempre gana sobre un alias de dependencia.
- Un paquete `cpp` en target `js`, o uno `js` en `cpp`, es E0812 antes del
  codegen.
- Un ciclo, el mismo source con commits distintos o dos fuentes para el mismo
  alias en un paquete son E0313.

## Seguridad

- No hay scripts de instalación ni de build en los paquetes.
- No se ejecuta código del paquete al resolver o instalar.
- Un paquete `cpp`/híbrido puede compilar C/C++ al construir el proyecto; es
  el mismo riesgo que cualquier build nativo y se documenta aquí.
- Solo se aceptan `https://`, `ssh://` y `file://`; no hay autenticación
  interactiva (`GIT_TERMINAL_PROMPT=0`).

## Solución de problemas

| Síntoma | Acción |
|---|---|
| E0311 | Revisa el spec, la ref/rango y el subpath; para semver comprueba que hay un tag estable que cumpla el rango y que no hay duplicados |
| E0312 en `--frozen` | Ejecuta `pengu install` sin `--frozen` o `--force` para reparar |
| E0313 | Unifica commits/aliases o rompe el ciclo de paquetes |
| E0314 | Comprueba `git`, la red, las credenciales SSH y los límites de resolución |
| E0315 | El repo no tiene un `pengu.toml` válido en el subpath |
| E0317 | Ejecuta `pengu install` para materializar el checkout |
| E0319 | Corrige el `subpath`; no existe en ese commit |
| `dinámicas:` en `build` | Configura `LD_LIBRARY_PATH`/`PATH` o usa `pengu run` |

Los detalles de cada código están en [errors.md](errors.md).
