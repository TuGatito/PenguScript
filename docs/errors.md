# Catálogo de diagnósticos

Todos los diagnósticos del compilador tienen un código estable. Los
mensajes pueden mejorar entre versiones; el código no cambia.

Formato: `archivo:línea:columna: severidad[código]: mensaje`.

## CLI (E00xx)

| Código | Nombre | Cuándo aparece |
| --- | --- | --- |
| E0001 | `cli_usage` | Comando o argumentos mal usados. |
| E0004 | `project_empty` | El proyecto no tiene archivos que compilar. |
| E0005 | `file_not_found` | No se puede leer el archivo de entrada. |

## Lexer (E01xx)

| Código | Nombre | Cuándo aparece |
| --- | --- | --- |
| E0101 | `indent_mismatch` | La sangría no coincide con ningún bloque abierto; incluye el nivel más cercano y un arreglo. |
| E0102 | `indent_mixed` | Una misma sangría mezcla espacios y tabuladores. |
| E0103 | `unexpected_char` | Carácter que no pertenece a ningún token. |
| E0104 | `unterminated_string` | Cadena sin cierre. |
| E0105 | `invalid_escape` | Secuencia de escape desconocida. |
| E0106 | `invalid_number` | Número mal formado. |
| E0107 | `invalid_char` | Literal de carácter vacío o con más de un carácter. |
| E0108 | `unterminated_interpolation` | `#{` sin `}`. |
| E0109 | `empty_interpolation` | `#{}` sin expresión. |

## Sintaxis (E02xx)

| Código | Nombre | Cuándo aparece |
| --- | --- | --- |
| E0201 | `expected_token` | Falta un token concreto (`)`, `=`, `->`, `::`…). |
| E0202 | `expected_expression` | Se esperaba una expresión. |
| E0203 | `unexpected_token` | Token inesperado en esa posición. |
| E0204 | `invalid_assignment` | Destino de asignación no válido. |
| E0205 | `invalid_block` | Bloque indentado ausente o vacío donde se exigía uno. |
| E0206 | `invalid_match_arm` | Brazo de `match` mal formado. |
| E0207 | `duplicate_modifier` | Modificador repetido (`mut mut`, `unsafe unsafe`…). |
| E0208 | `invalid_declaration` | Declaración desconocida, palabra clave mal escrita o valor por defecto no permitido (orden, `mut`, `ref`, variádicos, `extern`/callbacks). |
| E0209 | `invalid_defer` | Uso inválido de `defer`: `return` dentro, `break`/`continue` que salen del defer, defer anidado o mover un valor declarado fuera de él. |

## Módulos y realms (E03xx)

| Código | Nombre | Cuándo aparece |
| --- | --- | --- |
| E0301 | `module_not_found` | `invoke` apunta a un módulo que no existe (se listan las rutas probadas). Un `std/<nombre>` que no es stdlib ni paquete del workspace también termina aquí; si es una dependencia externa, la nota sugiere importarla sin `std/`. |
| E0302 | `import_cycle` | Ciclo de importaciones. |
| E0303 | `import_not_top_level` | `invoke` fuera del nivel superior. |
| E0304 | `realm_duplicate` | Un tipo declarado dos veces en el mismo realm (aunque sea en archivos distintos). |
| E0305 | `realm_after_import` | `realm` declarado después de un `invoke`. |
| E0306 | `realm_missing` | Se esperaba un `realm` y no aparece. |
| E0307 | `unknown_symbol` | El módulo importado no exporta ese símbolo. |
| E0308 | `not_const_evaluable` | `define` con un valor que no se puede calcular en compilación. |
| E0309 | `manifest_syntax` | `pengu.toml` no es TOML válido (clave duplicada, tabla repetida, cadena sin cerrar…). |
| E0310 | `manifest_invalid` | El manifiesto no cumple el esquema: clave desconocida, tipo incorrecto, combinación bin/lib o nativa inválida, `linkage` desconocido, `[native] linkage` en una dependencia, ruta `entry` fuera del paquete, `ref` y `version` juntas, rango semver no soportado, mezcla de `[binding]` simple con `[binding.upstreams.*]`, upstream agregado sin entradas, id/checksum/licencia inválidos. |
| E0311 | `dependency_spec` | Spec Git/GitHub no reconocido, ref inválido, subpath fuera del repositorio, rango semver sin coincidencias o tags ambiguos. |
| E0312 | `dependency_lock` | Lock ausente con `--frozen`, manifiesto desincronizado, checksum distinto o lock corrupto. |
| E0313 | `dependency_conflict` | Mismo source con commits distintos, alias con fuentes distintas en el mismo paquete, ciclo de paquetes o nombre de paquete del workspace ambiguo bajo `std/`. |
| E0314 | `dependency_fetch` | Git no disponible, fallo de red/autenticación, tag que no apunta a un commit o límite de resolución superado. |
| E0315 | `dependency_manifest` | El paquete descargado o local no tiene un `pengu.toml` válido en su ruta, o dos paquetes locales declaran el mismo nombre. |
| E0316 | `template_unknown` | `--template` con un tipo que no existe; se listan las plantillas oficiales. |
| E0317 | `package_not_installed` | `invoke` usa una dependencia cuyo checkout no está en la caché. |
| E0318 | `native_path` | Ruta de `[native]` inexistente o extensión de `c_sources` no válida. |
| E0319 | `package_subpath` | El subpath solicitado no existe en el commit o no contiene manifiesto. |
| E0320 | `registry_missing` | Una dependencia por versión no tiene `[registry]` configurado o falta el `index.json` del registro local. |
| E0321 | `registry_invalid` | Registro remoto no soportado, índice JSON malformado, entrada desconocida, versión duplicada o checksum/formato inválido. |
| E0322 | `registry_package` | El paquete o la versión no existen en el registro, ninguna versión cumple el rango o todas las candidatas están yanked. |
| E0323 | `registry_checksum` | El árbol descargado no coincide con el checksum del índice; el commit o el índice fueron manipulados. |
| E0324 | `package_publish` | Repositorio sucio, sin `origin`, versión inestable o versión ya publicada con otro checksum. |
| E0325 | `package_yank` | La versión que se intenta marcar como yanked no existe en el registro. |
| E0326 | `binding_integrity` | `[binding]` o un `[binding.upstreams.<id>]` no coincide con el disco: árbol vendorizado ausente o manipulado, `.d.pengu` ausente o con otro checksum. El diagnóstico nombra el upstream y su id. |

## Símbolos (E04xx)

| Código | Nombre | Cuándo aparece |
| --- | --- | --- |
| E0401 | `duplicate_symbol` | Nombre declarado dos veces en el mismo módulo. |
| E0402 | `reserved_name` | Nombre reservado por el lenguaje. |
| E0403 | `unknown_identifier` | Identificador que no existe; sugiere el más parecido. |
| E0404 | `unknown_realm` | Realm no importado. |
| E0405 | `private_symbol` | Símbolo privado del realm al que pertenece; solo accesible desde ese realm. |
| E0406 | `mutable_required` | Se muta algo inmutable: falta `mut` en el binding, en el argumento o en el parámetro. También cubre un `mut ref<T>` devuelto desde un método que no es `mut` y el primer argumento `mut` de un `pipe`, que el azúcar no puede aportar. |
| E0407 | `missing_entry` | El realm de entrada no define `main`: el backend JavaScript no sabe por dónde empezar. |

## Tipos (E05xx)

| Código | Nombre | Cuándo aparece |
| --- | --- | --- |
| E0501 | `type_mismatch` | Tipo incompatible en una inicialización, argumento, retorno o asignación. |
| E0502 | `unknown_type` | Tipo que no existe. |
| E0503 | `condition_not_bool` | Condición que no es `bool`. |
| E0504 | `wrong_arity` | Número de argumentos (o de tipos) incorrecto. |
| E0505 | `not_callable` | Se llama algo que no es función. |
| E0506 | `unknown_field` | El tipo no tiene ese campo. |
| E0507 | `unknown_method` | El tipo no tiene ese método. |
| E0508 | `cannot_infer` | No se puede inferir el tipo de un parámetro a partir de su valor por defecto; anota el tipo explícitamente. |
| E0509 | `invalid_cast` | Conversión no permitida. |
| E0510 | `missing_return` | Falta un `return` en un camino de la función. |
| E0511 | `unreachable_code` | Código inalcanzable. |
| E0512 | `not_display` | Se interpola o se pasa a una variádica `any` un tipo sin `Display`. |
| E0513 | `missing_capability` | Una instancia genérica no cumple las capacidades de `needs`. |
| E0514 | `invalid_any_cast` | Se intenta convertir `any` con `as` (en cualquier dirección). |
| E0515 | `not_first_class` | Se guarda como valor una función `unsafe`, una función con parámetros `mut` o un método `mut`. |
| E0516 | `await_outside_async` | `await` en una función o lambda que no es `async`. |
| E0517 | `async_not_allowed` | `async` donde no cabe (campo de `rune`, `declare`, operador libre…). |
| E0518 | `host_unsupported_target` | El programa invoca `std/js/*` (objetos del navegador) y se compila con `--target cpp`. |
| E0519 | `invalid_callback` | Un valor de función con capturas se intenta pasar a un tipo `callback` (puntero a función C). |
| E0520 | `invalid_try` | `?` se usa fuera de una función que devuelva `Result` u opcional, sobre un valor que no es ninguno de los dos, o con un tipo de error incompatible. |
| E0521 | `concept_mismatch` | Concepto inexistente en `needs`/`inscribe`, `inscribe` sobre un tipo no soportado, requisito sin implementar o método del `inscribe` con firma distinta a la del concepto. |
| E0522 | `invalid_iterable` | Un `for` o comprensión recorre un tipo sin el protocolo `iter()` + `next() -> T?`, con firma incorrecta, con `iter` mut, o usando dos variables con un iterable personalizado. |
| E0523 | `invalid_descriptor` | `mirror<T>` se aplica a algo que no es un rune, a un meld o a un rune sin campos visibles. |

## Memoria (E06xx)

| Código | Nombre | Cuándo aparece |
| --- | --- | --- |
| E0601 | `use_after_move` | Uso de un valor `unique` después de moverlo. Lo decide el dominio de movimientos del verificador único; un movimiento seguido de uso no emite también E0610. |
| E0602 | `exclusive_borrow` | Mutación mientras hay un préstamo activo o mientras se recorre un contenedor. |
| E0603 | `unsafe_required` | Operación `unsafe` fuera de un bloque `unsafe`. |
| E0604 | `mutation_during_iteration` | Mutación estructural durante la iteración. |
| E0605 | `dangling_reference` | Referencia que sobreviviría a su valor: retorno de un origen local, `return @` desde un sello/eco sin identidad, o una referencia almacenada que apunta a una variable de un ámbito más interno. Es un análisis conservador de regiones, no un sistema de lifetimes completo. |
| E0606 | `borrow_across_await` | Un `ref<T>` local seguiría vivo después de un `await`. |
| E0607 | `invalid_closure_capture` | Una closure intenta capturar `ref<T>`, `@`, un valor no copiable como `unique<T>` o una rune con destructor propio. La captura es por copia. |
| E0608 | `captured_mutation` | Una closure intenta asignar a una variable capturada, tomar una referencia a ella, pasarla como argumento `mut`, recorrerla con `mut` o mutar su copia mediante un método mutante. La copia no puede mutar el original; los handles `shared`/`raw` sí pueden actualizar su destino. |
| E0609 | `thread_unsafe` | Una captura o el argumento de `thread` no es seguro para otro hilo: no es `Send`, o es `raw<T>`, `function<...>`, `any`, `weak<T>`/`shared<T>` no sincronizado, una vista, `File`/`MappedFile`, un tipo desconocido, o el argumento no es una lambda directa/función de nivel superior sin argumentos. `ref<T>` y `@` se rechazan antes con `E0607`. |
| E0610 | `uninitialized_use` | Uso o movimiento de una variable antes de estar inicializada en todos los caminos del CFG de la IR semántica, o uso de un lugar ya destruido. Lo emite el verificador único de seguridad; no se usa para lugares movidos (esos son E0601). |
| E0611 | `invalid_drop` | Doble destrucción o destrucción de un valor no inicializado detectada por el verificador único de seguridad sobre la IR semántica. |

## Runes y omens (E07xx)

| Código | Nombre | Cuándo aparece |
| --- | --- | --- |
| E0701 | `omen_not_exhaustive` | `match`/`switch` que no cubre todas las variantes. |
| E0702 | `invalid_omen_variant` | Variante inexistente, payload incorrecto o `flags` con más de 64 bits. |
| E0703 | `invalid_parent` | `parent(...)` mal colocado o rune padre inexistente. |
| E0704 | `field_shadow` | Un campo de la hija sombrea uno heredado. |
| E0705 | `method_shadow` | Sombreo de método no permitido en ese contexto. |
| E0706 | `invalid_operator` | Operador mal declarado o duplicado. |
| E0707 | `enchant_duplicate` | La misma firma está enhechizada dos veces en un realm. |
| E0708 | `ambiguous_method` | Varias sobrecargas compatibles o dos imports con la misma firma. |
| E0709 | `unknown_enchant_target` | `enchanting` apunta a un tipo que no existe ni admite métodos. |
| E0710 | `invalid_mut_receiver` | Método `mut` sobre un tipo por valor (`int`, `double`, omens…) o a través de un `ref<T>` inmutable; usa un binding `mut` o `mut ref<T>`. |
| E0711 | `enchant_arity` | El patrón declara un número de sigilos que el tipo no admite. |
| E0712 | `bitfield_width` | Un campo con `bits` no tiene tipo entero o su ancho no cabe en el tipo. |
| E0713 | `meld_field_invalid` | Un campo de `meld` no es trivial, tiene valor por defecto o usa `bits`. |
| E0714 | `meld_access_unsafe` | Se lee un campo de una unión fuera de `unsafe`. |
| E0715 | `opaque_by_value` | Un tipo `opaque` se usa por valor en vez de dentro de `raw<T>`/`ref<T>`. |

## Toolchain (E08xx)

| Código | Nombre | Cuándo aparece |
| --- | --- | --- |
| E0801 | `cpp_emit_failed` | El generador no puede traducir una construcción. |
| E0802 | `toolchain_missing` | No hay compilador de C++ disponible, ni NDK, emsdk, `adb` o Node para la plataforma pedida. |
| E0803 | `compile_failed` | El compilador de C++ rechazó el código generado (incluye stderr). |
| E0804 | `async_unsupported_target` | Código reservado para asincronía no soportada en un backend; `async`/`await` ya funciona en C++ con `Task<T>` y en JS con `Promise`. |
| E0806 | `target_invalid` | `--target` con un backend desconocido (`cpp` o `js`), `--platform`/ABI/API inválida o `--out` incompatible. |
| E0807 | `js_target_unsupported` | El backend JS todavía no cubre esa construcción o ese comando. |
| E0808 | `js_intrinsic_missing` | Un `declare` de la stdlib no tiene equivalente en el runtime JS. |
| E0809 | `js_emit_failed` | El generador de JavaScript no puede traducir una construcción. |
| E0810 | `native_build` | El compilador de C rechazó una fuente de `c_sources`, o la política `[native] linkage` es incompatible (fuera de host Linux, en una biblioteca o `static` con `shared_libs`). |
| E0811 | `native_link` | El enlazador rechazó el plan nativo (símbolo ausente, lib incompatible). |
| E0812 | `package_layer` | El paquete no tiene capa C++/JS para el target solicitado, se compila una capa con el backend contrario o el núcleo de un híbrido usa host/FFI/`link`/`meld`. |
| E0813 | `platform_unsupported` | `--target js` con una plataforma cruzada o ejecución Android sin dispositivo. |
| E0814 | `arca_invalid` | `[arca]` inválido: directorio fuera del proyecto, ruta insegura, `compress` desconocido o declarado en una dependencia. |
| E0815 | `arca_asset_invalid` | Recurso inválido: symlink, nombre duplicado o con colisión de mayúsculas, archivo especial o nombre no UTF-8. |
| E0816 | `arca_embed_failed` | Falló la generación o compresión de la tabla, el assembly o el códec de recursos. |
| E0817 | `arca_unsupported_target` | `[arca]` con `--target js`, que todavía no tiene backend de recursos embebidos. |

## LSP y bindgen (E09xx)

| Código | Nombre | Cuándo aparece |
| --- | --- | --- |
| E0901 | `lsp_protocol` | Mensaje JSON-RPC inválido. |
| E0902 | `bindgen_failed` | `clang` no pudo analizar el encabezado. |
| E0903 | `bindgen_unsupported` | Firma nativa que no se puede mapear (variádicas, tipos desconocidos). |
| E0904 | `ts_bindgen_failed` | El lector de `.d.ts` o el emisor de `.d.pengu` falló. |
| E0905 | `ts_bindgen_missing` | No se encontró la Compiler API de TypeScript o los `.d.ts` de `third_party/dts/`. |
| E0906 | `ts_bindgen_stale` | Un `.d.pengu` generado está desactualizado (`--check`). |

## Cuando el LSP marca errores que el CLI no ve

Los diagnósticos los produce el mismo checker, así que un desacuerdo casi
siempre significa que cada uno está leyendo otra cosa. En orden:

1. **Otra stdlib.** `pengu doctor` muestra la huella de la stdlib del binario
   y la del proyecto. Si no coinciden, reinstala el compilador
   (`bash scripts/install.sh`) y recarga el editor.
2. **Otra raíz.** El LSP usa la raíz que anuncia el editor; el CLI, la del
   archivo. Si el proyecto tiene su propio `std/`, necesita un `pengu.toml` en
   la raíz para que ambos coincidan.
3. **Un binario viejo.** Si `pengu doctor --json` no trae `std.fingerprint`,
   el binario es anterior a esta comprobación: reinstálalo.
4. **Un buffer sin guardar.** El LSP analiza lo que se ve en el editor; el CLI,
   lo que hay en disco.

Si tras esto sigue, abre la salida «PenguScript» del editor: ahí queda el
error exacto del servidor.
