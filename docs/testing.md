# Pruebas de proyectos

`pengu test` descubre y ejecuta los archivos de prueba de un proyecto
PenguScript. No hay un framework de casos dentro de un archivo: **cada archivo
de prueba es un programa completo** con su `main`, y el comando lo compila y lo
ejecuta como cualquier otro programa.

## Convención

Un archivo de prueba es cualquier archivo cuyo nombre termina en
`.test.pengu`:

```text
mi-app/
  src/
    main.pengu
  tests/
    suma.test.pengu
    errores/limites.test.pengu
```

`pengu test` recorre el directorio actual de forma recursiva. También acepta un
directorio como argumento:

```sh
pengu test
pengu test tests/
```

El recorrido excluye `.git`, `.pengu-cache`, `node_modules` y `dist`, y no
sigue enlaces simbólicos. Los archivos se ejecutan en orden lexicográfico por
su ruta, de uno en uno y sin paralelismo. El backend es C++ (`cpp`).

## Escribir una prueba

Usa `std/test` para las aserciones. Sus funciones panic cuando la comprobación
falla, así que el programa termina con código distinto de cero y el test se
marca como fallido:

<!-- compile -->
```pengu
invoke "std/test"

main = -> void
  test::is_true(1 + 1 == 2)
  test::equal<int>(2 + 2, 4)
  test::not_equal<int>(1, 2)
```

Las aserciones disponibles son `is_true`, `is_false`, `equal`, `not_equal`,
`is_some` e `is_none`. También puedes usar `assert::fail` directamente o
cualquier otro mecanismo que termine con un código distinto de cero.

Un archivo pasa si:

1. el checker y el compilador de C++ lo aceptan; y
2. el binario termina con código 0.

Por tanto, un error de tipos, un fallo del enlazador, un panic de una aserción
o una salida distinta de cero cuentan como fallo. La salida del programa solo
se muestra cuando falla.

## Salida y código de salida

```text
✓ tests/suma.test.pengu
✗ tests/errores/limites.test.pengu
  uno no es dos
1 pass / 1 fail
```

- `0`: todos los archivos pasaron.
- `1`: al menos un archivo falló, o el argumento no es un directorio válido.
- Sin archivos de prueba el comando imprime `0 tests` y sale con `0`; un
  proyecto sin pruebas no es un error.

El comando no acepta `--filter`, `--watch` ni `--target` en esta versión: se
ejecuta todo el conjunto con el backend C++. Las pruebas comparten el sistema
de archivos y el directorio de trabajo; no hay aislamiento adicional entre
ellas.

## Plataformas cruzadas

Los tests de Android y Emscripten no fingen disponibilidad:

- `tests/driver/platform.test.ts`, `android_toolchain.test.ts` y
  `emscripten_toolchain.test.ts` usan árboles de SDK falsos y no necesitan
  toolchains reales.
- `tests/e2e/cross_platform.test.ts` compila con el NDK y ejecuta con Node;
  si falta el toolchain, el test se salta con un motivo visible.
- `tests/e2e/cross_runtime.test.ts` comprueba `platform`, `arch`, CPUs,
  directorios, aleatoriedad y PID reales.
- `tests/e2e/arca.test.ts` ejecuta un recurso del binario en un dispositivo
  Android solo con `PENGU_ANDROID_RUN=1` y `adb` disponible.
- La ejecución en un dispositivo Android solo ocurre con
  `PENGU_ANDROID_RUN=1`; nunca se ejecuta en el móvil de un usuario por
  sorpresa.

```sh
PENGU_ANDROID_RUN=1 bun test tests/e2e/cross_platform.test.ts tests/e2e/cross_runtime.test.ts tests/e2e/arca.test.ts
```

Los límites de cada plataforma están en [platforms.md](platforms.md).

## Sanitizers y fuzzing

El compilador acepta flags extra de C++ mediante `PENGU_CXXFLAGS` (se aplican
a la compilación, al enlace y a la PCH) y `PENGU_CFLAGS` para fuentes C de
paquetes nativos. CI ejecuta una pasada con
`-fsanitize=address,undefined -fno-sanitize-recover=all` sobre los tests de
flujo, aritmética, hilos y guardas.

`bun run test:fuzz` ejecuta un fuzzer determinista del parser/checker con 300
programas generados por semilla: ninguna entrada debe lanzar una excepción no
controlada ni superar el límite de diagnósticos. CI ejecuta también una pasada
nativa en macOS (flujo, aritmética y guardas); Windows sigue cubierto por
pruebas portables porque su runtime POSIX nativo no está verificado.

## Caché

Cada ejecución usa la caché normal del compilador (`.pengu-cache/` junto al
archivo de prueba). Esa carpeta está excluida del descubrimiento, así que las
sucesivas ejecuciones no tratan los artefactos como pruebas.

## Fase F: paridad y sanitizers de hilos

`tests/e2e/js_parity_systematic.test.ts` compila y compara C++20 contra
JavaScript en `async`/`await`, aritmética comprobada y `wrapping_*`,
propagación con `?` y closures/bucles. El job `thread-sanitizer` de CI compila
la suite de concurrencia con `PENGU_CXXFLAGS="-fsanitize=thread -g -O1"` para
detectar carreras de datos en `Mutex`/`RwLock`, `Channel<T>`, `ThreadPool` y
`condition_variable`; el job nativo de macOS ejecuta además las suites de
seguridad, tareas y referencias almacenadas.
