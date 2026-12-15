# Ejemplos de PenguScript

Cada directorio contiene un programa completo con su punto de entrada en
`main.pengu`. Los ejemplos son ejecutables, deterministas y forman parte de la
suite de extremo a extremo: `tests/e2e/examples.test.ts` compila todos los
directorios a C++20 y comprueba que terminan con estado 0 y producen salida.

## Ejecutar un ejemplo

```sh
bun run src/main.ts check examples/010_hello/main.pengu
bun run src/main.ts run examples/010_hello/main.pengu
bun run src/main.ts run --target js examples/010_hello/main.pengu
```

Para compilar sin ejecutar:

```sh
bun run src/main.ts build examples/010_hello/main.pengu
bun run src/main.ts build --target js --out dist examples/010_hello/main.pengu
```

## Orden y nombres

Los directorios usan un prefijo de **tres dígitos en pasos de 10**:

| Banda | Contenido |
| --- | --- |
| `010–090` | Fundamentos: valores, control, funciones, closures y variádicas. |
| `100–190` | Tipos y memoria: runes, omens, genéricos, módulos, ownership e `unsafe`. |
| `200–290` | Biblioteca estándar y aplicaciones completas. |
| `900+` | Integraciones de fase con paquetes oficiales. |

Reglas para añadir un ejemplo:

1. Elige el siguiente número libre **dentro de la banda temática**. Los huecos
   de 10 permiten insertar ejemplos sin renumerar los existentes.
2. Usa un slug corto en inglés y `snake_case`: `040_control_expressions`,
   `170_shared_weak`.
3. Incluye siempre `main.pengu`. Si el ejemplo necesita varios archivos, viven
   en el mismo directorio.
4. Un directorio enseña **un concepto principal**. Si el ejemplo crece, divide.
5. Añade el ejemplo a la tabla de este README.
6. Si compila y se ejecuta igual en C++ y JavaScript, añádelo a
   `PARITY_EXAMPLES` en `tests/e2e/js_parity.test.ts`.
7. Si necesita bibliotecas nativas externas, crea `native.txt`; la suite de
   ejemplos lo omitirá y el binding correspondiente validará el suyo.
8. `.pengu-cache/` es generado por el compilador y está ignorado por Git.

## Índice

| # | Directorio | Tema | Conceptos | Backend |
| --- | --- | --- | --- | --- |
| 010 | `010_hello` | Hola mundo | `invoke`, `main`, `io::println` | C++ + JS |
| 020 | `020_variables` | Variables | `const`, `mut`, tipos, interpolación | C++ + JS |
| 030 | `030_control` | Control básico | `if`, `switch`, `for`, `while`, `repeat` | C++ + JS |
| 035 | `035_chained_comparisons` | Comparaciones encadenadas | `a < b < c`, cortocircuito y evaluación única | C++ + JS |
| 040 | `040_control_expressions` | Condicionales como valor | `if`/`unless`/`switch`/`do`, opcionales | C++ + JS |
| 045 | `045_try_propagation` | Propagación con `?` | `Result`, opcionales, salida anticipada y limpieza | C++ + JS |
| 050 | `050_loop_expressions` | Bucles como valor | `break valor`, `for … else`, `until`, `repeat` | C++ + JS |
| 060 | `060_comprehensions` | Comprehensions | vectores, rangos, anidamiento, índice, map, set | C++ + JS |
| 070 | `070_functions` | Funciones | parámetros, defaults, recursión, retorno implícito | C++ + JS |
| 075 | `075_defaults` | Valores por defecto | defaults al final, tipo inferido, evaluación en orden, constructores y métodos | C++ + JS |
| 080 | `080_closures` | Closures | funciones como valor, captura por copia, snapshot | C++ + JS |
| 090 | `090_variadics` | Variádicas | `...args`, spread, `any`, tipo variádico | C++ + JS |
| 100 | `100_runes` | Runes | campos, constructor, `enchanting`, operadores | C++ + JS |
| 110 | `110_pipes` | Pipes y referencias | `pipe`, `ref<T>`, `mut ref<T>`, cadenas | C++ + JS |
| 120 | `120_omens` | Omens | unitarios, flags, algebraicos, `match` | C++ + JS |
| 130 | `130_echo_seal` | Echo y seal | alias nominales, `enchanting`, `as` | C++ + JS |
| 140 | `140_sigils` | Genéricos | funciones, runes, omens, echoes, `needs`, seals | C++ + JS |
| 145 | `145_concepts` | Conceptos | `concept`, `impl`, requisitos, `needs` de usuario | C++ + JS |
| 150 | `150_modules` | Módulos | `realm`, `invoke`, imports selectivos, varios archivos | C++ + JS |
| 155 | `155_visibility` | Visibilidad | `private`, ámbito de realm, API pública | C++ + JS |
| 160 | `160_ownership` | Ownership | `unique<T>`, move, `E0601` | C++ + JS |
| 165 | `165_defer` | Limpieza diferida | `defer expr`/bloque, LIFO, `return` y destructores | C++ + JS |
| 170 | `170_shared_weak` | Propiedad compartida | `shared<T>`, `weak<T>`, `lock`, expiración | Solo C++ |
| 175 | `175_iterators` | Iterables personalizados | `iter()`, `next() -> T?`, `for` y comprensiones | C++ + JS |
| 180 | `180_unsafe` | Código inseguro | `raw<T>`, `static mut`, bloques `unsafe` | Solo C++ |
| 185 | `185_descriptors` | Descriptores de campos | `descriptor<Rune>`, `FieldDescriptor<T, V>`, lectura y escritura tipadas | C++ + JS |
| 187 | `187_system_io` | E/S de sistema portable | `size`, `write_at`, `read_at`, `truncate`, `sync`, `sync_data` | C++ + JS |
| 188 | `188_mmap_locks` | Memoria mapeada y bloqueos | `MappedFile`, `mmap`/`msync`, `lock_exclusive`, `unlock` | Solo C++ |
| 189 | `189_threads` | Hilos y Send/Sync | `thread`, `Send`/`Sync`, `shared<atomic<T>>`, mover `unique<T>` | Solo C++ |
| 190 | `190_inheritance` | Herencia | `heir`, `parent`, despacho estático, operadores | C++ + JS |
| 200 | `200_stdlib` | Biblioteca estándar | vectores, mapas, conjuntos, opcionales, `math` | C++ + JS |
| 210 | `210_collections` | Colecciones | `string`, `vector`, `map`, `set`, `optional`, números | C++ + JS |
| 215 | `215_map_shorthand` | Claves de mapa y shorthand | claves de cadena, claves calculadas y `{nombre}` | C++ + JS |
| 220 | `220_enchanting` | Enchanting integrado | métodos de `std/` sobre tipos incorporados | C++ + JS |
| 230 | `230_geometry` | Geometría | `Vec2`, `Rect`, `Transform2D` | C++ + JS |
| 240 | `240_game` | Bucle de juego | física, easing, color, `format` | C++ + JS |
| 250 | `250_cli_tool` | Herramienta CLI | `cli`, `fs`, `hash`, `json`, `os` | C++ + JS |
| 900 | `900_f10_integration` | Integración F10 | `bruma`, `sello`, `eco`, `vela` | C++ + JS |
| 910 | `910_f11_integration` | Integración F11 | `tinta`, `umbral`, `faro` | C++ + JS |

## Backends

La columna **Backend** indica dónde se ejecuta el ejemplo en la suite:

- **C++ + JS**: compila y produce la misma salida en ambos backends. Debe estar
  en `PARITY_EXAMPLES`.
- **Solo C++**: usa una capacidad que el backend JavaScript todavía no emite.
  `170_shared_weak` usa `shared`/`weak` y `180_unsafe` usa punteros crudos; el
  checker los rechaza en JS con `E0809`.

Los ejemplos `900` y `910` son integraciones de fase: además de la suite de
ejemplos, tienen pruebas específicas en `tests/packages/`.
