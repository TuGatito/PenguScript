# Contrato de seguridad de PenguScript

Este documento es la especificación normativa de lo que PenguScript promete
sobre un programa que no usa `unsafe` (el **subconjunto seguro**). El checker,
el runtime, los codegens y los tests deben cumplirla; si el código y este
documento discrepan, el bug es del código o de este documento, nunca una
promesa implícita.

La versión objetivo de este contrato es el lenguaje **0.4.0**. La sección
[Estado de implementación](#estado-de-implementación) distingue sin ambigüedad
lo que ya garantiza el toolchain de lo que sigue pendiente. Una garantía no
listada como implementada no se presenta como disponible. El flujo de
autoridad, el modelo de validez y los contratos de backend se fijan en
[docs/architecture.md](architecture.md).

## 1. Principio

PenguScript busca la misma clase de garantías que Rust en el código seguro,
con un modelo más ergonómico:

- el código seguro no puede producir comportamiento indefinido (UB);
- los errores de memoria, inicialización, préstamos y concurrencia se rechazan
  en compilación cuando son estáticos y terminan en un pánico controlado
  cuando dependen de datos;
- `unsafe` es una frontera explícita, pequeña y auditable, no una forma de
  desactivar el modelo de propiedad o de préstamos;
- las reglas son las mismas en C++20 y JavaScript, o la divergencia se declara
  y el backend rechaza lo que no puede garantizar.

La diferencia con Rust es de superficie, no de exigencia: no hay anotaciones
de lifetimes visibles, no se obliga a decorar cada función con un modelo de
propiedad y los defaults son verificables (aritmética entera comprobada,
conversiones estrechas explícitas, nulos explícitos y `match` exhaustivo).

## 2. Garantías del subconjunto seguro

Para un programa sin `unsafe`, sin `extern` y sin bibliotecas nativas:

1. **Memoria:** no hay acceso fuera de rango, uso después de mover, doble
   liberación, referencia colgante, lectura de memoria no inicializada ni
   acceso a una unión inválida.
2. **Propiedad:** cada valor con recursos tiene un único dueño; moverlo
   invalida el origen; los temporales y locales se destruyen exactamente una
   vez al salir de su ámbito, en orden inverso, incluso por `return`, `?`,
   `break`/`continue` o pánico.
3. **Préstamos:** un lugar está prestado en modo compartido o mutable, nunca
   ambos a la vez; una referencia mutable es exclusiva; una referencia no
   puede sobrevivir al lugar que presta.
4. **Inicialización:** un valor no se lee antes de estar inicializado, en
   todas las ramas que llegan a la lectura.
5. **Aritmética:** `+`, `-`, `*`, `/`, `%`, negación y desplazamientos sobre
   enteros comprueban desbordamiento, división por cero y rango de
   desplazamiento; el desbordamiento termina en pánico. El wrap solo existe en
   operaciones explícitas (`wrapping_*`).
6. **Conversiones:** `as` solo permite conversiones que no pierden valor o que
   tienen una comprobación de rango; las conversiones estrechas usan
   `try_from`/`try_into` o `unsafe`.
7. **Concurrencia:** no hay carreras de datos ni uso de un valor no `Send`
   entre hilos; `Send` y `Sync` son propiedades verificadas del tipo, no
   anotaciones del usuario en código seguro. La mutación compartida solo ocurre
   a través de primitivas sincronizadas auditadas.
8. **Fallo definido:** cualquier comprobación que falle (índice, división,
   desbordamiento, `match`, unwrap) produce un pánico controlado. El pánico no
   cruza una frontera C ni deja recursos sin destruir.
9. **`unsafe`:** una operación `unsafe` no desactiva las comprobaciones de
   propiedad, inicialización, préstamos, aritmética ni `Send`/`Sync`. Solo
   habilita la operación concreta que la requiere.
10. **JavaScript:** el backend JS emite el mismo programa seguro o rechaza con
    un diagnóstico explícito las construcciones que no puede garantizar. No
    existe UB silencioso por una diferencia de backend.

Quedan **fuera** del contrato seguro, y deben declararse como tales:

- el código nativo enlazado mediante `extern`, bindings o scripts de build;
- las operaciones dentro de un bloque `unsafe` cuyo contrato esté documentado
  como responsabilidad del llamante;
- el hardware, el sistema operativo y fallos de memoria física (por ejemplo,
  un bit flip).

## 3. Modelo de memoria y regiones

### 3.1 Lugares, dueños y movimientos

Un **lugar** es una variable, un campo, un índice o el resultado de un
desreferenciado. Cada lugar tiene un dueño estático. Asignar un valor con
propiedad lo mueve; usar el origen después es `E0601`. Copiar solo es legal si
el tipo es copiable (los tipos con destructor o identidad no lo son salvo
decisión explícita del tipo).

Los movimientos parciales de campos se analizan por campo: mover `p.x` invalida
`p.x`, no `p` entero, y reconstruir el campo lo reinicializa. El análisis es
sensible al flujo: una rama que retorna no cuenta como camino vivo y una
variable movida en todas las ramas que alcanzan un punto está movida en ese
punto.

### 3.2 Préstamos y regiones inferidas

El usuario escribe `ref<T>` y `mut ref<T>`, no lifetimes. El checker infiere
una **región** para cada préstamo: el intervalo de puntos del CFG en el que la
referencia puede usarse. Una referencia solo puede vivir dentro de la región de
su lugar prestado. Las reglas son las de préstamos compartidos XOR mutable:

- `ref(x)` crea un préstamo compartido mientras la referencia esté viva;
- `mut ref(x)` crea un préstamo exclusivo;
- leer `x` o aliasar `ref(x)` está permitido con préstamos compartidos;
- mutar, mover, reasignar o prestar como `mut` exige que no haya ningún
  préstamo activo;
- devolver una referencia solo es legal si el origen es un parámetro `ref`,
  el receptor de un método o un valor estático; devolver un origen local es
  `E0605`.

Las referencias pueden almacenarse en campos de runes, elementos de
contenedores y payloads de omens con una región inferida que impida que la
referencia sobreviva a su lugar. C++ usa el wrapper `::pengu::Ref<T>` para las
referencias almacenadas, copiable y reasignable; el acceso a miembros, índices
y llamadas desenvuelve el wrapper. Las referencias no pueden escapar de su
región ni transferirse a otro hilo; capturar una referencia por copia sigue
siendo `E0607`.

Estado actual de la Fase C: el checker distingue préstamos compartidos y
mutables, rechaza préstamos incompatibles con `E0602`, mantiene vivo el
préstamo cuando una referencia se liga a una variable o se guarda en un
contenedor, y propaga regiones a través de llamadas que devuelven referencias.
Las refs almacenadas en runes, contenedores y omens están permitidas con
comprobación de región (`E0605`).

### 3.3 Inicialización, `defer` y pánico

Toda variable local debe estar inicializada antes de leerse en cualquier camino
del CFG. `defer` registra una acción que se ejecuta al salir del ámbito; no
puede mover valores declarados fuera de él y no puede usarse para esquivar el
orden de destrucción. El unwinding de pánico ejecuta los destructores de los
locales ya inicializados.

## 4. Concurrencia y mutabilidad interior

- `Send`: el valor puede transferirse a otro hilo. `Sync`: una referencia
  compartida al valor puede usarse desde varios hilos.
- `Send`/`Sync` son auto traits estructurales calculados por el checker a
  partir de campos, herencia, genéricos (`needs`) y una lista cerrada de
  primitivas auditadas. `raw<T>`, `ref<T>`, `function`, `any`, vistas y
  recursos nativos no son `Send`/`Sync`.
- `shared<T>` es un contenedor inmutable de propiedad compartida: solo permite
  lectura (`get`) y clones; no expone `set` ni `get_mut` sin una primitiva de
  sincronización. La mutación compartida se hace con `Mutex<T>`, `RwLock<T>` o
  atómicos, cuyas guardas son préstamos (`MutexGuard<T>`, `RwLockReadGuard<T>`,
  `RwLockWriteGuard<T>`) que liberan al salir de su región.
- Un `unsafe inscribe Send`/`unsafe inscribe Sync` solo es posible en código `unsafe`,
  debe documentar su invariante y se audita con `pengu audit --unsafe`.
  Implementado: `unsafe inscribe Send for Rune` y `unsafe inscribe Sync for Rune`
  registran la capacidad manual del rune; `inscribe` sin `unsafe` es `E0603`.
- `thread` solo admite una lambda directa o una función de nivel superior sin
  capturas no seguras; capturar `unique<T>` lo mueve si `T: Send`.
- `Channel<T>` transfiere valores entre hilos (`send`, `recv`, `try_recv`,
  `close`); es `Send`/`Sync` si `T: Send` y un cierre despierta a los lectores.
- `ThreadPool(n)` reutiliza `n` hilos con `submit(fn)` y
  `shutdown()`/`join()`; `submit` devuelve `Task<T>` con el resultado de `fn`
  y el pool no es `Send`/`Sync`, así que no puede capturarse en otro hilo.
- `async`/`await` en C++ se traduce a `Task<T>`/`Task<void>`; el cuerpo se
  evalúa eager al crear la tarea, `await` extrae el resultado con `.get()` y
  una excepción se propaga al esperar. Las lambdas y métodos `async`, así como
  `main` asíncrono, comparten la misma representación.
- `condition_variable.wait(guard)` libera la `MutexGuard<T>` mientras espera y
  la vuelve a bloquear al despertar; `notify_one`/`notify_all` despiertan a
  los hilos en espera.

## 5. Aritmética, conversiones e índices

- Los enteros con y sin signo comprueban desbordamiento en `+`, `-`, `*`,
  `/`, `%`, negación y desplazamientos. El pánico es la única respuesta del
  código seguro.
- Las operaciones de wrap están disponibles de forma explícita
  (`wrapping_add`, `wrapping_sub`, `wrapping_mul`, `wrapping_neg`,
  `wrapping_shl`, `wrapping_shr`) y están documentadas como tales.
- `as` solo permite conversiones sin pérdida o comprobadas; las conversiones
  estrechas usan `T::try_from(x)` o `unsafe` con justificación.
- Los índices de contenedores comprueban límites y terminan en pánico; las
  variantes `get_at`/`get` devuelven opcional. Las operaciones sin comprobación
  (`get_unchecked`) exigen `unsafe`.
- `std/file` y `mmap` validan rangos antes de tocar memoria; el acceso a una
  vista mapeada fuera de rango es siempre un error controlado.

## 6. `unsafe`, FFI y runtime

`unsafe` es una lista cerrada de operaciones:

- desreferenciar `raw<T>` y crear un `raw<T>` desde un `ref`;
- llamar a una función declarada `unsafe` o a una función `extern`;
- acceder o escribir un `static mut`;
- construir/leer una unión o un tipo opaco de FFI;
- usar `get_unchecked`, conversiones estrechas con `as` y operaciones de
  memoria cruda;
- implementar `Send`/`Sync` manualmente.

Reglas:

- `extern "C"` y los callbacks C solo se llaman desde `unsafe`; un callback
  solo puede ser una función de nivel superior o `const` sin capturas.
- Un pánico dentro de un callback PenguScript que C invoca no desenrolla a
  través del marco C: el adaptador captura la excepción, imprime
  «panic: …» en stderr y termina con `std::abort()`; nunca hay UB por
  excepciones cruzando C.
- `pengu audit --unsafe` enumera cada uso de `unsafe`, `extern`, `raw<T>` y
  `get_unchecked` en las fuentes del paquete y rechaza cualquiera en paquetes
  `kind = "pengu"`. `pengu audit --unsafe --json` emite el inventario
  estructurado (`ok`, `package`, `lock`, `binding`, `unsafe` con `forbidden`,
  `count` y `uses`) para CI y auditorías del TCB.
- `unsafe` no silencia `E0601`, `E0602`, `E0605`, `E0607`, `E0609` ni la
  aritmética comprobada.
- El pánico no cruza una frontera C (`noexcept` en callbacks/FFI); un error
  nativo se traduce en un contrato documentado o en un pánico antes de cruzar.
- El runtime C++ y el runtime JS son parte de la TCB. Cualquier función
  `extern`/intrínseca que use el runtime está inventariada en
  [Inventario de confianza](#inventario-de-confianza).
- `cargo`-style `forbid-unsafe` para librerías puras: `pengu audit` comprueba
  que `kind = "pengu"` no tenga `unsafe`, `extern`, `raw` ni `c_sources` en su
  API pública, y `pengu audit --unsafe` enumera cada uso interno con archivo,
  línea y motivo declarado.

## 7. Diagnósticos

| Código | Nombre | Garantía |
|--------|--------|----------|
| `E0601` | `use_after_move` | Uso de un valor movido. |
| `E0602` | `exclusive_borrow` | Préstamo incompatible o mutación durante préstamo/iteración. |
| `E0603` | `unsafe_required` | Operación `unsafe` fuera de un bloque `unsafe`. |
| `E0604` | `mutation_during_iteration` | Mutación estructural mientras se itera. |
| `E0605` | `dangling_reference` | Referencia que sobreviviría a su lugar. |
| `E0606` | `borrow_across_await` | Préstamo que cruza un `await` no permitido. |
| `E0607` | `invalid_closure_capture` | Captura no válida (referencia, `@`, no copiable). |
| `E0608` | `captured_mutation` | Escritura de una captura por copia. |
| `E0609` | `thread_unsafe` | Valor o captura no `Send`/`Sync`. |

Los códigos nuevos que necesite el contrato se añaden a `docs/errors.md` y
`src/diagnostics/codes.ts` en el mismo cambio; no se inventan códigos fuera del
catálogo.

## 8. Backend JavaScript

El backend JS mantiene paridad para el subconjunto seguro. Cuando una
construcción no se puede garantizar (por ejemplo FFI, hilos o memoria cruda),
el compilador responde con un diagnóstico estable y no emite código inseguro.
Los enteros de 64 bits usan `BigInt` por defecto; `--int64 number` es una
divergencia documentada con pérdida por encima de 2^53 y no se presenta como
segura para aritmética exacta. Las comprobaciones de rango, préstamos y
`Send`/`Sync` se ejecutan en el checker antes de elegir backend.

## 9. Inventario de confianza

La TCB del subconjunto seguro está formada por:

- el checker semántico, la unidad tipada, el lowering, el validador
  estructural, el verificador único y el intérprete de referencia
  (`src/semantic/` y `src/ir/semantic/`);
- el runtime C++ generado (`src/codegen/runtime_source.ts`) y el runtime JS
  (`src/codegen/runtime_source_js.ts`);
- las primitivas de sincronización y E/S de la biblioteca estándar, que se
  auditan con tests adversariales y sanitizers;
- el compilador C++/enlazador del sistema, sólo como emisor del código
  verificado (el contrato no cubre bugs del compilador del host).

Todo uso de `unsafe`, `extern` o código nativo en `std/`, `packages/` y
`src/` es una frontera de confianza. `pengu audit --unsafe` debe poder
enumerarlo; hasta que esa orden exista, la lista de referencia es la que
mantiene `tests/docs/safety.test.ts` y la revisión de cambios.

Inventario inicial (Fase 0):

- `std/ffi.pengu`: utilidades de `CString` y llamadas crudas; API `unsafe`
  documentada en `docs/ffi.md`.
- `std/file.pengu` y `std/memory.pengu`: E/S y punteros inteligentes; los
  intrínsecos nativos están encapsulados detrás de métodos seguros.
- `packages/sello*`, `packages/tinta`, `packages/bruma-yaml`: bindings e
  híbridos con shims C/C++ y upstreams fijados en `[binding]`; su superficie
  nativa no forma parte del subconjunto seguro.
- `src/codegen/runtime_source.ts`: runtime C++ con `panic`, aritmética
  comprobada, contenedores, hilos y E/S de sistema.

## 10. Estado de implementación

| Área | Estado en 0.4.0 (objetivo) | Evidencia | Fase objetivo | Notas |
|------|----------------------------|-----------|---------------|-------|
| Sin UB en memoria/ownership básico | Parcial | `tests/checker/flow.test.ts`, `tests/e2e/flow.test.ts` | B | Movimientos de `unique<T>` sensibles a ramas, bucles y reasignación; quedan inicialización/drop exactos y el resto de fases 2–3. |
| CFG y análisis de flujo | Parcial | `tests/ir/semantic_ir.test.ts`, `tests/codegen/verified_hir.test.ts`, `tests/checker/flow.test.ts`, `tests/checker/safety_fuzz.test.ts` | B | Fase 1 y migración de autoridad: IR semántica versionada y serializable en `src/ir/semantic/` con lugares/proyecciones, validador estructural con `IrInternalError`, verificador único que decide E0601–E0611 y planes de drops, `VerifiedModule` opaco, resúmenes por `FunctionId`/SCC e intérprete de referencia fail-closed. El checker ya no emite E0601–E0609 ni conserva `moved`/`borrowed`; los dominios de préstamos/regiones, `unsafe`, closures e hilos emiten sobre la sesión de hechos del verificador. El codegen C++/JS consume la HIR congelada de `VerifiedModule.hir`; no usa AST fuente ni la IR legacy eliminada. Pendiente: bajar la HIR a instrucciones del CFG/planes de drops, serializar las obligaciones de la sesión en la IR y completar genéricos polimórficos e intérprete de toda la stdlib. |
| Regiones inferidas y refs almacenadas | Implementado | `tests/checker/ref_origins.test.ts`, `tests/e2e/stored_refs.test.ts`, `tests/checker/flow.test.ts` | C | Préstamos compartidos XOR mutable, regiones léxicas inferidas y propagación conservadora por llamadas; las refs en campos, contenedores y omens se permiten con comprobación de región y préstamo. Las referencias almacenadas usan `::pengu::Ref<T>` (wrapper copiable/reasignable) y el acceso a miembros/índices desenvuelve con `.get()`. Las regiones siguen siendo conservadoras: no hay lifetimes polimórficos ni préstamos que sobrevivan a su ámbito. |
| `shared<T>` inmutable + guardas | Implementado | `tests/checker/sync_guards.test.ts`, `tests/e2e/sync_guards.test.ts`, `tests/checker/thread_safety.test.ts` | — | Incluye `Mutex<T>`/`RwLock<T>`, guardas como préstamos y `unsafe inscribe Send/Sync` manual auditado. |
| `Channel<T>`, `ThreadPool`, tareas y espera con guardas | Implementado | `tests/checker/concurrency_phase_d.test.ts`, `tests/e2e/concurrency_phase_d.test.ts`, `tests/e2e/cpp_async.test.ts` | D | Canal acotado al contrato `Send` de `T`, pool de hilos no capturable entre hilos, `submit` con `Task<T>`, `condition_variable.wait(MutexGuard)` RAII y `async`/`await` C++ con `Task<T>` eager. La ejecución asíncrona C++ no suspende el hilo llamante: el cuerpo se evalúa al crear la tarea y `await` espera/extrae el resultado. |
| Enteros sin signo comprobados | Implementado | `tests/checker/arithmetic.test.ts`, `tests/e2e/arithmetic.test.ts`, `tests/e2e/js_parity.test.ts` | — | `+`, `-`, `*`, negación y desplazamientos con signo y sin signo comprueban overflow; `T::wrapping_*` es el único wrap y existe en C++ y JS. |
| FFI solo en `unsafe` | Implementado | `tests/packages/audit.test.ts`, `tests/e2e/ffi.test.ts`, `tests/checker/callbacks.test.ts` | — | Toda llamada `extern "C"` exige `unsafe` (`E0603`); `pengu audit --unsafe` enumera usos y rechaza `unsafe`/`extern`/`raw`/`get_unchecked` en paquetes `kind = "pengu"`. |
| Paridad JS y CI extendida | Parcial | `tests/e2e/js_parity.test.ts`, `tests/e2e/js_parity_systematic.test.ts`, `tests/checker/safety_fuzz.test.ts`, `.github/workflows/ci.yml` | F | Aritmética entera comprobada y `T::try_from` con rango en JS; paridad sistemática de `async`/`await`, checked/wrapping, `?` y closures/bucles; jobs ASan/UBSan, fuzzing determinista y ThreadSanitizer en CI; `native-macos` cubre seguridad, refs almacenadas, concurrencia y tareas C++. Windows mantiene cobertura portable (checker de seguridad y fuzzing) sin runtime nativo verificado. Ver `docs/javascript.md` y `docs/testing.md`. |
| Diagnósticos E060x congelados | Implementado | `tests/checker/diagnostics_golden.test.ts`, `tests/docs/safety.test.ts` | A | Código, mensaje y disparador estable para cada E0601–E0609. E0604 (`mutation_during_iteration`) es distinto de E0602. |

Una fila "Objetivo" no es una garantía disponible: el checker actual rechaza o
documenta el comportamiento anterior. Al cerrar cada fase se actualiza esta
tabla, `docs/cheatsheet.md`, `docs/errors.md`, `CHANGELOG.md` y los tests que
fijen la garantía. La política de versiones, compatibilidad y migración de las
fases pendientes está en [docs/safety-migration.md](safety-migration.md).
