# Paquetes y dependencias

PenguScript no exige un registro central: la fuente de verdad puede ser un
repositorio Git o un **registro estático local** con un `index.json`, y el
archivo `pengu.lock` fija el resultado. `pengu install` materializa los
checkouts en una caché compartida; el proyecto no copia las dependencias a su
árbol. No hay servidor, autenticación, firmas ni scripts de instalación.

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

## Paquetes locales

Los directorios inmediatos de `packages/` con un `pengu.toml` válido son
paquetes de primera clase del proyecto. No se copian ni se embeben: se importan
bajo el espacio `std/`:

```pengu
invoke "std/bruma"       -- packages/bruma, entry de su manifiesto
invoke "std/tinta/cpp"   -- capa C++ de un paquete híbrido
```

Un paquete local debe declarar `type = "lib"`. Si su manifiesto es inválido, el
import concreto falla con E0315; no rompe los demás imports. Los paquetes
locales conservan su identidad para `[native]`: un híbrido solo aporta su capa
nativa cuando se importa `std/<pkg>/cpp`.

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
son **excluyentes**: con `ref` se pide un commit, rama o tag exacto; con
`version` se pide un rango semver. `git` es obligatorio salvo que se use
`version` con un registro configurado: en ese caso el nombre del alias es el
nombre del paquete en el índice. Sin `git` ni `version` la dependencia es
inválida, y `ref` sin `git` también. Las dependencias de desarrollo se resuelven
igual, pero se separan en `[root.dev-requires]` del lock.

### Registro

El registro se configura una vez por proyecto, en la raíz del manifiesto:

```toml
[package]
name = "mi-app"
version = "0.1.0"
type = "bin"
kind = "pengu"
entry = "src/main.pengu"

[registry]
url = "file:///srv/pengu-registry"
```

`url` acepta una URL `file://` o una ruta local (absoluta o relativa al
`pengu.toml`). Los registros remotos (`https://`, `ssh://`), su escritura y su
autenticación no están implementados: se rechazan con E0321. Una dependencia
por versión sin `[registry]` falla con E0320.

Con el registro configurado, una dependencia no declara `git`:

```toml
[package]
name = "mi-app"
version = "0.1.0"
type = "bin"
kind = "pengu"
entry = "src/main.pengu"

[registry]
url = "file:///srv/pengu-registry"

[dependencies.mi-lib]
version = "^1.2.0"
```

El alias debe coincidir con el `name` de la entrada del índice. El `subpath`
efectivo lo fija el registro; si el manifiesto declara otro distinto, E0322.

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

### Registro estático

Un registro es un directorio con un único archivo `index.json`. No contiene
scripts, campos ejecutables ni binarios: solo metadatos y checksums. Su forma es
estable y determinista (claves en el orden mostrado, entradas ordenadas por
nombre y versión, sin rutas de caché ni timestamps):

```json
{
  "schema": 1,
  "packages": [
    {
      "name": "mi-lib",
      "version": "1.2.0",
      "source": "https://github.com/usuario/mi-lib",
      "commit": "0123456789abcdef0123456789abcdef01234567",
      "tag": "v1.2.0",
      "subpath": ".",
      "checksum": "sha256:0000000000000000000000000000000000000000000000000000000000000000",
      "yanked": false
    }
  ]
}
```

| Campo | Regla |
|---|---|
| `name` | minúsculas, números, `-` y `_`; igual al alias de la dependencia |
| `version` | semver estable `X.Y.Z`; una versión no se puede repetir para el mismo nombre |
| `source` | fuente Git canónica (`https://`, `ssh://` o `file://`) sin ref |
| `commit` | SHA-1 completo de 40 hex; el commit que se descarga y verifica |
| `tag` | opcional; tag que apuntaba al commit al publicar |
| `subpath` | directorio del paquete dentro del repositorio (`"."` por defecto) |
| `checksum` | `sha256:` del árbol del subpath, independiente de la ruta absoluta |
| `yanked` | booleano; las versiones yanked se ignoran al resolver rangos |

Reglas de resolución:

- se leen todas las entradas del nombre pedido y se descartan las yanked;
- se aplica el mismo selector semver que a los tags Git (`*`, exacto, `^`, `~` y
  un comparador);
- se elige la versión estable mayor que cumple el rango;
- se descarga el commit, se extrae el subpath y se recalcula el checksum; si no
  coincide con el índice, E0323 y no se escribe el lock;
- el lock guarda `source`, `commit`, `checksum`, `registry` y `version`.

Si no existe ninguna versión que cumpla, o todas las candidatas están yanked,
el error es E0322 con la lista de versiones publicadas.

#### Publicar

```sh
pengu publish --registry /srv/pengu-registry
```

`publish` publica la versión de `[package] version` del proyecto actual y exige:

- que el proyecto esté dentro de un repositorio Git y que el árbol esté limpio
  (`git status --porcelain` vacío, incluidos archivos sin seguimiento);
- un remoto `origin` resoluble como fuente Git;
- que `version` sea estable.

La fuente se deriva de `origin`, el commit de `HEAD`, el subpath de la posición
del `pengu.toml` dentro del repositorio y el tag de un tag `vX.Y.Z`/`X.Y.Z` que
apunte a `HEAD` (si existe). El checksum se calcula materializando el árbol de
`HEAD`, no el directorio de trabajo, así que archivos ignorados no lo alteran.
El índice se reescribe de forma atómica. **No se crean tags, no se hace push y
no se ejecuta ningún script.**

Republicar la misma versión con el mismo checksum es idempotente y no cambia el
índice. Con otro checksum es E0324: una versión publicada no se reemplaza; sube
la versión en `pengu.toml`.

#### Yank

```sh
pengu yank mi-lib@1.2.0 --registry /srv/pengu-registry
```

Marca la entrada como `yanked = true` y reescribe el índice de forma atómica.
Es idempotente. No hay `unyank` en este corte: para rehabilitar una versión hay
que editar el índice a mano o publicar una versión nueva.

#### Límites de este corte

- Solo registro local (`file://` o ruta); no hay servidor ni HTTPS de escritura.
- No hay autenticación, firmas ni verificación de autoría.
- `publish` no crea tags ni hace push; el remoto debe ser accesible después para
  que otros proyectos puedan instalar.
- No hay borrado de versiones ni `unyank`; `yank` es la única retirada.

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
defines = ["DEMO_LINUX=1"]
cflags = ["-O0"]
frameworks = ["Cocoa"]          # macOS → -framework Cocoa
objc_sources = ["native/cocoa.m"] # se compila como Objective-C
link_args = ["-Wl,--as-needed"]
links = ["m"]

[native.linux]
lib_dirs = ["native/lib/linux"]

[native.linux.x86_64]
static_libs = ["native/lib/linux-x86_64/libdemo.a"]
```

Las rutas son relativas al `pengu.toml` que las declara. La mezcla es
`[native]` → `[native.<os>]` → `[native.<os>.<arch>]`; los arrays se concatenan
y se deduplican. Los sistemas son `linux`, `windows`, `macos`, `android`,
`emscripten`, `freebsd`, `openbsd`, `netbsd` y `dragonfly`; las arquitecturas
base son `x86_64`, `aarch64`, `armv7`, `x86` y `wasm32` (se aceptan `x64`,
`amd64`, `arm64`, `arm64-v8a`, `armeabi-v7a`, `i686` y `wasm` como alias).

Además de las rutas, cada capa admite `defines`, `cflags`, `c_sources`,
`objc_sources`, `frameworks` y `link_args`. `objc_sources` acepta `.c`, `.m` y
`.mm`; el compilador añade `-x objective-c`/`-x objective-c++` y `frameworks`
se traduce a pares `-framework <nombre>` (útil en macOS). En `--platform host`,
`--target-os`/`--target-arch` eligen un target distinto del host: el compilador
busca el toolchain cruzado (por ejemplo `x86_64-w64-mingw32-g++` para Windows)
o usa `--cxx`/`--cc`.

`[native]` también acepta `linkage`, la política de enlace del ejecutable final:

```toml
[package]
name = "mi-app"
version = "0.1.0"
type = "bin"
kind = "cpp"
entry = "src/main.pengu"

[native]
linkage = "system"        # system (defecto), static-runtime o static
```

- `system`: enlace dinámico del sistema; binario pequeño y comportamiento
  histórico.
- `static-runtime`: añade `-static-libstdc++` y `-static-libgcc`, conservando
  libc y las demás librerías del sistema.
- `static`: añade `-static` para un enlace totalmente estático. No admite
  `shared_libs`; con glibc hay que revisar los límites de NSS/`dlopen` y los
  bindings que cargan bibliotecas compartidas.

`linkage` sigue la misma herencia de capas (gana la última capa que lo
declare). Solo se admite en el proyecto raíz y, si no es `system`, solo en
host Linux; en builds cruzados `[native]` base se ignora como siempre. Las
bibliotecas `--lib`/`--cdylib` conservan `system`: el enlace lo decide el
ejecutable que las consume. `pengu build` en host Linux muestra además
`  dependencias:` con las bibliotecas dinámicas restantes detectadas con `ldd`
(informativo y best-effort; no altera el enlace).

Para que `static-runtime` o `static` funcionen, el toolchain debe tener las
bibliotecas estáticas instaladas (por ejemplo `libstdc++-static` en Fedora).
Si faltan, el enlazador falla con `E0811` y su stderr. La salida de
`dependencias:` permite comprobar que la política elegida realmente eliminó lo
que se quería quitar y qué librerías siguen siendo del sistema.

Cuando el target es `js`, `[native]` se ignora por completo y no se exige
compilador de C.

Un paquete puede declarar `[native]` **sin** `[binding]` cuando solo usa
interfaces del sistema operativo (por ejemplo, sockets POSIX) y no enlaza un
upstream externo. Ese caso no es un binding auditado: no hay versión ni
checksum de terceros que fijar. `packages/tinta` en F11.B.1.2a es el ejemplo;
desde F11.B.1.2b enlaza OpenSSL 3 para TLS cliente y por eso declara
`[binding.upstreams.openssl]` con versión, licencia y checksum declarativo
reales.

### Metadatos de binding

Un binding nativo declara la tabla `[binding]` (solo `cpp`, `js` o `hybrid`) y
fija su upstream y los `.d.pengu` generados:

```toml
[package]
name = "bridge"
version = "0.1.0"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[binding]
upstream = "bridge"
version = "1.2.3"
source = "https://example.com/bridge-1.2.3.tar.gz"
checksum = "sha256:0000000000000000000000000000000000000000000000000000000000000000"
vendored = "vendor/bridge"   # opcional

[binding.generated]
"bindings/bridge/bridge.d.pengu" = "sha256:0000000000000000000000000000000000000000000000000000000000000000"
```

- `upstream`, `version`, `source` y `checksum` son obligatorios.
- `vendored` es un directorio relativo; si existe, `checksum` se verifica como
  checksum del árbol con el mismo algoritmo que `pengu.lock`.
- Sin `vendored`, `checksum` es declarativo: `pengu audit` no descarga el
  upstream y solo valida su formato.
- `[binding.generated]` exige al menos un `.d.pengu` relativo y verifica su
  existencia, tipo regular y SHA-256.

Un paquete `kind = "cpp"` sin `[binding]` puede seguir siendo una librería
nativa propia; el audit no puede adivinar la intención. Un binding que no
declare la tabla no cumple el contrato de [`docs/bindings.md`](bindings.md).

#### Varios upstreams

Un binding que envuelve varias bibliotecas declara sus upstreams en subtablas
con nombre. La forma simple y la agregada son **excluyentes**:

```toml
[package]
name = "tinta"
version = "0.2.0"
type = "lib"
kind = "hybrid"
license = "Apache-2.0 AND MIT"
entry = "src/core.pengu"

[targets.cpp]
entry = "src/cpp.pengu"

[targets.js]
entry = "src/js.pengu"

[binding]

[binding.upstreams.openssl]
upstream = "openssl"
version = "3.6.5"
source = "https://github.com/openssl/openssl/releases/tag/openssl-3.6.5"
checksum = "sha256:0000000000000000000000000000000000000000000000000000000000000000"
license = "Apache-2.0"
vendored = "vendor/openssl"

[binding.upstreams.libuv]
upstream = "libuv"
version = "1.53.0"
source = "https://github.com/libuv/libuv/releases/tag/v1.53.0"
checksum = "sha256:0000000000000000000000000000000000000000000000000000000000000000"
license = "MIT"

[binding.generated]
"bindings/tinta/tinta.d.pengu" = "sha256:0000000000000000000000000000000000000000000000000000000000000000"
```

- Cada `[binding.upstreams.<id>]` exige `upstream`, `version`, `source`,
  `checksum` y `license`; `vendored` es opcional y relativo al paquete.
- `license` debe ser `MIT`, `BSD-2-Clause`, `BSD-3-Clause`, `Apache-2.0`, `ISC`
  o `Zlib`. Zstandard se declara como `BSD-3-Clause`, no como `GPL-2.0`.
- El `<id>` es estable, en minúsculas (`[a-z0-9_-]`), no vacío y distinto por
  upstream. Un id repetido lo rechaza el parser TOML con E0309.
- No existe un `checksum` agregado: cada upstream tiene el suyo. Mezclar
  `[binding]` simple con `[binding.upstreams.*]`, dejar una entrada sin
  `license` o declarar un binding agregado sin upstreams es E0310.
- `[binding.generated]` sigue siendo global al paquete y se verifica una vez.
- `pengu audit` recorre cada upstream: verifica el árbol `vendored` con su
  checksum y, si no hay `vendored`, reporta el checksum como declarativo sin
  descargar la fuente. `E0326` nombra el `<id>` y el upstream afectado.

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
antes de generar código. En el workspace, `invoke "std/mi-hybrid"` usa el
núcleo; `std/mi-hybrid/cpp` y `std/mi-hybrid/js` piden una capa concreta y solo
se aceptan con su target. Para una dependencia externa instalada se usa su
alias sin `std/` (`invoke "mi-hybrid"`, `invoke "mi-hybrid/cpp"`).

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
registry = "file:///srv/pengu-registry"
```

El `manifest` es el SHA-256 del `pengu.toml` que produjo el lock. Cada paquete
guarda su id canónico `source#commit:subpath`, el checksum del subárbol
(excluyendo `.git`, `.pengu-cache`, `node_modules` y `pengu.lock`) y sus propios
`requires`. El checksum usa rutas relativas, así que no depende de la ruta
absoluta de la caché ni de la máquina. `version` solo aparece cuando la
dependencia se declaró por rango semver; `registry` solo aparece cuando se
resolvió desde un registro estático. Los locks anteriores sin esos campos siguen
siendo válidos y se leen con versión y registro vacíos. Un lock creado por una
versión anterior con checksums dependientes de la ruta absoluta se repara con
`pengu install --force`. `--frozen` falla con E0312 si falta el lock, si el
manifiesto cambió o si un checkout no coincide con el checksum.

## Comandos

| Comando | Qué hace |
|---|---|
| `pengu add <spec>` | Resuelve antes de escribir y añade o reemplaza `[dependencies.<alias>]`; `--version <rango>` declara semver |
| `pengu remove <alias>` | Elimina la dependencia y recalcula el lock restante |
| `pengu update [alias]` | Re-resuelve todas las refs y rangos o solo uno; conserva los commits de los demás |
| `pengu publish --registry <ruta>` | Publica la versión actual en un registro estático local |
| `pengu yank <nombre>@<versión> --registry <ruta>` | Marca una versión como no instalable |
| `pengu install` | Resuelve, extrae checkouts y escribe `pengu.lock` |
| `pengu install --frozen` | Verifica sin red y falla ante cualquier deriva |
| `pengu install --force` | Reextrae los checkouts afectados y recalcula checksums |
| `pengu audit` | Verifica `pengu.lock` contra `pengu.toml`, los checksums cacheados y, si existe, `[binding]` o cada `[binding.upstreams.<id>]` (árbol vendorizado, checksum declarativo y `.d.pengu` generados), sin red ni escrituras |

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

`std/` es el espacio de nombres de la biblioteca estándar: primero se busca la
stdlib real y, si no existe, un paquete del workspace en `packages/`. Las
dependencias externas instaladas se importan por su alias, sin `std/`.

- `invoke "std/pkg"` usa el `entry` del paquete del workspace. En un híbrido
  usa el núcleo.
- `invoke "std/pkg/src/archivo"` entra en una ruta interna del paquete.
- `invoke "std/pkg/cpp"` e `invoke "std/pkg/js"` eligen capa y target.
- Los paquetes locales son los directorios inmediatos de `packages/` con un
  `pengu.toml` válido y `type = "lib"`. Se pueden importar por el nombre del
  directorio o, si es único, por `[package] name`.
- Las dependencias externas instaladas usan su alias sin `std/`:
  `invoke "alias"` usa su `entry`, `invoke "alias/src/archivo"` entra en una
  ruta interna y `invoke "alias/cpp"` o `invoke "alias/js"` eligen capa. El
  nombre del manifiesto no se usa como alias implícito.
- `std/<alias>` no resuelve dependencias externas: falla con E0301 y sugiere el
  alias sin prefijo. `std/js/...` está reservado para la superficie JavaScript.
- La stdlib real siempre gana dentro de `std/`. Un paquete del workspace
  llamado `io` queda sombreado por `std/io`.
- Un nombre de paquete local duplicado, o un manifiesto local inválido, no se
  elige al azar: el import falla con E0315 (manifiesto) o E0313 (ambigüedad).
- Un paquete `cpp` en target `js`, o uno `js` en `cpp`, es E0812 antes del
  codegen.
- Un ciclo, el mismo source con commits distintos o dos fuentes para el mismo
  alias en un paquete son E0313.
- `invoke "pkg"` sin `std/` busca en el paquete actual y en sus dependencias
  declaradas; no busca paquetes del workspace.

## Seguridad

- No hay scripts de instalación ni de build en los paquetes.
- No se ejecuta código del paquete al resolver o instalar.
- El índice del registro no admite campos ejecutables ni scripts; publicar solo
  lee Git y escribe JSON.
- Un paquete `cpp`/híbrido puede compilar C/C++ al construir el proyecto; es
  el mismo riesgo que cualquier build nativo y se documenta aquí.
- Solo se aceptan `https://`, `ssh://` y `file://`; no hay autenticación
  interactiva (`GIT_TERMINAL_PROMPT=0`).
- El registro local no está firmado: el checksum detecta manipulación del
  contenido, no autentica al publicador.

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
| E0320 | Configura `[registry].url` con una ruta local o `file://`, o publica el índice |
| E0321 | Corrige el JSON del índice o usa un registro local; no hay servidores remotos |
| E0322 | Revisa el nombre/alias, el rango semver y si todas las versiones están yanked |
| E0323 | El commit o el índice no coinciden con el checksum; repubblica o corrige el índice |
| E0324 | Limpia el repositorio, configura `origin` o sube la versión antes de publicar |
| E0325 | El nombre/versión que intentas marcar como yanked no existe en el índice |
| E0326 | Revisa `[binding]` o el `[binding.upstreams.<id>]` indicado: árbol vendorizado manipulado/ausente, `.d.pengu` ausente o checksum distinto; regenera o corrige la metadata |
| `dinámicas:` en `build` | Configura `LD_LIBRARY_PATH`/`PATH` o usa `pengu run` |

Los detalles de cada código están en [errors.md](errors.md).
