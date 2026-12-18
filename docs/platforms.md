# Plataformas: Android, APK, Emscripten y targets nativos

PenguScript mantiene `--target` para elegir el backend (`cpp` o `js`) y añade
`--platform` para elegir la plataforma del backend C++. El valor por defecto
es `host`, así que un build normal no cambia.

```sh
pengu build app.pengu
pengu build app.pengu --platform android
pengu build app.pengu --platform emscripten
```

Además de `host`, se admiten:

- **Targets nativos**: `--platform host --target-os <os> --target-arch <arch>`
  (por ejemplo Windows x64 con MinGW-w64). El SO/arquitectura por defecto es el
  host; un target distinto es un build cruzado e ignora `[native]` raíz.
- **Android**: un ELF ejecutado con `adb`, o un APK NativeActivity si
  `[android] package = "apk"`.
- **Emscripten**: un `.cjs` + `.wasm` ejecutado con Node, o un shell `.html` +
  `.js` + `.wasm` para abrirlo en un navegador.

Los bindings nativos pueden declarar capas `[native.android]`,
`[native.emscripten]`, `[native.windows]`, `[native.macos]`, `[native.linux]`
o capas BSD con `defines`, `cflags`, `objc_sources`, `frameworks` y
`link_args`. No se genera un AAR ni un puente JNI/Gradle; para eso sigue
disponible `pengu emit-cpp`.

## Requisitos

| Plataforma | Mínimo | Detección |
| --- | --- | --- |
| Android | NDK r29+ | `--ndk`, `ANDROID_NDK_HOME`, `ANDROID_NDK_ROOT`, `ANDROID_HOME/ndk/*`, `ANDROID_SDK_ROOT/ndk/*` |
| Android adb | platform-tools | `--adb`, `ANDROID_HOME/platform-tools/adb`, `ANDROID_SDK_ROOT/platform-tools/adb`, PATH |
| Android APK | SDK build-tools + platform + JDK + `zip` | `ANDROID_HOME`/`ANDROID_SDK_ROOT`; `aapt2`, `zipalign`, `apksigner`, `keytool` |
| Emscripten | 4.0+ | `--emsdk`, `EMSDK`, `EMSCRIPTEN_ROOT`, `~/emsdk`, `em++` en PATH |
| Node | cualquiera reciente | `--node`, `PENGU_NODE`, PATH |

El NDK r29 es el mínimo práctico porque el runtime usa `std::from_chars` para
`double`, implementado en libc++ 20. El NDK r30 es el que se prueba en este
repositorio.

No se descarga ninguna herramienta. Si falta, el compilador devuelve `E0802`
con una nota accionable.

## Android

```sh
pengu build app.pengu --platform android --android-abi arm64-v8a --android-api 24 --out build/app-arm64
pengu build app.pengu --platform android --android-abi all --out build/android
pengu run app.pengu --platform android --device R5CY341C1XL
```

`--android-abi` acepta una ABI, una lista separada por comas o `all`. En
`build`, varias ABIs se compilan en un directorio `--out` con nombres
`<stem>-<abi>`; si no indicas `--out`, se muestran las rutas de la caché.
`run` exige una sola ABI porque un dispositivo concreto solo ejecuta una.

ABIs:

| `--android-abi` | Triple | Uso |
| --- | --- | --- |
| `arm64-v8a` | `aarch64-linux-android` | Dispositivos modernos; valor por defecto |
| `armeabi-v7a` | `armv7a-linux-androideabi` | Dispositivos de 32 bits |
| `x86_64` | `x86_64-linux-android` | Emulador de 64 bits |
| `x86` | `i686-linux-android` | Emulador de 32 bits |

`--android-api` selecciona la API mínima; por defecto 24 y nunca inferior a
21. Se valida contra `meta/platforms.json` del NDK.

El ejecutable se enlaza con `-static-libstdc++` para no depender de
`libc++_shared.so` al copiarlo a `/data/local/tmp`. El artefacto es un ELF
normal; puedes inspeccionarlo con `readelf` o `file`.

Para un APK, añade al `pengu.toml` del proyecto:

```toml
[android]
package = "apk"
application_id = "org.example.juego"
label = "Mi juego"
assets = "assets"          # opcional
orientation = "landscape"  # landscape | portrait | sensor | unspecified
```

`pengu build` enlaza `libmain.so` con `android_native_app_glue`, lo coloca en
`lib/<abi>/`, compila `assets/`, genera el `AndroidManifest.xml` NativeActivity
y firma con un keystore de depuración (`aapt2`, `zip`, `zipalign`,
`apksigner`). `--out` copia el `.apk`; con varias ABIs se generan
`<stem>-<abi>.apk`.

`pengu run --platform android` compila, elige un dispositivo y ejecuta:

- Con `[android] package = "apk"`: `adb install -r` y lanza
  `android.app.NativeActivity`.
- Si no: `adb push` a `/data/local/tmp/pengu-<hash>/program`, `chmod 755` y
  `adb shell` con los argumentos posteriores a `--`.

La selección del dispositivo sigue este orden: `--device`, `ANDROID_SERIAL`,
el único dispositivo conectado. Si hay cero o varios, falla con un mensaje
claro; no se arranca ningún emulador automáticamente.

## Emscripten

```sh
pengu build app.pengu --platform emscripten --out build/app.cjs
node build/app.cjs

pengu build app.pengu --platform emscripten --out build/app.html

pengu run app.pengu --platform emscripten
pengu run app.pengu --platform emscripten --threads
```

Artefactos:

- `.cjs` o `.js`: el glue y `app.wasm`; se ejecuta con Node.
- `.html`: `app.html`, `app.js` y `app.wasm`; el HTML carga el glue y sirve
  para abrirlo en un navegador.

El `.cjs` es CommonJS y funciona con Node incluso dentro de un paquete con
`"type": "module"`. Un `.js` también se acepta si el proyecto no es ESM; si lo
es, `pengu build` lo rechaza y pide `.cjs`. `.mjs` y `.wasm` standalone no
están soportados: el primero necesita un launcher y el segundo pierde el glue
del filesystem, la aleatoriedad y los procesos.

Un artefacto `.html` no se ejecuta con `pengu run`: el comando no acepta
`--out` y compila el `.cjs` por defecto para Node. Para el HTML, usa
`pengu build` y ábrelo en un navegador. La CI compila el HTML, pero no lo abre.

El compilador añade:

- `-fexceptions`, porque el `main` generado captura `std::exception`.
- `-sALLOW_MEMORY_GROWTH=1`.
- `-sFORCE_FILESYSTEM=1`.
- `-sEXIT_RUNTIME=1`.
- `-pthread` solo con `--threads`.

El glue de JavaScript es obligatorio para que funcionen el filesystem, la
aleatoriedad y los procesos. Un `.wasm` generado con `-o app.wasm` no tiene
ese glue y no se considera soportado.

`pengu run --platform emscripten` busca `node` (`--node`, `PENGU_NODE` o PATH)
y ejecuta el `.cjs` con los argumentos posteriores a `--`.

## Semántica de la stdlib

| Superficie | Android | Emscripten + Node |
| --- | --- | --- |
| `os::platform()` | `android` | `emscripten` |
| `os::arch()` | `aarch64`, `armv7`, `x86_64`, `x86` | `wasm32` |
| `os::cpu_count()` | CPUs reales, mínimo 1 | 1 sin `--threads`; con pthreads, el valor del runtime |
| `os::temp_dir()` | `TMPDIR` si existe y es un directorio; si no, `none` | `/tmp` de MEMFS |
| Filesystem | Sandbox de Android; las rutas del host no aplican | MEMFS efímero salvo montaje explícito |
| `std/process` | Bionic tiene `system`/`popen`; `run_argv` usa `fork`/`execvp` según permisos de ejecución de la app | Disponible con el glue de Node (`run_argv` funciona en Node); no en navegador |
| `std/crypto` | `/dev/urandom` de Android | `/dev/urandom` emulado con el glue JS |
| Hilos | pthreads de Bionic | `--threads`; en navegador exige COOP/COEP |
| `os::pid()` | PID del proceso en el dispositivo | PID del proceso Node |

En Android, una app real no puede escribir en `/tmp`; `os::temp_dir()` devuelve
`none` si `TMPDIR` no es utilizable. El programa debe elegir un directorio de su
sandbox.

## `[native]` y bindings

En un build cruzado, la tabla `[native]` raíz es **solo del host** y se ignora.
Solo aplican las capas de la plataforma:

```toml
[native.android]
c_sources = ["native/android.c"]
defines = ["PLATFORM_ANDROID"]

[native.emscripten]
static_libs = ["native/libfoo.a"]
cflags = ["-sUSE_GLFW=3"]
link_args = ["-sASYNCIFY"]
```

`c_sources` se compila con el `clang` del NDK o con `emcc`, nunca con el `cc`
del host. Los objetos de caché incluyen plataforma, ABI y API, así que un mismo
proyecto puede compilar para varios destinos sin colisiones. No se añade
`-Wl,-rpath` en cross.

Android acepta `.a` y `.so`; una `.so` compartida debe empaquetarse con la app o
copiarse al dispositivo con su dependencia resuelta. Emscripten solo acepta
bibliotecas estáticas `.a`; `shared_libs` en `[native.emscripten]` es `E0810`.

Que el proyecto pueda compilar su propio `[native.android]` o
`[native.emscripten]` no significa que un binding existente esté probado en esa
plataforma. Los bindings que quieran soportarlas deben publicar capas y
artefactos por plataforma, documentar sus límites y verificar runtime/CI.

Para una integración que no encaje en `[native]` (JNI, Gradle, un `.so` con API
propia), la vía sigue siendo:

```sh
pengu emit-cpp app.pengu --out build/generated
```

Ese comando escribe `module.cpp` y `pengu_rt.hpp` sin validar `[native]` ni
invocar al compilador. A partir de ahí, el proyecto decide el CMake, el NDK,
Gradle o el glue de emsdk.

## Diagnósticos

| Código | Cuándo |
| --- | --- |
| `E0802` | No se encuentra NDK, emsdk, `adb` o Node. |
| `E0806` | `--platform`, ABI, API o extensión de `--out` inválida. |
| `E0810` | `c_sources` nativas fallan o Emscripten recibe `shared_libs`. |
| `E0813` | Combinación no soportada: `--target js` con plataforma o ejecución Android sin dispositivo. |
| `E0803` / `E0811` | El compilador o el enlazador rechazan el código generado. |

## Pruebas

- Unitarias: parseo de flags y resolución con árboles de SDK falsos.
- E2E Emscripten: compila y ejecuta con Node y comprueba los tres artefactos
  del modo HTML; se salta con motivo visible si falta `em++` o Node.
- E2E Android: compila `arm64-v8a`, `armeabi-v7a` y `x86_64`; la ejecución en
  dispositivo solo ocurre con `PENGU_ANDROID_RUN=1`. El build multi-ABI se
  prueba con una lista de dos ABIs y un directorio de salida.
- E2E APK: si hay SDK/NDK, comprueba que `[android] package = "apk"` genera un
  APK firmado con NativeActivity.
- `pengu doctor` muestra el NDK, emsdk, `adb`, dispositivos y versiones.

## Límites explícitos

- Sin AAR, JNI automático ni Gradle; el APK usa NativeActivity sin Java.
- El APK se prueba con herramientas locales y empaquetado; la ejecución en
  dispositivo/emulador sigue siendo manual.
- Sin `.mjs` ni `.wasm` standalone; el HTML se genera pero no se prueba en un
  navegador real.
- Sin emulador automático ni descarga de SDKs.
- En multi-ABI se generan APKs por ABI; no hay APK “fat” universal todavía.
- El filesystem de Emscripten no persiste por defecto.
- Los procesos y el filesystem de Android dependen del sandbox de la app.
