# Documentación de API de un proyecto

`pengu doc` genera una referencia Markdown de la API pública de un proyecto o
directorio PenguScript. La fuente es el AST del parser real, no expresiones
regulares, de modo que las firmas y estructuras no se desincronizan del código.

## Uso

```sh
pengu doc                                  # escribe en stdout
pengu doc src                              # documenta un directorio concreto
pengu doc --out docs/API.md                # escribe un archivo
pengu doc --out docs/API.md --force        # sobrescribe uno existente
```

Sin argumento de directorio, el comando usa la raíz del proyecto más cercana:
el primer ancestro con `pengu.toml`. Si no hay manifiesto, usa el directorio
actual. Un directorio explícito se documenta tal cual, aunque esté dentro de un
proyecto mayor.

La salida va a **stdout** por defecto. Esto permite revisarla, compararla o
enviarla a otra herramienta sin escribir nada en el disco. `--out <archivo>`
escribe la referencia; si el archivo ya existe, el comando falla y no lo toca
salvo que se indique `--force`. No se crean directorios de salida de forma
implícita. `--force` sin `--out` es un error de uso: no tiene efecto sobre la
salida por stdout.

## Qué genera

El documento empieza con la marca de generación. Si el directorio documentado
tiene un `pengu.toml` válido, incluye los metadatos de `[package]`: nombre,
versión, tipo, kind, entrada, descripción y licencia. Si no lo tiene, genera
una referencia sin metadatos y lo dice explícitamente.

Cada archivo `.pengu` produce una sección con su ruta relativa al directorio
documentado. Dentro de cada sección aparecen, en este orden:

- constantes, `define` y `static mut`;
- funciones, incluidos los operadores libres, con marcas `unsafe` y `async`;
- runes, con campos, herencia, constructor y destructor propios;
- omens, con tipo subyacente, variantes, payloads y el modificador `flags`;
- echoes y seals con su tipo destino;
- bloques `enchanting`, con las firmas de sus métodos;
- intrínsecos de `declare`.

La sección de un módulo puede incluir además su realm declarado y un resumen.

```text
## `src/geometria.pengu`

Utilidades de geometría.

Realm: `geometria`.

### Funciones

- area(radio: double) -> double

### Runes

- `rune Punto` — campos: `x: double`, `y: double`; constructor `Punto(x: double, y: double)`
```

## Descripciones y comentarios

PenguScript solo tiene comentarios de línea `--`; el parser los descarta y el
AST **no** conserva documentación por símbolo. No existe `///`, `/** */` ni una
sintaxis especial de comentario de documentación, y este comando no la inventa.

La única descripción que se emite es el **bloque de comentarios al inicio de un
archivo**, que se usa como resumen del módulo. Es la misma convención que
`scripts/gen_stdlib_docs.ts` aplica a `std/`:

```pengu
-- Utilidades de geometría.
--
-- Funciones para calcular áreas y distancias.

realm geometria

area = (radio: double) -> double
  3.141592653589793 * radio * radio
```

Las líneas se unen en un solo párrafo. No hay descripciones por función, rune,
omen, echo, seal o método: para documentar un símbolo individual, usa el
resumen del módulo o documenta la API en un archivo escrito a mano.

## Determinismo

La salida no contiene timestamps, rutas absolutas ni orden de descubrimiento
del sistema de archivos:

- los módulos se ordenan por su ruta relativa con comparación de unidades
  UTF-16, independiente del locale;
- los símbolos conservan el orden del archivo dentro de cada sección;
- las rutas se muestran con `/`, relativas al directorio documentado;
- los diagnósticos también usan rutas relativas.

Por tanto, el mismo árbol de fuentes produce exactamente el mismo documento.
El archivo generado lleva `<!-- Generado por pengu doc. No editar a mano. -->`;
si se versiona, conviene regenerarlo cuando cambie la API en lugar de editarlo.

## Descubrimiento

El comando recorre el directorio de forma recursiva y documenta todos los
archivos que terminan en `.pengu`. Quedan fuera:

- los archivos `*.test.pengu`, que son programas de prueba completos;
- los directorios `.git`, `.pengu-cache`, `node_modules` y `dist`;
- los enlaces simbólicos, para evitar ciclos y mantener el recorrido estable.

No se sigue el grafo de `invoke`: se documenta lo que hay en el directorio,
aunque un módulo no sea alcanzable desde la entrada. Esto hace que la salida no
dependa de dependencias instaladas ni de la resolución de paquetes.

## Límites

- Solo se analiza con el parser, no con el checker. Un programa con errores de
  tipos sigue generando documentación si su sintaxis es válida.
- No se documentan `host`, `extern`, `opaque`, `callback`, `meld`, `link` ni
  las declaraciones `invoke`. Esta primera versión cubre los símbolos de nivel
  superior listados arriba.
- No se fusionan módulos del mismo realm: cada archivo conserva su sección.
- No se comparan versiones ni se detectan cambios incompatibles de API.
- No se genera HTML, JSON ni una tabla de contenidos.
- `pengu doc` documenta proyectos y librerías propias; la referencia de la
  biblioteca estándar sigue generándose con `bun run scripts/gen_stdlib_docs.ts`
  en `docs/stdlib_api.md`.

## Errores

El comando sale con `0` si genera el documento y con `1` si el uso, la lectura,
el manifiesto o el parseo fallan. Los diagnósticos del parser y del manifiesto
usan los códigos estables de `docs/errors.md`; los errores de uso se muestran en
español con una pista cuando corresponde:

```text
error: no se encontraron archivos .pengu en «src»
error: «docs/API.md» ya existe; usa --force para sobrescribirlo
error: `--force` solo tiene sentido con `--out`
error: `doc` acepta como máximo un directorio
```

Un proyecto sin archivos `.pengu` es un error, no una salida vacía: no hay API
que documentar.
