# Changelog

## Codegen: metadatos HIR, `ref` mutable y buffers `CString`

- **Metadatos HIR:** el HIR de codegen conserva `param_types` y
  `descriptor_info` mediante anotaciones en los nodos clonados, y los
  propaga por `ProgramUnit`, `GenContext` y el merge de unidades JS. Así los
  parámetros con valor por defecto sin anotar mantienen su tipo y `mirror`
  encuentra su descriptor (`examples/075_defaults`, `185_descriptors`).
- **Referencias mutables:** `emit_param` respeta `mut`/`param.type.mutable` al
  emitir `ref<T>` como `Ref<T>` y no como `Ref<const T>` (`std/sort`).
- **Buffers FFI:** un argumento `ref<ffi::CString>` se emite como
  `.get().ptr()` en lugar de `.ptr()` (`bindgen`, `bruma-yaml`, `sello-*`,
  `tinta`).
- **Diagnósticos E0604:** los tests de mutación durante iteración esperan
  `mutation_during_iteration`; `docs/cheatsheet.md` y `docs/errors.md`
  distinguen E0602 (préstamo activo) de E0604 (iteración).
- **Tests:** nuevos casos en `tests/codegen/verified_hir.test.ts` para
  preservar metadatos HIR y emitir referencias mutables; actualizados
  `tests/regression/f7.test.ts` y `tests/std/containers.test.ts`. Los skips de
  Android en `tests/e2e/arca.test.ts` y `cross_runtime.test.ts` siguen siendo
  intencionales sin `PENGU_ANDROID_RUN=1` (documentado en `docs/testing.md`).

## Paquetes externos fuera de `std/`

- **Resolución:** `std/` queda reservado a la biblioteca estándar: la copia
  empotrada o del proyecto en `std/` y los paquetes del workspace en
  `packages/`. Las dependencias externas instaladas se importan por su alias
  sin prefijo (`invoke "raylib_penguscript/native/raylib.d"`,
  `invoke "raylib/src/raylib_ext"`). `std/<alias>` ya no busca dependencias
  instaladas; devuelve E0301 con una nota que sugiere el alias sin `std/`.
- **LSP:** el autocompletado de `invoke` ofrece bajo `std/` la stdlib y los
  paquetes del workspace, y las dependencias instaladas por su alias sin
  prefijo. El filtrado distingue ambos espacios.
- **Documentación:** `README.md`, `docs/cheatsheet.md`, `docs/packages.md`,
  `docs/libraries.md`, `docs/errors.md` y `docs/lsp.md` distinguen el espacio
  `std/` de los alias externos.
- **Tests:** `tests/project/std_packages.test.ts`,
  `tests/project/packages.test.ts`, `tests/lsp/std_packages.test.ts`,
  `tests/lsp/package_nav.test.ts` y `tests/docs/packages.test.ts` cubren la
  separación de espacios, la finalización sin prefijo y el rechazo de
  `std/<dependencia-externa>`.

## Documentación de `pengu add` para bindings

- `README.md`: añade la guía de `pengu add` en la sección del CLI con specs,
  flags (`--name`, `--version`, `--subpath`, `--dev`), resolución antes de
  escribir, ejemplos con `raylib-penguscript` y `webui-penguscript`, alias por
  defecto y límites de los bindings nativos (sin scripts de instalación/build,
  artefactos `.a`/`.so` necesarios, checksum inmutable de la caché y E0318).
- Tests: `tests/docs/packages.test.ts` verifica la guía del README y
  `tests/e2e/add_remove_update.test.ts` cubre el alta de una dependencia
  `kind = "cpp"` con alias derivado del repositorio, lock auditable,
  `install --frozen` y `audit`.

## Arca ejecutable y enlace selectivo

- **Arca en runtime:** `std/arca` añade `arca::run(asset, args)`, que extrae el
  recurso a un directorio temporal privado `0700`, lo marca ejecutable solo
  durante la llamada, lo lanza con `argv` explícito sin shell, captura
  stdout/stderr y borra siempre el temporal. Sirve para scripts y ELF de Linux
  embebidos en el binario.
- **Procesos sin shell:** `std/process` añade `run_argv(programa, args)` y el
  rune `CommandResult` (`started`, `code`, `stdout`, `stderr`, `error`,
  `is_ok()`), con implementación C++ POSIX (`fork`/`execvp` y pipes con `poll`)
  y paridad en el runtime JS (`spawnSync` con `shell: false`).
- **Enlace selectivo:** `[native] linkage = "system" | "static-runtime" |
  "static"` en el proyecto raíz. `system` conserva el enlace por defecto;
  `static-runtime` añade `-static-libstdc++ -static-libgcc`; `static` usa
  `-static` y rechaza `shared_libs`. Solo host Linux admite políticas distintas
  de `system`; las bibliotecas `--lib`/`--cdylib` conservan `system` y las
  dependencias no pueden declarar `linkage` (E0310/E0810).
- **Diagnóstico de build:** `pengu build` en host Linux muestra
  `  dependencias:` con las bibliotecas dinámicas restantes según `ldd`, de
  forma informativa y best-effort.
- Tests nuevos/ampliados en `tests/e2e/arca_exec.test.ts`,
  `tests/std/advanced.test.ts`, `tests/e2e/js_std_parity.test.ts`,
  `tests/project/manifest.test.ts`, `tests/project/layers.test.ts`,
  `tests/driver/native_plan.test.ts` y `tests/e2e/native_deps.test.ts`.
  Documentación actualizada en `docs/arca.md`, `docs/packages.md`,
  `docs/stdlib.md`, `docs/cheatsheet.md`, `docs/errors.md`,
  `docs/platforms.md` y las referencias generadas de stdlib.

## Lenguaje 0.4.0 — palabras clave glyph / inscribe / mirror

- Renombradas las palabras clave `concept` → `glyph`, `impl` → `inscribe` y
  `descriptor` → `mirror` en el lexer, parser, checker, diagnósticos, ejemplos,
  tests y documentación. La sintaxis de usuarios pasa a ser
  `glyph Mostrable<T>`, `inscribe Mostrable for Punto` y `mirror<Usuario>`.
- Actualizada la gramática TextMate de la extensión de VS Code y su
  indentación para `glyph`, `inscribe` y `defer`; añadidos `Channel`,
  `ThreadPool` y `Task` a los tipos reconocidos.
- La versión de lenguaje sube a **0.4.0** por el cambio incompatible de
  palabras clave. El cambio de versión de herramienta no varía (0.1.0).

## Fase 1.3 — base LIR target-neutral y validación del plan de drops

- Nuevo `src/codegen/ir/` (`model.ts`, `lower.ts`, `validate.ts`): LIR
  target-neutral derivada solo de `VerifiedModule` (CFG, instrucciones,
  lugares, contratos y plan de drops por bloque), sin HIR ni AST.
- `lower_verified_to_lir` marca `codegen_blockers` explícitos para rvalues
  opacos, efectos sin operación y funciones `type_complete=false`;
  `validate_lir` con `require_codegen_ready` los rechaza antes de emitir.
- Tests `tests/codegen/lir.test.ts`: CFG/contratos, plan de drops adjunto,
  bloqueo de operaciones opacas y ausencia de dependencias de HIR/AST.
- Corregido el falso `E0610` de un `if` sin `else` en posición de valor
  (inicialización `none` antes del `branch` en el lowering).
- Documentación actualizada sobre el estado real: los emisores C++/JS todavía
  consumen la HIR estructural; LIR es la base para el siguiente corte y el plan
  de drops aún no se ejecuta instrucción por instrucción.
- Pendiente: eliminar la emisión HIR, completar lowering de todas las
  operaciones opacas y hacer que C++/JS emitan instrucciones LIR y planes de
  limpieza.

## Fase 1.2 — codegen desde VerifiedModule (HIR congelada)

- Nuevo `src/ir/semantic/hir.ts`: HIR tipada, validada y serializable dentro de
  `SemanticIrModule`/`VerifiedModule`, con tipos por nodo, destinos de métodos
  remapeados y utilidades de validación/fallo cerrado.
- El lowering congela la HIR desde la unidad tipada; el driver la entrega al
  codegen mediante `VerifiedModule.hir`. C++ y JS ya no importan el AST fuente
  ni la IR legacy en sus emisores.
- Eliminados la IR legacy (`src/ir/ir.ts`, `lower.ts`, `analysis.ts`,
  `summary.ts`, `index.ts`), el callback `ir`, `ir_diagnostics` y
  `lower_program`; `tests/ir/ir_cfg.test.ts` se retiró con la IR legacy.
- `tests/codegen/verified_hir.test.ts` cubre la unidad con HIR congelada, la
  independencia de mutaciones del AST, el fail-closed sin `VerifiedModule`, la
  validación del HIR y la ausencia de imports de AST/IR legacy en emisores.
- Documentación actualizada: flujo actual de arquitectura, estado de
  seguridad, migración de codegen y test de arquitectura.
- Pendiente explícito: lowering instruction-level HIR→target usando el CFG y
  planes de drops; serialización de obligaciones de la sesión dentro de la IR;
  compilación incremental por contratos e intérprete de toda la stdlib.

## Fase 1.1 — migración de E0601–E0609 al verificador único

- El checker de tipos ya no emite ningún diagnóstico de seguridad E0601–E0609
  ni conserva estado `moved`/`borrowed` en `VarInfo`. Las decisiones viven en
  `src/ir/semantic/security/` (movimientos, préstamos/regiones, `unsafe`,
  closures e hilos) sobre la sesión de verificación `src/ir/semantic/session.ts`.
- Taxonomía única: un lugar movido produce E0601; uno nunca inicializado o
  destruido produce E0610; un drop inválido produce E0611. Se elimina el
  solapamiento y la deduplicación por span; los diagnósticos de seguridad se
  incorporan a `VerifiedModule.diagnostics` y se publican una sola vez.
- `lower_semantic_unit` y el verificador reciben la vista tipada también cuando
  el llamante no pide conservar tipos; `check_program` verifica siempre. Los
  programas con errores previos de sintaxis/tipos no convierten una IR ambigua
  en un fallo interno; el código sin errores propaga `IrInternalError`.
- Pruebas nuevas `tests/ir/security_authority.test.ts`: los nueve códigos
  llegan desde el verificador al callback y al sink sin duplicados, el checker
  no contiene códigos ni campos de seguridad, y `ir_diagnostics:false` no
  silencia los diagnósticos de seguridad ya decididos.
- Documentación actualizada: `docs/architecture.md` (autoridad E0601–E0611),
  `docs/safety.md` §10, `docs/safety-migration.md` y `docs/errors.md` (E0601
  frente a E0610).
- Pendiente: serializar las obligaciones de la sesión dentro de la IR, consumo
  de la IR verificada por C++/JS, compilación incremental por contratos y
  ampliación del intérprete a toda la stdlib. El codegen sigue usando AST.

## Fase 1 — IR semántica, verificador único e intérprete de referencia

- Nueva IR semántica versionada y serializable en `src/ir/semantic/`
  (`pengu.semantic-ir` v1): IDs de función/símbolo/local/lugar/bloque, lugares
  con proyecciones (campo, tupla, índice, desreferenciado), CFG, instrucciones
  de `storage_live`/`storage_dead`/`init`/`assign`/`copy`/`move`/`drop`/`borrow`/
  `end_borrow`/`use`/`effect`/`suspend`, clasificación de seguridad y
  fronteras (`extern`, `raw`, `callback`, `static_mut`, `unsafe_block`).
- Unidad tipada del checker (`src/semantic/typed_unit.ts`) con firmas, tipos
  de parámetros y funciones explícitas; el mapa `ExprNode -> PenguType` queda
  como vista derivada.
- Validador estructural independiente con `IrInternalError` y volcado de IR;
  prohíbe `UNKNOWN` en funciones tipadas.
- Verificador único de seguridad: estado por lugar (inicialización,
  movimientos con proyecciones, drops), préstamos básicos, punto fijo con unión
  conservadora, planes de drops, diagnósticos E0610/E0611 y `VerifiedModule`
  opaco (marca de tipo y símbolo de runtime). El checker ya no usa la IR legacy
  para emitir E0610/E0611 ni deduplica diagnósticos por span; el callback `ir`
  legacy se conserva para codegen/LSP durante la transición.
- Resúmenes interprocedurales indexados por `FunctionId` con grafo de llamadas,
  SCC y punto fijo monótono (`compute_contracts`).
- Intérprete de referencia sobre IR verificada para el subconjunto puro, con
  límite de pasos, traza de drops y fallo cerrado ante `unsafe`, FFI, `await`,
  efectos opacos, préstamos en llamadas y funciones no verificadas.
- Tests nuevos `tests/ir/semantic_ir.test.ts`: serialización/rechazo de
  versión, validador estructural, `UNKNOWN` prohibido, uso tras movimiento en
  ramas, doble drop sintético, planes de drops, resúmenes por ID/SCC,
  intérprete, fail-closed, límite de pasos, diferencial E0610/E0611 frente a la
  IR legacy y no duplicación de diagnósticos.
- Documentación actualizada: `docs/architecture.md` (estado real de Fase 1),
  `docs/safety.md` (§9 y §10), `docs/safety-migration.md` y `docs/errors.md`.
- Pendiente explícito para el cierre de la migración: E0601–E0609 y el estado
  `moved`/`borrowed` del checker, consumo de la IR verificada por C++/JS,
  compilación incremental por contratos de módulo e intérprete de toda la
  stdlib. El codegen sigue emitiendo desde el AST.

## Fase 0 — contrato semántico y arquitectura de seguridad

- Nuevo `docs/architecture.md`: flujo oficial de compilación, distinción entre
  el flujo actual basado en AST y el objetivo basado en IR verificada,
  responsabilidades de cada etapa, autoridad única de seguridad, modelo de
  validez, contrato de módulos para compilación incremental, contratos de
  backend y alcance de plataformas/TCB.
- `docs/safety.md` enlaza la arquitectura normativa. No cambia el
  comportamiento del lenguaje ni se declara implementada ninguna garantía
  nueva.
- Test `tests/docs/architecture.test.ts` para mantener las decisiones y sus
  enlaces en la documentación.

## Fase 15.20 — ABI C estable para bibliotecas (Fase G)

- Las bibliotecas (`--lib`/`--staticlib`/`--cdylib`) generan envoltorios
  `extern "C"` para funciones públicas de la unidad de entrada con tipos
  primitivos, nombres estables `pengu_<nombre>` y captura de excepciones que
  termina con `abort_callback_panic` para no desbordar C.
- Se emite `libprogram.h` con `stdbool.h`/`stdint.h`/`stddef.h` y
  `--out libfoo.a` copia la cabecera como `libfoo.h`. `CompileResult` expone
  `c_header_path`.
- Test de enlace real desde C en `tests/e2e/library_build.test.ts`; cheatsheet
  actualizada. Pendiente de Fase G: compilación incremental por módulos,
  registro remoto y firmas.

## Fase 15.19 — bibliotecas C++ en `pengu build` (Fase G)

- `pengu build --lib` / `--staticlib` compilan el programa sin `main` a
  un objeto PIC y lo archivan como `libprogram.a`; `--cdylib` enlaza una
  biblioteca compartida `libprogram.so`. `--out` copia el artefacto final.
- `CompileOptions.library` (`"static" | "shared"`) participa en la clave de
  caché; la cabecera `pengu_rt.hpp` y el `module.cpp` siguen disponibles para
  `--emit-cpp` y depuración.
- Tests nuevos `tests/e2e/library_build.test.ts`; ayuda del CLI y cheatsheet
  actualizadas. Pendiente de la Fase G completa: exportación de ABI C estable,
  compilación incremental por módulos y bindings oficiales versionados.

## Fase 15.18 — paridad sistemática y TSan (Fase F)

- `tests/e2e/js_parity_systematic.test.ts` compara C++20 y JavaScript en
  `async`/`await`, aritmética comprobada/`wrapping_*`/`try_from`, propagación
  con `?` y closures/bucles.
- CI: nuevo job `thread-sanitizer` con `-fsanitize=thread` sobre la suite de
  concurrencia; `native-macos` amplía la cobertura a refs almacenadas,
  seguridad de hilos, `Channel`/`ThreadPool`/`async` C++; Windows añade el
  checker de seguridad y el fuzzing determinista a su cobertura portable.
- `docs/testing.md` y `docs/safety.md` actualizados; se documenta que el
  runtime nativo Windows sigue sin verificación completa.

## Fase 15.17 — TCB, auditoría JSON y pánico seguro en callbacks (Fase E)

- Los adaptadores de callbacks PenguScript invocados desde C capturan
  excepciones y llaman a `::pengu::abort_callback_panic`, que imprime
  `panic: <mensaje>` en stderr y termina con `std::abort()`; una excepción no
  desenrolla a través de un marco C.
- `pengu audit --unsafe --json` emite el inventario estructurado del TCB
  (`ok`, `package`, `lock`, `binding`, `unsafe.forbidden/count/uses` con
  archivo, línea y texto) y mantiene el rechazo de usos en paquetes puros.
- Tests nuevos en `tests/packages/audit.test.ts` y `tests/e2e/ffi.test.ts`;
  documentación actualizada en `docs/safety.md`, `docs/ffi.md`,
  `docs/cheatsheet.md` y ayuda del CLI.

## Fase 15.16 — tareas y async/await en C++ (Fase D completa)

- Nuevo runtime `::pengu::Task<T>`/`Task<void>` respaldado por
  `std::shared_future`: `get()`/`wait()` y propagación de excepciones.
- `async`/`await` en C++: funciones, lambdas, métodos `enchanting` y `main`
  asíncrono devuelven `Task<T>`; `await` se emite como `.get()`. El cuerpo se
  evalúa eager al crear la tarea, sin suspender el hilo llamante ni capturar
  referencias a locales que sobrevivan a la llamada.
- `ThreadPool.submit(fn)` infiere el resultado y devuelve `Task<T>` (o
  `Task<void>`); `await tarea` espera el resultado y `submit`/`Task` están
  integrados en el checker.
- `shared<condition_variable>` y `shared<mutex>` construyen el objeto
  directamente en el puntero compartido sin copiarlo.
- Tests nuevos `tests/e2e/cpp_async.test.ts`; `tests/e2e/js_async.test.ts`
  verifica ahora que C++ también ejecuta `async`/`await`. Documentación
  actualizada en `docs/safety.md`, `docs/cheatsheet.md`, `docs/javascript.md`
  y `docs/errors.md`.

## Fase 15.15 — concurrencia C++ de Fase D

- Nuevo tipo incorporado `Channel<T>` con `send`, `recv`, `try_recv` y
  `close`; cola interna sincronizada, `Send`/`Sync` si `T: Send` y pánico
  controlado al recibir sobre un canal cerrado.
- Nuevo tipo incorporado `ThreadPool(n)` con `submit(() -> void ...)`,
  `shutdown()` y alias `join()`; los hilos del pool se unen al destruir y el
  pool no cruza hilos por captura.
- `condition_variable` añade `notify_one`, `notify_all` y `wait(guard)`:
  libera la `MutexGuard<T>` durante la espera y la rebloquea al despertar.
- Codegen C++ del constructor `shared<condition_variable>(...)` y de
  `condition_variable.wait` con guardas; tests checker/e2e nuevos en
  `tests/checker/concurrency_phase_d.test.ts` y
  `tests/e2e/concurrency_phase_d.test.ts`; documentación actualizada en
  `docs/safety.md`.

## Fase 15.14 — refs almacenadas con wrapper de región (Fase C)

- Las referencias pueden almacenarse en campos de runes, contenedores
  (`vector<ref<T>>`, `optional<ref<T>>`) y payloads de omens. `E0605` deja de
  rechazarlas por posición y pasa a comprobar la región léxica y los orígenes
  interprocedurales; `binds_borrow` y `collect_sources` mantienen el préstamo
  persistente también para literales de contenedor.
- Nueva representación C++ `::pengu::Ref<T>` (copiable y reasignable) en
  `runtime_source.ts`/`cpp_types.ts`; el acceso a miembros, índices, llamadas
  y `raw` desenvuelve con `.get()`, y `ref()`/`&` construyen el wrapper.
- Tests nuevos `tests/e2e/stored_refs.test.ts` y casos de almacenamiento y
  préstamo en `tests/checker/ref_origins.test.ts`; documentación actualizada en
  `docs/cheatsheet.md`, `docs/errors.md` y `docs/safety.md`.

## Fase 15.13 — resúmenes interprocedurales de regiones (Fase C)

- `check_ref_binding_region` en `src/semantic/loans.ts` propaga la región a
  través de llamadas que devuelven `ref<T>`: usa los orígenes calculados por
  `origin_of`/`record_call_origins` para rechazar con `E0605` una referencia
  ligada a un lugar de un ámbito más interno aunque la devuelva una función.
- Prueba adversarial interprocedural en `tests/checker/ref_origins.test.ts`.
- `docs/safety.md` actualiza la evidencia y mantiene documentado que las refs
  almacenadas siguen rechazadas con `E0605`.

## Fase 15.12 — regiones léxicas inferidas (Fase C, inicio)

- El checker infiere una región léxica para cada variable (`Scope.depth` y
  `VarInfo.region`) y comprueba en declaraciones, asignaciones y tuplas que una
  referencia no apunte a una variable de un ámbito más interno (`E0605`).
- Nueva comprobación `check_ref_binding_region` en `src/semantic/loans.ts`;
  las referencias internas a variables externas y las reasignaciones dentro del
  mismo ámbito siguen siendo válidas.
- Pruebas nuevas en `tests/checker/ref_origins.test.ts`; `docs/safety.md`
  actualiza la fila de regiones. Las refs almacenadas en runes/contenedores y
  los resúmenes interprocedurales de regiones siguen pendientes.

## Fase 15.11 — resúmenes interprocedurales y diagnósticos IR conectados (Fase B)

- Nuevo `src/ir/summary.ts`: resúmenes de funciones con parámetros consumidos,
  préstamos compartidos/mutables propagados por punto fijo a través de llamadas
  del módulo; `apply_summaries` inserta los movimientos interprocedurales de
  argumentos `unique<T>` o consumidos y `prepare_module` es idempotente.
- La IR registra las llamadas de cada efecto (`IrEffect.calls`) con el modo de
  cada argumento; los resúmenes alimentan el análisis de inicialización,
  movimientos y drops.
- `check_program`/`check_loaded_module` ejecutan la IR cuando el checker tiene
  mapa de tipos, añaden la opción `ir` para entregar la IR preparada y traducen
  E0610/E0611 al sink sin duplicar diagnósticos E060x del checker. El driver
  guarda la IR en `ProgramUnit.ir` para que el codegen pueda consumirla.
- Nuevas pruebas en `tests/ir/ir_cfg.test.ts` (propagación de consumo,
  idempotencia y conexión con el sink del checker); `docs/safety.md` actualiza
  la fila de CFG.

## Fase 15.10 — IR tipada, CFG y análisis de drops (Fase B, núcleo)

- Nuevo `src/ir/`: IR tipada (`IrFunction`, bloques básicos, instrucciones,
  terminadores), lowering de funciones, `if`, `while`, `repeat`, `for`, `do`,
  `switch`/`match`, movimientos y drops explícitos en orden inverso.
- Análisis de alcanzabilidad, predecesores, dominadores, inicialización
  definitiva, movimientos y drops condicionados; diagnósticos internos E0610
  (`uninitialized_use`) y E0611 (`invalid_drop`) añadidos al catálogo.
- Tests `tests/ir/ir_cfg.test.ts`; `docs/safety.md` actualiza la evidencia.
  El codegen aún no consume la IR y quedan resúmenes interprocedurales.

## Fase 15.9 — línea base y diagnósticos dorados (Fase A)

- Añadido `tests/checker/diagnostics_golden.test.ts`: fija código, mensaje y
  disparador estable de E0601–E0609; detecta que E0604
  (`mutation_during_iteration`) se emitía como E0602 y lo corrige.
- `docs/safety.md` documenta evidencia y fase objetivo por fila del estado de
  implementación; nuevo `docs/safety-migration.md` con política de versiones,
  compatibilidad y migración de las fases B–G.

## Fase 15.8 — lenguaje 0.3.0

- La versión de lenguaje sube a **0.3.0** (`src/version.ts`): contrato de
  seguridad, guardas de sincronización, `T::wrapping_*`, FFI solo en `unsafe`,
  `pengu audit --unsafe` y `unsafe impl Send/Sync`.
- Se actualizan README, cheatsheet, `docs/stdlib.md` y el generador de
  `docs/stdlib_api.md`; la versión del toolchain sigue siendo 0.1.0.

## Fase 15.7 — paridad JavaScript de aritmética y conversiones

- El backend JavaScript emite `rt.checked_int` para suma, resta,
  multiplicación, división, módulo, negación y desplazamientos enteros:
  overflow, división por cero y desplazamientos fuera de rango hacen panic
  igual que C++.
- `T::try_from` en JavaScript usa `rt.try_int` y devuelve `null` fuera de rango
  o para valores no enteros/finitos, en vez de normalizar en silencio.
- Nuevas pruebas de paridad C++/JavaScript para overflow, wrap explícito y
  `try_from`; documentado en `docs/javascript.md` y `docs/safety.md`.
- `PENGU_CXXFLAGS`/`PENGU_CFLAGS` permiten pasar flags extra a C++/C; CI añade
  un job con ASan/UBSan y `bun run test:fuzz` ejecuta un fuzzer determinista
  del parser/checker (300 programas).
- CI añade un job nativo en macOS para flujo, aritmética y guardas; Windows
  mantiene cobertura portable.
- Pendiente de fase 7: versión de lenguaje 0.3.0.

## Fase 15.4 — `shared<T>` inmutable y guardas de sincronización

- `shared<T>` deja de exponer `set` y `get_mut`: solo permite lectura con
  `get() -> ref<T>`. La mutación compartida se hace con `std/memory` y los
  nuevos tipos incorporados `Mutex<T>` y `RwLock<T>`, cuyas guardas RAII
  (`MutexGuard<T>`, `RwLockReadGuard<T>`, `RwLockWriteGuard<T>`) son préstamos
  exclusivos o compartidos (`E0602`) y no son `Send`/`Sync`.
- `Mutex<T>` y `RwLock<T>` se implementan como plantillas C++ auditadas en el
  runtime; `shared<Mutex<T>>`/`shared<RwLock<T>>` son `Send`/`Sync` cuando `T`
  es `Send`. Las guardas de solo lectura no exponen `get_mut`/`set`.
- Se actualizan `packages/tinta` (pool compartido con `shared<Mutex<...>>`),
  ejemplos, tests de checker/e2e (`sync_guards`), documentación y
  `docs/stdlib_api.md`.
- `unsafe impl Send/Sync for Rune` registra auto traits manuales auditados;
  `impl Send/Sync` sin `unsafe` es `E0603`.

## Fase 15.6 — FFI y bindings solo en `unsafe`

- **Llamadas `extern`:** `check_unsafe_call` exige `E0603` para cualquier
  función `extern "C"` del módulo o importada de un binding, aunque la firma
  no se haya declarado `unsafe`. Los shims de los paquetes `cpp`/`hybrid`
  (`tinta`, `sello-aes`, `sello-sign`, `sello-tls`, `bruma-yaml`) envuelven sus
  llamadas nativas en bloques `unsafe` internos; la API pública sigue sin
  exponerlos.
- **`pengu audit --unsafe`:** inventaría con archivo y línea cada uso de
  `unsafe`, `extern`, `raw<T>` y `get_unchecked` sin contar comentarios. Un
  paquete `kind = "pengu"` con cualquiera de ellos falla la auditoría;
  `--unsafe` muestra el inventario de los paquetes nativos.
- **Tests y documentación:** se actualizan `tests/e2e/ffi.test.ts`,
  `tests/checker/callbacks.test.ts`, `tests/regression/f3.test.ts`, bindgen,
  link y auditoría; `docs/ffi.md`, cheatsheet y `docs/safety.md` describen el
  contrato.

## Fase 15.5 — aritmética unsigned comprobada y wrap explícito

- **Overflow sin signo:** `checked_add`, `checked_sub`, `checked_mul`,
  `checked_neg` y `checked_shl` del runtime C++ comprueban también los tipos
  sin signo; negar un unsigned distinto de cero y desplazar bits fuera del
  ancho hacen `panic` en vez de envolver silenciosamente. La división y el
  resto mantienen sus comprobaciones de cero y de mínimo/-1.
- **Wrap explícito:** nuevas operaciones estáticas
  `T::wrapping_add`, `T::wrapping_sub`, `T::wrapping_mul`, `T::wrapping_neg`,
  `T::wrapping_shl` y `T::wrapping_shr` para cualquier entero primitivo, con
  comprobación de tipos, codegen C++ (`::pengu::wrapping_*`) y codegen JS
  (`rt.wrap_int` con `BigInt.asIntN`/`asUintN` y normalización exacta).
- **Tests y documentación:** `tests/e2e/arithmetic.test.ts` cubre el pánico de
  overflow unsigned y el wrap explícito; la paridad C++/JS de las seis
  operaciones se prueba en `tests/e2e/js_parity.test.ts`. Se actualizan
  `docs/cheatsheet.md`, `docs/safety.md` y la tabla de estado.

Todos los cambios relevantes de este proyecto se documentan aquí. El formato
sigue [Keep a Changelog](https://keepachangelog.com/es/1.0.0/) y el proyecto usa
[versionado semántico](https://semver.org/lang/es/).

## Fase 15.3 — exclusividad de préstamos

- **Préstamos compartidos XOR mutable:** `Borrow` distingue modo compartido y
  mutable. `ensure_can_borrow` rechaza con `E0602` un préstamo mutable si hay
  otro activo y un compartido si existe uno mutable; dos compartidos coexisten.
- **Préstamos persistentes y temporales:** un `ref(x)`/`mut ref(x)` o `&x`
  ligado a una variable registra un préstamo hasta cerrar su ámbito
  (`src/semantic/loans.ts`), mientras que un préstamo pasado como argumento
  solo se comprueba durante la llamada. `mut ref(x)` se reconoce aunque el
  `mut` viva en el argumento externo y no en el `CallNode` de `ref`.
- **Tests:** `tests/checker/ref_origins.test.ts` cubre conflictos compartido /
  mutable, bloqueo de mutación y reasignación bajo préstamo, `&x` compartido y
  llamadas consecutivas con `mut ref(x)`. El contrato marca la Fase 3 como
  parcial hasta completar regiones y referencias almacenadas.

## Fase 15.1–15.2 — flujo de movimientos

- **Análisis de flujo:** `src/semantic/flow.ts` mantiene instantáneas de
  movimiento por camino. `if`, `switch`, `match` y bucles analizan cada rama
  desde el estado previo y unen solo caminos alcanzables; `return`, `break` y
  `continue` cierran el camino. Un valor queda movido tras la unión si lo está
  en cualquier camino que llega.
- **Reasignación:** una variable `mut` de tipo `unique<T>` puede recibir un
  valor nuevo después de moverla; el checker limpia el estado de movimiento y
  el backend C++ destruye el contenido anterior al asignar.
- **Tests:** `tests/checker/flow.test.ts` cubre ramas, retornos, reasignación
  y bucles; `tests/e2e/flow.test.ts` compila y ejecuta la reasignación de un
  `unique<T>`. El contrato marca estas áreas como parciales hasta completar la
  IR/CFG y las garantías restantes.

## Fase 15.0 — contrato de seguridad

- **Especificación normativa:** se añade `docs/safety.md` con el contrato del
  subconjunto seguro (memoria, propiedad, préstamos y regiones, inicialización,
  aritmética, conversiones, concurrencia, `unsafe`/FFI, JS y TCB), la tabla de
  diagnóstico asociada y el inventario inicial de fronteras de confianza.
- **Línea base honesta:** el documento separa las garantías vigentes del
  objetivo 0.3.0 y no presenta como implementadas las áreas que se cierran en
  las fases 1–7. `README.md` enlaza el contrato.
- **Tests:** `tests/docs/safety.test.ts` fija la presencia del contrato, sus
  secciones obligatorias y la ausencia de promesas de características que aún
  figuran como objetivo.

## Fase 14.K — `Send`/`Sync` y transferencia de `unique<T>` a hilos

- **Auto traits `Send`/`Sync`:** sustituyen a la regla `ThreadSafe` en el
  checker y pueden usarse en `needs` (`<T needs Send, Sync>`). Matriz
  estructural: contenedores elementwise, runes derivados de campos/herencia,
  `unique<T>` Send si `T` es Send y nunca Sync, `shared<T>`/`weak<T>`
  Send+Sync solo para primitivas de sincronización, y `File`/`MappedFile`,
  `raw`, `ref`, `function`, `any` y vistas rechazados.
- **Capturas de `thread`:** las capturas por copia exigen `Send`; en una
  lambda genérica se permite si el `needs` activo incluye `Send`. Una captura
  directa de `unique<T>` se mueve a la lambda (`[x = std::move(x)]`, lambda
  `mutable`), marca el binding original como movido (`E0601`) y exige Send
  (`E0609`). `ref<T>`/`@` siguen siendo `E0607`.
- **`std/memory`:** `unique<T>` y `shared<T>` añaden `mut get_mut -> mut ref<T>`
  para mutar el contenido con sincronización interior (por ejemplo
  `shared<atomic<T>>`). Los atómicos a través de `ref<atomic<T>>` conservan su
  mutabilidad interior en el checker.
- **Ejemplo y documentación:** `examples/189_threads` (solo C++) muestra
  `shared<atomic<int>>`, `fetch_add`, `join` y mover un `unique<T>` a un hilo;
  se actualizan cheatsheet, errores, índice de ejemplos, API generada de
  stdlib y este changelog.
- **Tests:** se amplía `tests/checker/thread_safety.test.ts` con `needs
  Send`/`Sync`, capturas genéricas, `shared<vector>` rechazado, `unique<int>`
  Send no Sync, runes derivados y `E0601`; se añade prueba e2e C++ de movimiento
  de `unique<T>` a un hilo. `tests/docs/snippets.test.ts` actualiza sus
  comprobaciones y compila en CI el ejemplo de hilos de la cheatsheet.

## Fase 14.J — E/S de sistema controlada

- **`std/file`:** nuevos intrínsecos y métodos seguros para motores
  persistentes: `sync`/`sync_data` (`fsync`/`fdatasync`), `size`,
  `read_at`/`write_at` posicionales, `truncate`, bloqueos advisory
  (`lock_exclusive`, `try_lock_exclusive`, `lock_shared`, `unlock`) y
  `map`/`MappedFile` para memoria mapeada con rangos comprobados.
- **Runtime C++:** implementación POSIX/Windows con `pread`/`pwrite`,
  `ftruncate`, `flock`/`LockFileEx`, `mmap`/`MapViewOfFile`, `msync`/
  `FlushViewOfFile` y registro de tokens de mapeo; nunca expone punteros
  crudos ni permite accesos fuera de rango. Windows usa `_commit`,
  `_chsize_s` y las APIs de bloqueo/mapeo nativas.
- **Runtime JavaScript:** el subconjunto portable (`sync`, `size`, `read_at`,
  `write_at`, `truncate`) se implementa con `node:fs` y mantiene paridad con
  C++; los bloqueos y `mmap` fallan de forma limpia (`false`/`none`) y se
  documentan como solo C++. Se corrige además `file::open` en JS para mapear
  correctamente modos `r+`/`w+`/`a+` y devolver `0` en fallo como C++.
- **Ejemplo, documentación y tests:** `examples/187_system_io` (portable
  C++/JS), `examples/188_mmap_locks` (solo C++), se actualizan el índice de
  ejemplos, la paridad, la cheatsheet, `docs/stdlib.md`, la API generada y el
  bundle embebido; se añade `tests/std/system_io.test.ts` con pruebas reales
  de acceso aleatorio, truncado, `fsync`, `mmap`, validación de rangos,
  bloqueos y paridad portable.

## Fase 14.I — descriptores de campos de runes

- **Lenguaje:** nueva expresión `descriptor<Rune>` que produce un tuple
  estático de `FieldDescriptor<Rune, V>`, uno por cada campo visible del rune
  en orden de declaración (primero los heredados). Los descriptores exponen
  `name`, `type_name`, `get(objeto)` y `set(mut objeto, valor)`, con tipos
  comprobados en compilación y sin reflexión dinámica.
- **Checker:** resuelve el rune, sustituye sigilos genéricos, omite campos
  privados de otros realms, rechaza meldes/no-runes con `E0523` y guarda el
  resultado en el módulo para los codegens. `set` reutiliza el contrato `mut`
  de parámetros (`E0406`).
- **Codegen C++ y JavaScript:** C++ añade `::pengu::FieldDescriptor<T, V>` con
  accesores generados; JS emite objetos con `get`/`set`, `name` y
  `type_name`, con clonado de valores cuando corresponde. Ambos backends
  tienen paridad en el ejemplo.
- **Ejemplo, documentación y tests:** se añade `examples/185_descriptors` con
  lectura, escritura e hidratación de un modelo, se actualizan README,
  cheatsheet, catálogo de errores (`E0523`) y paridad; se añade
  `tests/checker/descriptors.test.ts`.

## Fase 14.H — protocolo de iterables personalizados

- **Checker:** `for x in valor` y las comprensiones detectan el protocolo
  `iter() -> Iterador` + `next() -> T?` en runes definidos por el usuario.
  Valida firmas, que `iter` no sea `mut`, que `next` devuelva un opcional y que
  el iterable personalizado use una sola variable; los fallos son `E0522`. Los
  métodos privados del protocolo siguen las reglas de visibilidad (`E0405`).
- **Codegen C++:** emite un cursor local (`auto it = valor.iter()`) y un bucle
  `while` que llama a `next()` y desenvuelve el opcional, conservando
  `break`/`break valor`/`else` y las comprensiones. Los métodos de rune que
  devuelven otro rune se ordenan ahora topológicamente para que el tipo esté
  completo en C++.
- **Codegen JavaScript:** emite el mismo bucle con `iter()`/`next()` sobre los
  métodos de prototipo y mantiene `break`/`else` y las comprensiones.
- **Ejemplo y documentación:** `examples/175_iterators` implementa un rango
  perezoso con cursor mutable, usado en `for`, comprensión y `break valor`;
  se actualizan índice de ejemplos, paridad C++/JS, cheatsheet y errores.
- **Tests:** `tests/checker/iterators.test.ts` cubre el protocolo válido,
  ausencia de `iter`, retorno inválido, cursor sin `next`, `next` no opcional,
  `iter mut`, dos variables en `for`/comprensión y visibilidad privada.

## Fase 14.G — conceptos definidos por usuario e `impl`

- **Parser y AST:** nuevas declaraciones `concept Nombre<T>` con requisitos de
  métodos y composición mediante `needs`, y `impl Concepto for Rune` con los
  métodos que satisfacen el concepto. `needs` e `impl` aceptan conceptos
  cualificados (`alias::Concepto`).
- **Metadatos y checker:** los conceptos guardan requisitos, capacidades
  `needs` e implementaciones por tipo; `impl` registra sus métodos en el rune.
  Se comprueban requisitos faltantes, firmas incompatibles, métodos extra,
  conceptos inexistentes y capacidades compuestas, con `E0521` y `E0513`. Los
  cuerpos genéricos pueden llamar a los métodos exigidos por sus conceptos.
- **Codegen:** los métodos de `impl` se emiten como métodos del rune en C++ y
  como funciones libres más métodos de prototipo en JavaScript, lo que permite
  la llamada dinámica desde genéricos en ambos backends.
- **Ejemplo y documentación:** `examples/145_concepts` demuestra dos conceptos,
  implementaciones en dos runes y funciones genéricas; se actualizan el índice
  de ejemplos, la paridad C++/JS, la cheatsheet y el catálogo de errores.
- **Tests:** `tests/checker/concepts.test.ts` cubre parser, impl válido,
  ausencia de implementación, requisitos/firmas/extra, conceptos compuestos,
  `mut` rechazado, objetivo no rune e importación entre realms.

## Fase 14.F — visibilidad privada de realm

- **Parser y AST:** nuevo modificador opt-in `private` para funciones,
  constantes, `static mut`, runes, omens, echoes, seals, campos,
  constructores y métodos `enchanting`; `private realm` y `private destructor`
  son `E0208`.
- **Metadatos y checker:** campos, métodos, constructores, runes, omens y
  aliases recuerdan su realm de origen y si son privados. El acceso desde otro
  realm se rechaza con `E0405` en rutas `alias::simbolo`, imports selectivos,
  campos, métodos, constructores, métodos enhechizados y escritura de campos.
  Los archivos del mismo realm, incluido un realm reabierto, comparten sus
  símbolos privados.
- **Ejemplo y documentación:** `examples/155_visibility` muestra una API
  pública mínima con campos, constructor, función, constante y método
  privados; se actualizan el índice de ejemplos, la paridad C++/JS, la
  cheatsheet y el catálogo de errores.
- **Tests:** `tests/checker/private.test.ts` cubre flags del parser, acceso
  interno, rechazo entre realms, constructor/campos/métodos privados, imports
  selectivos, realms reabiertos, `enchanting` privado y errores de sintaxis.

## Fase 14.E — propagación de errores y ausencias con `?`

- **Parser y AST:** nuevo postfijo `expr?` para `Result<T, E>` y opcionales.
- **Checker:** verifica que `?` se use en una función/lambda con retorno
  compatible; propaga el mismo tipo de error o `none`, evalúa el operando una
  vez y rechaza `?` dentro de `defer` (`E0209`) o sobre tipos no propagables
  (`E0520`).
- **Codegen C++ y JavaScript:** señales internas de propagación capturadas en
  la frontera de funciones, métodos y lambdas; la salida anticipada ejecuta
  `defer` y destructores mediante RAII/`try/finally`.
- **Ejemplo y documentación:** se añade `examples/045_try_propagation` para
  `Result` y opcionales; se actualizan índice de ejemplos, paridad C++/JS,
  cheatsheet y catálogo de errores (`E0520`).
- **Tests:** se añade `tests/checker/try_propagation.test.ts` con propagación
  válida, errores de tipo, retorno incompatible, error distinto y `defer`.

## Fase 14.D — limpieza diferida con `defer`

- **Parser y AST:** nueva sentencia `defer expr` y `defer` con bloque
  indentado; el cuerpo se normaliza a un bloque y se registra en el ámbito
  léxico actual.
- **Checker:** comprueba el cuerpo en un ámbito hijo, prohíbe `return` dentro,
  `break`/`continue` que salgan del defer y defers anidados (`E0209`); impide
  mover valores externos dentro del defer (`E0209`) y mover una variable usada
  por un defer activo antes de que se ejecute (`E0601`).
- **Codegen C++:** guard RAII `::pengu::DeferGuard` con capturas explícitas de
  los locales usados, incluido `this`/`self`; se destruye en LIFO junto a los
  locales del ámbito.
- **Codegen JavaScript:** pila de limpieza por ámbito con `try/finally`, donde
  `defer` y destructores se registran en orden de declaración y se ejecutan al
  revés; soporta `await` dentro de un defer en funciones `async`.
- **Ejemplo y documentación:** se añade `examples/165_defer` con acciones en
  línea, bloque, `return` y destructores intercalados; se actualizan el índice
  de ejemplos, la paridad C++/JS, la cheatsheet y el catálogo de errores
  (`E0209`).
- **Tests:** se añade `tests/checker/defer.test.ts` para sintaxis, control,
  anidamiento y movimiento de valores; el ejemplo se ejecuta en C++ y JS con
  salida idéntica.

## Fase 14.C — comparaciones encadenadas

- **Parser y AST:** las comparaciones de orden (`<`, `<=`, `>`, `>=`) se
  agrupan en un nodo `chained_compare` con operandos y operadores. `==`, `!=`,
  `in` y `<=>` no se encadenan; los paréntesis siguen agrupando.
- **Checker:** valida cada par adyacente con las mismas reglas de orden que
  una comparación binaria y devuelve `bool`.
- **Codegen C++ y JavaScript:** evalúan cada operando una sola vez, de
  izquierda a derecha, manteniendo el valor medio en una temporal y
  cortocircuitando en cuanto un par falla.
- **Ejemplo y documentación:** se añade `examples/035_chained_comparisons` con
  cadenas, precedencia y contador de llamadas; se actualizan el índice de
  ejemplos, la paridad C++/JS y la cheatsheet.
- **Tests:** se añade `tests/checker/chained_comparison.test.ts` para cadenas
  válidas, aritmética en extremos, tipos no comparables, precedencia con `==`
  y paréntesis.

## Fase 14.B — claves de mapa y shorthand

- **Parser:** los literales de mapa distinguen claves desnudas de claves
  calculadas. Un identificador o palabra clave antes de `:` se convierte en
  cadena (`{host: "localhost"}`); `[expr]` usa el valor de la expresión como
  clave; `{nombre}` expande a `{"nombre": nombre}` y puede mezclarse con
  entradas explícitas.
- **Comprehensions:** la clave de una comprehension de mapa sigue siendo una
  expresión (`{x: x * x for x in xs}`), no azúcar de cadena.
- **Ejemplo y documentación:** se añade `examples/215_map_shorthand` con
  claves de cadena, calculadas y shorthand; se actualizan el índice de
  ejemplos, la paridad C++/JS y la sección de literales de mapa de la
  cheatsheet.
- **Tests:** se añade `tests/checker/map_shorthand.test.ts` para claves
  desnudas, palabras clave, claves calculadas, shorthand, variables
  inexistentes y comprehensions.

## Fase 14.A — valores por defecto completos

- **Checker:** los parámetros con valor por defecto exigen que todos los
  parámetros fijos posteriores también lo tengan; el variádico final queda
  exento. Se rechazan defaults en `mut`, `ref<T>`, variádicos, `extern` y
  callbacks. Un parámetro sin anotación infiere su tipo desde el default usando
  los parámetros anteriores; si el default es ambiguo se reporta `E0508` con
  una nota para anotar el tipo. Los defaults se comprueban en orden y pueden
  referirse a parámetros anteriores.
- **Metadatos:** el checker prepara las firmas antes de comprobar los cuerpos,
  incluso entre archivos del mismo realm. Los constructores conservan su
  aridad mínima y los métodos/constructores con defaults participan en la
  inferencia de tipos.
- **Codegen C++:** cada parámetro con default se recibe como
  `std::optional<T>` y se descodifica perezosamente en el cuerpo, en orden de
  declaración. Las llamadas directas rellenan los huecos con `std::nullopt`;
  los constructores con defaults siguen siendo construibles sin argumentos.
  Funciones, métodos, constructores, enchantings y lambdas usan el mismo
  modelo, incluidos los tipos move-only.
- **Codegen JavaScript:** se usa `undefined` como centinela y se descodifican
  los defaults dentro del cuerpo, después de declarar los parámetros. Así las
  expresiones pueden referirse a parámetros anteriores y no se evalúan si el
  argumento se proporciona.
- **Ejemplo y documentación:** se añade `examples/075_defaults` (funciones,
  inferencia, constructores, métodos y lambdas), se actualiza el índice y la
  lista de paridad C++/JS, y la cheatsheet documenta las reglas reales,
  incluidos los defaults opcionales explícitos.
- **Tests:** se añade `tests/checker/defaults.test.ts` para orden, inferencia,
  ambigüedad, variádicos, opcionales, callbacks y constructores; el ejemplo
  nuevo se ejecuta en C++ y JavaScript con salida idéntica.

## Fase 13.I — catálogo ordenado de ejemplos y huecos del lenguaje

- **Catálogo:** los 19 ejemplos existentes se renumeran con prefijo de tres
  dígitos en pasos de 10 (`010_hello` … `250_cli_tool`) y las integraciones de
  fase pasan a `900_f10_integration` y `910_f11_integration`. Se añade
  `examples/README.md` con el índice, las bandas, las reglas de nombres y el
  checklist para agregar ejemplos.
- **Ejemplos nuevos:** `040_control_expressions` (condicionales como valor,
  `unless`, `switch`, `do`), `050_loop_expressions` (`break` con valor,
  `for ... else`), `060_comprehensions` (rango, anidadas, índice, map y set),
  `080_closures` (funciones de orden superior y captura por copia),
  `090_variadics` (variádicos, spread y `any`), `140_sigils` (genéricos,
  `needs` e instanciación explícita), `170_shared_weak` y `180_unsafe`.
- **Paridad:** se corrigen dos divergencias del backend JavaScript: un `if`
  sin `else` en posición de valor ahora produce `none`, y una comprehension
  con índice sobre un vector recorre por posición en vez de destructuring.
  Ambos casos tienen test de regresión; `170_shared_weak` y `180_unsafe`
  quedan documentados como solo C++.
- **Documentación honesta:** la cheatsheet deja de prometer `while`/`until`/
  `repeat ... else`, la forma numérica de comprehensions y `seal Wrapper<T> = T`
  como si estuvieran implementados en 0.1.0. También corrige el ejemplo de map
  comprehension y el acceso a campos de `shared<T>`, que se hace con `.get()` y
  `.set()`.
- **Tests:** el e2e de ejemplos descubre los nuevos directorios, la lista de
  paridad cubre 23 ejemplos y las pruebas de paquetes, proyecto, std y release
  apuntan a las rutas renombradas.

## Fase 13.H — ejemplo completo de pipes y referencias

- **Ejemplo:** `examples/pipes_showcase/main.pengu` reúne una runa con métodos
  `mut` que devuelven `mut ref<Account>` y usan `return @`, un método de lectura
  que devuelve `ref<Account>`, cadenas en una y varias líneas, y pipes de
  funciones libres y de realm (`math::abs`).
- **Paridad:** el ejemplo compila y se ejecuta en C++ y JavaScript; el test e2e
  comprueba las mismas líneas de salida en ambos backends.
- **Documentación:** README y cheatsheet enlazan el ejemplo y explican la
  diferencia entre valor, `ref` y `mut ref`, además de las reglas de `pipe`.
- **Regresión de precedencia:** un pipe se aplica a la expresión completa, no
  solo al operando de un unario o de una suma. `-12.5 pipe math::abs()` da
  `12.5`; hay tests de parser para ambos casos.

## Fase 13.G — LSP para cadenas y referencias

- **Completion multilínea:** cuando el cursor está en una línea indentada que
  empieza por `.`, el servidor resuelve el tipo de la última expresión de la
  línea anterior y ofrece sus miembros, en lugar de buscar un receptor vacío en
  la misma línea.
- **`ref` y `mut ref`:** un `ref<T>` inmutable filtra los métodos `mut` de
  usuario; los valores mutables y los `mut ref<T>` los conservan. Los métodos
  enhechizados también respetan el filtro.
- **Hover/documentación:** `docs/lsp.md` documenta el completion multilínea y el
  filtrado; las firmas siguen mostrando `ref<T>`/`mut ref<T>` mediante
  `type_display`.
- **Tests:** tres casos LSP para cadena normal, `ref` inmutable y `mut ref`, más
  los tests existentes de miembros, paquetes y navegación.

## Fase 13.F — pipes de funciones

- **Sintaxis:** una expresión puede continuar en líneas indentadas que empiezan
  por `pipe funcion(...)`; `pipe` es contextual y no reserva el identificador a
  nivel global. Solo se aceptan funciones libres o de realm.
- **Desugaring:** `x pipe f(a, b)` se convierte en `f(x, a, b)`. El valor anterior
  entra como primer argumento y el resto conserva su orden. No hay AST ni
  runtime nuevos; el checker y ambos backends ven una llamada normal.
- **Seguridad:** no se inserta `mut` ni `ref()` automáticamente. Un primer
  parámetro `mut` falla con `E0406`; los desajustes de tipo y aridad usan
  `E0501`/`E0504`. `pipe obj.metodo()` y la mezcla con `.metodo()` se rechazan.
- **Tests:** parser para una y varias líneas, funciones de realm, `return`,
  llamada normal a una función llamada `pipe`, métodos y mezcla; e2e C++ y JS
  con encadenamiento de dos funciones y comprobaciones de error.
- **Documentación:** cheatsheet con la equivalencia, límites y la regla de no
  insertar `mut`/`ref`; `docs/errors.md` ya describe `E0406` para este caso.

## Fase 13.E — retornos por referencia y `return @`

- **Tres modos explícitos:** `-> T` conserva el retorno por valor; `-> ref<T>`
  devuelve una referencia de solo lectura; `-> mut ref<T>` devuelve una
  referencia mutable. `return @` se acepta como azúcar contextual para los dos
  últimos y sigue siendo un valor normal para `-> T`.
- **Seguridad:** `mut ref<T>` solo puede salir de un método `mut`; lo contrario
  da `E0406`. Un `ref<T>` inmutable ya no puede llamar a métodos `mut` de
  usuario: da `E0710`. Devolver una referencia al receptor desde un sello/eco
  sigue siendo `E0605`.
- **Checker:** se corrige el retorno explícito en métodos (`return @valor` y
  `return @`) para que el cuerpo no se compare contra el tipo de retorno como si
  fuera un valor implícito. La comprobación de origen de la referencia se hace
  sobre el nodo `@`.
- **C++:** el receptor mutable se emite como `self&` y el retorno `mut ref<T>`
  como `T&`; `return @` enlaza sin copia. **JS:** la cadena equivalente se
  ejecuta con el runtime de `ref` existente.
- **Tests:** C++ y JS ejecutan una cadena que muta el receptor; se cubren
  `mut ref` desde método inmutable (`E0406`), método `mut` sobre `ref`
  inmutable (`E0710`) y retorno `ref` válido.
- **Documentación:** cheatsheet, `docs/errors.md` y CHANGELOG describen los tres
  modos, la obligación de `mut` y el origen permitido.

## Fase 13.D — encadenamiento de métodos en varias líneas

- **Parser:** `parse_postfix` reconoce una continuación cuando aparece
  `newline + indent + "."`. Cada línea de la cadena debe empezar por punto; un
  cuerpo de bloque normal nunca empieza por `.`, así que no hay ambigüedad.
- **Cierre de cadena:** se consume un `dedent` exacto y la sentencia siguiente
  continúa con su indentación original. Una línea sin punto produce `E0203` con
  una nota accionable.
- **Sin nodos nuevos:** la cadena sigue siendo una secuencia normal de
  `MemberNode`/`CallNode`; checker, C++ y JS no necesitan semántica nueva.
- **Tests:** parser para asignación, `return`, `if`, `dedent` y errores; e2e que
  ejecuta una runa encadenada en C++; formatter idempotente.
- **Documentación:** `docs/cheatsheet.md` documenta la forma de una línea y la
  multilínea, la obligación del punto inicial y la prohibición de mezclarla con
  `pipe`.

## Fase 13.C — paquetes locales bajo `std/`

- **Imports unificados:** `invoke "std/bruma"` resuelve primero la stdlib real y
  después un paquete local de `packages/` o una dependencia instalada. La
  stdlib siempre gana una colisión; `std/js/...` sigue reservado.
- **Paquetes de primera clase:** `load_layout` descubre los directorios
  inmediatos de `packages/*/pengu.toml` con `type = "lib"` aunque no haya lock.
  Se importan por directorio o por `[package] name` único, con subrutas y capas
  `cpp`/`js` iguales a las de una dependencia.
- **Identidad nativa:** un paquete `kind = "cpp"` conserva su `[native]`; un
  híbrido solo lo aporta cuando se carga su capa `cpp`. Importar el núcleo de
  `tinta` no arrastra OpenSSL ni sus fuentes C.
- **Errores deterministas:** manifiestos locales inválidos, nombres duplicados y
  ambigüedades fallan con E0315/E0313 en el import concreto, sin romper el resto
  del proyecto.
- **LSP:** autocompletado dentro de `invoke "..."` para `std/…`, con stdlib,
  paquetes locales y dependencias instaladas; `textEdit` reemplaza el prefijo y
  no se ofrece el espacio `packages/`. `documentLink` y la navegación usan la
  ruta resuelta.
- **Bug corregido:** el codegen JavaScript duplicaba métodos de omens cruzados
  entre reinos (`Source__name`) al generar desde caché limpia. Ahora resuelve el
  omen en el reino que lo declara y no emite una segunda función libre. Hay test
  de `node --check` sobre `vela.mjs` en f10.
- **Ejemplos y docs:** f10/f11 usan `std/<paquete>`; README, cheatsheet,
  `docs/packages.md` y `docs/lsp.md` documentan la resolución y sus límites.

## Fase 13.B.4 — benchmarks, cross y cierre de compresión

- **Benchmark:** `scripts/bench_build.ts` compara `arca-none`, `arca-auto` y
  `arca-max` en build frío/caliente y tamaño de binario. Con un recurso de
  ~96 KB, `release` dio ~107 KB (`none`), ~20 KB (`auto`) y ~29 KB (`max`):
  el decoder DEFLATE pesa varios KB y solo compensa con recursos grandes. Los
  números quedan en la salida reproducible, no en una promesa de marketing.
- **CI:** el job de toolchains ejecuta los e2e de Arca con Emscripten y Android,
  además de los tests del decoder DEFLATE.
- **Documentación:** README, cheatsheet y `docs/arca.md` documentan los tres
  modos, la caché de `view()`, el coste del decoder y el comando manual con
  `arca_codec.cpp`.
- **Caché:** la versión del códec sube a 2 para invalidar artefactos de la fase
  LZ4 y garantizar que `max` usa el decoder DEFLATE completo.
- **Cobertura del decoder:** prueba C++ con flujos reales de zlib en bloques
  almacenados, fijos/dinámicos, vacío y truncado.

## Fase 13.B.3 — DEFLATE para `compress = "max"`

- **Compresión máxima:** `max` comprime con DEFLATE de zlib solo cuando reduce
  el recurso; si no, guarda el original. `auto` sigue usando LZ4.
- **Decoder propio:** `arca_codec.cpp` contiene un decoder DEFLATE C++ sin
  dependencias, con bloques almacenados, fijos y dinámicos. Solo se genera
  completo cuando hay al menos un recurso DEFLATE; en otro caso queda un stub.
- **Seguridad:** el decoder valida longitudes, distancias, árboles Huffman,
  repeticiones y el tamaño final; un bloque corrupto devuelve `none`.
- **Runtime:** `view()`, `text()` y `bytes()` funcionan igual con LZ4 y
  DEFLATE. La caché lazy solo se usa para `view()`.
- **Documentación:** README y `docs/arca.md` explican `none/auto/max`, el coste
  del decoder, la memoria retenida por `view()` y el uso de `bytes()` para
  liberarla.
- **Cobertura:** e2e de DEFLATE con texto, binario, UTF-8 inválido, bloques
  fijos/dinámicos, Emscripten con Node y Android en tres ABIs.

## Fase 13.B.2 — compresión LZ4 en el binario

- **Formato:** el catálogo embebido guarda tamaño original, tamaño almacenado
  y códec por recurso. `ARCA_FORMAT_VERSION` sube a 2 e invalida las cachés
  anteriores.
- **Embedding:** `compress = "auto"` comprime con LZ4 antes del `.incbin`; los
  recursos que no ahorran al menos 16 bytes se guardan intactos. Los snapshots
  siguen viviendo en `arca/` y el assembly no cambia de sección.
- **Runtime:** `view()` conserva el zero-copy en recursos sin comprimir y usa
  una caché lazy, protegida por mutex, para los comprimidos. `text()` y
  `bytes()` descomprimen en local sin retener memoria. Un bloque corrupto
  devuelve `none`, nunca UB.
- **Codec:** se genera `arca_codec.cpp` junto al catálogo. En esta fase es el
  stub de DEFLATE; la implementación completa llega con `compress = "max"`.
  `emit-cpp` copia también el códec.
- **Caché:** la clave incluye el modo de compresión y la versión del códec.
- **Cobertura:** e2e de LZ4 con texto repetitivo, binario incompresible, NUL,
  Unicode, `view()` repetido, `bytes()`, reutilización de caché y compilación
  manual con `arca_codec.cpp`.

## Fase 13.B.1 — configuración de compresión y códec LZ4 de Arca

- **Configuración:** `[arca]` acepta `compress = "none" | "auto" | "max"`.
  `none` conserva el comportamiento actual; `auto` usa LZ4 cuando ahorra
  bytes; `max` usará DEFLATE en la siguiente fase. Un valor desconocido
  produce `E0814`.
- **Códec LZ4:** compresor determinista en TypeScript y decoder de bloque LZ4
  con comprobaciones de longitud, offset y salida. No hay dependencias
  nativas.
- **Selección:** `auto` solo comprime si el resultado ahorra al menos 16 bytes
  y el recurso no es diminuto; los assets ya comprimidos se guardan intactos.
- **CLI:** `pengu arca list`, `list --json` y `check` muestran el modo de
  compresión activo.
- **Cobertura:** roundtrip de texto, binario, NUL, Unicode y datos aleatorios;
  determinismo; rechazo de bloques truncados y offsets inválidos; validación
  del manifiesto.

## Fase 13.A — perfiles de compilación y PCH

- **Perfiles:** `pengu build` y `pengu run` aceptan `--release`, `--size`,
  `--debug`, `--lto` y `--no-pch`. Las combinaciones contradictorias fallan
  antes de compilar.
- **Release honesto:** `--release` aplica `-O2`, `-DNDEBUG`,
  `-ffunction-sections`, `-fdata-sections`, `--gc-sections`/`dead_strip`,
  `--as-needed` y strip. Ya no promete ocultar símbolos sin hacerlo.
- **Tamaño y depuración:** `--size` usa `-Os` (`-Oz` en Emscripten) y
  `--debug` usa `-O0 -g`. `pengu run` compila por defecto con `-O0` para
  acortar el ciclo de edición.
- **LTO:** `--lto` añade `-flto` al compilador y al enlazador. Con GCC no se
  fuerza LLD, porque su plugin de LTO no es compatible y producía objetos sin
  `main`.
- **PCH del runtime:** la cabecera generada se precompila una vez por
  compilador, versión, plataforma y perfil, y se reutiliza entre proyectos.
  GCC usa `.gch`; Clang usa `-include-pch`. Si la PCH falla, el build sigue con
  un aviso visible y la cabecera normal. La publicación es atómica para que
  builds concurrentes no lean una PCH a medio escribir. El header se publica
  antes de compilar: Clang guarda su ruta dentro del `.pch` (formato v2, que
  invalida las PCH antiguas).
- **Caché:** la clave incluye perfil, LTO, PCH y flags efectivas; el build
  plano conserva su clave histórica. La reutilización vuelve a escribir
  `pengu_rt.hpp` para `emit-cpp` y para inspección local.
- **Cobertura:** tests de validación de flags, compilación/ejecución de cada
  perfil, reutilización de PCH, aviso con compilador roto y regresión de LTO
  con GCC.
- **Corrección:** `--cxx` vuelve a llevar valor (la ayuda lo documentaba, pero
  el parser lo trataba como booleano y el build usaba el compilador por
  defecto). `--compiler` sigue funcionando como alias.
- **Medición:** `scripts/bench_build.ts` mide build frío/caliente y tamaño para
  hello, stdlib y Arca con los perfiles por defecto, release y size. En esta
  máquina: frío ~6.4–8.7 s, caliente ~0.33–0.36 s; release reduce hello de
  ~90 KB a ~12.8 KB.
- **Alcance:** Android y Emscripten usan la misma ruta de perfiles y PCH; los
  artefactos siguen siendo ELF, `.cjs`/`.js` + `.wasm` o `.html`.

## Fase 12.H — Arca en Android y Emscripten

- **Emscripten:** un programa con `[arca]` compila a `.cjs` + `.wasm` y lee
  los recursos embebidos con Node; no hay ficheros de recursos externos.
- **Android:** el catálogo y el assembly `.incbin` se generan con el
  compilador del NDK para `arm64-v8a`, `armeabi-v7a` y `x86_64`.
- **Runtime Android:** prueba opcional con `PENGU_ANDROID_RUN=1` que ejecuta
  el ELF por `adb` y comprueba el contenido de un recurso. Sin dispositivo se
  omite con motivo visible; CI no inventa hardware.
- **Cobertura:** los tests cruzados comprueban ejecución real en Emscripten,
  formato ELF de las tres ABIs y el camino `adb` cuando hay dispositivo.

## Fase 12.G — Arca: recursos embebidos

- `std/arca` añade `seal Asset = int` con `name`, `size`, `text`, `view`,
  `bytes` y `valid`. Los métodos comprueban el índice: un `Asset` forjado no
  puede producir UB.
- `text` solo devuelve contenido para UTF-8 válido; `view` ofrece un
  `string_view` de solo lectura y `bytes` una copia propietaria.
- `std/ffi` añade `bytes_ptr(view) -> raw<uint8_t>` para Raylib/WebUI. El
  puntero es de solo lectura y el llamador lo usa dentro de `unsafe`; Arca no
  expone `raw` ni `unsafe` en su API normal.
- `pengu build`, `pengu run` y `pengu emit-cpp` integran el catálogo de
  `[arca]` en el ejecutable. Los recursos se copian a una instantánea con
  SHA-256 y se enlazan con `.incbin` en `.rodata` (ELF/Android), `__TEXT,__const`
  (Mach-O), `.rdata` (COFF) o `.rodata` (wasm).
- El hash del catálogo entra en la caché: cambiar un recurso recompila; no
  cambiarlo reutiliza el artefacto. `--emit-cpp` copia `arca_assets.cpp`,
  `arca_assets.s` y la carpeta `arca/`.
- `--target js` con Arca falla con `E0817`: no se implementa una tabla base64
  a medias. La compresión de recursos queda para una fase posterior.
- Pruebas e2e: texto, binario con NUL, vacío, Unicode, orden determinista,
  UTF-8 inválido, `Asset` fuera de rango, invalidación de caché, `emit-cpp` y
  formatos de ensamblado para Android/Emscripten.

## Fase 12.F — Arca: configuración y catálogo

- **Manifiesto:** nueva tabla `[arca]` con `dir` (por defecto `resources`) y
  `exclude`. Solo se admite en el proyecto raíz; una dependencia que la declare
  recibe `E0814`.
- **Catálogo:** escaneo recursivo determinista, sin seguir symlinks, con
  normalización NFC, orden por bytes UTF-8, detección de colisiones de
  mayúsculas y digest SHA-256 del conjunto.
- **CLI:** `pengu arca list` muestra nombre, tamaño y SHA-256;
  `pengu arca list --json` es la salida para máquinas; `pengu arca check`
  valida la configuración y el catálogo. No se genera ningún archivo
  intermedio.
- **Diagnósticos:** `E0814` configuración inválida, `E0815` recurso inválido,
  `E0816` fallo de embedding y `E0817` target JS sin Arca.
- **Cobertura:** tests de manifiesto, scanner (orden, exclusiones, symlinks,
  colisiones, NFC, vacío, binario/NUL) y CLI humano/JSON/errores.

## Documentación — README en inglés

- **README:** reescrito en inglés y ampliado con estado del proyecto,
  instalación desde release y desde fuente, ejemplo del lenguaje, guía del CLI,
  plataformas nativas/JavaScript/Android/Emscripten, paquetes oficiales y
  límites reales del toolchain.
- **Agradecimientos:** nueva sección de terceros con libyaml, OpenSSL, zlib,
  llhttp, nghttp2, ngtcp2, nghttp3, Brotli y Zstandard, incluyendo versiones,
  licencias y los avisos requeridos; los textos completos siguen en
  `packages/*/NOTICE` y `third_party/`.
- **Contratos:** los tests de documentación aceptan los equivalentes en inglés
  de las afirmaciones de versión, F10.7, F11.A, F11.B.0 y F11.B.6f sin relajar
  ninguna comprobación.
- **Cobertura:** `bun run test:docs` sigue compilando el bloque marcado del
  README y verifica los enlaces y las frases de contrato.

## Fase 12.E — builds Android multi-ABI

- **CLI:** `--android-abi` acepta una ABI, una lista separada por comas o
  `all`. `build` compila cada ABI con su propio caché y compilador del NDK;
  `run` exige una sola ABI.
- **Artefactos:** con varias ABIs, `--out` es un directorio y cada ELF se
  escribe como `<stem>-<abi>`. Sin `--out`, se listan las rutas de la caché.
- **Validación:** un `--out` que sea un archivo se rechaza con un mensaje que
  pide un directorio; `--android-abi all` en `run` se rechaza sin intentar
  elegir un dispositivo por el usuario.
- **Cobertura:** unitarias de parseo (`all`, listas, duplicados) y e2e que
  compila `arm64-v8a` y `armeabi-v7a` en un directorio y comprueba que los dos
  ELF tienen la clase correcta.
- **Límites:** no se genera APK ni un artefacto “fat”; cada ABI es un archivo
  independiente.

## Fase 12.D — `[native]` en builds cruzados

- **Manifiesto:** `[native.android]` y `[native.emscripten]` son capas válidas;
  también se aceptan sus arquitecturas `armv7`, `x86` y `wasm32`. La tabla
  `[native]` raíz es solo del host y se ignora en cross, de modo que las rutas
  del host no contaminan el destino.
- **Compilación:** `c_sources` se compilan con el `clang` del NDK o con `emcc`,
  no con el `cc` del host. Los objetos de caché y su clave incluyen plataforma,
  ABI y API para evitar colisiones entre destinos.
- **Enlace:** no se añade `-Wl,-rpath` en cross. Android acepta `.a` y `.so`;
  Emscripten solo `.a` y rechaza `shared_libs` con `E0810`.
- **Cobertura:** e2e que demuestra que un `[native]` raíz con `#error` se
  ignora en Android y Emscripten, que las fuentes de la capa del destino se
  compilan y enlazan, y que Emscripten rechaza una `.so`.
- **Límites:** los bindings existentes no se presentan como cross-compilados;
  `emit-cpp` sigue siendo la vía para JNI, Gradle o un `.so` con API propia.

## Fase 12.C — shell HTML de Emscripten

- **CLI:** `pengu build --platform emscripten --out app.html` produce
  `app.html`, `app.js` y `app.wasm`. El HTML carga el glue generado por
  Emscripten y no necesita un launcher propio.
- **Validación:** `run` no acepta `--out` y compila el `.cjs` por defecto; para
  el HTML se usa `build` y se abre en el navegador. `.mjs` y `.wasm` standalone
  siguen fuera de alcance.
- **Artefactos:** `CompileResult` distingue el HTML del glue JS y del WASM, y
  la caché comprueba que existen los tres antes de reutilizarlos.
- **Cobertura:** el e2e de plataformas compila el modo HTML y verifica los tres
  archivos y su referencia desde el HTML.
- **Documentación:** `docs/platforms.md` explica los artefactos, el límite de
  `run` y que la CI no abre un navegador real.

## Fase 12.B — ejecutables Android y Emscripten

- **CLI:** `build` y `run` aceptan `--platform host|android|emscripten`.
  Android añade `--android-abi`, `--android-api`, `--ndk`, `--device` y
  `--adb`; Emscripten añade `--emsdk`, `--node` y `--threads`. Las
  combinaciones que no aplican fallan con `E0806`/`E0813` en vez de ignorarse.
- **Android:** se resuelve el NDK por `--ndk`, `ANDROID_NDK_HOME`,
  `ANDROID_NDK_ROOT` o `ANDROID_HOME/ndk/*`, se valida la API contra
  `meta/platforms.json` y se usa el wrapper `<triple><api>-clang++`. El
  ejecutable se enlaza con `-static-libstdc++`; `run` lo copia a
  `/data/local/tmp`, lo marca ejecutable y lo lanza por `adb` con selección
  explícita de dispositivo.
- **Emscripten:** se resuelve emsdk por `--emsdk`, `EMSDK`,
  `EMSCRIPTEN_ROOT`, `~/emsdk` o PATH. El build usa `-fexceptions`,
  `-sALLOW_MEMORY_GROWTH`, `-sFORCE_FILESYSTEM` y `-sEXIT_RUNTIME`, y produce
  `.cjs` + `.wasm` para Node. `.js` se acepta fuera de un paquete ESM; `.mjs`,
  HTML y `.wasm` standalone se rechazan en esta fase. `run` ejecuta con Node.
- **Límites:** `[native]` se rechaza en cross con `E0813` y remite a
  `pengu emit-cpp`; no se generan APK/AAR, JNI ni Gradle. Los bindings actuales
  no se presentan como cross-compilados.
- **Doctor:** informa del NDK, emsdk, `adb`, dispositivos y versiones.
- **Cobertura:** tests unitarios con SDK falsos, e2e de compilación Android en
  tres ABIs y ejecución Emscripten/Node; la ejecución Android real queda
  gated por `PENGU_ANDROID_RUN=1`.
- **Documentación:** nueva `docs/platforms.md`; actualizados cheatsheet,
  errores, bindings, testing y README.

## Enlace de dependencias nativas transitivas

- **Plan nativo:** un paquete usado ya no corta la visita a sus dependencias.
  Antes, si A enlazaba un `.a` que referenciaba un objeto de B pero el módulo
  PenguScript de B no se importaba, B no aportaba su `c_sources` y el enlace
  fallaba con `E0811`. Ahora se incluyen los artefactos nativos de las
  dependencias de todo paquete usado; las dependencias directas de la raíz que
  no se usan siguen omitiéndose.
- **Cobertura:** `tests/e2e/native_transitive.test.ts` reproduce app → A → B y
  comprueba el enlace real y la salida.

## Fase 12.A — portabilidad de runtime para Android y Emscripten

- **Runtime C++:** `os::platform()` distingue `android` y `emscripten` en lugar
  de devolver `linux`; `os::arch()` reconoce `armv7`, `x86` y `wasm32`;
  `os::cpu_count()` nunca devuelve cero y, sin pthreads de Emscripten, devuelve
  uno. En Android, `os::temp_dir()` solo devuelve `TMPDIR` si existe y es un
  directorio, en vez de inventar `/tmp` en un sandbox donde no se puede
  escribir.
- **Codegen C++:** las condiciones de `if`, `unless`, `while`, `repeat`,
  `match` y comprensiones ya no emiten paréntesis exteriores redundantes;
  los literales sin efectos no se emiten como sentencias sueltas y las
  constantes y variables de rango no usadas llevan `[[maybe_unused]]`. El
  código generado compila limpio con `-Wall -Wextra` bajo Clang, incluido el
  NDK.
- **Cobertura:** nuevo `tests/e2e/cross_runtime.test.ts`, que compila con
  Emscripten y ejecuta con Node, compila las ABIs `arm64-v8a`, `armeabi-v7a` y
  `x86_64` con el NDK y ejecuta en un dispositivo Android cuando
  `PENGU_ANDROID_RUN=1`. Comprueba `platform`, `arch`, CPUs, directorios,
  aleatoriedad y PID reales.
- **Alcance:** esta entrada cierra la portabilidad del runtime. El comando
  `--platform`, los artefactos Android/Emscripten y la integración de
  toolchains se documentan en la siguiente entrada; no se anuncia todavía
  soporte de bindings nativos ni de navegador.

## Desplazamientos seguros sin `__int128`

- **Runtime C++:** `checked_shl` usa `__int128` solo si el target lo soporta.
  En ABIs de 32 bits como `armeabi-v7a` comprueba el desbordamiento con
  aritmética del tipo sin signo y evita el error de Clang
  «`__int128` is not supported on this target».
- **Cobertura:** nuevo `tests/codegen/runtime_shl.test.ts`, que compila el
  runtime con `-U__SIZEOF_INT128__` y verifica desplazamientos positivos,
  negativos y sin signo.

## `raw<void>` conserva el tipo void

- **Checker:** `raw<void>(ref(x))` ya no hereda el tipo del referente. Antes
  generaba `raw<double>` (o el tipo que fuese) y no encajaba con firmas C que
  esperan `void*`; ahora el parámetro de tipo manda y el C++ emite `raw<void>`.
- **Cobertura:** nuevo caso en `tests/regression/f7.test.ts` con un `extern "C"`
  que consume `raw<void>`; comprueba que no hay diagnósticos.

## Plan nativo limitado a los paquetes usados

- **Tests puros sin dependencias nativas:** `plan_native` recibe el conjunto de
  paquetes alcanzados por el grafo de módulos y omite los manifiestos de
  dependencias declaradas pero no importadas. Así `pengu test` puede compilar
  pruebas del núcleo en proyectos que también declaran raylib, aunque el
  checkout de raylib no contenga sus bibliotecas estáticas.
- **Cobertura:** nuevo caso en `tests/driver/native_plan.test.ts` con una
  dependencia que declara un `include_dirs` inexistente; el plan pasa si no se
  usa y falla si se incluye en `used_packages`.

## Fase 11.B.6f: puerta final y cierre de F11.B

- **Puerta B.6 auditada:** se verificaron contra código y tests las
  afirmaciones de servidor HTTP/3 con `curl --http3-only`, cliente HTTP/3
  contra el servidor B.6b (QUIC/TLS real, límites, timeouts, certificado,
  hostname y cierre), compresión de servidor h1/h2/h3, hooks h1/h2/h3,
  auditoría multi-upstream y benchmark. En Linux con OpenSSL 4.0.3 y curl 8.21
  con HTTP/3 la interop real se ejecutó; el CI de Ubuntu no garantiza esas
  dependencias y la suite declara `http3_unsupported` en su lugar. No se
  presenta el fallback como interop.
- **Integración local agregada:** `tests/packages/f11b_integration.test.ts`
  compila fixtures locales y ejercita en una sola suite HTTP/1.1, TLS,
  HTTP/2 h2c, HTTP/3 real (o fallback declarado), WebSocket, SSE, multipart,
  compresión, streaming de respuesta y petición, hooks y routing con `umbral`,
  sin red externa. Un marcador final exige cada superficie y distingue `h3`
  de `h3_fallback`.
- **Decisión c-ares:** se difiere a F12. El cliente C++ es bloqueante por
  contrato, usa `getaddrinfo` y no tiene reactor asíncrono completo; integrar
  c-ares exigiría un event loop de DNS compartido, un upstream vendorizado
  nuevo y semántica de cancelación/timeout. No se añade `DnsOptions` ni un
  resolver a medias. Tampoco se enlaza libuv: el servidor sigue con `poll` y
  workers. IDNA/punycode no está implementado.
- **Benchmark agregado:** `scripts/bench_f11b.sh` compila fixtures locales y
  mide núcleo portable, multipart, SSE, hooks, HTTP/1.1 cliente/servidor,
  compresión, HTTP/2, HTTP/3 y WebSocket. No guarda ni publica cifras
  universales. Se corrige `benchmarks/sse_bench.pengu`, que no compilaba por
  declarar `inicio`/`fin` inmutables antes de reasignarlos.
- **Bindgen canónico:** `src/bindgen/emit.ts` separa `(` de `mut` cuando el
  primer parámetro es un buffer escribible, para que el `.d.pengu` generado sea
  idéntico al que produce `pengu fmt`. Se regenera `tinta_ws.d.pengu`, se
  actualiza su checksum y el lock; `tests/bindgen/buffers.test.ts` fija que el
  texto generado ya está formateado.
- **Documentación de cierre:** `docs/libraries.md` actualiza el estado a
  F11.B completada, la matriz de cobertura, la tabla de upstreams (ocho
  activos), la puerta B.6f, los límites restantes y el handoff a F12.
  `docs/bindings.md` documenta los ocho upstreams auditados y los no enlazados;
  `docs/javascript.md` aclara que F11.B cierra sin wrapper de cliente
  `fetch`/`Promise`; README, `packages/tinta/README.md` y `scripts/README.md`
  reflejan el cierre. Se añade `tests/docs/f11b_gate.test.ts`.
- **Límites que permanecen:** handler concurrente y pool de handlers, reactor
  no bloqueante completo, c-ares/DNS asíncrono, multiplexación/pool/0-RTT/
  migración/push/prioridades/mTLS de servidor HTTP/3, streaming de respuesta y
  petición HTTP/3, WebSocket sobre HTTP/2/HTTP/3, compresión incremental,
  `WouldBlock`, Prometheus/OTLP y servidor HTTP en JavaScript. No se anuncia
  ninguna de esas piezas como implementada.
- **Verificación:** `bun run typecheck`, `bun run test:docs`, la suite completa
  o sus shards, `pengu test .`, `pengu audit`, `pengu bindgen --check`,
  `pengu fmt --check`, los shims con `-Wall -Wextra -Werror` y
  `scripts/bench_f11b.sh`.

## Fase 11.B.6e: hooks explícitos de observabilidad en `tinta`

- **Modelo explícito:** `Hooks`, `HookEvent`, `HookKind`, `HookDirection` y
  `HookOutcome`. Los hooks son funciones opcionales; `hooks_new()` está
  desactivado y no hay registro global, logger implícito ni estado compartido.
  `Client`, `ClientSession`, `ServerConfig` y `H3ServerConfig` aceptan
  `with_hooks` (la sesión, además, `set_hooks`); `H3Client` también.
- **Eventos:** conexión aceptada/abierta/cerrada, inicio/fin de petición,
  inicio/fin de respuesta y error. El payload lleva protocolo, dirección,
  método, ruta sin query, estado, bytes de cuerpo, duración y nombre estable de
  error. Nunca cabeceras, cookies, `Authorization`, cuerpos ni mensajes.
- **Servidor:** HTTP/1.1, h2 y h3 emiten petición/respuesta/error desde el
  despachador. La aceptación y el cierre HTTP/1.1/h2 vienen de una cola nativa
  acotada alimentada por el acceptor y los workers; `H3Server` emite aceptación
  al ver el primer stream y no inventa un cierre por conexión que la API HTTP/3
  no expone. `ClientSession` no inventa eventos de conexión cuando el pool
  reutiliza; `Client` sin pool y `H3Client` sí emiten apertura/cierre reales.
  Un fallo del worker HTTP/2 antes de entregar la petición puede quedar solo
  como cierre de conexión, sin un `Error` inventado por el despachador.
- **Sin closures en C:** los workers solo empujan eventos; el despachador
  PenguScript ejecuta los hooks. `ServerTransport` copia los campos sin
  funciones para cruzar `thread` sin `function<...>` (`E0609`).
- **Fallos y límites:** un hook que devuelve `HookOutcome::Failed` no aborta ni
  corrompe el protocolo; se ignora esa entrega. Un `panic` del hook sigue siendo
  fatal y no se captura. La cola de 1024 eventos nunca crece; un descarte
  incrementa `tinta_server_queue_dropped` y el despachador emite un error
  `event_overflow` una vez por aumento.
- **Pruebas:** `tests/hooks_unit.pengu` cubre default, payload y cola con
  descarte; `tests/packages/tinta_hooks.test.ts` levanta HTTP/1.1, h2c y HTTP/3
  y cubre eventos nativos de conexión, orden, bytes, duración, error de
  cabecera, fallo de hook, ausencia de secretos, cinco conexiones concurrentes,
  parada ordenada y compilación del shim con `-Wall -Wextra -Werror`.
  `tests/server_h3_offline.test.pengu` actualiza el constructor explícito y
  comprueba hooks desactivados.
- **Documentación y ejemplos:** `docs/libraries.md`, `docs/javascript.md`,
  `docs/bindings.md`, README, API generada, `examples/hooks.pengu` y
  `examples/hooks_faro.pengu`. `faro` sigue sin depender de `tinta`.

## Fase 11.B.6d: compresión de respuestas del servidor en `tinta`

- **Compresión opt-in del servidor:** `ServerCompressionOptions`,
  `server_compression()`, `validate_server_compression()`,
  `ServerConfig.with_compression()` y `H3ServerConfig.with_compression()`
  añaden gzip, deflate, Brotli y Zstandard a las respuestas bufferizadas de
  HTTP/1.1, HTTP/2 y HTTP/3. Sin política explícita no se comprime ni se añade
  `Vary`.
- **Negociación real:** `Accept-Encoding` se parsea por qvalues en milésimas,
  sin coma flotante; la entrada explícita gana al comodín, `q=0` excluye y el
  desempate estable prefiere `br`, `zstd`, `gzip` y `deflate`. Una cabecera
  ausente, vacía, sin codificación aceptada o malformada cae a `identity` sin
  lanzar. Se añade `Vary: Accept-Encoding` a las respuestas elegibles y se
  conservan otros valores.
- **Framing y exclusiones:** solo se comprimen `Response` completas. Se
  excluyen HEAD, 1xx, 204, 304, 206, cuerpos vacíos, cuerpos fuera de
  `min_size`/`max_size`, respuestas ya codificadas y `ResponseWriter` en vivo.
  El cuerpo comprimido sustituye al original solo si reduce bytes;
  `Content-Length` pasa a ser el tamaño comprimido, `Transfer-Encoding` se
  elimina y HTTP/1.1 no usa chunked para una respuesta comprimida. Un fallo del
  codificador o un `max_output` insuficiente cae a `identity` sin cerrar la
  conexión ni entregar un cuerpo parcial.
- **Nativo reutilizado:** `tinta_zlib.h`/`tinta_zlib.c` añaden
  `tinta_zlib_compress` con handles opacos y `max_out` duro. gzip usa RFC 1952,
  deflate RFC 1950, Brotli RFC 7932 y Zstandard RFC 8878. Se compilan las
  fuentes de codificación de Brotli 1.2.1 y Zstandard 1.6.0 ya vendorizadas;
  no hay upstream nuevo, enlace a bibliotecas del sistema ni scripts de
  instalación. `tinta_zlib.d.pengu` y su checksum se regeneran con bindgen.
- **Pruebas:** `tests/compression.test.pengu` cubre qvalues, comodín,
  desempate, `Vary`, límites y round-trip real de las cuatro codificaciones.
  `tests/packages/tinta_server_compression.test.ts` levanta HTTP/1.1, h2c y
  HTTP/3 y decodifica con zlib de Node: gzip/deflate/br/zstd, q=0, múltiples
  codings, comodín, cabeceras malformadas, HEAD/204/304, umbral, `max_output`,
  política desactivada, respuesta ya codificada, chunked, `Vary` existente, h2
  y h3 reales, y `ResponseWriter` sin compresión. Los shims compilan con
  `-Wall -Wextra -Werror`.
- **Límites honestos:** no hay compresión incremental de `ResponseWriter`,
  SSE ni WebSocket, ni compresión de peticiones. El cliente y el backend
  JavaScript no cambian; las APIs de servidor en JS siguen devolviendo
  `E0812`. No se publican cifras de benchmark: ejemplo y benchmark miden el
  entorno del usuario.
- **Documentación:** se actualizan `docs/libraries.md`, `docs/bindings.md`,
  `docs/javascript.md`, README, API generada, ejemplo y benchmark.

## Fase 11.B.6c: cliente HTTP/3 en `tinta`

- **Cliente HTTP/3 real:** `H3Client`, `Http3Options`, `http3_options()` y
  `http3_client()` añaden un cliente QUIC/HTTP/3 explícito sobre el ngtcp2
  1.26.0 y nghttp3 1.19.0 ya vendorizados. Solo se activa con `H3Client`; no
  hay fallback silencioso a HTTP/1.1/HTTP/2 ni reutilización de sockets.
- **TLS 1.3 y verificación:** una conexión QUIC nueva por petición, SNI,
  ALPN `h3` obligatorio, verificación de cadena y nombre siempre activa, CA
  del sistema por defecto o archivo PEM explícito, y timeouts de conexión,
  handshake, inactividad y petición. No existe modo inseguro.
- **QUIC/HTTP/3:** connection IDs propios y tokens de reset, Retry gestionado
  por `ngtcp2_crypto_recv_retry_cb`, Version Negotiation rechazada con error
  estable, idle timeout, `CONNECTION_CLOSE` y cierre limpio. HEADERS/DATA,
  QPACK, pseudo-cabeceras, `content-length`, trailers, flow control, GOAWAY y
  RST_STREAM se procesan con nghttp3; el cuerpo se bufferiza y se aplica
  `max_body`/`max_header`.
- **Alcance explícito:** solo `https://` directo, sin proxy HTTP/3, redirects,
  reintentos de peticiones no idempotentes, migración de conexión, 0-RTT,
  push, prioridades ni streaming incremental de respuesta. Un 3xx se entrega
  como respuesta normal; un fallo de ALPN devuelve `alpn_mismatch`.
- **Errores estables:** se añaden `Http3Goaway` y `Http3StreamReset`; el
  cliente distingue `tls_certificate_invalid`, `hostname_mismatch`,
  `invalid_ca_file`, `timeout`, `body_too_large`, `header_too_large`,
  `http3_unsupported`, `closed` y `invalid_response`.
- **Servidor intacto salvo un bug fix probado:** una desconexión o reset del
  cliente durante una respuesta HTTP/3 grande ya no hace que
  `H3Server.serve_until` termine con `closed`; la conexión se descarta y el
  listener sigue atendiendo. El resto del servidor B.6b no cambia.
- **Pruebas:** `tests/packages/tinta_h3_client.test.ts` levanta
  `serve_h3_router.pengu` y ejecuta `h3_client_probe.pengu`: GET, POST con eco
  de 1 MiB, cabeceras, 404/405, cuerpo de 266 KiB, límite de cuerpo con
  desconexión y servidor que sigue vivo, certificado incorrecto, hostname
  incorrecto, timeout, doce peticiones secuenciales, cierre sin procesos
  vivos, símbolos `ngtcp2_conn_client_new`/`nghttp3_conn_client_new`/
  `tinta_h3_client_request`/`SSL_set_quic_tls_cbs`, compilación del shim con
  `-Wall -Wextra -Werror`, bindgen, auditoría y `E0812` en JavaScript.
- **Límites de validación:** Linux es la plataforma donde se ejecutó la
  interop real con QUIC local. El CI de Ubuntu puede carecer de OpenSSL >= 3.5
  (API QUIC TLS); en ese caso `http3_available()` es falso y la suite declara
  `http3_unsupported` sin fingir interop. No se publican cifras de benchmark:
  `examples/client_h3.pengu` y `benchmarks/client_h3_bench.pengu` miden el
  entorno del usuario. El servidor B.6b no emite trailers de respuesta, así
  que la interop de trailers de respuesta no se ejercita contra ese fixture;
  el parser y la validación del cliente están implementados.
- **Documentación:** se actualizan `docs/libraries.md`, `docs/bindings.md`,
  `docs/javascript.md`, README, API generada, ejemplo y benchmark.

## Fase 11.B.6b: servidor HTTP/3 en `tinta`

- **Servidor HTTP/3 real:** `H3Server`, `H3ServerConfig`, `h3_tls` y
  `umbral::serve_router_h3` añaden un listener UDP/QUIC explícito con QUIC,
  TLS 1.3 y HTTP/3. No hay cliente HTTP/3, fallback silencioso desde
  HTTP/1.1/HTTP/2, modo inseguro ni un endpoint que solo haga eco.
- **Upstreams fijados:** ngtcp2 1.26.0 (MIT) y nghttp3 1.19.0 (MIT) se
  vendorizan en `third_party/ngtcp2` y `third_party/nghttp3` con `COPYING`,
  `TINTA-VENDOR.md`, SHA-256 del tarball y checksum de árbol en
  `[binding.upstreams.ngtcp2]` y `[binding.upstreams.nghttp3]`. No se enlazan
  las bibliotecas del sistema ni se descargan fuentes durante el build. El
  backend OpenSSL de ngtcp2 usa la API QUIC TLS de OpenSSL >= 3.5; con
  versiones anteriores la unidad se compila vacía y `bind` devuelve
  `http3_unsupported` sin romper HTTP/1.1/HTTP/2.
- **QUIC/TLS:** socket UDP, handshake TLS 1.3 con SNI, ALPN `h3` obligatorio,
  certificado/clave PEM, Retry con token ligado a dirección y `DCID`, connection
  IDs propios, expiración de timers, timeout de handshake, `CONNECTION_CLOSE`
  y cierre ordenado con SIGTERM/SIGINT. `goaway`/`close` son idempotentes.
- **HTTP/3 y QPACK:** sesión nghttp3 por conexión, streams de control/QPACK,
  HEADERS y DATA bufferizados, validación de pseudo-cabeceras, `content-length`,
  límites de cabecera y cuerpo, 400/413/431, HEAD/204/304 sin cuerpo y routing
  real con `umbral` (404, 405, OPTIONS, middleware). Un error fatal de
  framing/QPACK cierra esa conexión y no tumba el servidor. No se simula DATA
  incremental.
- **Selección explícita:** HTTP/3 solo se activa con `H3Server`; `Server` sigue
  siendo TCP y no cambia su comportamiento en claro, HTTP/1.1 o HTTP/2. El
  listener UDP no acepta HTTP/1.1/HTTP/2 ni negocia h3 sobre TCP.
- **Límites:** no hay cliente HTTP/3, streaming de respuesta HTTP/3, trailers,
  push, 0-RTT, migración de conexión, prioridades, c-ares, hooks ni compresión
  de servidor (B.6c). Linux es la plataforma probada; macOS/Windows no se
  validaron para este listener.
- **Pruebas de referencia:** `tests/packages/tinta_server_h3.test.ts` levanta el
  fixture con el certificado de `tests/fixtures/tls` y usa
  `curl --http3-only` para GET, POST de 1 MiB, HEAD, OPTIONS, 404, 405,
  respuesta de 266 KiB, 413, 431, mensaje malformado y SIGTERM sin procesos
  vivos. `tests/server_h3_offline.test.pengu` cubre configuración, TLS
  obligatorio, ALPN y bind efímero. `nm` demuestra los símbolos de ngtcp2,
  nghttp3, `tinta_h3_server_bind` y `SSL_set_quic_tls_cbs`; el shim compila con
  `-Wall -Wextra -Werror`. Se añaden `examples/server_h3.pengu` y
  `benchmarks/server_h3_bench.pengu` sin cifras universales.

## Fase 11.B.6a: Brotli y Zstandard en `tinta`

- **Decodificación opt-in:** el cliente nativo acepta `Content-Encoding: br` y
  `Content-Encoding: zstd` además de gzip/deflate. `Client.with_brotli(bool)` y
  `Client.with_zstd(bool)` los habilitan sin cambiar el comportamiento de los
  usuarios existentes; `with_compression_options` sustituye el conjunto
  completo y `compression_options()` lo consulta. `gzip`/`deflate` siguen
  activos por defecto y `with_compression(bool)` conserva su significado.
- **API portable:** se añaden `Compression` (`Identity`, `Gzip`, `Deflate`,
  `Brotli`, `Zstd`, con `name()`, `is_required()` e `is_optional()`) y
  `CompressionOptions` (`default_compression_options()`,
  `compression_none()`, `with_coding`, `without_coding`, `with_gzip`,
  `with_deflate`, `with_brotli`, `with_zstd`, `has`, `allows`,
  `is_enabled()` y `accept_encoding()`). Compilan en C++ y JavaScript; la
  decodificación real sigue siendo C++.
- **Negociación honesta:** se anuncia solo lo habilitado y en orden estable
  (`gzip, deflate`, `gzip, deflate, br`, `gzip, deflate, zstd` o
  `gzip, deflate, br, zstd`; `identity` si no hay ninguna). Sin q-values
  ficticios. Una cabecera manual no habilita una codificación que la política
  no permite.
- **Validación estricta:** se rechazan codificaciones desconocidas, cadenas de
  varias codificaciones no identidad, codificaciones conocidas pero
  deshabilitadas, flujos truncados, frames concatenados y basura final. gzip y
  deflate conservan CRC/tamaño y la detección zlib/crudo de B.2b. Brotli no
  tiene checksum de formato; Zstandard verifica el suyo si el frame lo declara.
- **Límites:** `max_body` se aplica al cuerpo descomprimido en los cuatro
  decodificadores. Brotli comprueba el límite mientras produce y no habilita la
  ventana grande; Zstandard acota la ventana del frame a `max_body` (mínimo
  1 MiB, techo 128 MiB) además del límite de salida. Superarlo devuelve
  `body_too_large`; un flujo inválido devuelve `invalid_response`; una
  codificación no habilitada, `unsupported_encoding`. No se añaden códigos.
- **Streaming y servidor:** `open_stream`/`EventStream` conservan la política
  de identidad porque no hay decodificación incremental segura; `br`/`zstd`
  son bufferizados como gzip/deflate. `RequestWriter.finish` sí decodifica la
  respuesta completa. B.6a no comprime respuestas de servidor: `br`/`zstd`
  bufferizados o en vivo, `Vary: Accept-Encoding`, HEAD/204/304/SSE/WebSocket y
  límites de salida se posponen a B.6b/B.6c. No se simula.
- **Upstreams y licencias:** se vendorizan los árboles de
  Brotli 1.2.1 (MIT) y Zstandard 1.6.0 (BSD-3-Clause, nunca GPL-2.0) en
  `third_party/brotli` y `third_party/zstd`, compilando solo las fuentes de
  decodificación, con `LICENSE`,
  `TINTA-VENDOR.md`, `licenses/brotli.txt`, `licenses/zstd.txt` y `NOTICE`.
  `[binding.upstreams.brotli]` y `[binding.upstreams.zstd]` fijan versión,
  fuente, licencia y checksum del árbol; no se enlazan las bibliotecas del
  sistema ni se ejecutan scripts de instalación. El único parche de build es
  `ZSTD_DISABLE_ASM` para no exigir `huf_decompress_amd64.S`.
- **Nativo:** `tinta_zlib.h`/`tinta_zlib.c` añaden
  `TINTA_ZLIB_BROTLI`/`TINTA_ZLIB_ZSTD` sin cambiar firmas ni exponer
  punteros, `raw<T>` ni `unsafe`; los handles opacos y la salida hexadecimal se
  conservan. El shim sigue compilando con `-Wall -Wextra -Werror`.
- **Tests y documentación:** `tests/packages/tinta_client.test.ts` sirve
  vectores conocidos y roundtrips Brotli/Zstd, chunked, redirect, cuerpos
  grandes, truncados, corruptos, bombas, codificación doble, HEAD/204 y
  negociación sobre HTTP/1.1 y TLS; `tinta_http2.test.ts` lo repite sobre h2/h2c
  real; el test de `RequestWriter` decodifica una respuesta Brotli tras un
  cuerpo streamed. Se actualizan `docs/libraries.md` (B.6a, licencias y
  límites), `docs/bindings.md`, `docs/javascript.md`, README, API generada y se
  añaden `examples/client_compression.pengu` y
  `benchmarks/client_compression_bench.pengu`, sin cifras inventadas. HTTP/3 y
  la compresión de servidor siguen fuera de este corte.

## Fase 11.B.5d4: streaming de petición HTTP/2 en `tinta`

- **Mismo `RequestWriter` sobre h2:** `Client.open_request` y
  `ClientSession.open_request` dejan de devolver `http2_unsupported` cuando
  `with_http2` está activo. El shim envía HEADERS sin END_STREAM y un único
  proveedor DATA diferido por stream; `write`/`write_text` entregan bloques
  incrementales y `finish` envía END_STREAM, espera la respuesta y devuelve el
  mismo `ClientResult`. `abort` emite RST_STREAM y descarta la sesión.
  `RequestWriter.is_http2()` expone el camino elegido.
- **Flow control de envío real:** `tinta_h2_client_write_stream` bloquea hasta
  que nghttp2 entrega el bloque al transporte o vence el timeout. Respeta la
  ventana de stream y de conexión y `SETTINGS_MAX_FRAME_SIZE`; procesa
  WINDOW_UPDATE mientras espera. No hay cola de aplicación: el bloque del
  llamador solo vive durante la llamada síncrona y el proveedor queda diferido
  entre escrituras. Un lector lento frena al productor.
- **Longitudes honestas:** `BodyFraming::Chunked` significa longitud
  desconocida y no envía `content-length`; `Fixed(n)` envía
  `content-length: n` y exige exactamente `n` bytes. El exceso se rechaza antes
  de enviarlo y el defecto falla en `finish`; no hay truncación ni bytes
  extra. Un `Content-Length` manual contradictorio devuelve `invalid_request`
  antes de abrir red.
- **Ciclo de vida y pool:** la sesión h2 vuelve al pool de `ClientSession` solo
  después de END_STREAM y de leer la respuesta completa con flow control.
  `abort`, timeout, RST_STREAM, GOAWAY o cualquier error reinician el stream y
  descartan la sesión; no se reutiliza una sesión con un stream a medias.
  Cookies y `finish_request` conservan su comportamiento.
- **Errores y sin replay:** RST_STREAM/REFUSED_STREAM devuelven
  `http2_stream_reset`, GOAWAY `http2_goaway`, un plazo vencido `timeout` y una
  desconexión `closed`/`io_failure`. Las peticiones streamed no siguen
  redirects ni se reintentan; un 3xx se entrega como respuesta normal y el
  cuerpo no se reproduce.
- **Límites explícitos:** HTTP/2 sobre proxy sigue devolviendo
  `http2_unsupported`; no se conecta directo ni se degrada a HTTP/1.1. En
  `TlsFallback`, `open_request` exige que el servidor negocie `h2` y devuelve
  `alpn_mismatch` en caso contrario, porque el cuerpo aún no se ha enviado.
  HTTP/3, WebSocket sobre HTTP/2, `WouldBlock`, reactor no bloqueante y
  handlers concurrentes siguen fuera de este corte.
- **Nativo y bindings:** `tinta_h2.h` añade
  `tinta_h2_client_submit_stream`, `tinta_h2_client_write_stream`,
  `tinta_h2_client_end_stream` y
  `TINTA_H2_CLIENT_REQUEST_STREAMING_ENABLED`. `tinta_h2.d.pengu` se regenera
  con `pengu bindgen`, su SHA-256 se actualiza en `[binding.generated]` y el
  shim compila con `-Wall -Wextra -Werror`.
- **Tests y documentación:** `tests/packages/tinta_client_request_h2.test.ts`
  levanta servidores h2c y TLS/ALPN `h2` reales con `node:http2`, un servidor de
  reutilización y procesos Node para RST_STREAM/GOAWAY. Cubre longitud
  desconocida/fija, 8 MiB, lector lento con flow control, WINDOW_UPDATE,
  END_STREAM, 204, respuesta grande, timeout, abort, redirect sin replay,
  cookies, pool, ausencia de replay en RST/GOAWAY, ausencia de sesiones vivas,
  `nm` de los símbolos h2 y compilación nativa. Se añaden
  `examples/client_request_h2_stream.pengu` y
  `benchmarks/client_request_h2_stream_bench.pengu`, sin cifras inventadas. Se
  actualizan `docs/libraries.md`, `docs/bindings.md`, `docs/javascript.md`, el
  README y la API generada; no se añaden diagnósticos nuevos. JavaScript sigue
  respondiendo `E0812` para `open_request`/`RequestWriter`.

## Fase 11.B.5d3: streaming de petición en `tinta`

- **API de petición por bloques:** `Client.open_request(metodo, target,
  BodyFraming)` y `ClientSession.open_request(...)` devuelven un
  `RequestWriter` en cuanto las cabeceras se escriben. `write`/`write_text`
  envían bloques, `finish` termina el framing y devuelve el mismo
  `ClientResult` de una petición bufferizada, y `abort` cierra sin completar el
  cuerpo. `BodyFraming` es `Chunked` o `Fixed(n)`; los helpers
  `body_framing_chunked`, `body_framing_fixed`, `framing_length`,
  `is_chunked_framing` y `validate_body_framing` son portables. `ClientSession`
  añade `finish_request(writer)` para guardar las `Set-Cookie` en su jar.
- **HTTP/1.1:** `Chunked` emite un chunk por escritura y `0\r\n\r\n` al
  terminar; `Fixed(n)` declara `Content-Length: n`, rechaza el exceso antes de
  enviar el byte sobrante y falla si `finish` llega con menos. No hay
  truncación silenciosa ni trailers de petición. Un `Content-Length` manual
  contradictorio, `Transfer-Encoding` manual o `Expect` se rechazan con
  `invalid_request`.
- **Backpressure:** no hay cola de aplicación. Cada escritura bloquea en el
  shim TCP/TLS con el timeout del cliente; un servidor lento frena al
  productor. Un plazo vencido devuelve `timeout`, una desconexión
  `closed`/`io_failure`, y el escritor queda fallido y cerrado. No se promete
  `WouldBlock`.
- **Sin replay:** las peticiones streamed no siguen redirects ni se reintentan;
  un 3xx se entrega como respuesta normal y el cuerpo no se reproduce. El pool
  de `ClientSession` solo recibe la conexión si el cuerpo de la respuesta se
  leyó completo y el framing es reutilizable; `abort`, error o cuerpo
  incompleto cierran el socket.
- **Transporte:** se reutilizan los shims TCP/TLS y el transporte de proxy
  existente. `Http(proxy)` usa request-target absoluto o túnel `CONNECT`;
  `Proxy::Https` devuelve `proxy_tls_unsupported` y `Proxy-Authorization`
  sigue devolviendo `invalid_request`. No hay degradación silenciosa.
- **HTTP/2 y JavaScript:** con `with_http2` activo, `open_request` devuelve
  `http2_unsupported`; el streaming de petición HTTP/2 con HEADERS/DATA,
  flow control, SETTINGS_MAX_FRAME_SIZE, WINDOW_UPDATE, END_STREAM y
  RST_STREAM/GOAWAY queda para B.5d4 (cerrado en la fase siguiente).
  `RequestWriter`, `BodyFraming`,
  `open_request` y `finish_request` son solo C++ y responden `E0812` en
  `--target js`; no se añade un writer falso.
- **Tests y documentación:** `tests/packages/tinta_client_request.test.ts`
  levanta servidores HTTP/1.1 reales y un proxy, y cubre chunked pequeño y de
  8 MiB, 32 MiB con lector lento, longitud exacta, exceso/defecto, desconexión,
  timeout, abort, redirect sin replay, cookies, pool, proxy, HTTP/2 y
  `Proxy::Https`, ausencia de sockets vivos y compilación
  `-Wall -Wextra -Werror`. `tests/client_request.test.pengu` cubre validación
  sin red. Se añaden `examples/client_request_stream.pengu` y
  `benchmarks/client_request_stream_bench.pengu`, sin cifras inventadas. Se
  actualizan `docs/libraries.md`, `docs/bindings.md`, `docs/javascript.md`, el
  README y la API generada; no se añaden diagnósticos nuevos.

## Fase 11.B.5d2: streaming de servidor sobre HTTP/2 en `tinta`

- **Respuesta h2 incremental:** `serve_stream_until`/`serve_stream` y el mismo
  `ResponseWriter` funcionan sobre HTTP/2 sin cambiar la API del handler. El
  primer `start`/`write` envía HEADERS; cada `write` se entrega como DATA con
  el flow control de nghttp2 y `finish` emite END_STREAM. `Content-Length` se
  valida una sola vez; sin longitud no hay cuerpo bufferizado. `HEAD`, `204` y
  `304` no abren DATA y mandan END_STREAM en HEADERS; `HEAD` conserva el
  `Content-Length` declarado. `Transfer-Encoding` y `Connection` se rechazan o
  eliminan.
- **Flow control y backpressure:** `tinta_h2_server_begin`,
  `tinta_h2_server_write` y `tinta_h2_server_end` usan un proveedor DATA
  diferido (`NGHTTP2_ERR_DEFERRED`/`resume_data`): si el productor no escribe,
  nghttp2 no acumula cuerpo. `write` bloquea hasta entregar los bytes o vencer
  `ServerConfig.timeout_ms`, leyendo WINDOW_UPDATE, PING, RST_STREAM y GOAWAY.
  Un lector lento frena al productor; RST_STREAM se reporta como
  `http2_stream_reset`, la desconexión como `closed` y el plazo como `timeout`.
  No hay cola de aplicación ni memoria sin cota.
- **Ciclo de vida:** la sesión h2 vuelve al worker con `SERVER_FLAG_H2_RESUME`
  tras cada respuesta; un stream cerrado por el par se descuenta de la cola y
  una operación en curso libera su estado al terminar. GOAWAY del cliente no
  corta el stream abierto; el servidor envía GOAWAY al drenar o al agotar el
  keep-alive. SSE en vivo usa el mismo camino DATA.
- **Alcance:** h2c de conocimiento previo y TLS con ALPN `h2`. El streaming de
  petición del cliente se traslada a B.5d3; no se entrega un stub. El servidor
  h2 bufferizado (`serve_until`) no cambia.
- **JavaScript:** las APIs de servidor y `ResponseWriter` siguen siendo solo
  C++ y responden `E0812`; el parser/formateador SSE y el núcleo portable
  conservan su paridad.
- **Tests y documentación:** `tests/packages/tinta_server_stream.test.ts`
  cubre h2c y TLS ALPN `h2`, DATA incremental con marcas de tiempo, longitud
  fija, HEAD/204/304, reutilización de sesión, SSE, lector lento, desconexión,
  RST_STREAM, GOAWAY, timeout y longitudes incorrectas; compila los shims con
  `-Wall -Wextra -Werror` y ejecuta `pengu audit`. Se actualizan
  `docs/libraries.md`, `docs/bindings.md`, `docs/javascript.md`, el README y la
  API generada, y los ejemplos/benchmark aceptan `h2c` sin cifras inventadas.

## Fase 11.B.5d1: streaming de servidor y SSE en vivo en `tinta`

- **API de escritura:** `Server::serve_stream_until(handler, max_requests)` y
  `Server::serve_stream(handler)` usan el mismo acceptor `poll`, colas
  acotadas, workers de transporte y despachador serializado que `serve_until`.
  El handler recibe un `ResponseWriter` por valor y devuelve el mismo escritor
  actualizado; no hay callback C hacia closures ni se acumula la respuesta
  completa. `set_status`, `set_header`/`add_header`/`remove_header`,
  `set_headers`, `declare_length`, `start`, `write`, `write_text`, `finish`,
  `abort` y las consultas de estado son las operaciones públicas.
- **HTTP/1.1 y TLS:** sin `Content-Length` se emite
  `Transfer-Encoding: chunked`, con un chunk por escritura no vacía y el
  terminador `0\r\n\r\n`; con longitud declarada se usa framing fijo y
  `finish` exige exactamente esa cantidad. `HEAD`, `1xx`, `204` y `304`
  suprimen el cuerpo; `HEAD` conserva el `Content-Length` declarado si lo hay.
  Un cuerpo fijo corto o largo falla con `invalid_response`; nunca se trunca en
  silencio. El keep-alive reutiliza la conexión tras un stream completo, y
  HTTP/1.0 sin longitud pasa a cuerpo delimitado por cierre con
  `Connection: close`. TLS servidor comparte el mismo camino de escritura.
- **Backpressure:** no hay cola de aplicación. Cada `write` bloquea en
  `tinta_server_write` hasta que el socket acepta los bytes o vence el
  `timeout_ms` del servidor; un cliente lento frena al productor. Un timeout
  devuelve `timeout`, una desconexión `closed`, y el despachador cierra la
  conexión. `flush` no vacía ninguna cola propia porque los bytes ya están en el
  socket. No se reserva memoria sin cota.
- **SSE en vivo:** `ResponseWriter.start_sse()` fija `Content-Type:
  text/event-stream; charset=utf-8` y `Cache-Control: no-cache`;
  `write_sse_event` y `write_sse_comment` formatean y escriben eventos y
  keep-alives sin bufferizar el cuerpo. El servidor en vivo se verifica con el
  `EventStream` real de B.5b, no solo con un socket crudo.
- **HTTP/2:** `serve_stream` no finge DATA incremental. Un stream h2 recibe un
  501 explícito y la conexión se cierra; el streaming con flow control sobre
  nghttp2 queda para B.5d2. El servidor h2 bufferizado existente sigue intacto.
- **JavaScript:** las APIs de servidor siguen siendo solo C++ y responden
  `E0812`. No se añade un `ResponseWriter` falso. El parser/formateador SSE y
  el núcleo portable conservan su paridad.
- **Tests y documentación:** `tests/packages/tinta_server_stream.test.ts`
  cubre chunked, longitud fija, HEAD/204/304, keep-alive tras el stream, TLS,
  SSE en vivo por HTTP/1.1 y TLS, desconexión a mitad de flujo, timeout de
  escritura, lector lento que frena al productor, longitudes incorrectas, 501
  de h2 y compilación nativa `-Wall -Wextra -Werror`; `pengu audit` sigue
  limpio. Se añaden `examples/server_stream.pengu` y
  `benchmarks/server_stream_bench.pengu`, sin cifras inventadas. Se actualizan
  `docs/libraries.md`, `docs/bindings.md`, `docs/javascript.md`, el README y la
  API generada.

## Fase 11.B.5c: `multipart/form-data` en `tinta`

- **Parser portable:** `multipart_parse(content_type, cuerpo, MultipartOptions)`
  implementa el framing de RFC 2046 y las reglas de RFC 7578 (consultados en
  diciembre de 2026): `Content-Type: multipart/form-data; boundary=...` con
  valor token o entrecomillado, preámbulo y epílogo ignorados, delimitadores
  `--boundary` con CRLF y cierre `--boundary--` con o sin CRLF final,
  cabeceras de parte, `Content-Disposition: form-data; name=...;
  filename=...`, `Content-Type` (por defecto `text/plain`), cuerpos binarios
  con NUL/CRLF y nombres duplicados conservados en orden. Un delimitador solo
  corta la parte si la línea completa es `CRLF--boundary` seguida de CRLF,
  `--` o transport-padding; una secuencia más larga es contenido.
  `Content-Transfer-Encoding` solo admite `7bit`, `8bit` y `binary`; otros
  valores devuelven `unsupported_encoding`. `filename*` (RFC 5987) no se
  decodifica, como exige RFC 7578.
- **Resultado tipado:** `MultipartForm` y `MultipartPart` exponen `boundary`,
  `parts`/`part`, `find`, `all`/`fields`, `field`, `field_bytes`, `name`,
  `filename`, `has_filename`, `content_type`, `headers`, `body`, `size`,
  `index` y `text` (UTF-8 estricto). Los errores son `MultipartError` con
  `kind()`/`kind_name()` estable, `offset()` de byte y `part_index()` 0-based.
  Se reutilizan códigos existentes (`invalid_request`, `invalid_header_name`,
  `invalid_header_value`, `header_too_large`, `body_too_large`,
  `unsupported_encoding`, `invalid_limit`); no se añade ningún diagnóstico
  nuevo.
- **Límites:** `MultipartOptions` fija `max_parts` (128), `max_header` (8 KiB),
  `max_name` (1 KiB), `max_filename` (1 KiB), `max_part` (16 MiB) y
  `max_total` (64 MiB) por defecto. Superarlos devuelve un error estable con
  offset y parte; nunca se trunca ni se reserva un búfer sin cota. Las partes
  anidadas `multipart/mixed` (deprecadas por RFC 7578) se rechazan con
  `invalid_request`; cada parte de primer nivel debe tener su propio `name`.
- **Constructor:** `multipart_new()` genera una frontera de 24 bytes aleatorios
  del sistema con prefijo `pengu-`; `multipart_with_boundary(boundary)` permite
  una frontera fija para pruebas. `add_field(name, valor)` y
  `add_file(name, filename, Body)` conservan el orden y validan el nombre y el
  filename: CR, LF, NUL y controles se rechazan, y comillas/barras invertidas
  se escapan en la cabecera. `finish()` devuelve `MultipartBody` con
  `body()`, `content_type()` y `boundary()`; el cuerpo es determinista y
  termina en `--boundary--\r\n`, listo para `Content-Length`.
- **Integración:** `multipart_from_request(Request, MultipartOptions)` lee
  `Content-Type` y el cuerpo de una petición del servidor; `multipart_request`
  y `multipart_attach` construyen/añaden el formulario a una `Request` con el
  `Content-Type` correcto y sin tocar el resto de cabeceras. El cliente
  existente calcula `Content-Length` al enviar. No se modifica el parser HTTP,
  el pool, redirects, cookies, compresión, proxy, streaming, HTTP/1.1 ni
  HTTP/2.
- **JavaScript:** parser, constructor y helpers de `Request` son portables y
  se ejecutan con `--target js`; no se añade ni se finge transporte nativo. El
  servidor y el cliente nativo siguen siendo solo C++ y mantienen `E0812`
  donde ya aplicaba.
- **Tests y documentación:** `tests/multipart.test.pengu` cubre roundtrip
  texto/binario/vacío/duplicados, frontera entrecomillada, preámbulo/epílogo,
  cierre sin CRLF, truncados, cabeceras malformadas, inyección CRLF,
  codificaciones no soportadas y todos los límites en C++ y JavaScript.
  `tests/packages/tinta_multipart.test.ts` añade cliente real y peticiones
  crudas contra `tests/fixtures/multipart_server.pengu`, además de paridad,
  errores 400 estables y `pengu audit`. Se añaden
  `examples/multipart.pengu` y `benchmarks/multipart_bench.pengu`, sin cifras
  inventadas.

## Fase 11.B.5b: Server-Sent Events en `tinta`

- **Parser y formateador portables:** `SseParser` implementa el flujo
  `text/event-stream` del HTML Standard: BOM inicial, CRLF/LF/CR, comentarios,
  campos `data`, `event`, `id` y `retry`, línea en blanco como despacho,
  unión de `data` con LF, UTF-8 estricto, `Last-Event-ID` y descarte del evento
  incompleto al llegar al EOF. `SseEvent` expone `data`, `event`, `id`,
  `has_id`, `retry` y `last_event_id`; `sse_format_event`,
  `sse_format_events` y `sse_format_comment` serializan sin permitir inyectar
  líneas. Los límites `max_line`, `max_field`, `max_event` y `max_buffer` son
  explícitos y devuelven `body_too_large`; un UTF-8 inválido devuelve
  `invalid_response`. Este núcleo compila en C++ y en `--target js`.
- **Cliente nativo:** `EventStream.connect(url, SseOptions)` usa
  `Client.open_stream` sobre HTTP/1.1/TLS, proxy y el pool/streaming
  existentes, y exige estado `200` y `Content-Type: text/event-stream`
  (parámetros permitidos). Un 3xx no se sigue: el streaming no sigue redirects
  y se devuelve `invalid_response`. `next_event()`/`receive()` son bloqueantes
  y devuelven `SseEventResult`; `close()` es idempotente y `last_event_id()`,
  `retry_ms()` y `reconnects()` quedan visibles. `SseOptions` añade timeout,
  CA, proxy, `Last-Event-ID` inicial y HTTP/2 explícito (h2/h2c vía
  `open_stream`); sobre HTTP/2 `max_total` se limita a 16 MiB.
- **Reconexión explícita y acotada:** por defecto no se reintenta. Con
  `with_reconnect(true)` se usa el `retry` del servidor (o el inicial) con
  tope `retry_cap_ms` y backoff exponencial, se envía `Last-Event-ID` si no
  está vacío y se corta al agotar `max_reconnects`, al llamar a `close()`, ante
  un timeout o ante un límite. No hay bucle infinito ni reconexión silenciosa.
- **Servidor:** `sse_response_headers` construye `Content-Type` y
  `Cache-Control: no-cache` conservando cabeceras extra; el formateador
  produce cuerpos finitos. El servidor de `tinta` sigue siendo bufferizado: no
  se finge streaming incremental en vivo ni callbacks C hacia closures; el
  streaming de servidor con backpressure queda para B.5d.
- **JavaScript:** el parser y el formateador son portables y se prueban en C++
  y JavaScript. `EventStream` es solo C++; `--target js` responde `E0812`. No
  se simula `EventSource` con `fetch`.
- **Sin upstream nuevo ni diagnósticos nuevos:** se reutilizan OpenSSL 3,
  llhttp, nghttp2 y los shims TCP/TLS. Los errores usan `invalid_response`,
  `invalid_request`, `unsupported_scheme`, `invalid_timeout`, `invalid_limit`,
  `body_too_large`, `timeout`, `closed` e `io_failure`.
- **Tests y documentación:** `tests/packages/tinta_sse.test.ts` usa sockets
  HTTP/1.1 y h2c crudos como fixture y cubre fragmentación, multilínea,
  comentarios, CRLF, retry/id, Last-Event-ID, reconexión, EOF, UTF-8 inválido,
  límites, content-type, estado, redirect, timeout, close, wss, h2c y símbolos
  nativos. `tests/sse.test.pengu` cubre el parser/formateador portable en C++
  y JavaScript; `tests/sse_offline.test.pengu` cubre opciones y errores sin
  fixture. Se añaden `examples/client_sse.pengu`,
  `examples/sse_response.pengu` y `benchmarks/sse_bench.pengu`, sin cifras
  inventadas.

## Fase 11.B.5a: WebSocket RFC 6455 en `tinta`

- **Cliente y servidor:** `websocket_connect(url, WebSocketOptions)` habla
  `ws://` y `wss://`; `Server::accept_websocket(Request, WebSocketOptions)` y
  `websocket_server_accept` hacen el upgrade desde el servidor HTTP/1.1 y TLS
  existente sin callback C. Las conexiones del servidor se atienden en
  secuencia; no se promete concurrencia.
- **Handshake:** se validan 101, `Upgrade: websocket`, `Connection: Upgrade`,
  `Sec-WebSocket-Accept` (SHA-1 + base64 de la clave y el GUID),
  `Sec-WebSocket-Version: 13`, `Host`/authority y una clave de 16 bytes. Se
  rechazan redirects, extensiones, subprotocolos y respuestas incompletas. No
  hay permessage-deflate, proxy WebSocket ni HTTP/2 extended CONNECT. `wss`
  conserva verificación de cadena, nombre y SNI y ALPN `http/1.1`.
- **Frames:** el shim `native/src/tinta_ws.c` implementa FIN/opcode/máscara,
  longitudes de 7/16/64 bits, masking cliente y rechazo de frames sin máscara
  en el servidor, text/binary/continuation, ping/pong, close, fragmentación,
  reglas de control, UTF-8 estricto y códigos de cierre. `max_frame`,
  `max_message`, `max_header` y timeout son explícitos; un frame truncado,
  oversized o malformado devuelve error y nunca se trunca en silencio.
- **API:** `WebSocket.send_text`, `send_binary`, `ping`, `receive`, `close`,
  `is_open`, `is_closed`, `close_code` y `close_reason`; `WebSocketOptions`
  con timeout (30 s), frame (1 MiB), mensaje (16 MiB), handshake (64 KiB), CA y
  Origin. `receive` es bloqueante, responde ping y close de forma transparente
  y no usa colas ilimitadas. `close` envía un close válido y cierra el
  transporte; el close del par se responde automáticamente.
- **JavaScript:** no hay cliente ni servidor WebSocket nativo; un programa que
  pida `invoke "tinta/cpp"` con `--target js` sigue respondiendo `E0812`. El
  núcleo portable no cambia.
- **Sin upstream nuevo:** se reutilizan OpenSSL 3 para SHA-1/base64/aleatoriedad
  y los shims TCP/TLS/servidor. Se añade `tinta_ws.c`, `tinta_ws.h`, su
  `.d.pengu` y la entrada de auditoría; el shim compila con
  `-Wall -Wextra -Werror`. No se añaden diagnósticos del compilador.
- **Tests y documentación:** `tests/packages/tinta_websocket.test.ts` usa
  sockets crudos y TLS como fixture sin dependencia npm de WebSocket y cubre
  handshake, texto, binario, 16/64 bits, fragmentación, ping/pong, close,
  UTF-8 inválido, unmasked, límites, truncado, timeout, wss, extensiones,
  subprotocolos, redirects, servidor secuencial y símbolos `tinta_ws_*`
  enlazados. `tests/websocket_offline.test.pengu` cubre opciones y URL. Se
  añaden `examples/client_websocket.pengu`, `examples/server_websocket.pengu`
  y `benchmarks/websocket_bench.pengu`, sin cifras inventadas. SSE, multipart,
  reconexión y backpressure bidireccional completa quedan para B.5b/B.5c.

## Fase 11.B.4d: pool y multiplexación HTTP/2 en el cliente

- **Sesión persistente:** el cliente HTTP/2 conserva una sesión nghttp2 por
  origen y configuración en el `ClientPool` de `ClientSession`, con
  `max_idle_per_origin`, `max_total` e `idle_timeout_ms`. La clave incluye
  origen, CA, ALPN, modo y SETTINGS; un cambio de cualquiera de ellos no
  reutiliza la sesión. `idle_connections()` cuenta HTTP/1.1 y HTTP/2 y se
  añaden `idle_h2_connections()` e `idle_http1_connections()`. El pool
  HTTP/1.1 no cambia.
- **Multiplexación real:** `ClientSession.send_batch(vector<Request>)` exige el
  mismo origen, HTTP/2 explícito y conexión directa. Abre varios streams en una
  sola sesión, respeta `SETTINGS_MAX_CONCURRENT_STREAMS` del servidor y
  devuelve `BatchResult` con las respuestas en orden. La API es bloqueante y
  serializa el avance de la sesión con un mutex nativo; no promete handlers ni
  callbacks concurrentes.
- **Flow control y streaming:** el shim crea la sesión con
  `nghttp2_option_set_no_auto_window_update` y consume los bloques con
  `nghttp2_session_consume` cuando los entrega. `open_stream` HTTP/2 devuelve
  tras las cabeceras, entrega el cuerpo por bloques, recoge trailers al EOF y
  devuelve la sesión al pool si sigue usable. Un cierre anticipado envía
  RST_STREAM y descarta la sesión. El cuerpo no se bufferiza completo: el
  buffer de cada stream queda acotado por su ventana (1 MiB por defecto) y
  `max_body`, y la ventana de conexión se amplía a 16 MiB para evitar que el
  umbral de actualización de una conexión bloquee a los demás streams.
- **GOAWAY y RST_STREAM:** después de GOAWAY no se envían streams nuevos. Un
  `REFUSED_STREAM` o un GOAWAY con `last_stream_id` anterior al stream se
  reintenta una sola vez y solo para métodos idempotentes (`GET`, `HEAD`,
  `OPTIONS`, `PUT`, `DELETE`). `POST` nunca se duplica en silencio. Los errores
  reutilizan `http2_goaway`, `http2_stream_reset`, `http2_unsupported`,
  `timeout`, `closed`, `io_failure`, `body_too_large`, `header_too_large`,
  `invalid_response` y `alpn_mismatch`; no hay diagnósticos nuevos del
  compilador.
- **Compatibilidad:** HTTP/1.1 sigue siendo el protocolo por defecto. TLS, SNI,
  CA, ALPN, hostname, cookies, redirects, compresión, proxy/CONNECT y las APIs
  de servidor conservan su contrato. La capa JavaScript sigue respondiendo
  `E0812` para `send_batch`, pool HTTP/2 y streaming HTTP/2.
- **Tests y documentación:** `tests/packages/tinta_http2.test.ts` comprueba una
  sola sesión TLS/nghttp2 para peticiones secuenciales, lote y streaming; más
  de un stream activo antes de responder; `MAX_CONCURRENT_STREAMS=2` con seis
  peticiones; cuerpos de 300 KB con flow control; trailers; GOAWAY; RST_STREAM
  y `REFUSED_STREAM` con reintento solo idempotente y POST sin duplicar;
  `open_stream`; idle timeout y cierre del pool; h2c, fallback, CA/hostname,
  timeout y límites; y símbolos `tinta_h2_client_*`,
  `nghttp2_session_consume` y `nghttp2_option_set_no_auto_window_update`.
  Añade `examples/client_http2_multiplex.pengu` y
  `benchmarks/http2_multiplex_bench.pengu`, sin cifras inventadas. No hay
  upstream nuevo: se conserva nghttp2 1.71.0 vendorizado y OpenSSL 3.

## Fase 11.B.4c: servidor HTTP/2 sobre nghttp2

- **Servidor h2:** `ServerTlsOptions.with_alpn("h2")` o
  `with_alpn("h2,http/1.1")` negocian HTTP/2 sobre TLS con nghttp2 1.71.0.
  `ServerConfig.with_http2_prior_knowledge(true)` habilita h2c de conocimiento
  previo en un listener en claro, sin `Upgrade` ni `HTTP2-Settings`. El valor
  por defecto sigue siendo HTTP/1.1 y no se finge ALPN: `h2` solo se anuncia si
  el servidor HTTP/2 nativo está compilado.
- **Sesión y streams:** cada conexión tiene una sesión nghttp2 servidor. Se
  manejan HEADERS/DATA/trailers, HPACK, SETTINGS (`MAX_CONCURRENT_STREAMS`,
  `INITIAL_WINDOW_SIZE`, `MAX_HEADER_LIST_SIZE`), flow control y
  `WINDOW_UPDATE` explícitos, RST_STREAM, GOAWAY y cierre ordenado. nghttp2 no
  envía `ENABLE_PUSH` en el servidor porque RFC 9113 lo prohíbe; el servidor no
  emite PUSH_PROMISE. El modo h2c es explícito y no degrada a HTTP/1.1.
- **Modelo de petición:** las pseudo-cabeceras `:method`, `:scheme`,
  `:authority` y `:path` se validan; las cabeceras de conexión se rechazan, `TE`
  solo admite `trailers` y `Content-Length` se contrasta con el cuerpo. El
  `Request` resultante usa versión `HTTP/2` y conserva `Host` sintetizado desde
  `:authority`. Los trailers de petición se validan y se conservan en la sesión
  nativa; el modelo `Request` de F11.A no tiene campo de trailers.
- **Routing y respuesta:** el despachador reutiliza `umbral::Router::dispatch_wire`
  y conserva 404/405+`Allow`, HEAD sobre GET, OPTIONS, middleware y error
  handler. `Response.trailers()` se envía como HEADERS finales. El cuerpo de
  respuesta se vacía hasta cerrar el stream, leyendo `WINDOW_UPDATE` cuando el
  cliente limita la ventana.
- **Concurrencia declarada:** varios streams de una conexión funcionan, pero
  las respuestas y los handlers se ejecutan en secuencia. Un worker atiende la
  sesión hasta entregar una petición y vuelve a la cola; el despachador
  serializado responde antes de devolver la conexión. No se promete
  concurrencia de handlers ni multiplexación de ejecución.
- **Límites y parada:** `max_header`, `max_body`, `max_requests` por conexión,
  timeout de petición/idle y `max_connections` se aplican. Superar cabeceras o
  cuerpo produce RST_STREAM (`PROTOCOL_ERROR`/`ENHANCE_YOUR_CALM`). SIGTERM,
  SIGINT, `shutdown` y el final de `serve_until` envían GOAWAY, drenan los
  streams activos hasta el plazo y cierran sin dejar sesiones nghttp2, SSL ni
  sockets. La sesión se libera también al cerrar la conexión desde el shim.
- **Compatibilidad:** HTTP/1.1 en claro y TLS, el cliente HTTP/2, proxy,
  CONNECT, cookies, redirects, compresión, streaming y el núcleo puro F11.A
  conservan su comportamiento. La capa JS de servidor sigue respondiendo
  `E0812`; no se añade servidor, TLS, h2 ni h2c a JavaScript.
- **Tests y documentación:** nueva `tests/packages/tinta_server_h2.test.ts` con
  cliente `node:http2`, h2c y TLS, ALPN/fallback, CA/hostname, mTLS,
  GET/POST, trailers, 404/405/HEAD/OPTIONS, middleware, ocho streams
  concurrentes en una conexión, cuerpo de 300 KB con flow control, límites,
  GOAWAY, SIGTERM y prueba de símbolos `nghttp2_session_server_new2`,
  `nghttp2_submit_response2` y `tinta_h2_server_*`; compila los shims con
  `-Wall -Wextra -Werror`, mantiene bindgen/audit y añade
  `examples/server_h2.pengu`, `benchmarks/server_h2_bench.pengu` y
  `tests/fixtures/serve_h2.pengu`. No hay cifras de benchmark inventadas ni
  cambios de upstream.

## Fase 11.B.4b: TLS servidor sobre OpenSSL 3

- **TLS servidor:** `ServerConfig.with_tls(ServerTlsOptions)` activa TLS en el
  acceptor y en los workers existentes. `server_tls(cert_pem, key_pem)` y
  `server_tls_mutual(cert_pem, key_pem, client_ca_pem)` aceptan la cadena de
  certificados y la clave como contenido PEM; `with_client_ca`, `with_alpn`,
  `with_min_version`, `with_max_version` y `with_handshake_timeout` ajustan la
  configuración. No existe un modo inseguro ni una forma de desactivar la
  verificación.
- **OpenSSL:** `native/src/tinta_server.c` crea un `SSL_CTX` por listener, carga
  la cadena, la clave sin contraseña y, si se pide, la CA de cliente; hace
  `SSL_accept` no bloqueante con `poll` y un timeout explícito, y usa
  `SSL_read`/`SSL_write` en el mismo handle. `SSL_CTX_up_ref` comparte el
  contexto con las conexiones vivas; el cierre hace `SSL_shutdown` best-effort,
  `SSL_free` y `close`. No se vendoriza OpenSSL ni se añade upstream nuevo.
- **mTLS y ALPN:** una CA de cliente no vacía activa
  `SSL_VERIFY_PEER | SSL_VERIFY_FAIL_IF_NO_PEER_CERT` y añade la CA al almacén
  y a `CertificateRequest`. El servidor solo anuncia `http/1.1`; `h2` es
  `invalid_alpn` porque el servidor HTTP/2 no existe en B.4b. Un ALPN sin
  intersección falla con `no_application_protocol`; sin ALPN del cliente se
  sigue en HTTP/1.1.
- **Errores estables:** `tls_certificate_invalid` para certificado/clave PEM
  inválidos o vacíos y `tls_client_auth_failed` para un certificado de cliente
  ausente o no confiable. Un handshake fallido (cliente en claro, CA/hostname,
  mTLS, ALPN o timeout) cierra solo esa conexión con un código estable y no
  tumba el acceptor ni el resto de conexiones.
- **Integración:** keep-alive conserva el `SSL *` y su contexto; `max_connections`,
  `workers`, timeouts de petición/idle, límite de peticiones, drenaje y
  SIGTERM/SIGINT no cambian. El modo secuencial `accept_request` también hace el
  handshake y devuelve el error en vez de fabricar una `Request`. El cliente
  nativo de `tinta` sigue hablando HTTP/1.1 por TLS contra este servidor.
- **Diagrama de capas:** TLS servidor es solo C++; la capa JS conserva el
  núcleo portable y sigue respondiendo `E0812` para `invoke "tinta/cpp"`. No
  hay servidor HTTP/2, multiplexación HTTP/2, h2c servidor, HTTP/3, WebSocket,
  SSE, multipart, proxy de servidor ni streaming incremental.
- **Tests y documentación:** nueva `tests/packages/tinta_server_tls.test.ts`
  con CA correcta/incorrecta, hostname distinto, cliente en claro, timeout de
  handshake, mTLS aceptado/rechazado, keep-alive, cuerpo grande, SIGTERM con
  drenaje, cliente nativo, `-Wall -Wextra -Werror`, bindgen y `pengu audit`;
  fixtures en `tests/fixtures/tls/`. Se añaden `examples/server_tls.pengu`,
  `benchmarks/server_tls_bench.pengu`, `tests/fixtures/serve_tls.pengu` y la
  documentación de `docs/libraries.md`, `docs/bindings.md`,
  `docs/javascript.md` y el README de `tinta`.

## Fase 11.B.4a: cliente HTTP/2 sobre nghttp2

- **Cliente HTTP/2 de un stream:** `Client.with_http2(Http2Options)` activa
  HTTP/2 de forma explícita; HTTP/1.1 sigue siendo el valor por defecto.
  `Http2Mode` ofrece `Disabled`, `Tls` (ALPN `h2` obligatorio),
  `TlsFallback` (`h2,http/1.1` con caída a HTTP/1.1 en la misma conexión) y
  `PriorKnowledge` (h2c en claro sobre `http://`, sin upgrade). Una llamada usa
  exactamente un stream; la multiplexación queda para B.4b.
- **Wire:** `native/src/tinta_h2.c` usa nghttp2 1.71.0 para HEADERS/DATA,
  pseudo-campos, HPACK, SETTINGS, flow control, trailers, GOAWAY, RST_STREAM y
  ventana inicial. Se anuncian `MAX_CONCURRENT_STREAMS`,
  `INITIAL_WINDOW_SIZE`, `MAX_HEADER_LIST_SIZE` y `ENABLE_PUSH=0`. Los cuerpos
  grandes de petición y respuesta respetan flow control; `max_body` y
  `max_header` se aplican sin truncar en silencio.
- **TLS:** el shim TLS devuelve el ALPN negociado y añade
  `tinta_tls_connect_negotiated`. `Tls` exige `h2`; `TlsFallback` acepta
  `http/1.1` o ningún ALPN y continúa HTTP/1.1 por la misma conexión. La
  verificación de certificado y nombre, SNI, CA y timeouts siguen siempre
  activos; no hay modo inseguro. Un fallo de ALPN se reporta como
  `alpn_mismatch` cuando OpenSSL recibe el alert correspondiente.
- **Respuesta y errores:** `Response` gana `trailers()` y `trailer(nombre)` sin
  duplicar el tipo. Se añaden `http2_unsupported`, `http2_goaway` y
  `http2_stream_reset` a `HttpErrorKind`; el resto reutiliza los códigos
  estables existentes. Cookies, redirects, gzip/deflate, timeouts y límites
  conservan su semántica.
- **Upstream:** `[binding.upstreams.nghttp2]` fija nghttp2 1.71.0 (MIT), URL de
  la release y el SHA-256 real del tarball, con
  `vendored = "third_party/nghttp2"`. `pengu audit` lo verifica como árbol
  vendorizado íntegro. `nghttp2_posix.c` es un envoltorio de build que aporta
  las declaraciones POSIX que el `config.h` de upstream habría definido; las
  fuentes de `lib/` no se modifican. `licenses/nghttp2.txt`, `COPYING` y
  `NOTICE` conservan la atribución. No se enlaza la `libnghttp2` del host.
- **Límites declarados:** no hay servidor HTTP/2, multiplexación entre
  peticiones concurrentes, pool HTTP/2, `open_stream` HTTP/2, HTTP/2 sobre
  proxy ni HTTP/3. `open_stream` y el proxy con HTTP/2 devuelven
  `http2_unsupported`; `ClientSession.idle_connections()` sigue en cero porque
  cada petición abre y cierra su conexión.
- **Tests:** nueva `tests/packages/tinta_http2.test.ts` con servidores HTTP/2
  TLS y h2c locales, GET/POST, trailers, cuerpos grandes y flow control,
  compresión, cookies, redirects, RST_STREAM, GOAWAY, timeout, fallback a
  HTTP/1.1, ALPN incorrecto, certificado/hostname y límites; comprueba la
  versión de nghttp2, compila el shim con `-Wall -Wextra -Werror` y exige que
  el binario enlace `nghttp2_session_client_new`, `nghttp2_submit_request2` y
  `tinta_h2_request`. Se añaden `tests/http2_integration.pengu`,
  `examples/client_http2.pengu` y `benchmarks/http2_bench.pengu`.
- **Fuera:** B.4c (servidor HTTP/2 y multiplexación), B.5, B.6, HTTP/3,
  WebSocket, SSE, multipart, proxy auth y TLS contra el proxy.

## Fase 11.B.3: servidor con acceptor, pool y routing

- **B.3a — acceptor y workers:** `native/src/tinta_server.c` añade un acceptor
  basado en `poll` que alimenta una cola acotada y thread-safe de conexiones.
  `Server::serve_until(handler, max_requests)` arranca un pool acotado de
  workers de transporte (`with_workers`, 1..64), cada uno lee y parsea una
  petición y la entrega al despachador. El handler se ejecuta serializado en el
  hilo que llama a `serve`; no hay callback C hacia una closure ni promesa de
  handler concurrente. Las colas tienen capacidad fija y no crecen sin límite.
- **Límites y parada:** `with_max_connections` (1..65536),
  `with_drain_timeout` (1..300000 ms), `with_workers`, keep-alive, timeout idle,
  límite de peticiones por conexión y `max_header`/`max_body` se conservan.
  SIGTERM/SIGINT inician una parada ordenada: se deja de aceptar, se drena la
  cola de peticiones, se cierran las conexiones ociosas y, al vencer el plazo,
  se fuerza el cierre y se reporta `forced_connections()`. `shutdown` es
  idempotente fuera del bucle.
- **B.3b — routing real:** `umbral::serve_router(server, router, max_requests)`
  conecta `Router::dispatch_wire` con el servidor nativo. Se cubren 404, 405 con
  `Allow`, HEAD sobre GET (conserva `Content-Length` y omite el cuerpo),
  OPTIONS, middleware y el handler de error puro. `Router::dispatch` conserva
  su contrato F11.A de vaciar el cuerpo en HEAD.
- **Cuerpos y respuestas:** el cuerpo de petición se sigue bufferizando hasta
  `max_body`; B.3a no entrega un lector incremental de socket. Las respuestas
  se escriben completas (bufferizadas o chunked en memoria), sin streaming
  incremental. Esta limitación queda explícita y no se disfraza de soporte.
- **Frontera nativa:** se añaden colas, acceptor `poll`, `shutdown` forzado y
  captura de SIGTERM/SIGINT al shim existente. No se añade libuv ni un upstream
  nuevo; el reactor completo no bloqueante y el handler concurrente quedan
  bloqueados por las reglas actuales de `ThreadSafe` sobre `function<...>` y por
  el coste de un reactor propio. La API pública sigue sin `raw<T>`, `unsafe` ni
  `extern`; `E0812` sigue vigente en JavaScript.
- **Tests:** nueva `tests/packages/tinta_server_loop.test.ts` con routing real,
  64 conexiones concurrentes, cabecera lenta, cancelación, SIGTERM con drenaje,
  SIGTERM con cierre forzado y puerto cerrado. `tests/server_offline.test.pengu`
  cubre la configuración nueva. Se añaden `examples/server_serve.pengu` y
  `benchmarks/server_loop_bench.pengu`; `pengu audit`, `pengu bindgen --check`,
  `pengu test .`, `-Wall -Wextra -Werror` y `pengu fmt --check` cierran la
  puerta.
- **Fuera:** HTTP/2, HTTP/3, WebSocket, SSE, multipart, TLS servidor,
  autenticación de proxy, streaming bidireccional y un reactor libuv completo.

## Fase 11.B.2h: llhttp 9.5.0 en el parser HTTP/1.1

- **Parser nativo:** `native/src/tinta_http.c` y `native/include/tinta_http.h`
  envuelven llhttp 9.5.0 para parsear la línea inicial y las cabeceras de
  peticiones y respuestas. Cliente bufferizado, `ResponseStream`, respuestas
  `CONNECT` y servidor usan el mismo parseo; el cuerpo, el chunked, los
  trailers y los límites siguen en los decodificadores PenguScript ya probados.
- **Metadata:** `[binding.upstreams.llhttp]` fija llhttp 9.5.0, licencia `MIT`,
  URL de release y `vendored = "third_party/llhttp"` con el SHA-256 del árbol.
  `pengu audit` lo verifica como árbol vendorizado íntegro. Se añade
  `bindings/tinta/tinta_http.d.pengu`, `licenses/llhttp.txt` y la atribución en
  `NOTICE`.
- **Compatibilidad:** llhttp es el parser principal. El parser histórico queda
  como fallback cuando llhttp rechaza una forma que `tinta` aceptaba y el
  parser histórico sí acepta; el caso documentado es `Content-Length`
  duplicado con el mismo valor. Un `Content-Length` contradictorio sigue
  fallando. Se conservan `unsupported_method`, `invalid_request`,
  `invalid_response`, `header_too_large`, `body_too_large`, `chunked` y
  `CONNECT` con HTTP/1.0/1.1.
- **Sin cambios de API:** no se añade `raw<T>`, `unsafe` ni `extern` a la API
  pública. El núcleo F11.A y el backend JavaScript no cambian; las APIs de
  servidor y streaming siguen respondiendo `E0812` en JS.
- **Tests:** nueva `tests/packages/tinta_http.test.ts` que compila el shim
  contra llhttp vendorizado y comprueba versión, framing, `CONNECT`, duplicados
  y límites, además de exigir que los binarios de cliente y servidor enlacen
  `llhttp_execute` y el shim mediante símbolos. `tinta_client.test.ts` añade
  respuesta byte a byte, cabeceras divididas, cabeceras duplicadas, bytes
  sobrantes y streaming fragmentado; `tinta_server.test.ts` añade petición byte
  a byte, cabeceras divididas y `Content-Length` duplicado.
- **Fuera:** B.3 (event loop, pool de workers, routing, graceful shutdown),
  HTTP/2, HTTP/3, WebSocket, SSE, multipart, streaming de petición,
  autenticación de proxy y TLS contra el proxy.

## Fase 11.B.2g: CONNECT y TLS sobre proxy

- **Túnel `CONNECT`:** `Http(proxy)` sirve `https://` abriendo un túnel con
  `CONNECT host:puerto HTTP/1.1` (autoridad siempre con puerto) y el `Host` del
  destino. El cliente lee la respuesta con el límite de cabeceras, exige 2xx y
  rechaza un cuerpo tras las cabeceras; el fallo del proxy es
  `proxy_connect_failed`. `Proxy::Https` devuelve `proxy_tls_unsupported`
  porque TLS contra el proxy no está implementado. `NoProxy` sigue siendo modo
  directo.
- **TLS dentro del túnel:** el shim `tinta_tls.c` añade
  `tinta_tls_connect_adopted`, que hace el handshake sobre el descriptor ya
  conectado usando el hostname del destino para SNI y verificación. La
  propiedad pasa del shim TCP al TLS: el handle TCP queda cerrado y, si el
  handshake falla, el shim TLS cierra el descriptor; un handle inventado o ya
  transferido devuelve `closed` sin desreferenciar nada. La verificación de
  cadena y nombre sigue siendo obligatoria.
- **Pool:** la clave incluye proxy, destino y configuración TLS (CA/ALPN); el
  túnel se reutiliza solo si la respuesta no pide cerrar. `ClientSession`
  comparte el túnel entre peticiones y `open_stream`; un error de `CONNECT`,
  TLS o E/S cierra el socket y no deja handles en el pool.
- **Redirects, cookies y streaming:** cada salto `https://` usa `CONNECT`, el
  jar conserva el origen del destino y `open_stream` usa el mismo túnel y
  devuelve la conexión al pool al EOF.
- **JavaScript:** el tipo `Proxy` sigue siendo portable, pero `CONNECT`, TLS
  sobre túnel y el transporte con proxy son exclusivos de C++; un programa que
  use `Client`/`ClientSession` con proxy y `--target js` responde `E0812`.
- **Nativo:** nuevo shim interno `tinta_tcp_detach_fd` (no público) y
  `tinta_tls_connect_adopted` declarado en `tinta_tls.h`. Se regenera
  `bindings/tinta/tinta_tls.d.pengu` y su checksum; `pengu audit` y
  `pengu bindgen --check` verifican el árbol. No se añade upstream nuevo: se
  reutilizan OpenSSL 3 y el shim TCP.
- **Tests:** `tests/proxy_connect_integration.pengu` y
  `tests/packages/tinta_client.test.ts` levantan un proxy `CONNECT` real y un
  servidor TLS de fixture. Cubren GET/POST, hostname y CA incorrectos, proxy
  que rechaza el túnel, `Https(proxy)`, `NoProxy`, pool con un solo túnel,
  cierre sin sockets y streaming. Se añade
  `examples/client_proxy_connect.pengu` y
  `benchmarks/proxy_connect_bench.pengu`.
- **Documentación:** se actualizan `docs/libraries.md`, `docs/javascript.md`,
  `docs/bindings.md`, `README.md`, el README, la API generada y este changelog.
  No se implementan TLS contra el proxy, autenticación de proxy, llhttp,
  HTTP/2, HTTP/3 ni B.3.

## Fase 11.B.2f: proxy HTTP

- **API portable:** `packages/tinta` añade `Proxy` con `None`, `Http(Url)`,
  `Https(Url)` y `NoProxy(vector<string>)`, más `proxy_http`, `proxy_https`,
  `proxy_no_proxy`, `proxy_name`, `proxy_url`, `proxy_mode`, `proxy_bypasses`
  y `validate_proxy`. `Client.with_proxy(proxy)` sustituye la configuración y
  `proxy()` la consulta; `ClientSession` usa siempre la del `Client`. No se leen
  `http_proxy`, `https_proxy` ni `no_proxy` del entorno.
- **Transporte:** para `http://`, el cliente conecta al proxy y envía el
  request-target absoluto `http://host[:puerto]/ruta?query`. El `Host` y las
  cabeceras del usuario siguen siendo los del destino. `NoProxy` es modo directo
  con matching exacto o por sufijo con punto. `https://` con proxy y
  `Https(proxy)` devuelven `proxy_connect_unsupported`; `CONNECT` queda para
  B.2g. Un proxy caído conserva `connection_refused`, `dns_failure` o `timeout`.
- **Autenticación:** no hay credenciales de proxy; `Proxy-Authorization`
  devuelve `invalid_request` antes de conectar, con un mensaje claro.
- **Pool, redirects, cookies y streaming:** la clave del pool incluye proxy y
  destino, así que una conexión al proxy no se mezcla con una directa. Los
  redirects usan el proxy en cada salto `http://`; las cookies se guardan para
  el origen del destino; `open_stream` usa el mismo request-target y pool.
  gzip/deflate, chunked, timeouts y límites conservan su semántica.
- **Nativo:** no se añade upstream, shim ni `.d.pengu`; se reutiliza
  `tinta_tcp.c`. `pengu audit` y `pengu bindgen --check` siguen igual.
- **JavaScript:** `Proxy` y sus helpers compilan en JS, pero el transporte con
  proxy es exclusivo de C++ y responde `E0812` con `--target js`.
- **Tests:** `tests/client_offline.test.pengu` cubre configuración, matching y
  errores sin red; `tests/proxy_integration.pengu` y
  `tests/packages/tinta_client.test.ts` levantan un proxy real que reenvía
  `GET`/`POST` y responde a rutas controladas, y verifican request-target
  absoluto, `Host`, cabeceras, `NoProxy`, proxy caído, `Proxy-Authorization`,
  redirects, cookies, pool y streaming. Se añade `examples/client_proxy.pengu`.
- **Documentación:** se actualizan `docs/libraries.md`, `docs/javascript.md`,
  `docs/bindings.md`, `README.md`, el README y la API de `tinta`. No se
  implementan `CONNECT`, proxy HTTPS/TLS, autenticación de proxy, llhttp,
  HTTP/2, HTTP/3 ni B.3.

## Fase 11.B.2e: streaming de respuesta

- **API nativa:** `Client.open_stream(metodo, target, cuerpo)` y
  `ClientSession.open_stream(metodo, target, cuerpo)` devuelven
  `StreamOpenResult` tras leer solo las cabeceras. `ResponseStream` expone
  `status()`, `headers()`, `read(max_bytes) -> StreamReadResult`, `close()`,
  `is_eof()`, `is_closed()` y `last_error()`. `StreamReadResult` ofrece bytes,
  `eof` y error. La API de streaming no expone handles de socket, `raw<T>`,
  `unsafe` ni `extern`.
- **Framing:** lectura incremental de `Content-Length`, chunked con extensiones
  y trailers, y cuerpo hasta cierre. `HEAD`, 204 y 304 terminan en la primera
  lectura. `max_body` se aplica al total acumulado y devuelve `body_too_large`;
  los trailers se limitan con `max_header`. Un chunk o trailer malformado es
  `invalid_response`.
- **Pool:** el estado del pool se comparte entre la sesión y sus streams con
  `shared<ClientPool>`, sin pool global. Al EOF la conexión vuelve al pool solo
  si el cuerpo se consumió completo, el búfer quedó vacío y el framing es
  reutilizable. Un error o un `close` anticipado cierran el socket. Si la
  sesión cerró el pool mientras un stream sigue activo, la liberación posterior
  cierra el handle. `Client` no tiene pool y cierra al terminar.
- **Redirects, cookies y compresión:** `open_stream` no sigue redirects; un 3xx
  se entrega como stream normal. La sesión envía el jar al abrir y guarda las
  `Set-Cookie` de las cabeceras en ese momento. El streaming no decodifica
  gzip/deflate de forma incremental y anuncia `identity` salvo cabecera manual.
- **Ciclo de vida:** `ResponseStream` no tiene destructor implícito, igual que
  `HttpStream`: debe consumirse o cerrarse. `ResponseStream` conserva el token
  opaco del handle y `HttpStream` añade `detach()` para transferir la conexión
  al pool sin cerrarla.
- **JavaScript:** `open_stream` y `ResponseStream` son exclusivos de C++;
  `--target js` responde `E0812`. La alternativa documentada es
  `fetch`/`Promise` y los streams del host.
- **Tests:** `tests/client_offline.test.pengu`, `tests/integration.pengu` y
  `tests/packages/tinta_client.test.ts` cubren `Content-Length` en trozos,
  chunked con extensión/trailer, cuerpo hasta cierre, `HEAD`/204/304,
  `max_body` declarado y acumulado, lectura parcial, cierre anticipado, error de
  red a mitad, `Connection: close`, redirect no seguido, cookies al abrir y
  reutilización/no reutilización del pool contando conexiones. El test de
  TypeScript comprueba que no quedan sockets abiertos.
- **Documentación:** se actualizan `docs/libraries.md`, `docs/javascript.md`,
  `docs/bindings.md`, `README.md`, el README y la API de `tinta`, un ejemplo
  `examples/client_stream.pengu` y un benchmark `benchmarks/stream_bench.pengu`.
  No se implementan proxy, `CONNECT`, llhttp, HTTP/2, HTTP/3 ni B.3.

## Fase 11.B.2d: pool de conexiones del cliente

- **API portable:** `packages/tinta` añade `PoolOptions` con `enabled`,
  `max_idle_per_origin`, `max_total` e `idle_timeout_ms`. Por defecto está
  activo, conserva 4 conexiones ociosas por origen, 8 en total y 30 s de
  timeout idle. `pool_options()`, `with_enabled`, `with_max_idle_per_origin`,
  `with_max_total`, `with_idle_timeout` y `validate_pool_options` compilan en
  C++ y JavaScript sin `extern`, `raw<T>` ni `unsafe`.
- **Sesión:** `ClientSession` posee un pool propio con `pool_options()`,
  `is_pool_enabled()`, `idle_connections()`, `with_pool(PoolOptions)` y
  `with_pool_enabled(bool)`. `with_pool`, `with_pool_enabled`, `with_client` y
  `with_jar` son `mut` y cierran el pool anterior; no hay pool global ni
  conexiones compartidas entre sesiones. `Client` sigue abriendo y cerrando una
  conexión por petición.
- **Reutilización:** la clave es esquema + host + puerto + CA/ALPN TLS
  relevante. Una conexión vuelve al pool solo si la respuesta no pide
  `Connection: close`, la petición tampoco lo pidió y el cuerpo se leyó completo
  con `Content-Length`, chunked o sin cuerpo (`HEAD`, 204, 304). Un cuerpo
  delimitado por EOF no se reutiliza.
- **Límites y cierre:** `max_idle_per_origin` y `max_total` acotan las
  conexiones ociosas; al liberar una que no cabe se cierra en el acto.
  `idle_timeout_ms` descarta conexiones vencidas antes de reutilizarlas.
  `ClientSession.close()` vacía el pool y es idempotente. Los errores de
  escritura, lectura o parseo cierran y descartan la conexión, sin devolver
  handles dudosos al pool.
- **Compatibilidad:** redirects, cookies, gzip/deflate, chunked, TLS, timeouts
  y límites conservan su semántica. No se añade proxy, `CONNECT`, streaming,
  llhttp, HTTP/2, HTTP/3, pool global, upstream ni shim nuevos. La capa JS solo
  expone `PoolOptions`; el pool con handles es exclusivo de C++.
- **Tests:** `tests/pool.test.pengu` cubre opciones, validación y sesión sin
  red; `tests/integration.pengu` y `tests/packages/tinta_client.test.ts`
  levantan servidores keep-alive que cuentan conexiones por etiqueta y cubren
  dos GET con una conexión, `Connection: close`, distinto origen, límites,
  timeout idle, pool desactivado, aislamiento entre sesiones, cierre de sesión,
  redirect + cookie, error de parseo sin handles colgados y ausencia de sockets
  abiertos al terminar.
- **Documentación:** se actualizan `docs/libraries.md` (B.2d y límites),
  `docs/javascript.md`, `docs/bindings.md`, `README.md`, el README de `tinta`,
  la API generada, un ejemplo `examples/client_pool.pengu` y un benchmark
  `benchmarks/pool_bench.pengu`. No se implementan B.2e, B.3 ni B.4–B.6.

## Fase 11.B.2c: cookies del cliente

- **API portable:** `packages/tinta` añade `SameSite`, `Cookie` y `CookieJar`
  al núcleo portable. `Cookie` guarda nombre, valor, dominio, path,
  `expires_at` (epoch o `none` para sesión), `Secure`, `HttpOnly`, `SameSite` y
  `host_only`. `CookieJar` ofrece `add`, `get`, `remove`, `clear`, `cookies`,
  `header_for(url)` y `store_from_response(url, headers)`, con variantes
  `*_at(..., ahora)` para pruebas deterministas. Los tipos y el jar compilan en
  C++ y JavaScript sin `extern`, `raw<T>` ni `unsafe`.
- **Parser `Set-Cookie`:** acepta `Domain`, `Path`, `Expires` (RFC 1123),
  `Max-Age`, `Secure`, `HttpOnly` y `SameSite`. `Max-Age` prevalece sobre
  `Expires`; `Max-Age=0` o un `Expires` pasado elimina la cookie. Un nombre,
  valor, dominio o cabecera malformada se ignora sin romper la respuesta ni las
  demás `Set-Cookie`. Un `Secure` emitido por http no se almacena.
- **Matching:** cookies host-only y de dominio, subdominios, path por segmento,
  `Secure` solo por https, expiración y orden por path más largo. No se
  implementa una lista de sufijos públicos: se rechazan dominios de una sola
  etiqueta, TLD sueltos y dominios no relacionados con el origen.
- **Sesión nativa:** `ClientSession` (`client_session`,
  `client_session_with`) posee un `CookieJar` explícito; `Client` sigue siendo
  el cliente sin estado. Sus peticiones son `mut`, envían el `Cookie` de la URL
  y guardan las `Set-Cookie` de todos los saltos de redirect. Dos sesiones no
  comparten cookies y no hay jar global.
- **Cookie manual y cross-origin:** una cabecera `Cookie` del usuario se
  conserva sin jar y se combina con el jar sin duplicar nombres (gana la
  manual). En un redirect cross-origin se descarta la cookie manual; las
  cookies del jar solo viajan si su dominio y path siguen casando.
- **Tests:** `tests/cookies.test.pengu` cubre el parser y el matching portable
  en C++ y JavaScript; `tests/integration.pengu` y
  `tests/packages/tinta_client.test.ts` usan servidores HTTP y TLS locales para
  comprobar envío, aislamiento de sesiones, path, expiración, borrado, dominio,
  redirect, cross-origin y `Secure`. El test de sesión sin red cubre `add`,
  `remove`, `clear`, `cookie_header` y cierre.
- **Documentación:** se actualizan `docs/libraries.md` (B.2c y límites),
  `docs/bindings.md`, `docs/javascript.md`, `README.md`, el README de `tinta`,
  la API generada y este changelog. No se implementan proxy, `CONNECT`,
  pooling, streaming, PSL, cookies de servidor, persistencia, B.2d, B.3–B.6 ni
  compresión de servidor o de peticiones.

## Fase 11.B.2b: gzip y deflate en el cliente

- **Shim zlib nativo**: `packages/tinta` añade
  `native/include/tinta_zlib.h` y `native/src/tinta_zlib.c`. Expone handles
  opacos y buffers hexadecimales, sin `raw<T>`, `unsafe` ni `extern` públicos.
  `inflateInit2`/`inflate` decodifican gzip (RFC 1952) y deflate (zlib RFC 1950
  o crudo RFC 1951) y `max_out` se comprueba mientras se infla, así que una
  bomba no reserva más memoria que el límite.
- **Upstream fijado**: `pengu.toml` declara `[binding.upstreams.zlib]` con zlib
  1.4, `license = "Zlib"`, la URL oficial
  `https://zlib.net/zlib-1.4.tar.gz` y el SHA-256 real del tarball
  (`02dd159783677a749c04adbdd02b55b8a2bcc7e054f51b76b549199a916ad584`). Se
  enlaza la zlib del sistema con `links = ["z"]` en Linux y macOS; no hay árbol
  vendorizado y el checksum es declarativo. `licenses/zlib.txt` y `NOTICE`
  conservan la atribución. `bindings/tinta/tinta_zlib.d.pengu` se genera y se
  fija en `[binding.generated]`.
- **Cliente**: envía `Accept-Encoding: gzip, deflate` por defecto y decodifica
  `Content-Encoding: gzip` y `deflate`; `identity` pasa sin cambios. Las
  codificaciones desconocidas y las cadenas de codificaciones devuelven
  `unsupported_encoding`, un `HttpErrorKind` nuevo. No se intenta una doble
  decodificación. `HEAD`, 204 y 304 no se decodifican.
- **Límites y verificación**: `max_body` se aplica al cuerpo descomprimido; un
  cuerpo que lo supera devuelve `body_too_large`. El wire conserva el mismo
  límite como cota de memoria. gzip verifica CRC-32 e ISIZE; un flujo truncado,
  corrupto, con CRC/tamaño incorrecto o con basura al final devuelve
  `invalid_response`. Tras decodificar se eliminan `Content-Encoding` y
  `Content-Length`.
- **API**: `Client.with_compression(bool)` y `Client.compression()` permiten
  desactivar la negociación y la decodificación; con `false` se envía
  `Accept-Encoding: identity` y una respuesta comprimida devuelve
  `unsupported_encoding`. Una cabecera `Accept-Encoding` manual se conserva.
- **Redirects y chunked**: la decodificación se aplica al salto final, después
  de resolver `Content-Length` o chunked; TLS, timeouts, redirects y límites
  actuales no cambian.
- **Tests**: `tests/packages/tinta_client.test.ts` sirve gzip, deflate zlib,
  deflate crudo, gzip chunked, gzip con redirect, gzip grande, gzip truncado,
  gzip corrupto, CRC incorrecto, codificación desconocida, doble codificación y
  una bomba que supera `max_body`. La integración PenguScript cubre
  `Accept-Encoding` por defecto/desactivado, `HEAD` y 204 sin cuerpo y la
  cabecera manual. El shim compila con `-Wall -Wextra -Werror`, se mide su ABI y
  `pengu audit`/`pengu bindgen --check` pasan.
- **Documentación**: se actualizan `docs/libraries.md` (B.2b y límites),
  `docs/bindings.md`, `docs/javascript.md`, el README de `tinta`, la API
  generada y este changelog. No se implementan cookies, `CookieJar`, proxy,
  `CONNECT`, pooling, streaming, compresión de servidor ni de peticiones,
  B.2c, B.3–B.6.

## Fase 11.B.2a: redirects del cliente

- **`RedirectPolicy` portable**: nuevo `omen` con `None`, `Manual` y
  `Follow(int)`, helper `follow(n)`, `redirect_limit(policy)` y
  `validate_redirect_policy(policy)`. El rango válido es 1..20; el cliente
  rechaza una política fuera de rango con `invalid_limit` en lugar de
  recortarla en silencio. `client()` usa `Follow(10)` por defecto.
- **`Client` inmutable**: añade `with_redirects(policy)` y `redirects()`. El
  constructor conserva sus argumentos anteriores y añade la política con valor
  por defecto, así que `client()` y las copias `with_*` siguen funcionando.
- **Seguimiento de redirects**: `request` y `send` siguen 301, 302, 303, 307 y
  308. 301/302/303 convierten `POST` en `GET` sin cuerpo; en 301/302 el resto
  de métodos conserva cuerpo y en 303 lo elimina; 307/308 conservan método y
  cuerpo. `HEAD` sigue siendo `HEAD` sin cuerpo en todos los saltos.
- **`Location` y bucles**: se aceptan URLs absolutas y referencias relativas
  resueltas con `url_join`. Un `Location` ausente o vacío es
  `invalid_response`; una URL inválida conserva su error de URL. Un bucle por
  URL visitada o agotar el límite devuelve `too_many_redirects`, el único
  `HttpErrorKind` nuevo.
- **Cross-origin**: al cambiar esquema, host o puerto se eliminan
  `Authorization`, `Proxy-Authorization` y `Cookie` de la petición siguiente,
  y se elimina `Host` para recalcularlo. Las cookies todavía no existen como
  API. El cliente no resucita credenciales si la cadena vuelve al origen
  original.
- **HTTP/HTTPS**: un redirect puede cambiar de esquema; el salto `https` usa
  el `TlsOptions` del cliente con verificación de cadena y nombre siempre
  activa. Cada salto abre su propia conexión; no hay pooling.
- **Tests**: la integración con dos servidores HTTP locales y uno TLS cubre
  301/302/303/307/308, relativo, absoluto, cross-origin con credenciales,
  límite, bucle, `Location` ausente/inválido, `None`/`Manual`,
  `POST 303 -> GET`, cuerpo preservado en 307/308, `HEAD`, HTTP -> HTTPS y
  política fuera de rango. El test de TypeScript verifica método, path,
  cabeceras y cuerpo recibidos por el servidor. Se añade una regresión de
  codegen para variantes sin payload de un `omen` cualificado con realm.
- **Documentación**: se actualizan `docs/libraries.md`, el README de `tinta`,
  la API generada y este changelog. No se implementan cookies, `CookieJar`,
  proxy, `CONNECT`, compresión, pooling, streaming, reintentos, `Retry-After`,
  `Referer`, B.2b, B.3–B.6 ni cambios de servidor.

## Fase 11.B.1.2d: keep-alive y chunked

- **Keep-alive en el servidor**: `accept_request` reutiliza una conexión
  HTTP/1.1 para la siguiente petición secuencial. `Connection: close` la
  cierra; HTTP/1.0 solo la conserva con `Connection: keep-alive` explícito.
  `ServerAcceptResult` añade `is_disconnected()` para distinguir un cierre
  ordenado del par de un timeout o de un error de parseo. El estado pendiente
  se conserva entre peticiones, incluido el resto ya leído del socket.
- **Límites de conexión**: `ServerConfig` añade `idle_timeout_ms` (60 s por
  defecto) y `max_requests` (100 por defecto), con `with_idle_timeout` y
  `with_max_requests`. El timeout idle cierra una conexión ociosa sin
  convertirlo en error de petición; el límite fuerza `Connection: close` en la
  última respuesta permitida. La configuración por defecto pasa a
  `keep_alive = true`.
- **Chunked de entrada**: el parser del servidor acepta
  `Transfer-Encoding: chunked`, extensiones de chunk y trailers, exige el CRLF
  de cada trozo y aplica límites de línea, número de trozos, cuerpo y
  cabeceras de trailer. Un tamaño no hexadecimal, un trailer sin `:`, un
  cuerpo truncado o un chunk que supera `max_body` devuelve un error estable
  (400/413/431) sin reservar memoria por el tamaño declarado. HTTP/1.0 con
  chunked sigue respondiendo `chunked_unsupported` (501).
- **Chunked de salida**: `response_chunked(response)` marca una respuesta para
  que `send_response` emita `Transfer-Encoding: chunked`, elimine
  `Content-Length` y codifique el cuerpo completo en memoria en trozos de
  16 KiB. `HEAD` conserva las cabeceras chunked y no escribe cuerpo; en
  HTTP/1.0 la respuesta se degrada a `Content-Length` porque esa versión no
  delimita cuerpos con chunked. No hay streaming incremental.
- **Cliente**: `read_response` decodifica respuestas chunked con extensiones,
  trailers y límites, en lugar de devolver `chunked_unsupported`. Un chunk
  malformado o truncado es `invalid_response` y un cuerpo por encima de
  `max_body` es `body_too_large`.
- **HTTP/1.0 y versiones**: el servidor acepta HTTP/1.0 sin `Host` obligatorio
  (HTTP/1.1 sí lo exige), responde con la misma versión recibida y conserva
  `Request.version()` a través de `with_headers`/`with_body`.
- **Diagnóstico TLS**: un ClientHello TLS se detecta también después de la
  primera lectura y recibe 400 con `tls_unsupported`; no se cierra la conexión
  en silencio.
- **Tests**: se añaden casos de chunked con extensión y trailer, chunk
  malformado, trailer malformado, límite de cuerpo, chunked en HTTP/1.0,
  respuesta chunked con `HEAD`, respuesta grande, dos peticiones secuenciales y
  encadenadas, `Connection: close`, HTTP/1.0 con y sin keep-alive, timeout idle
  y límite de peticiones por conexión. El cliente cubre chunked con
  extensiones/trailers, chunk malformado, CRLF inválido y límite.
- **Documentación**: se actualizan README de `tinta`, `docs/libraries.md`,
  `docs/javascript.md`, `docs/bindings.md`, `README.md`, API generada, ejemplo
  del servidor y benchmark. No se implementan B.2/B.3, TLS servidor, event
  loop, pool de workers, streaming incremental ni HTTP/2/HTTP/3.

## Fase 11.B.1.2c: servidor HTTP/1.1

- **Servidor nativo en `tinta`**: `packages/tinta` añade `ServerConfig`,
  `server_config()`, `server(config)` y `Server` con `bind`, `local_port`,
  `accept_request`, `send_response`, `close_connection` y `close`. El modelo es
  explícito, sin callback C: el handler vive en PenguScript. Una conexión por
  vez, sin hilos, event loop ni pool; `keep_alive` se acepta pero todavía no
  reutiliza la conexión.
- **Shim POSIX**: `native/include/tinta_server.h` y
  `native/src/tinta_server.c` ofrecen bind/listen/accept/read/write/close con
  puerto efímero, timeouts y handles opacos validados por generación. El C solo
  transporta bytes; el parser HTTP/1.1, los límites y la serialización viven en
  `server_support.pengu`.
- **HTTP/1.1 estricto**: línea de petición, `Host` obligatorio, cabeceras CRLF,
  `Content-Length` y cuerpo; `HEAD` sin cuerpo; 400 para peticiones
  malformadas, 413 para `body_too_large`, 431 para `header_too_large`, 501 para
  chunked o método desconocido y `tls_unsupported` ante un ClientHello TLS. No
  hay TLS servidor, HTTP/2, HTTP/3, redirects, cookies, proxy, compresión ni
  pool.
- **API pública**: `Request` se reutiliza y gana `version()`, `path()` y
  `query()`; `Response` sigue siendo el mismo tipo. `ServerAcceptResult`
  distingue petición, error y timeout. `server_error_response` y
  `server_status_for_error` dan una respuesta estable sin obligar a `tinta` a
  decidir por el handler.
- **Metadata**: `pengu.toml` añade `native/src/tinta_server.c` y fija
  `bindings/tinta/tinta_server.d.pengu` en `[binding.generated]`. No se añade
  un upstream nuevo: el servidor usa sockets del sistema. El lock se actualiza
  y `pengu audit` sigue verificando OpenSSL y los tres `.d.pengu`.
- **Tests**: `tests/packages/tinta_server.test.ts` arranca el servidor en un
  proceso separado con puerto efímero y cubre GET/POST, método, ruta, query,
  versión, cabeceras, cuerpo, `HEAD`, 404, 405, 400, 413, 431, método
  desconocido, chunked, intento TLS, puerto ocupado, timeout de accept y
  `E0812` en JS. La suite sin red añade configuración, bind efímero, puerto
  ocupado y cierre; se amplían la compilación `-Wall -Wextra -Werror`, el ABI
  de los structs, `pengu audit` y `pengu bindgen --check`.
- **Documentación**: README de `tinta`, `docs/libraries.md`,
  `docs/bindings.md`, `docs/javascript.md`, `README.md`, API generada, ejemplo
  `examples/server.pengu`, fixture de cliente y `benchmarks/server_bench.pengu`.
  No se implementan B.1.2d (keep-alive/pool), B.2 ni B.3.

## Fase 11.B.1.2b: TLS cliente

- **TLS cliente en `tinta`**: `packages/tinta` añade `TlsOptions` con
  `tls_system_roots()`, `tls_options(ca_file = "", alpn = "http/1.1")`,
  `with_ca_file`, `with_alpn` y `Client.with_tls`. Una URL `https://` usa las
  CAs del sistema por defecto. La verificación de la cadena y del nombre está
  siempre activa: no existe un flag inseguro. SNI se envía para nombres DNS y
  una IP literal se verifica contra los SAN de IP. ALPN es opcional; si el
  servidor negocia algo distinto de `http/1.1`, la petición falla con
  `alpn_mismatch`.
- **Shim OpenSSL 3**: `native/include/tinta_tls.h` y
  `native/src/tinta_tls.c` usan un socket no bloqueante y `poll` para aplicar
  el plazo de `with_timeout` al connect TCP, al handshake TLS, a cada lectura y
  a cada escritura. Los handles son opacos y se validan por generación y
  referencia. Los límites de 64 KiB de cabeceras, 16 MiB de cuerpo y 600000 ms
  se conservan. No hay servidor TLS, mTLS, OCSP/CRL, HTTP/2 ni HTTP/3.
- **Decisión sobre `sello-tls`**: se revisó su API, pero `connect`, `read` y
  `write` no aceptan timeouts y el plan nativo de `tinta` solo compila fuentes
  de su propio paquete. Para no ignorar los plazos ni duplicar la librería
  criptográfica, `tinta` usa un shim mínimo sobre el mismo OpenSSL 3.
- **Metadata y licencias**: `pengu.toml` declara
  `[binding.upstreams.openssl]` (OpenSSL 3.0.0, Apache-2.0, checksum
  declarativo) y `[binding.generated]` con `tinta_tcp.d.pengu` y
  `tinta_tls.d.pengu`. Se añaden `NOTICE` y `licenses/openssl.txt`. El paquete
  declara `license = "MIT AND Apache-2.0"`.
- **Tests**: `tests/packages/tinta_client.test.ts` levanta servidores HTTP y
  TLS locales con la PKI de `sello-tls` y una fixture caducada propia. Cubre
  GET/POST HTTPS, SNI, ALPN, CA incorrecta, hostname incorrecto, certificado
  caducado, servidor en claro contra HTTPS, timeout, límites, chunked y
  `http://`, además de ABI de los structs TLS, compilación con `-Wall -Wextra
  -Werror`, `pengu audit`, `pengu bindgen --check` y ausencia de API insegura.
- **Documentación**: README de `tinta`, `docs/libraries.md`,
  `docs/bindings.md`, `docs/packages.md`, `docs/javascript.md`, API generada,
  ejemplo HTTPS y `benchmarks/tls_bench.pengu`. No se implementan B.1.2c
  (servidor), B.2 ni B.3.

## Fase 11.B.1.2a: cliente HTTP/1.1 nativo

- **`tinta` híbrida y cliente nativo**: `packages/tinta` pasa a
  `kind = "hybrid"` con núcleo portable (`src/tinta.pengu`), capa C++
  (`src/cpp.pengu`) y capa JS (`src/js.pengu`). La API de F11.A se conserva;
  `Response` añade `header`, `text`, `bytes`, `json`, `is_ok` y `error`. El
  cliente C++ expone `client`, `with_base_url`, `with_header`, `with_headers`,
  `with_timeout`, `with_max_body`, `with_max_header`, `request`, `send`,
  `get/post/put/patch/delete/head/options` y `close`.
- **Shim TCP POSIX**: `native/include/tinta_tcp.h` y
  `native/src/tinta_tcp.c` ofrecen `connect`, `read`, `write` y `close` con
  timeouts de conexión/lectura/escritura, handles opacos validados por
  generación y errores estables. No hay TLS, event loop, DNS asíncrono ni
  servidor. El manifiesto declara `[native]` y no declara `[binding]` porque
  solo usa sockets del sistema; no se inventan checksums ni upstreams.
- **HTTP/1.1**: línea de estado, cabeceras, `Content-Length` y cuerpo; cuerpo
  delimitado por cierre ordenado; `HEAD`, `204` y `304` sin cuerpo;
  `Transfer-Encoding: chunked` rechazado con error explícito. Límites por
  defecto de 64 KiB de cabeceras, 16 MiB de cuerpo y 30 s por operación. Sin
  redirects, cookies, proxy, compresión, pooling, keep-alive, HTTP/2 ni HTTP/3.
- **`umbral` híbrido**: `packages/umbral` pasa a `kind = "hybrid"` porque
  depende de `tinta` híbrida. Conserva el router portable, no declara
  `[native]` ni upstreams y sus capas `cpp`/`js` son reexports del núcleo hasta
  que el servidor de `tinta` llegue en B.1.2c.
- **Tests**: nueva suite de integración local en
  `tests/packages/tinta_client.test.ts` con servidor HTTP/1.1 de fixture:
  GET, POST con cuerpo textual y binario, cabeceras repetidas, estados no 2xx,
  timeout, conexión rechazada, límite de cuerpo/cabeceras, respuesta
  malformada, chunked rechazado, `HEAD`, `OPTIONS`, cierre ordenado, redirect
  no seguido, URL relativa, `https` rechazado, configuración inválida y cierre
  del cliente. Se añaden pruebas de auditoría, bindgen `--check`, compilación
  del shim con `-Wall -Wextra -Werror` y ABI de los structs de estado.
- **Documentación**: README de `tinta` y `umbral`, `docs/libraries.md`,
  `docs/bindings.md`, `docs/packages.md`, `docs/javascript.md`, API generada,
  ejemplo `examples/client.pengu` y benchmark
  `benchmarks/client_bench.pengu`. No se implementan B.1.2b (TLS), B.1.2c
  (servidor), B.2 ni B.3.

## Fase 11.B.1.1: metadata multi-upstream

- **F11.B.1.1 — manifiesto y auditoría**: `src/project/manifest.ts` acepta
  `[binding.upstreams.<id>]` con `upstream`, `version`, `source`, `checksum`,
  `license` y `vendored` opcional. Cada entrada valida id, campos no vacíos,
  `sha256:<64 hex>`, ruta relativa y una licencia de la lista cerrada (`MIT`,
  `BSD-2-Clause`, `BSD-3-Clause`, `Apache-2.0`, `ISC`, `Zlib`). La forma simple
  `[binding]` sigue siendo válida y se expone como un único upstream con
  `id = ""`.
- Mezclar `[binding]` simple con `[binding.upstreams.*]`, declarar un binding
  agregado sin upstreams, una licencia no permitida, un id inválido o una
  entrada sin `checksum`/`license` produce E0310. Un id repetido lo rechaza el
  parser TOML con E0309 porque una tabla no se define dos veces. No se añaden
  códigos nuevos ni se admite un checksum agregado.
- `src/packages/binding_audit.ts` recorre cada upstream: recalcula el árbol
  `vendored` con `tree_checksum`, informa el checksum declarativo cuando no hay
  fuente local y falla con E0326 nombrando upstream e id si falta el árbol o no
  coincide. `[binding.generated]` se sigue verificando una vez para el paquete.
  Los bindings simples (`bruma-yaml`, `sello-aes`, `sello-sign`, `sello-tls`)
  conservan su resumen y su comportamiento.
- Tests nuevos en `tests/project/manifest.test.ts` y
  `tests/packages/binding_audit.test.ts`: manifiesto multi-upstream válido,
  mezcla de formas, licencia inválida, checksum inválido, upstream vacío, id
  vacío, id duplicado, auditoría limpia, árbol manipulado, árbol ausente,
  binding completamente declarativo y compatibilidad del binding simple.
- `docs/bindings.md`, `docs/packages.md`, `docs/errors.md`,
  `docs/libraries.md` y este changelog describen la forma implementada. No se
  implementan sockets, TLS, HTTP/1.1, HTTP/2, HTTP/3 ni código nativo, y
  `packages/tinta` sigue siendo `kind = "pengu"`; su paso a híbrido queda para
  F11.B.1.2.

## Fase 11.B.0: contrato de tinta completa

- **F11.B.0 — contrato y arquitectura**: `docs/libraries.md` fija la decisión
  de una sola `tinta` que pasa a `kind = "hybrid"` en F11.B, conserva la API
  pura de F11.A y añade cliente C++ bloqueante con event loop, servidor C++ con
  event loop y pool de workers, y cliente JavaScript con `fetch`/`Promise`.
  Incluye la matriz de paridad frente a Node/Python/Go para HTTP/1.1, H2, H3,
  TLS, mTLS, WebSocket, SSE, streaming, backpressure, cookies, redirects,
  proxy, compresión, multipart, pooling, límites, graceful shutdown y
  observabilidad; los no objetivos (HTTP/2 push, FTP/SMTP/WebDAV, servidor JS,
  `async/await` en C++); las fases B.0–B.6 con sus puertas; la API pública de
  alto nivel; la concurrencia y los límites por defecto; y la tabla de
  upstreams con licencias y versiones de referencia verificadas el 2026-12-04.
- `docs/bindings.md` diseña la metadata multi-upstream
  `[binding.upstreams.<id>]`, con versión, `license` y `checksum` por upstream,
  compatible con el parser TOML actual y con `pengu audit`. Prohíbe mezclar la
  forma simple y la agregada, no admite un checksum único que oculte varios
  upstreams y reutiliza `E0310`/`E0326` sin inventar códigos.
- La política de licencias añade `Zlib` a la lista permitida y mantiene el
  rechazo de GPL, AGPL, LGPL, MPL y SSPL. Zstandard se acepta solo como
  `BSD-3-Clause`, nunca bajo su alternativa GPL-2.0. OpenSSL exige `NOTICE`.
- `README.md` y `AGENTS.md` reflejan que `tinta` y `umbral` serán híbridos en
  F11.B, que `faro` sigue puro y que el servidor JS y `async/await` en C++
  quedan fuera. Se añade `tests/docs/f11b_contract.test.ts`, que verifica la
  paridad, las licencias, el multi-upstream, la condición híbrida y los no
  objetivos.
- **No implementa ninguna API en este corte**: no hay sockets, TLS, HTTP/1.1 de
  wire, HTTP/2, HTTP/3, WebSocket, SSE, servidor, cliente real, código nativo ni
  cambio de manifiesto en `packages/tinta`. B.1 abre la implementación.

## Fase 11.A.4: integración y puerta F11.A

- **F11.A.4 — integración pura**: añadido `examples/f11_integration/main.pengu`,
  que compone `tinta` (URL, request, headers y response), `umbral` (router,
  matching y dispatch) y `faro` (contador, span y export JSON) en un flujo
  determinista sin red, con paridad exacta C++/JavaScript.
- Añadido `scripts/bench_f11.sh`, que ejecuta los benchmarks reales de
  `tinta`, `umbral` y `faro` en orden. No guarda ni promete cifras
  universales; imprime la medición de cada máquina y falla si falta un
  benchmark.
- Añadidos `tests/packages/f11_integration.test.ts` (flujo conjunto y
  paridad) y la ampliación de `tests/docs/f11_gate.test.ts`, que verifica que
  los tres paquetes son `kind = "pengu"`, no declaran `[native]`/`[binding]`/
  `c_sources`, no exponen `unsafe`/`raw<T>`/`extern`, que `tinta` no contiene
  red, que `umbral` importa `tinta` y no al revés, y que `faro` no depende de
  `tinta` ni de `umbral`. La puerta exige README, LICENSE, lock, API docs,
  ejemplo y benchmark en cada paquete.
- La integración destapó un defecto real de codegen JavaScript: un local
  homónimo (`ruta: Url`) del programa que provocaba una emisión perezosa podía
  contaminar el tipo de la variable de un `for ruta in vector<Route>` en otro
  módulo. `src/codegen/js_expr.ts` declara ahora el tipo de las variables de
  `for` a partir del iterable, y `tests/regression/f11_codegen.test.ts` fija la
  regresión. No cambia la sintaxis ni el contrato de las librerías.
- Actualizados `docs/libraries.md` con el estado F11.A.4, la matriz de la
  puerta F11.A (`### 10.10`), los comandos reproducibles y los límites que
  quedan para F11.B. `README.md` resume el estado de F11.A.

## Fase 11.A.3: faro puro


- **F11.A.3 — `faro` puro**: añadido `packages/faro`, un paquete
  `kind = "pengu"` de métricas y trazas sin código nativo, sin `[native]`, sin
  `unsafe`/`raw<T>`/`extern` públicos y sin dependencia de `tinta` ni
  `umbral`.
  - `Attributes` conserva el orden, limita a 32 pares y redacta por nombre de
    clave (`password`, `secret`, `token`, `authorization`, `api_key`, cookies,
    sesiones, etc.). `Counter` solo crece, `Gauge` acepta valores finitos e
    `Histogram` usa once cubos por defecto con el último como overflow.
  - `Meter` registra copias con `record_counter`, `record_gauge`,
    `record_histogram` y `record_span`; limita a 1024 series, `Tracer` a 1024
    spans y la memoria a 128 exportaciones. No hay `shared<T>` ni registro
    global.
  - `Span` y `Tracer` generan IDs deterministas por tracer, permiten tiempos
    explícitos con `start_span_at`/`end_span_at`, marcan errores y cierran de
    forma idempotente.
  - `json_exporter` produce JSON determinista con métricas ordenadas por
    nombre/tipo/atributos y spans por inicio/traza/span;
    `memory_exporter` guarda el mismo texto en el `Meter` para tests.
- Añadidos README, LICENSE MIT, `pengu.lock`, API generada, ejemplo C++/JS
  determinista, benchmark reproducible y `tests/packages/faro.test.ts`, que
  ejecuta la suite en ambos backends, el ejemplo con paridad, la auditoría y
  las comprobaciones de paquete puro e independencia de `tinta`/`umbral`.
- Actualizado `docs/libraries.md` con el estado F11.A.3 y la implementación.

## Fase 11.A.2: umbral puro


- **F11.A.2 — `umbral` puro**: añadido `packages/umbral`, un paquete
  `kind = "pengu"` que depende del núcleo puro de `tinta` y ofrece router,
  matching, params, contexto, middleware y dispatch sin red ni hilos.
  - Prioridad **estático > param > wildcard** con comparación segmento a
    segmento y orden de registro como desempate. `:id` captura un segmento y
    `*ruta` el resto; los valores se decodifican con `tinta::url_decode`.
  - 404 y 405 son estados distintos; el 405 incluye `Allow` del patrón más
    específico y no cae a una ruta menos específica. HEAD cae sobre GET y
    vacía el cuerpo; OPTIONS automático devuelve 204 con `Allow`, salvo que
    exista una ruta OPTIONS explícita.
  - Middleware en orden de registro como guardián previo: `Continue` sigue y
    `Respond` corta la cadena. No hay middlewares “onion” ni captura de estado
    mutable por referencia en F11.A.
  - `group` compone prefijos y `mount` incorpora rutas y detecta duplicados.
    La API incluye `Router`, `Route`, `Params`, `Context`, `Handler`,
    `Middleware`, `MiddlewareDecision`, `ErrorHandler`, `RouteErrorKind`/
    `RouteError`, `RouteResult`, `MatchKind`/`MatchResult`, `router`, `param`,
    `params_new`, `middleware`, `handler`, `handle_error`,
    `continue_decision`, `respond_decision` y `allow_value`.
  - `match_request` sustituye a `match` porque `match` es palabra clave; los
    registros aceptan funciones y las envuelven en `Handler`; `router()` es el
    constructor estable porque los constructores con argumentos por defecto no
    se resuelven en C++. Las diferencias están documentadas.
- Añadidos README, LICENSE MIT, `pengu.lock`, API generada, ejemplo C++/JS
  determinista, benchmark reproducible y `tests/packages/umbral.test.ts`, que
  ejecuta la suite en ambos backends, el ejemplo con paridad, la auditoría y
  las comprobaciones de paquete puro y dependencia de `tinta`.
- Actualizado `docs/libraries.md` con el estado F11.A.2, la implementación y
  los nombres reales de la API.

## Fase 11.A.1: núcleo puro de tinta


- **F11.A.1 — `tinta` núcleo puro**: añadido `packages/tinta`, un paquete
  `kind = "pengu"` con `Method`, `Url`, `Headers`, `Body`, `Request`,
  `Response`, `HttpErrorKind`/`HttpError` y resultados concretos. No declara
  `[native]`, no expone `unsafe`, `raw<T>` ni `extern` y no contiene sockets,
  TLS, DNS, wire HTTP, servidor ni E/S; el transporte queda para F11.B.
  - `Url` parsea solo `http://` y `https://`, normaliza esquema/host, calcula
    el puerto efectivo, resuelve referencias RFC 3986, codifica/decodifica
    porcentaje sobre bytes UTF-8 y serializa de forma canónica.
  - `Headers` es case-insensitive, conserva valores múltiples y rechaza
    nombres fuera del token HTTP y valores con CR/LF/NUL sin mutar la
    colección. `Body` distingue `Empty`, `Text`, `Bytes` y `Json`; `Request` y
    `Response` son inmutables y devuelven errores explícitos en español.
  - El codegen actual obliga a exponer constructores y operaciones con
    resultado como funciones libres (`url_parse`, `url_join`, `headers_new`,
    `request_new`, `request_with_header`, `response_new`,
    `response_with_header`), a usar `host_name()` porque `host` es palabra
    reservada y a exponer los accesos de `Body` como funciones libres. La
    semántica es la del contrato y está documentada.
- Añadidos README, LICENSE MIT, `pengu.lock`, API generada con `pengu doc`,
  ejemplo C++/JS determinista, benchmark reproducible y
  `tests/packages/tinta.test.ts`, que ejecuta la suite en ambos backends, el
  ejemplo con paridad, la auditoría y las comprobaciones de paquete puro.
- Actualizado `docs/libraries.md` con el estado F11.A.1, la implementación y
  las diferencias de forma.

## Fase 11.A.0: contrato


- **F11.A.0 — contrato de red y observabilidad**: `docs/libraries.md` fija la
  división entre F11.A (núcleo puro sin red) y F11.B (transporte y bindings).
  `tinta` será una sola librería: en F11.A solo aporta `Method`, `Url`,
  `Headers`, `Body`, `Request`, `Response` y errores HTTP; no hay sockets,
  TLS, wire HTTP, servidor ni cliente real. `umbral` es puro y depende de
  `tinta` para router, matching, middleware, params y contexto. `faro` es puro
  y no depende de `tinta`: ofrece métricas, spans y exportadores JSON/memoria
  en proceso. Los tres paquetes serán `kind = "pengu"` con licencia MIT, sin
  `[native]`, sin `[binding]`, sin `extern` público, sin `raw<T>` público y
  sin `unsafe` público.
- El contrato fija las firmas, los tipos de error, la prioridad de matching
  (`estático > param > wildcard`), el comportamiento de HEAD/OPTIONS,
  404/405, middleware en orden, límites de cardinalidad y redacción de
  atributos sensibles. No implementa ninguna API en este corte y no añade
  sintaxis, diagnósticos ni código nativo.
- Añadido `tests/docs/f11_gate.test.ts` para comprobar que el contrato F11.A
  existe, que las dependencias son las declaradas y que la documentación no
  anuncia implementaciones ni promete F11.B. `docs/libraries.md` actualiza el
  grimorio (`tinta`, `umbral` y `faro` aprobados para F11.A), el roadmap y las
  decisiones abiertas. `README.md` enlaza el contrato.

## Fase 10.7: integración y puerta de librerías F10

- **F10.7 — integración de las cuatro familias**: añadidos flujos ejecutables
  que no cambian la API de ningún paquete. `examples/f10_integration/main.pengu`
  compone `bruma` + `vela` + `sello` + `eco` con configuración por capas, KDF,
  huella del volcado redactado y registro JSON; el ejemplo mantiene paridad
  exacta C++/JavaScript. `packages/bruma-yaml/examples/vela_integration.pengu`
  convierte YAML nativo en `bruma::Value`, lo usa como capa de `vela`, calcula
  una huella con `sello` y registra con `eco`; es C++ porque el binding no
  tiene paridad JS. `packages/sello-aes/examples/pipeline.pengu` y
  `packages/sello-sign/examples/pipeline.pengu` integran cada binding con
  `sello` puro y `eco`, y `packages/sello-tls/examples/signed_session.pengu`
  autentica con HMAC-SHA256 un mensaje que viaja por TLS local y lo registra.
- Añadido `tests/fixtures/f10_integration/`, un fixture que enlaza los shims de
  `sello-aes` y `sello-sign` en un mismo binario para probar la
  interoperabilidad (cifrar, firmar, abrir y verificar). Los paquetes publicados
  siguen siendo independientes: el fixture no se presenta como librería ni
  añade dependencias entre bindings.
- Añadido `scripts/bench_f10.sh`, que ejecuta `benchmarks/bench.pengu` de
  `bruma`, `bruma-yaml`, `sello`, `sello-aes`, `sello-sign`, `sello-tls`, `eco`
  y `vela` en orden. No publica cifras universales: imprime la medición real de
  cada máquina y falla si falta el benchmark o la cadena nativa. El benchmark de
  `sello-tls` sigue midiendo solo la validación sin red; el handshake se ejerce
  en la prueba local.
- La integración destapó dos defectos de codegen: los tipos homónimos de
  módulos distintos (`Error`, `ErrorKind`, `Format`) se cualificaban con el
  primer realm cargado, y las locales de un cuerpo podían contaminar el tipo de
  un parámetro en una función JavaScript emitida de forma perezosa. Se
  corrigieron `src/codegen/cpp_module.ts`, `src/codegen/cpp_types.ts` y
  `src/codegen/js_context.ts`; no hay sintaxis, palabra clave ni diagnóstico
  nuevos.
- Actualizados `docs/libraries.md` con la implementación F10.7, la puerta de
  librerías 1.0 (`### 9.10`), la matriz de paquetes, licencias, fijación,
  auditoría, benchmarks, paridad C++/JS y límites conocidos para los ocho
  paquetes. `README.md` enlaza los ejemplos y el runner.
- Añadido `tests/packages/f10_integration.test.ts`, que ejecuta los flujos
  puros con paridad, las integraciones C++ de YAML/AES/Ed25519/TLS contra un
  servidor local y el bundle AES+Ed25519. Añadido `tests/docs/f10_gate.test.ts`,
  que verifica que los paquetes puros no declaran ni exponen código nativo, que
  los bindings fijan upstream/checksum/licencia, que existen sus artefactos y
  que la documentación declara los límites. No se ejecutan cifras de benchmark
  en la suite.
- Límites que siguen abiertos: servidor TLS (`accept`, `PrivateKey`, mTLS),
  revocación OCSP/CRL, timeouts y paridad JavaScript de los bindings. El
  checksum de OpenSSL 3.0.0 es declarativo; `pengu audit` no descarga el
  artefacto remoto. La CI completa es Linux; macOS y Windows validan typecheck y
  documentos portables, no los bindings nativos.

## Fase 10: familias de paquetes oficiales

- **F10.6 — `vela` puro**: añadido `packages/vela`, un paquete
  `kind = "pengu"` para configuración por capas sin código nativo, sin
  `[native]`, sin `unsafe`/`raw<T>`/`extern` públicos y sin dependencias de
  bindings. Usa `bruma` para el modelo de documentos y deja YAML al binding
  opcional `bruma-yaml`.
- La API de `packages/vela` expone `Source` (`Defaults`, `File`, `Env`, `Json`,
  `Toml`, `Args`), `Layer`, `Config`, `LoadOptions`, `EnvValue`,
  `ConfigErrorKind`/`ConfigError` y resultados concretos para rutas, capas,
  configuraciones y accesos tipados. Incluye `defaults`, `layer`, `from_text`,
  `from_json`, `from_toml`, `from_file`, `from_env`, `from_env_values`,
  `from_args`, `load`, `merge`, `get*`, `require*`, `default`, `has`, `keys`,
  `provenance`, `validate`, `parse_path`, `format_path` y `type_name`.
- La precedencia es `Defaults < File/Json/Toml < Env < Args`, con orden estable
  dentro de la misma prioridad y `provenance` para la fuente efectiva. La
  fusión es profunda para objetos; los arrays se reemplazan completos. Las
  rutas admiten índices `[n]` y escapes `\.`; los accesos `get*` son estrictos
  y los `require_*` devuelven `Missing` o `TypeMismatch` en español.
- El entorno es explícito: `from_env(prefix, names, options)` lee solo los
  nombres indicados porque el núcleo estándar actual solo ofrece
  `os::get_env`, no la enumeración completa del entorno. `from_env_values`
  permite inyectar pares de forma determinista. `__` separa niveles y
  `parse_env_scalars` controla la conversión de texto a escalares.
- `to_string` redacta valores por nombre de clave (`password`, `secret`,
  `token`, credenciales, claves privadas, cookies y sesiones) para logs y
  depuración; no es un detector de secretos. `from_file` acepta `.json` y
  `.toml`; `.yaml` devuelve `unsupported_format` y exige el binding
  `bruma-yaml`.
- `packages/vela` incluye README, LICENSE MIT, ejemplo ejecutable, benchmark,
  API generada con `pengu doc`, `pengu.lock` y una suite que cubre precedencia,
  procedencia, ausencias, tipos estrictos, listas, tablas, rutas y escapes,
  entorno, argumentos, archivos, `merge`/`validate` sin mutación y redacción de
  secretos. `tests/packages/vela.test.ts` ejecuta la suite en C++ y JavaScript,
  el ejemplo con paridad, la auditoría y las comprobaciones de paquete puro.
  Los constructores de `Source` se ofrecen también como funciones
  (`source_file`, `source_args`, etc.) por la limitación del codegen de C++ con
  métodos sobre variantes de omen recién construidas; la semántica es la del
  contrato.

- **F10.5 — `eco` puro**: añadido `packages/eco`, un paquete
  `kind = "pengu"` para logs estructurados sin código nativo, sin `[native]`,
  sin `unsafe`/`raw<T>`/`extern` públicos y sin dependencias de bindings. No
  hay logger global: cada aplicación crea un `Logger` y lo pasa.
- La API de `packages/eco` expone `Level` (`Trace`, `Debug`, `Info`, `Warn`,
  `Error`, `Fatal`, `Off`), `FieldValue` (`Null`, `Bool`, `Int`, `Float`,
  `Text`, `Redacted`, `List`), `Field`, `Record`, `Sink`, `Logger`, `Format`,
  `ErrorKind`/`Error` y `SinkResult`, con `logger`, `field`, `redacted`,
  `level_from_text`, `stderr_sink`, `console_sink`, `text_sink`, `json_sink`,
  `format_sink`, `file_sink`, `memory_sink` y `multi_sink`.
- `Logger` ofrece `with_field`/`with`/`with_fields`, `with_target`, `child`,
  `enabled`, `log`, `log_at`, `trace`/`debug`/`info`/`warn`/`error`/`fatal`,
  `flush`, `close` idempotente, `set_level`, `level`, `set_sink`, `add_sink`
  y la lectura del buffer de memoria (`memory_records`, `memory_lines`,
  `memory_json_lines`, `memory_text`, `memory_json_text`, `memory_count`,
  `clear_memory`). Los métodos de registro son `mut` porque el sink de memoria
  conserva los registros en el propio logger, sin `shared<T>` ni estado global.
- El formato de texto conserva el orden de inserción de los campos y usa
  `YYYY-MM-DD HH:MM:SS.mmm`; el JSON ordena las claves de `fields`, escapa
  comillas, barras y controles y usa milisegundos Unix. `Redacted(label)` se
  emite como `[redacted:label]` en texto y `"<redacted:label>"` en JSON.
  `log` devuelve `true` al filtrar y `false` solo si un campo es inválido o un
  sink falla; `multi_sink` intenta todos sus sinks.
- `packages/eco` incluye README, LICENSE MIT, ejemplo ejecutable, benchmark,
  API generada con `pengu doc` y una suite que cubre niveles, filtros, `Off`,
  orden y duplicados, logger hijo, texto/JSON, escapes, `Redacted`, listas,
  archivo, memoria, multi-sink, fallo de sink, flush/close idempotente y
  paridad C++/JavaScript. `tests/packages/eco.test.ts` ejecuta la suite en
  ambos backends, el ejemplo, la auditoría y las comprobaciones de paquete
  puro. La única diferencia de forma es `level_from_text` en lugar de
  `Level::from_text`, por la emisión de métodos de omen con argumentos en C++;
  la semántica es la del contrato F10.0.

- **F10.4 — `sello-tls` (binding de cliente TLS)**: añadido
  `packages/sello-tls`, un paquete `kind = "cpp"` que envuelve libssl de
  OpenSSL 3 (Apache-2.0) con `links = ["ssl", "crypto", "pthread"]`. Fija
  `upstream = "openssl"`, versión 3.0.0 de referencia, fuente y checksum
  publicado en `[binding]`; no vendoriza el árbol y `pengu audit` reporta el
  checksum como declarativo. Este corte es **solo cliente**: no implementa
  `accept`, `PrivateKey`, servidor TLS ni certificados de cliente. Incluye
  `LICENSE` Apache-2.0, `NOTICE`, `native/` (cabecera y shim), `.d.pengu`
  generado por `pengu bindgen`, README, ejemplo, benchmark, API generada con
  `pengu doc`, fixtures de CA/certificado locales y `tests/`.
- La API de `packages/sello-tls` expone `TlsConfig`, `TlsStream`,
  `Certificate`, `connect`, `read`, `write`, `close`, `peer_certificate`,
  `alpn`, `version`, `backend_major`/`backend_version` y errores propios
  (`invalid_host`, `invalid_port`, `invalid_ca_file`, `invalid_alpn`,
  `invalid_argument`, `connect_failed`, `handshake_failed`,
  `certificate_verification`, `hostname_mismatch`, `closed`, `io_failure`,
  `input_too_large`, `backend_failure`). La verificación del certificado y del
  nombre está activa siempre: `ca_file` vacío usa el almacén del sistema y un
  PEM lo sustituye; no existe un flag inseguro. Se envía SNI para nombres DNS,
  una IP se verifica contra los SAN de IP, el handshake exige TLS 1.2/1.3 y
  ALPN se configura antes del handshake (`TlsConfig::with_alpn`) y se consulta
  después (`TlsStream::alpn`). El identificador del stream es opaco y se valida
  en una tabla; no se expone `raw<T>`, `unsafe` ni `extern`.
- `packages/sello-tls` separa la suite sin red (configuración y validación) de
  la integración `tests/packages/sello_tls.test.ts`, que compila
  `tests/native/tls_echo_server.c` y usa una CA y un certificado propios con
  `SAN=DNS:localhost`. Cubre handshake, SNI, ALPN, TLS 1.2/1.3, certificado y
  huella, mensaje pequeño, 1 MiB en bloques de 64 KiB, cierre idempotente,
  CA equivocada, nombre incorrecto, almacén del sistema sin confianza, servidor
  en claro, ALPN sin protocolo común, `pengu audit`, `pengu bindgen --check`,
  E0812 en `--target js`, ABI de los cuatro structs de estado y
  `-Wall -Wextra -Werror`.
- Limitaciones conocidas de este corte: no hay servidor TLS, `accept`,
  `PrivateKey`, certificados de cliente, revocación OCSP/CRL, pinning,
  timeouts ni paridad JavaScript. Cada `read`/`write` admite como máximo
  16 MiB y el stream debe cerrarse explícitamente. Plataforma probada: Linux
  x86-64 con OpenSSL 4.0.3 del sistema; la API exige OpenSSL 3.0 o posterior.

- **F10.4 — `sello-sign` (binding opcional)**: añadido
  `packages/sello-sign`, un paquete `kind = "cpp"` que envuelve Ed25519 (RFC
  8032) con EVP de OpenSSL 3 (Apache-2.0). Fija `upstream = "openssl"`, versión
  3.0.0 de referencia, fuente y checksum publicado en `[binding]`; no vendoriza
  el árbol y enlaza la biblioteca del sistema con `links = ["crypto"]`, así que
  `pengu audit` reporta el checksum como declarativo. El contrato F10.0
  preveía libsodium; se usa OpenSSL porque `sello-aes` ya lo fija y audita y
  Ed25519 vive en la misma API EVP, sin un segundo árbol criptográfico. La
  decisión queda registrada en `docs/libraries.md`. Incluye `LICENSE`
  Apache-2.0, `NOTICE`, `native/` (cabecera y shim), `.d.pengu` generado por
  `pengu bindgen`, README, ejemplo, benchmark y API generada con `pengu doc`.
- La API de `packages/sello-sign` expone `SigningKey` (semilla de 32 bytes),
  `VerifyKey` (32), `Signature` (64), `Keypair`, `keypair_from_seed`,
  `generate_keypair`, `public_key`, `sign`/`verify`, constructores desde
  bytes/hexadecimal y `SignErrorKind` (`invalid_seed`, `invalid_public_key`,
  `invalid_signature`, `invalid_hex`, `entropy_unavailable`,
  `backend_failure`). Las firmas son Ed25519 detached y deterministas, sin
  prehash, contexto ni ASN.1. `generate_keypair` usa la entropía de `sello`; la
  semilla es el único secreto y `SigningKey::zeroize()` solo borra la copia
  local. No se expone `raw<T>`, `unsafe` ni `extern` y `sello` puro no depende
  del binding.
- `packages/sello-sign` cubre los vectores 1–3 de RFC 8032 §7.1, ida y vuelta,
  mensaje vacío y de 1 MiB, firma determinista, mensaje/firma alterados, clave
  incorrecta, longitudes inválidas, hexadecimal inválido, generación y
  derivación de claves, borrado, ABI del struct de estado y la frontera nativa.
  `tests/packages/sello_sign.test.ts` ejecuta la suite, el ejemplo, la
  auditoría, `pengu bindgen --check`, el rechazo E0812 en `--target js` y
  compila el shim con `-Wall -Wextra -Werror`. No hay paridad JavaScript.

- **F10.4 — `sello-aes` (binding opcional, primer corte)**: añadido
  `packages/sello-aes`, un paquete `kind = "cpp"` que envuelve AES-256-GCM con
  EVP de OpenSSL 3 (Apache-2.0). Fija `upstream = "openssl"`, versión 3.0.0 de
  referencia, fuente y checksum publicado en `[binding]`; no vendoriza el árbol
  y enlaza la biblioteca del sistema con `links = ["crypto"]`, así que
  `pengu audit` reporta el checksum como declarativo. Incluye `LICENSE`
  Apache-2.0, `NOTICE`, `native/` (cabecera y shim), `.d.pengu` generado por
  `pengu bindgen`, README, ejemplo, benchmark y API generada con `pengu doc`.
  La API expone `AesKey` (32 bytes), `Nonce` (12), `GcmTag` (16), `AesGcm`,
  `encrypt`/`decrypt`, `key_from_bytes`, `nonce_from_bytes`, `nonce_random`,
  `tag_from_bytes`, `backend_major`/`backend_version` y un `AeadErrorKind`
  estable. `seal` es una palabra clave del lenguaje: la semántica de
  `seal`/`open` del contrato se ofrece como `encrypt`/`decrypt`. El paquete no
  modifica la API pura de `sello` y no se presenta como librería pura.
- `packages/sello-aes` cubre vectores NIST CAVS
  `gcmEncryptExtIV256.rsp` (AES-256, IV 96, tag 128), plaintext vacío y de
  1 MiB, AAD, clave/nonce/tag/AAD alterados, ciphertext truncado, longitudes
  mal formadas, roundtrip, `AesGcm`, nonce aleatorio, borrado de clave y ABI
  del struct de estado. `tests/packages/sello_aes.test.ts` ejecuta la suite,
  el ejemplo, la auditoría, `pengu bindgen --check`, el rechazo E0812 en
  `--target js` y compila el shim con `-Wall -Wextra -Werror`. Documenta que
  reutilizar un nonce rompe GCM y que no hay promesa de seguridad sobre
  OpenSSL. En ese primer corte no había TLS ni firmas (`sello-tls` y
  `sello-sign` seguían pendientes); `sello-sign` se añade en la entrada
  siguiente.

- **F10.3 — `sello` puro**: añadido `packages/sello`, un paquete
  `kind = "pengu"` con `Algorithm`, `Digest`, `Secret`, `Uuid`, `ErrorKind`,
  `Error` y los resultados concretos `DigestResult`, `BytesResult`,
  `SecretResult` y `UuidResult`. Implementados SHA-256, SHA-512 y SHA3-256
  (FIPS 180-4/FIPS 202), HMAC-SHA256/512/SHA3-256 (RFC 2104/FIPS 198-1),
  HKDF (RFC 5869), PBKDF2 (RFC 8018), comparación en tiempo constante,
  `zeroize`, entropía del sistema y UUID v4/v7 con generador monótono
  (RFC 9562). Sin estado global, sin `[native]`, sin `unsafe`/`raw<T>`/`extern`
  y sin dependencias de bindings.
- `packages/sello` incluye README, LICENSE MIT, ejemplo ejecutable, benchmark y
  API generada con `pengu doc`; la suite `pengu test .`, el ejemplo y los
  vectores tienen paridad C++/JavaScript con `bigint`. La suite cubre FIPS
  180-4, FIPS 202, RFC 4231, RFC 5869, RFC 8018 y RFC 9562, entradas
  vacías/largas, chunking, longitudes inválidas, fallo de entropía,
  comparación constante, borrado y formato/versión/variante de UUID.
- **Runtime**: añadidas las primitivas auditadas `crypto::random_bytes_raw` y
  `crypto::zeroize_raw` con implementación C++ (`/dev/urandom`,
  `BCryptGenRandom`, escritura volátil) y JavaScript (`node:crypto`,
  borrado explícito). No son un binding de terceros ni un PRNG propio.
- **Codegen**: los parámetros `mut` de JavaScript ya no se clonan al llamar;
  `int64_t::try_from` acepta `BigInt`; y el checker permite `mut ref(@campo)`
  dentro de un método `mut`. Añadido `tests/packages/sello.test.ts`, que
  ejecuta la suite del paquete, compara la salida del ejemplo en ambos backends
  y verifica la auditoría y la ausencia de código nativo.
- Limitación conocida de F10.3: SHA-512, SHA3-256 y los KDF con SHA-512
  dependen del modo `--int64 bigint` (el valor por defecto). Con
  `--int64 number` los valores por encima de 2^53 pierden precisión y no se
  anuncia paridad. `Digest::from_hex`, `Secret::from_bytes` y los constructores
  UUID se exponen como funciones libres por el orden de emisión del codegen C++;
  la semántica es la del contrato.

- **F10.2 — `bruma-yaml` (binding opcional)**: añadido
  `packages/bruma-yaml`, un paquete `kind = "cpp"` que envuelve libyaml 0.2.5
  (MIT) y reutiliza `bruma::Value`. El árbol `vendor/libyaml` queda fijado con
  versión, fuente y checksum en `[binding]`, con `LICENSE`/`NOTICE`,
  `bindings/bruma_yaml/bruma_yaml.d.pengu` generado por `pengu bindgen` y
  `pengu audit` limpio. El shim nativo aplica límites de profundidad, nodos,
  anclas, alias, tamaño y claves duplicadas, rechaza etiquetas locales y
  claves de fusión, conserva línea/columna y convierte los errores de libyaml
  en `bruma::Error`. La API expone `parse_yaml`, `parse_all_yaml`, `to_yaml` y
  `validate_yaml` (más los alias `parse`, `parse_all` y `stringify`).
- `packages/bruma-yaml` incluye README, ejemplo, benchmark, API generada con
  `pengu doc` y una suite con bloques/flujo, multilínea, anclas/alias,
  etiquetas, duplicados, entrada mal formada, bombas de alias y límites de
  profundidad/tamaño/nodos, varios documentos, validación e ida y vuelta.
  `tests/packages/bruma_yaml.test.ts` ejecuta la suite, el ejemplo, la
  auditoría y `pengu bindgen --check`. El paquete es solo C++: no hay paridad
  JavaScript y `--target js` falla con E0812.
- Limitación conocida de F10.2: dentro del monorepositorio el binding invoca
  `../../bruma/src/bruma`; un checkout Git del repositorio contiene ambos
  paquetes, pero una copia aislada de solo `packages/bruma-yaml` necesita
  declarar `bruma` como dependencia y ajustar el `invoke`. `bruma` no depende
  de `bruma-yaml` y no se duplica código nativo en la familia pura.

- **F10.1 — `bruma` puro**: añadido el paquete `packages/bruma` con
  `Value`/`Member`, `ParseOptions`, `CsvOptions`, `Table`, `ErrorKind`/`Error`
  y los resultados concretos `Result`, `TableResult` y `StringResult`.
  Implementados JSON RFC 8259, TOML 1.0 (tablas, arrays de tablas, claves
  punteadas, textos multilínea, fechas y números) y CSV RFC 4180 con límites de
  profundidad/tamaño, claves duplicadas, UTF-8, errores con línea/columna/ruta
  e ida y vuelta. Añadidos `parse`, `stringify`, `to_json`, `to_toml`, `to_csv`,
  `pretty`, `compact`, constructores/accesores y los esquemas
  `field`/`required`/`optional`/`default`/`schema`/`validate`.
- `packages/bruma` incluye README, LICENSE MIT, ejemplo ejecutable, benchmark y
  API generada con `pengu doc`; la suite `pengu test .` y el ejemplo tienen
  paridad C++/JavaScript. No hay YAML, código nativo, `unsafe`, `raw<T>` ni
  `extern` público.
- **Codegen**: las runes recursivas reciben declaración adelantada, los
  constructores de omens algebraicos se definen después de completar los tipos,
  los métodos de omens genéricos y las funciones asociadas sin `@` se emiten
  con su firma correcta, el hash sintetizado respeta omens con payload no
  hashable y el backend JS fusiona archivos que reabren el mismo realm.
- Añadido `tests/packages/bruma.test.ts`, que ejecuta la suite PenguScript del
  paquete y compara la salida del ejemplo en ambos backends.

- **F10.0 — contrato**: ampliado `docs/libraries.md` con la separación entre
  núcleo estándar, paquetes oficiales puros y bindings opcionales; la inclusión
  condicional del código nativo; la política cerrada de licencias (MIT,
  BSD-2-Clause, BSD-3-Clause, Apache-2.0 e ISC); la matriz de cobertura frente a
  `std` 0.1.0 y F11; el contrato de tipos, métodos y errores de `bruma`,
  `sello`, `eco` y `vela`; los criterios de completez; el orden F10.0–F10.7 y
  los no objetivos.
- F10 queda formada por `bruma`, `sello`, `eco` y `vela`, en ese orden.
  `tinta`, `umbral` y `faro` pasan a F11.
- `bruma` cubre JSON, TOML y CSV en el núcleo puro; YAML queda como binding
  opcional `bruma-yaml` sobre libyaml (MIT), con límites de profundidad, alias,
  tamaño y etiquetas.
- `sello` separa el núcleo puro (SHA-256/512/SHA3-256, HMAC, HKDF, PBKDF2,
  comparación en tiempo constante, zeroize, entropía y UUID v4/v7) de los
  bindings opcionales `sello-tls`, `sello-aes` y `sello-sign`. Ningún binding
  se presenta como librería pura.
- Añadido `tests/docs/libraries.test.ts` para comprobar las decisiones
  anteriores, el orden de la fase, la existencia de las secciones de API y
  completez y que cualquier código de diagnóstico citado exista en
  `docs/errors.md`.
- Actualizados `README.md` y `AGENTS.md` con la distinción de familias y la
  regla de que una familia pura no arrastra bindings.
- Este corte es solo documentación y contrato: no implementa `bruma`, `sello`,
  `eco` ni `vela`; no añade código nativo, dependencias, paquetes ni
  diagnósticos nuevos.

## Fase 9: puentes confiables

- **`ts-bindgen` reproducible**: añadido
  `tests/tsbindgen/reproducibility.test.ts`, que ejecuta el CLI en dos procesos
  con distinto directorio de trabajo, `TZ` y `LANG` y exige bytes idénticos en
  el fixture `tests/fixtures/tsbindgen/browser_subset.d.ts` y en el catálogo
  real `lib.dom.d.ts`. Comprueba que la cabecera solo nombra el `.d.ts` de
  origen (sin rutas absolutas ni fechas), que el texto ya está en el formato
  canónico del formatter, que el catálogo del DOM parsea sin diagnósticos y que
  `--check` acepta el archivo al día y detecta la deriva con E0906 sin
  reescribirlo (E0905 si falta). Sin cambios de sintaxis ni de CLI.
- **Bindings satélite**: retirados los duplicados `bindings/raylib`,
  `bindings/raygui`, `examples/17_raylib` y `examples/18_raygui`. raylib,
  raymath, rcamera, rlgl y raygui viven en el repositorio `raylib-penguscript`;
  WebUI, en `webui-penguscript`. Cada satélite mantiene sus ejemplos, su
  documentación y su `scripts/verify.sh`.
- **Tests**: retirados `tests/bindgen/committed.test.ts`,
  `tests/bindgen/raylib_e2e.test.ts` y `tests/bindgen/native_examples.test.ts`,
  que dependían de los enlaces comprometidos en este repositorio. Permanecen
  `raylib_layout.test.ts` y `raylib_literals.test.ts`, que prueban el generador
  contra una raylib instalada sin usar copias locales.
- **Docs**: README, `docs/ffi.md` y `docs/cheatsheet.md` generan los enlaces en
  el proyecto consumidor y remiten a los satélites en lugar de a `bindings/`.
- Añadido `tests/bindgen/abi_probe.ts`, un generador determinista de sondas ABI:
  declara tipos y campos, compila un programa C++ contra la cabecera real e
  imprime `sizeof`, `alignof` y `offsetof` con el compilador que ejecuta la
  prueba. No hay tamaños hardcodeados.
- Ampliado `tests/bindgen/abi.test.ts` para medir el `.d.pengu` generado desde
  `tests/fixtures/native/bridge.h` y compararlo con C++ usando el mismo
  compilador: struct con array, unión, bitfields, callback y puntero. Un
  segundo caso enlaza una implementación C del fixture y cruza `BridgePoint`
  por valor, `char*`/`const char*` y un callback real.
- Actualizado `docs/bindings.md` con el mecanismo de sonda, el requisito de
  compilador y el límite honesto de los bitfields y de las plataformas no
  probadas.
- Añadida la tabla `[binding]` de `pengu.toml` para fijar el upstream de un
  binding nativo: `upstream`, `version`, `source` y `checksum`, con `vendored`
  opcional y `[binding.generated]` para los `.d.pengu` comprometidos. Solo se
  admite en paquetes `cpp`, `js` o `hybrid`.
- `pengu audit` verifica la metadata: si hay `vendored`, recalcula el checksum
  del árbol con el mismo algoritmo que `pengu.lock`; los `.d.pengu` declarados
  deben existir, ser archivos regulares y coincidir byte a byte. Sin `vendored`
  el checksum del upstream es declarativo y el audit lo dice, sin descargar
  nada. Los fallos usan E0326 `binding_integrity`.
- Añadido `tests/packages/binding_audit.test.ts`: metadata limpia, `.d.pengu`
  manipulado, árbol upstream cambiado, archivo o árbol ausente, metadata
  incompleta, checksum declarativo y un proyecto sin `[binding]` que conserva
  la auditoría de paquetes.
- Actualizados `docs/bindings.md`, `docs/packages.md`, `docs/errors.md`,
  `docs/libraries.md` y `AGENTS.md` con el contrato, los límites honestos y el
  flujo de actualización.
- Añadido `docs/bindings.md` con el contrato de confianza de un binding:
  nombre/versión/checksum del upstream, reproducibilidad de `.d.pengu` y
  `pengu bindgen --check`, sondas de ABI (`sizeof`/`alignof`/`offsetof`),
  propiedad y vida de punteros, nulabilidad, callbacks y capturas, buffers
  `char*`/`ffi::CString`, frontera `unsafe` explícita, ausencia de scripts de
  instalación, plataformas documentadas y límites de la promesa de seguridad.
- Añadido `tests/bindgen/reproducibility.test.ts` con el fixture
  `tests/fixtures/native/bridge.h` (callback, buffer, unión, struct, bitfields,
  array y constantes): ejecuta bindgen dos veces y exige bytes idénticos, y
  manipula el `.d.pengu` para comprobar que `--check` detecta la deriva sin
  reescribirlo.
- El primer corte documentó que el manifiesto no tenía campos para versión y
  checksum del upstream y que `pengu audit` solo validaba lock, checkouts y
  checksums del paquete; este corte añade `[binding]` y su auditoría sin
  convertir el checksum remoto en una garantía falsa.
- Enlazado el contrato desde `docs/libraries.md`, el índice de `README.md` y
  `AGENTS.md`.

## Fase 8: constitución del ecosistema de librerías

- Añadida `docs/libraries.md` con la política de ecosistema: portar es una
  inversión, no un objetivo; las librerías masivas o profesionales se enlazan,
  no se reescriben mal.
- Definidos los contratos de librería pura (`kind = "pengu"`), binding
  (`cpp`/`js`/`hybrid`) e híbrido, con sus garantías, límites y documentación
  obligatoria.
- Creado el grimorio inicial de nombres mágicos para librerías puras y la regla
  de que no pueden usar el nombre de la librería original.
- Añadidas las reglas duras de admisión, calidad, benchmarks, unsafe interno,
  callbacks y cadena de suministro.
- Ampliado `AGENTS.md` con la esencia del lenguaje, cómo investigar, probar,
  documentar y corregir errores, y cómo decidir entre una librería pura y un
  binding.

## Fase 7: registro estático y `pengu publish`

- **Índice estático**: un registro es un directorio con `index.json`
  determinista (`schema = 1`, entradas ordenadas por nombre y versión), sin
  scripts ni campos ejecutables. Cada entrada fija nombre, versión semver
  estable, `source` Git, commit de 40 hex, tag opcional, subpath, checksum
  `sha256:` y `yanked`.
- **Configuración**: `[registry] url = "file:///ruta"` (o una ruta local) es
  global al proyecto. Una dependencia con `version` y sin `git` se resuelve
  contra ese índice; `ref` sin `git` y dependencias sin `git` ni `version` son
  E0310.
- **`pengu publish --registry <ruta>`**: exige repositorio Git limpio y remoto
  `origin`; deriva fuente, commit, tag, subpath y checksum del árbol de `HEAD`,
  y reescribe el índice de forma atómica. No crea tags, no hace push y no
  ejecuta scripts. Republicar con el mismo checksum es idempotente; con otro es
  E0324.
- **`pengu yank <nombre>@<versión> --registry <ruta>`**: marca la entrada como
  yanked de forma idempotente. La resolución ignora versiones yanked y falla con
  E0322 si no queda ninguna candidata.
- **Resolución**: se reutiliza el selector semver, se elige la mayor versión
  válida, se descarga el commit, se verifica el checksum del subpath y se
  escribe `source`, `commit`, `checksum`, `registry` y `version` en
  `pengu.lock`. Un checksum manipulado es E0323 y no escribe el lock.
- **Checksums reproducibles**: `tree_checksum` hashea rutas relativas, no
  absolutas, y el índice temporal de Git queda fuera del checkout extraído. Dos
  cachés o máquinas con el mismo contenido producen el mismo checksum; los
  locks antiguos con checksums dependientes de la ruta se reparan con
  `pengu install --force`.
- **Códigos nuevos**: E0320 `registry_missing`, E0321 `registry_invalid`, E0322
  `registry_package`, E0323 `registry_checksum`, E0324 `package_publish` y
  E0325 `package_yank`, documentados en `docs/errors.md`.
- **Documentación y tests**: `docs/packages.md` describe el contrato del índice,
  la configuración, publicar, yank y los límites (sin servidor, autenticación,
  firmas ni `unyank`). `tests/packages/registry.test.ts` cubre formato
  determinista, idempotencia, conflicto, repo sucio, remoto ausente y CLI;
  `tests/packages/registry_resolve.test.ts` publica versiones reales, resuelve
  rangos, ignora yanked, detecta checksums manipulados, comprueba errores
  claros y la reproducibilidad del lock; `tests/packages/checksum.test.ts`
  verifica que el checksum no depende de la ruta.

## Fase 7: resolución semver de dependencias Git

- **Campo `version`**: una dependencia Git puede declarar `version = "^1.2.0"`
  en lugar de `ref`. Son excluyentes: usar los dos es E0310. Sin ninguno se
  mantiene la rama por defecto.
- **Rangos soportados**: `*`, exacto (`1.2.3`/`=1.2.3`), `^`, `~` y un único
  comparador (`>`, `>=`, `<`, `<=`). No hay uniones, intersecciones, rangos
  parciales, `!=` ni prefijo `v`; lo no soportado se rechaza con E0310 y notas
  con las formas admitidas.
- **Selección determinista**: se leen los tags del mirror Git local (sin API
  externa), se ignoran los que no son `vX.Y.Z`/`X.Y.Z`, se excluyen pre-releases
  y build metadata y se elige la versión estable mayor que cumple el rango. Dos
  tags distintos para la misma versión son E0311; un tag que no apunta a un
  commit es E0314.
- **Lock compatible**: `lock_version` sigue en 1. Los paquetes resueltos por
  rango añaden `version = "1.2.0"` y guardan el tag elegido en `ref`; los locks
  anteriores sin `version` se leen con versión vacía y se reemiten igual.
- **CLI**: `pengu add <spec> --version <rango>` escribe el campo nuevo;
  `--precise` se rechaza con E0311 sobre dependencias por rango.
- **Documentación y tests**: `docs/packages.md`, `docs/cheatsheet.md` y
  `docs/errors.md` describen el contrato. `tests/util/semver.test.ts` cubre
  el parser y `tests/packages/semver_git.test.ts` usa repositorios locales con
  tags reales para mayor versión, prefijo `v`, pre-release, sin coincidencia,
  rango inválido, `ref` intacta, lock reproducible, tag sin commit y duplicados.

## Fase 6: releases y CI multiplataforma

- **Workflow de release**: `.github/workflows/release.yml` solo se dispara con
  tags `v*`, declara `contents: write` y valida que `vX.Y.Z` coincide con
  `VERSION` de `src/version.ts` antes de construir. No se ejecuta en `main` ni
  en PRs y no crea ni empuja tags.
- **Binarios standalone**: `scripts/build_release.ts` reutiliza
  `scripts/embed_std.ts` y compila con `bun build --compile` para
  `linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64` y `windows-x64`.
  Los artefactos se llaman `pengu-<VERSION>-<target>` (`.exe` en Windows), se
  suben con `actions/upload-artifact` y se adjuntan al GitHub Release del tag
  junto a `SHA256SUMS`.
- **Contrato comprobado**: `scripts/release_contract.ts` concentra la regla del
  tag, los targets y los nombres; `tests/release/release.test.ts` prueba la
  validación tag/VERSION, la matriz, la estructura del workflow de release y los
  jobs multiplataforma.
- **CI multiplataforma**: macOS ejecuta typecheck, `test:docs` completo (el
  runner trae `clang++`) y smoke de CLI; Windows ejecuta typecheck,
  `test:docs:portable` y smoke de CLI. La suite completa y los snippets que
  compilan C++ siguen en Linux: Windows no tiene el toolchain POSIX que exige
  el runtime y no se finge paridad.
- **Portabilidad de C++ y documentos**: los extremos de un rango se emiten con
  `static_cast<long long>` para que clang (macOS) no rechace un `size_t` por
  narrowing; `tests/docs/version.test.ts` acepta finales CRLF para que la
  comprobación de la cabecera funcione en Windows.
- **Documentación**: `docs/releases.md` describe el proceso de tag, los
  artefactos, el build local y los límites (sin firma ni notarización, binarios
  cruzados no ejecutados en CI, solo `linux-x64` con humo nativo). README y
  `scripts/README.md` enlazan el proceso.

## Fase 6: formato estable de comentarios y cierre de bloques

- **Comentarios en su bloque**: `pengu fmt` usa la columna original del
  comentario y las anchuras de los `INDENT` abiertos para colocarlo en el nivel
  correcto, aunque el lexer lo entregue antes del `INDENT`/`DEDENT` de la línea
  siguiente. Un comentario fuera de un bloque ya no se desplaza dentro de él y
  uno al final de una línea deja de crear una línea en blanco.
- **Cierre sin salto final**: si el archivo no termina en salto de línea, el
  último `DEDENT` conserva la indentación de la última línea en lugar de
  aplanarla.
- **Contrato sin cambios en cadenas**: el formateador solo normaliza espacios
  entre tokens; el contenido de cadenas e interpolaciones se conserva.
- **Documentación**: README y `docs/cheatsheet.md` describen el contrato del
  formateador, incluido `--check`.
- **Tests**: `tests/formatter/formatter.test.ts` cubre la indentación de
  comentarios anidados, la ausencia de líneas en blanco tras un comentario en
  línea, el archivo sin salto final, las cadenas/interpolaciones y la
  idempotencia; `tests/cli/fmt_command.test.ts` cubre `--check` sin escritura,
  el formateo en su sitio y el resumen de archivos pendientes.

## Fase 6: documentación de API

- **Comando `pengu doc`**: recorre los `.pengu` de un proyecto o directorio,
  parsea cada archivo y emite una referencia Markdown de los metadatos de
  `[package]` y de la API pública: constantes, funciones, runes, omens, echoes,
  seals, métodos de `enchanting` e intrínsecos de `declare`.
- **Salida determinista**: los módulos se ordenan por ruta relativa y los
  símbolos conservan el orden del archivo; no hay timestamps ni rutas
  absolutas. El documento va a stdout por defecto.
- **Escritura explícita**: `--out <archivo>` escribe el documento y `--force`
  permite sobrescribir uno existente; sin `--force` el comando falla sin tocar
  el archivo.
- **Límite honesto**: el parser descarta los comentarios y el AST no conserva
  documentación por símbolo. Solo el bloque de comentarios `--` al inicio de un
  archivo se usa como resumen del módulo, igual que en la referencia de `std/`.
  `host`, `extern`, `opaque`, `callback`, `meld`, `link` e `invoke` quedan fuera
  de esta versión.
- **Formato compartido**: `src/docs/signatures.ts` centraliza la notación de
  tipos, parámetros y firmas que usan `pengu doc` y `scripts/gen_stdlib_docs.ts`.
- **Documentación**: `docs/api_docs.md` describe el comando, el descubrimiento,
  el determinismo y los límites; README y el índice de documentos enlazan la
  guía.
- **Tests**: `tests/cli/doc_command.test.ts` cubre metadatos y símbolos, orden
  estable, ausencia de rutas absolutas, exclusión de pruebas y directorios
  ignorados, ausencia de fuentes, errores de uso, parseo, manifiesto inválido,
  ausencia de manifiesto, escritura con `--out`, protección contra
  sobrescritura, `--force` y la ayuda del comando.

## Fase 6: `pengu test`

- **Comando `pengu test`**: descubre archivos `*.test.pengu` de forma recursiva
  bajo el directorio actual (o el directorio indicado) y ejecuta cada uno como
  un programa completo con el backend C++.
- **Descubrimiento explícito**: solo cuenta el sufijo `.test.pengu`; se
  excluyen `.git`, `.pengu-cache`, `node_modules` y `dist`. Las rutas se
  ejecutan en orden lexicográfico, sin paralelismo.
- **Resultado**: imprime `✓`/`✗` por archivo y un resumen `N pass / M fail`.
  Un error de compilación, un panic o una salida distinta de cero cuentan como
  fallo. Sin archivos imprime `0 tests` y sale con 0.
- **Documentación**: `docs/testing.md` describe la convención, las aserciones
  de `std/test` y los límites; README y la cheatsheet enlazan la guía.
- **Tests**: `tests/cli/test_command.test.ts` cubre éxito, aserción fallida,
  error de compilación, orden de descubrimiento, directorios ignorados, ausencia
  de pruebas y ayuda; el ejemplo de `docs/testing.md` se compila en
  `tests/docs/snippets.test.ts`.

## Fase 5: auditoría del lock de paquetes

- **`pengu audit`**: verifica `pengu.lock` contra `pengu.toml` y cada checkout
  cacheado, sin red y sin escribir archivos.
- **Checksums**: comprueba que el manifiesto raíz no cambió y que el
  `tree_checksum` de cada paquete coincide con el lock. Los fallos se reportan
  como `E0312` con una nota para ejecutar `pengu install` o
  `pengu install --force`.
- **Verificación compartida**: `verify_checkout` centraliza la comprobación de
  checkout, manifiesto y checksum; `verify_lock` la reutiliza después de
  descargar, y `audit_project` la usa en modo solo lectura.
- **Tests**: `tests/packages/audit.test.ts` cubre lock limpio, archivo alterado,
  checkout ausente, lock ausente y manifiesto raíz cambiado.
- **Documentación**: `docs/packages.md` documenta el comando y su alcance.

## Fase 4: aritmética entera comprobada

- **Aritmética entera comprobada en C++**: `+`, `-`, `*`, `/`, `%`, unario `-`
  y desplazamientos de enteros pasan por helpers del runtime. El desbordamiento
  con signo, la división o resto por cero, `min / -1`, `min % -1`, un contador
  de desplazamiento fuera de rango y el desbordamiento de un desplazamiento
  izquierdo con signo producen un panic con mensaje.
- **Sin cambios en unsigned**: la aritmética sin signo conserva el wrap definido
  de C++. Los flotantes, la concatenación de strings y los operadores de runes
  de usuario mantienen la semántica de C++.
- **Desplazamiento derecho con signo**: es aritmético y redondea hacia menos
  infinito (`-1 >> 1 == -1`), no hacia cero.
- **El panic no pierde salida**: el runtime vacía `stdout`/`stderr` antes de
  informar del panic, y el `main` generado también vacía la salida antes de
  imprimir el mensaje y devolver 1.
- **Documentación**: la cheatsheet explica la política de aritmética y corrige
  las descripciones obsoletas de `arr[i]` y `T::from`.
- **Tests**: `tests/e2e/arithmetic.test.ts` cubre aritmética normal, wrap
  unsigned, desbordamiento con signo, división por cero, `min / -1`, unario
  `-min`, contador de desplazamiento y desplazamiento derecho con signo,
  incluyendo la conservación de la salida antes del panic.

## Fase 3: `ThreadSafe` en capturas de hilos

- **`thread` verifica capturas**: solo acepta una lambda directa o una función
  de nivel superior sin argumentos. Una variable local con tipo función se
  rechaza porque sus capturas no son inspeccionables.
- **Regla estructural `ThreadSafe` (`E0609`)**: las capturas copiables deben ser
  seguras para otro hilo. Se aceptan primitivas sin vistas, `string`, opcionales,
  arrays, tuplas, rangos, contenedores puros de valores seguros, runes con
  campos seguros (sin destructor propio ni `meld`) y omens con payloads seguros.
- **Sincronización explícita**: `shared<atomic<T>>`, `shared<mutex>`,
  `shared<shared_mutex>` y `shared<condition_variable>` son seguros.
  `shared<T>` solo se acepta si `T` es una de esas primitivas;
  `shared<vector<T>>`, `shared<rune>` y otros datos mutables compartidos dan
  `E0609`. Capturar `atomic`/`mutex` directamente es `E0607` porque no son
  copiables.
- **Rechazos conservadores**: `raw<T>`, `function<...>`, `any`, `weak<T>`,
  string views, tipos desconocidos y `File` dan `E0609` si son copiables.
  `ref<T>`, `@`, `unique<T>` y runes con destructor propio se rechazan antes
  con `E0607`. La captura por referencia y mover `unique<T>` quedan para fases
  posteriores.
- **`join`/`detach` exigen `mut`**: el binding de `std::thread` se modifica, así
  que `mut t = thread(...); t.join()` es obligatorio.
- **Límites**: no hay `Send`/`Sync`, no se analizan globales, cuerpos de
  funciones de nivel superior ni bibliotecas nativas. `unsafe` no desactiva
  `E0609`.
- **Tests**: `tests/checker/thread_safety.test.ts` cubre capturas seguras,
  `shared<atomic>`, rechazos de `shared<vector>`, `raw`, función, `string_view`,
  `any`, `weak`, argumentos inválidos y `join` sin `mut`;
  `tests/e2e/thread_safety.test.ts` ejecuta hilos con capturas de `int` y
  `vector` en C++.

## Fase 2: captura de closures por copia

- **Las closures capturan por copia**: una lambda que lee una variable exterior
  se queda con una copia creada en ese momento. Puede escapar de su función,
  guardarse en un campo o devolverse sin dejar una referencia colgante.
- **Lista de captura explícita en C++**: una lambda sin capturas emite `[]`;
  con capturas emite `[x]`, nunca un `[&]` implícito para lambdas del usuario.
  Las IIFEs internas del generador conservan su captura por referencia.
- **Instantánea también en JavaScript**: la closure se envuelve en una IIFE que
  recibe los valores al crearse. Para primitivos el resultado coincide con C++;
  un objeto conserva su identidad porque JavaScript no tiene objetos por valor
  (documentado en `docs/javascript.md`).
- **Capturas prohibidas (`E0607`)**: `ref<T>`, `@`, `unique<T>`, runes con
  destructor propio, primitivas de sincronización no copiables (`atomic`,
  `mutex`, `shared_mutex`, `condition_variable`, `thread`) y cualquier valor no
  copiable. La captura por referencia y los valores move-only quedan para una
  fase posterior.
- **Mutación de una captura (`E0608`)**: asignar a una variable exterior desde
  la closure, tomar una referencia a ella, pasarla como argumento `mut`,
  recorrerla con `mut` o mutar su copia con un método mutante se rechaza; la
  copia no puede modificar el original. Los handles `shared`/`raw` sí pueden
  actualizar su destino.
- **Hash seguro**: no se emite `std::hash` para una `rune` con campos no
  hashables (por ejemplo, un campo `function<...>`). Así una rune que solo
  declara un callback vuelve a compilar.
- **Tests**: `tests/checker/closures.test.ts` cubre captura por copia, lambdas
  anidadas, campos heredados no copiables, destructores, `E0607` y `E0608`;
  `tests/e2e/closures.test.ts` ejecuta el escape, la instantánea y las lambdas
  anidadas en C++ y JS, y comprueba el campo función en C++.

## Fase 1: origen de referencias y E0605

- **`ref<T>` no escapa de un origen local**: un `return` (explícito o implícito)
  de un `ref<T>` solo se acepta si el lugar prestado viene de un parámetro
  `ref`/`mut` o del receptor de una `rune`, `unique<T>` o `shared<T>`. Un
  origen local o un parámetro por valor produce `E0605`.
- **El origen se propaga por llamadas**: una función que devuelve la referencia
  de su parámetro `ref` conserva el origen del llamante; devolver una referencia
  a una variable local a través de otra función sigue dando `E0605`.
- **No se almacenan referencias**: campos de `rune`, payloads de `omen`,
  `vector<ref<T>>`, `optional<ref<T>>`, `shared<ref<T>>` y variables locales
  con esos tipos se rechazan con `E0605`. Un `ref<T>` de nivel superior sigue
  siendo válido.
- **Alcance honesto**: es un análisis local de origen, no un borrow checker de
  lifetimes. Las funciones `unsafe` y las declaraciones `extern` conservan la
  escapatoria explícita.
- **Tests**: `tests/checker/ref_origins.test.ts` cubre retornos locales,
  parámetros por valor, propagación segura por llamadas, receptores de métodos,
  tipos por valor, `unsafe`, campos y contenedores.
  `tests/e2e/ref_origins.test.ts` compila y ejecuta un retorno desde parámetro
  `ref` y otro desde el receptor de un método.

## CI: test de extensión sin dependencias ocultas

- El test de humo de la extensión mockea `vscode-jsonrpc`, igual que ya
  mockea `vscode-languageclient`. Así corre en CI con solo las dependencias
  raíz, que es lo que instala el workflow. El fallback de `Trace.Verbose` usa
  el valor real del protocolo (3), no el de `Compact` (2).
- El test usa un `pengu` de juguete en un directorio temporal que ejecuta el
  compilador del repositorio. No depende de una instalación global ni del
  `PATH` de la máquina.

## Bindgen: typedefs anónimos en clang 18

- **Compatibilidad con clang 18**: un `typedef enum { … } Nombre;` llega
  envuelto en `ElaboratedType` en clang 18 y directamente como `EnumType` en
  clang 23. El bindgen ahora atraviesa solo ese envoltorio transparente, de modo
  que el enum conserva su nombre y sus variantes (y las macros que lo usan)
  también en CI. Un test sintético cubre la forma de clang 18.

## Fase 0: verdad documental, versión única y CI

- **CI**: `.github/workflows/ci.yml` ejecuta typecheck, documentos
  ejecutables, la suite en cuatro shards y humo de build/run para C++20 y
  JavaScript. Antes no había ninguna verificación automática en el repositorio.
- **Versión única**: `src/version.ts` es la fuente de verdad de `VERSION` y
  `LANGUAGE_VERSION`; `pengu --version` y `pengu doctor` comparten
  `version_line()` y muestran toolchain y lenguaje. Un test falla si
  `package.json`, `pengu.toml`, README o la cabecera de la cheatsheet se
  desincronizan.
- **Documentación honesta**: la cheatsheet marcó como no implementadas las
  garantías de `ThreadSafe`, captura segura de closures y `E0605`; corrige el
  ejemplo de `thread` a `mut t = thread(() -> void ...)` y documenta que los
  bloques sin `<!-- compile -->` son fragmentos. En Fase 0 `docs/errors.md`
  aclaraba que `E0605` estaba reservado y aún no se emitía.
- **Documentos ejecutables**: `tests/docs/snippets.test.ts` compila los bloques
  marcados `<!-- compile -->` del README y la cheatsheet. El ejemplo de
  concurrencia sin estado compartido se compila en CI.
- **Errores de `run`**: un fallo del enlazador se prueba como `E0811` visible,
  no como una salida vacía.
- **Sharding**: `scripts/test_shard.ts` reparte los archivos de test de forma
  estable (`SHARD`/`SHARDS`) para que CI no dependa de una suite de ~865 s.
- **AGENTS.md**: contrato de trabajo para personas y agentes: mapa del
  repositorio, estilo, prohibiciones, tests, documentación y cierre de fase.
- No se implementa todavía ninguna garantía nueva de seguridad: esta fase solo
  elimina afirmaciones falsas y añade la red que impedirá que vuelvan.

## Bindgen: cabeceras preincluidas y alias de la base

- **`--include <cabecera>`**: pasa `-include` a clang al analizar la cabecera y
  sus macros. Lo necesitan cabeceras que asumen otra ya incluida, como
  `rcamera.h` y `raygui.h` con `raylib.h`; las declaraciones preincluidas no se
  re-emiten (se reutilizan con `--base`). También acepta `--include=ruta` y
  `-include ruta`.
- **Alias de la base**: al reutilizar un módulo con `--base`, un typedef que
  renombra un tipo de esa base se cualifica con el destino y no con el alias
  (`Camera` → `raylib::Camera3D`), que es lo que espera el C++ generado.
- **Preinclude de la propia cabecera**: se ignora para que clang no marque el
  archivo como incluido y descarte todas sus declaraciones.
- **CLI**: `pengu help bindgen` documenta `--include`, `--base`, `--base-realm`,
  `--base-module` y `--check`.
- **Docs y pruebas**: `docs/ffi.md`, `README.md` y `docs/cheatsheet.md`;
  `tests/bindgen/bindgen.test.ts` cubre la preinclusión y la cualificación de
  un alias de la base.

## Compilador: `static mut` con inicialización dinámica

- `static mut` ya no exige un inicializador const-evaluable: se emite como un
  global `static` de C++ y puede construir mapas, vectores o llamar funciones
  al cargar el módulo. `define` y `const` mantienen la regla de const-evaluación.
- Habilita registros de callbacks (`static mut handlers: map<size_t, function<...>>`),
  necesarios para envoltorios idiomáticos sobre bibliotecas C.
- Los prototipos de funciones libres se emiten antes de las constantes y los
  `static mut`: una función o un inicializador puede llamar a una función
  declarada más abajo en el archivo.
- Pruebas: inicialización dinámica, un mapa de funciones y referencias hacia
  adelante en `tests/regression/f8.test.ts`.
- Asignación a través de un puntero (`*p = v` con `raw<T>`) dentro de `unsafe`:
  el checker la acepta y el codegen emite `*(p) = v`. Pruebas en
  `tests/regression/f7.test.ts`.
- Docs: `cheatsheet.md` y `errors.md` (E0308 ahora es solo para `define`).

## Bindgen: callbacks tipados y buffers C (F1–F3)

- **bindgen**: los typedefs de puntero a función se traducen a
  `callback Nombre = (...) -> ...` y los punteros inline de las firmas reciben
  un `callback` sintético (`webui_bind_func_callback`). Los parámetros externos
  usan ese tipo en lugar de `raw<void>`; los campos de rune siguen como
  `raw<void>`.
- **Checker**: una función de nivel superior (símbolo del módulo o importado)
  encaja en un tipo `callback` con la misma firma, en argumentos,
  inicializaciones, asignaciones y retornos. `nullptr` también vale. Un valor
  local de tipo `function<...>` no cruza (puede capturar).
- **Codegen**: la conversión emite un adaptador sin captura que ajusta la firma
  C y convierte `string` (`const char*` ↔ `std::string`). Los `callback` se
  emiten después de los tipos y se cualifican con su realm.
- **Pruebas**: `tests/checker/callbacks.test.ts` (conversión, locales y firmas)
  y `tests/bindgen/callbacks.test.ts` (typedefs, inline y llamada real desde C).
- **Literales**: el checker marca las capturas de un literal; uno sin capturas
  cruza la ABI y uno con capturas se rechaza con E0519 y un mensaje claro.
- **Buffers**: un `char*` escribible de una función externa pasa a
  `mut buffer: ref<ffi::CString>`; el archivo generado importa `std/ffi` y el
  codegen pasa `.ptr()` en la llamada. En callbacks, campos y retornos el
  `char*` sigue como `raw<char>`.
- **Pruebas (buffers)**: `tests/bindgen/buffers.test.ts` usa `ffi::CString` sin
  `unsafe` en el sitio de uso; los literales se cubren en el checker.

## Bindgen F1–F3: AST grande y cabeceras del sistema

- **`dump_ast`**: clang escribe el AST JSON en un archivo temporal en vez de
  `stdout` con `maxBuffer` de 64 MiB. Una cabecera como `webui.h` genera
  ~176 MB y antes moría con `ENOBUFS` sin explicación. El error ahora incluye
  `dump.error`, el estado del proceso y el `stderr` real.
- **Solo la cabecera enlazada**: se descartan las declaraciones que vienen de
  un `#include` (se detecta `includedFrom` en cualquier ubicación anidada de
  `loc`). El AST de `webui.h` trae 7 174 funciones; las propias son 112.
  Los records y las funciones se deduplican y los typedefs implícitos se
  ignoran. `--base` sigue siendo el mecanismo para reutilizar otro módulo.
- **Macros**: `-E -dD` atribuye cada `#define` a su archivo, así que solo se
  emiten las macros de la cabecera (webui: 4 constantes) pero se evalúan con
  la tabla completa (p. ej. `WEBUI_MAX_IDS = UINT16_MAX` → 65535). Ya no se
  emite `UINT16_MAX`, que rompía el C++ generado al expandirse.
- **Typedefs**: un alias que redefiniría un tipo incorporado de PenguScript
  (`size_t`, `ptrdiff_t`, `intN_t`…) se omite con motivo.
- **CLI**: los errores de `pengu bindgen` dicen qué cabecera falló y sugieren
  `-I`/`--clang`.
- **Pruebas**: `tests/bindgen/system_headers.test.ts` cubre cabeceras que
  incluyen `<stdint.h>`, `<stdio.h>` y `<pthread.h>`; la prueba de `-I`
  documenta que lo incluido no se re-emite.
- **Docs**: `docs/ffi.md` explica el contrato de `#include`/`--base`.

## Paquetes F8: documentación, ayuda y cierre

- **`docs/packages.md`**: manifiesto, lock, comandos, especificaciones Git,
  caché, resolución, nativos, seguridad y solución de problemas.
- **`docs/templates.md`**: árbol y comandos de las cinco plantillas oficiales.
- **Visibilidad**: README y `docs/cheatsheet.md` añaden el recorrido
  `pengu new → pengu add → pengu install --frozen → pengu run`; `pengu help`
  documenta plantillas, ejemplos y el modo `--frozen`.
- **Pruebas**: los ejemplos TOML de la documentación parsean con
  `parse_manifest`, las cinco plantillas están listadas y un quickstart E2E
  usa un repo local.
- **Cierre F1–F8**: TOML/manifiesto, plantillas, dependencias Git/caché/lock,
  `add/remove/update`, layout e `invoke`, nativos, capas híbridas y
  documentación/quickstart.

## Paquetes F7: capas cpp/js y aislamiento del núcleo híbrido

- **Capas**: `invoke "pkg"` usa el núcleo portable; `pkg/cpp` solo se acepta
  con `--target cpp` y `pkg/js` con `--target js`. Un paquete `cpp` en JS o
  uno `js` en C++ reporta E0812 desde el resolvedor, antes del codegen.
- **Validación directa**: `validate_target` recibe el layout y también
  rechaza compilar directamente una capa con el backend contrario, incluso
  cuando el archivo se pasa sin pasar por un alias.
- **Núcleo híbrido**: `load_graph` prohíbe `std/js/*`, `extern "C"`, `link`
  y `meld` en el entry de un paquete `hybrid`; el diagnóstico es
  E0812/E0518/E0807, no un error de emisión C++. Las capas conservan el
  acceso a host y FFI.
- **Pruebas**: 10 casos nuevos de capas, aislamiento y las cuatro
  combinaciones de la plantilla `hybrid-lib`, incluida su compilación y
  ejecución en C++ y JavaScript.

## Paquetes F6: enlace nativo transitivo, fuentes C y entorno de ejecución

- **`src/driver/native.ts`**: plan nativo con merge `[native]` → sistema →
  arquitectura, deduplicación de rutas, validación E0318, compilación
  cacheada de `c_sources`, objetos, `.a`, `.so`, `-l`, `rpath` y fingerprint
  para invalidar el binario. `runtime_env` prepara `LD_LIBRARY_PATH`,
  `DYLD_LIBRARY_PATH` o `PATH` sin pisar el valor anterior.
- **Enlace**: `compile_cpp` incluye el plan nativo en la orden y en la clave
  de caché; un fallo del enlazador se reporta como E0811 y uno de C como
  E0810. `pengu build` muestra `  dinámicas:` y `pengu run` ejecuta con el
  entorno nativo. `--cc` y `PENGU_CC` eligen el compilador de C.
- **Alcance**: el plan recorre la app y las dependencias transitivas en
  post-orden, así que un `.a` de A y un `c_sources` de B llegan ambos al
  enlace aunque A no importe el código de B.
- **Pruebas**: 11 casos nuevos de plan/merge/rpath, c_sources, `.a`, `.so`,
  transitivas, E0318, E0810, E0811 y el aviso de dinámicas.

## Paquetes F5: invoke resuelve dependencias en loader, checker y LSP

- **`src/project/layout.ts`**: layout de paquetes instalados a partir de
  `pengu.toml`, `pengu.lock` y los checkouts; `PackageRecord`, `package_of`,
  `entry_for` y detección de archivos de solo lectura. Si falta un checkout,
  E0317 con la nota `pengu install`.
- **`resolve_module_spec`**: orden estable — relativas/absolutas, `std/`
  (intocable), ruta dentro del paquete actual, alias de dependencia, entry
  por target/capa (`cpp`, `js`) y rutas internas del paquete.
- **Loader**: `load_graph` construye el layout (salvo el LSP, que usa
  `require_installed: false`), guarda el paquete de cada módulo y resuelve
  los `invoke` contra la caché. `LoadedModule.package` y `ModuleGraph.layout`
  quedan disponibles para el resto del pipeline.
- **Driver**: `compile_cpp`/`compile_js` y `check` propagan el target; un
  paquete `cpp` en JS (o viceversa) reporta E0812 en vez de E0301.
- **LSP**: definición y documentLink apuntan al checkout; completion ve los
  símbolos del paquete; renombrar un archivo de la caché se rechaza.
- **Pruebas**: 16 casos nuevos de loader (alias, rutas internas, híbridos,
  subpath, prioridad de `std/`, E0317, E0812), LSP y E2E con
  compilación/ejecución en C++ y JavaScript.

## Paquetes F4: add, remove y update con edición segura

- **`src/project/toml_edit.ts`**: edición textual de bloques
  `[dependencies.<alias>]` y `[dev-dependencies.<alias>]`; conserva
  comentarios y orden, reemplaza cuerpos, borra bloques y cambia/añade
  `ref`. Rechaza `[dependencies]` con E0310.
- **`src/packages/manifest_edit.ts`**: validación del manifiesto antes y
  después de editar, detección de alias en la tabla contraria (E0313) y
  escritura atómica del `pengu.toml`.
- **`pengu add <spec> [--subpath] [--dev] [--name]`**: resuelve y extrae el
  grafo **antes** de escribir; si falla, manifiesto y lock no cambian.
  Guarda el source canónico, la ref y el subpath.
- **`pengu remove <alias> [--dev]`**: elimina el bloque y recalcula el lock
  desde el manifiesto restante.
- **`pengu update [alias] [--precise <ref>]`**: sin alias re-resuelve todo;
  con alias resuelve solo ese subárbol y conserva los commits de los demás
  (poda los paquetes que dejan de ser alcanzables). `--precise` reescribe la
  ref en el manifiesto.
- **`pengu.lock`**: escritura atómica compartida entre `install`, `add`,
  `remove` y `update`.
- **Pruebas**: 13 casos nuevos de edición TOML y E2E con repositorios
  locales, `--dev`, `--subpath`, `--name`, ramas, `--precise`, conflictos de
  alias y fallos que no deben escribir nada.

## Paquetes F3: specs Git, caché y pengu.lock

- **`src/packages/spec.ts`**: parser de specs Git — `usuario/repo`,
  `github:`, `https://`, `ssh://`, `git@host:ruta` y `file://`— con source
  canónico, ref `#`/`@`, subpath normalizado y alias por defecto.
- **`src/packages/cache.ts`**: raíz de caché (`PENGU_CACHE_DIR`, XDG,
  macOS/Windows), mirrors por hash de source, checkouts inmutables por
  commit/subpath y locks por id.
- **`src/packages/git.ts`**: `git init --bare`, fetch, resolución de tags,
  ramas y commits, y extracción atómica con `read-tree`/`checkout-index`;
  todo con `spawnSync`, sin shell.
- **`src/packages/checksum.ts`**: SHA-256 determinista del árbol del subpath,
  excluyendo `.git/`, `.pengu-cache/`, `node_modules/` y `pengu.lock`.
- **`src/packages/lock.ts`**: `pengu.lock` tipado y emisor determinista:
  `lock_version`, hash del manifiesto, `[root.requires]`,
  `[root.dev-requires]` y paquetes ordenados por id con sus `requires`.
- **`src/packages/resolve.ts`**: grafo BFS/DFS por paquete, dependencias
  transitivas, conflictos de source/commit, ciclos, límites de profundidad y
  validación del manifiesto ajeno (E0311–E0315, E0319).
- **`pengu install [--frozen] [--force]`**: resuelve y escribe el lock,
  reutiliza checkouts, detecta deriva del manifiesto/checksum y permite
  reparar un checkout con `--force`. `--frozen` no descarga ni escribe.
- **Códigos**: E0311 `dependency_spec`, E0312 `dependency_lock`, E0313
  `dependency_conflict`, E0314 `dependency_fetch`, E0315
  `dependency_manifest`, E0317 `package_not_installed` y E0319
  `package_subpath`.
- **Pruebas**: 25 casos nuevos de specs, lock, caché Git e `install` E2E con
  repositorios locales, tags, dependencias transitivas, `--frozen` offline,
  checksums manipulados y `--force`.

## Plantillas F2: init/new con los cuatro arquetipos

- **Registro de plantillas** (`src/templates/`): `bin`, `pengu-lib`, `cpp-lib`,
  `js-lib` y `hybrid-lib`. Cada generador vive en TypeScript dentro del
  binario; no depende de un directorio `templates/` externo.
- **`pengu init [dir] [--template <tipo>] [--name <paquete>]`**: crea el
  proyecto con la plantilla elegida, exige un `pengu.toml` ausente y comprueba
  todos los destinos antes de escribir. Nunca sobrescribe archivos.
- **`pengu new <nombre>`**: atajo que crea el directorio, exige que no exista
  o esté vacío y usa el basename como nombre de paquete.
- **Plantillas**:
  - `bin`: proyecto ejecutable mínimo con `README` y `.gitignore`.
  - `pengu-lib`: núcleo portable con ejemplo en `examples/`.
  - `cpp-lib`: cabecera, `demo.c`, `.d.pengu`, envoltorio y `[native]`.
  - `js-lib`: `std/js/dom`, `[targets.js]` y guía de `ts-bindgen`.
  - `hybrid-lib`: `core` portable + `cpp` nativo + `js` navegador, con dos
    aplicaciones de ejemplo y capas declaradas en `[targets.*]`.
- **`--template` desconocido**: E0316 con la lista de plantillas oficiales.
- **Pruebas**: 20 casos entre CLI y E2E; cada plantilla se genera y se valida
  con `pengu check`, y `bin`, `pengu-lib`, `js-lib` e `hybrid-lib` ejecutan sus
  ejemplos en el backend que les corresponde.

## Paquetes F1: parser TOML y manifiesto tipado

- **`src/project/toml.ts`** (nuevo): parser del subconjunto de TOML que usan
  `pengu.toml` y `pengu.lock` — tablas, claves punteadas, strings básicos y
  literales, enteros, booleanos y arrays multilínea— con `span` real en cada
  valor. Rechaza con E0309 lo que no soporta (floats, tablas inline, arrays de
  tablas, claves o tablas duplicadas, cadenas sin cerrar) en vez de
  interpretarlo a medias.
- **`src/project/manifest.ts`** (nuevo): manifiesto tipado con `[package]`
  (`type = "bin" | "lib"`, `kind = "pengu" | "cpp" | "js" | "hybrid"`),
  `[targets.cpp]`/`[targets.js]`, `[native]` base + `[native.<os>]` +
  `[native.<os>.<arch>]`, y dependencias runtime/desarrollo. Valida el
  esquema con E0310: claves desconocidas, tipos incorrectos, combinaciones
  `type`/`kind` inválidas, `entry` fuera del paquete, alias repetidos,
  dependencia de sí mismo y rutas nativas mal formadas.
- **Retrocompatibilidad**: un `pengu.toml` con `[package]` `name`,
  `version` y `entry` sigue funcionando y se interpreta como `bin`/`pengu`.
  El `pengu.toml` del repositorio no necesita cambios.
- **`src/cli/entry.ts`**: `resolve_entry` reemplaza la regex de `entry` y
  devuelve los diagnósticos del manifiesto. `check`, `build`, `run` y `size`
  los pintan con caret (y `check --json` los serializa) en vez de caer en
  silencio a `main.pengu`.
- **Diagnósticos**: E0309 `manifest_syntax` y E0310 `manifest_invalid`, con
  filas en `docs/errors.md`.
- **Pruebas**: 35 casos nuevos entre parser TOML, manifiesto y CLI; se cubren
  tablas, spans, arrays, escapes, defaults, nativos por SO/arquitectura,
  dependencias y cada error de esquema. El script `test` pasa a
  `bun test --isolate --timeout 30000`: cada archivo arranca con su propio
  registro de módulos y los mocks de la extensión no se filtran entre pruebas.

## Extensión de VS Code: resaltado completo del lenguaje

- **Gramática reescrita** (`editors/vscode/syntaxes/pengu.tmLanguage.json`): la
  versión anterior solo pintaba palabras sueltas. Ahora distingue
  definiciones de funciones (`entity.name.function`), **llamadas**
  (`entity.name.function.call`), constructores de rune y de variantes
  (`Punto(…)`, `Shape::Circle(…)`), variables (`variable.other.definition`),
  parámetros y campos (`variable.parameter`), propiedades (`obj.campo`),
  `@campo`, ámbitos (`realm::simbolo`, `io::println`, `js::Tipo`), variantes de
  `omen` (`Color::Red`, `Ordering::Less`), tipos y globales del host (`host`,
  `host global`, `host namespace`), tipos de retorno y de `as`.
- **Palabras clave completas**: se añadieron `global`, `namespace`, y se
  reorganizaron los grupos para que `constructor`, `destructor`, `parent`,
  `bits`, `async`, `await`, `host`, `meld`, `opaque`, `callback` y `flags`
  tengan scope propio. `tests/extension/grammar.test.ts` comprueba que toda
  palabra clave, tipo y operador del compilador tiene patrón.
- **Scopes estándar para los temas**: la tabla de `editors/vscode/README.md`
  documenta qué scope usa cada construcción y cómo retocarlo con
  `editor.tokenColorCustomizations`; los temas lo reconocen por prefijo.
- **Simulador de TextMate en las pruebas**: además de comprobar que existe un
  patrón, el test recorre la gramática en el orden del editor y verifica el
  scope del token concreto en 37 construcciones reales (llamadas, ámbitos,
  variantes, campos, parámetros, `host`, `for`, comentarios…).
- **Configuración del lenguaje**: la indentación automática reconoce los
  bloques `host`, `host namespace`, `meld`, `callback`, `constructor` y
  `destructor`, y las propiedades-función de los bloques `host`;
  `wordPattern` incluye `@campo`.
- **Snippets**: 5 nuevos (`host-tipo`, `host-global`, `host-namespace`,
  `funcion-async`, `await`) hasta 54, todos verificados por el parser.

## ts-bindgen T6: referencia del catálogo del navegador

- **`docs/stdlib_js.md`** (nuevo, generado): documenta los 24 módulos de
  `std/js/` —19 escritos a mano y 5 generados, 1 265 tipos y 10 539 miembros—
  con realm, `invoke`s, alias, omens, globales, namespaces, `declare` y los
  miembros de cada tipo del host. Los módulos generados listan sus tipos con el
  número de miembros y recortan las listas largas, porque la referencia completa
  es el propio `.d.pengu`.
- **`scripts/gen_stdlib_js_docs.ts`** (nuevo) y `bun run gen:std-js-docs`: el
  documento se escribe desde el código con el parser real, así que un `.d.pengu`
  del catálogo que no parsee rompe el generador en vez de documentarse mal.
  `--check` falla si el documento se desincroniza.
- **`docs/stdlib_api.md` sigue sin incluir `std/js/`** (decisión §10.8): el
  catálogo del navegador tiene su propia referencia, y ahora `docs/stdlib.md`,
  `README.md` y `docs/javascript.md` la enlazan.
- **`tests/std/docs.test.ts`** gana dos casos: `docs/stdlib_js.md` al día y
  cobertura del catálogo (todo archivo de `std/js/` tiene su sección, y el
  documento avisa del E0518 que da `--target cpp`).
- **Deuda reparada**: la tabla de `scripts/README.md` listaba `fetch_dts.ts` dos
  veces; ahora cada script aparece una vez, con los cuatro generadores
  (`embed_std`, `gen_std_js`, `gen_stdlib_docs`, `gen_stdlib_js_docs`).

## ts-bindgen T5: WebGL, WebAudio y E2E de navegador

- **Catálogo autoconsistente**: el generador sustituye por `js::Any` cualquier
  tipo que un miembro referencie y que el archivo no declare (alias a uniones
  como `CanvasFillRule`, interfaces omitidas, tuplas) y lo informa en las
  omisiones; los argumentos de tipo de lo sustituido se colapsan
  (`js::Record<string>` → `js::Any`). Sin esto el `.d.pengu` generado no
  compilaba (`E0502 no existe el tipo del host «js::CanvasFillRule»`).
- **Tipos que aporta `std/js/types`**: `Promise`, `Any`, `Array`, `Map`… se
  consideran declarados cuando el archivo invoca ese módulo (`CORE_HOST_TYPES`),
  así que `fetch` vuelve a devolver `js::Promise<js::Response>` en vez de
  `js::Any`.
- **Propiedades escribibles por nombre** (`WILDCARD_PROPERTIES`):
  `textContent`, `innerHTML`, `value`, `id`, `className`… se emiten `mut`
  aunque el `.d.ts` no lo diga; `size` se dejó fuera a propósito (`Blob.size` es
  de solo lectura).
- **Prototipo de `Object`**: buscar un miembro llamado `constructor` en las
  tablas de parches devolvía `Object.prototype.constructor` y rompía el
  generador con `patched.text.includes is not a function`; ahora todas las
  búsquedas usan `Object.hasOwn`.
- **Dominios grandes**: se midió el cierre de `webgl` (757 tipos) y `webaudio`
  (790) — se sirven de `dom_generated`; `webgpu` no existe en `lib.dom.d.ts`
  5.7 y el generador lo reporta (0 tipos, todas omitidas).
- **Tests**: `tests/e2e/js_webgl.test.ts` (5: shaders/programa/`drawArrays`
  contra un mock de WebGL que registra cada llamada, constantes con su valor,
  los dominios existen, `webgpu` vacío y honesto, `webgl` con sus tipos) y tres
  casos nuevos en `tests/e2e/js_browser.test.ts` (secuencia exacta de dibujo en
  el contexto 2D, árbol del DOM con `appendChild`/`textContent` y `fetch` con
  `text()`).

## ts-bindgen T4: el catálogo del navegador generado desde `lib.dom.d.ts`

- **`std/js/dom_generated.d.pengu`**: 1 123 tipos y 9 534 miembros salidos de
  `lib.dom.d.ts` (462 KB), con `document`, `window`, `navigator`, `localStorage`
  y `performance` como globales. Se genera con `bun run gen:std-js` y la suite
  comprueba que no se queda viejo (`tests/tsbindgen/committed.test.ts`).
- **Módulos por dominio**: `fetch_generated` (34 tipos), `storage_generated`
  (13) y `performance_generated` (23) se generan recortados con
  `--only <dominio>`. Se midió el cierre de dependencias de cada dominio: `dom`,
  `events` y `canvas` arrastran 760/758/757 de los 1 123 tipos (casi el archivo
  entero), así que no se duplican y se sirven del módulo completo.
- **`src/tsbindgen/domain.ts`**: semillas por dominio, globales de cada dominio,
  `filter_module` (cierre de dependencias sobre los tipos referenciados) y
  `coverage_of`. El CLI valida `--only` y lista los dominios disponibles.
- **`src/tsbindgen/overrides.ts`**: parches declarativos por tipo y miembro con
  su motivo, más una lista comodín (`addEventListener`, `querySelector`…) que
  se aplica a cualquier tipo que declare ese miembro. El informe cuenta cuántos
  miembros se parchearon.
- **Arreglos que salieron al generar**: un `break` en el bucle de miembros
  abortaba el resto de la lista en cuanto un miembro tenía parche (`Storage`
  perdía `key`, `removeItem` y `setItem`); los parámetros llamados `callback`
  chocaban con la palabra clave; los índices se emiten `mut[indice: int]: T` y
  solo `operator` se separa del `:` para que `pengu fmt` no cambie el archivo.
- **`js::Any` como tipo del host**: era `echo js::Any = any` y heredaba las
  reglas de las variádicas `any` (un callback no podía pasarse a
  `addEventListener`); ahora es un `host` propio que encaja en cualquier sitio,
  se interpola y no se caja. `await` también acepta `js::Promise<T>`.
- **Tests**: `tests/tsbindgen/committed.test.ts` (4: catálogo al día, parsea sin
  diagnósticos, cubre el DOM, los dominios traen sus globales) y
  `tests/e2e/js_browser.test.ts` (4 programas que se ejecutan de verdad con el
  mock: canvas, `localStorage`, eventos y `fetch`).

## ts-bindgen T3: el generador `.d.ts` → `.d.pengu`

- **`pengu ts-bindgen`**: lee un `.d.ts` con la Compiler API de TypeScript y
  escribe un `.d.pengu` con bloques `host`. Traduce interfaces y clases a
  `host js::Nombre` (herencia con `heir`, `mut` para lo escribible,
  `constructor`, `static`, índices `[indice: int]: T`), `declare var` a
  `host global`, `declare namespace` a `host namespace`, `declare function` a
  `declare`, y los typedefs simples a `echo`/`seal`; los enums son `omen`.
- **Informe honesto**: cada omisión lleva su motivo (`--report` para leerlo,
  `--json` para la suite) y las sobrecargas se colapsan en la primera firma.
  Se omiten las tuplas, las uniones de varios tipos, los nombres no escribibles
  (`annotation-xml`, `0`, `$1`) y los alias a tipos de otro módulo (los `echo`
  se resuelven al registrar el módulo, así que no pueden cruzar archivos).
- **Tipos**: `number` → `double` salvo en miembros enteros conocidos
  (`width`, `height`, `length`, `index`…), `string`/`boolean`/`bigint`
  directos, unión con `null` → `T?`, diccionarios → `js::Object`, `T[]` →
  `js::Array<T>`, `Record<K,V>`/`ArrayLike`/`PromiseLike`/`Function` con alias.
- **CLI**: `--realm`, `-o/--out` (archivo o directorio), `--only <dominio>`,
  `--check` (E0905/E0906), `--report`, `--json`. Determinista: mismo `.d.ts`,
  mismo texto.
- **Catálogo generado**: `bun run gen:std-js` escribe
  `std/js/dom_generated.d.pengu` (1123 tipos, 9534 miembros, 170 globales) y
  `std/js/es5_generated.d.pengu` desde `third_party/dts`; `bun run gen:std-js
  --check` los verifica en la suite. El archivo generado de `lib.dom.d.ts`
  (1,1 MB) se vuelve a parsear **sin diagnósticos** y compila un programa que
  escribe en `document.title` y lee `document.body`.
- **Trampa reparada en la suite**: los `.d.ts` de `tests/fixtures` entraban en
  el `tsconfig.json` y declaraban `interface Element`/`namespace URL` globales,
  que rompían el typecheck del propio compilador. Ahora se excluyen.
- **Argumentos**: `--only` y `--ts` son flags con valor (`--only canvas` antes
  valía `true`).

## ts-bindgen T2: namespaces, construcción y futuros del host

- **Namespaces del host con `::`**: `Math::sqrt(144.0)` → `Math.sqrt(144)`,
  `Math::PI` → `Math.PI`. Hasta ahora una ruta `Namespace::miembro` se
  confundía con un símbolo de módulo (emitía un `import { PI }`).
- **Catálogo nuevo**: `std/js/math.d.pengu` (`host namespace Math` con las 8
  constantes y 37 funciones de JavaScript) y `std/js/url.d.pengu`
  (`js::URL` y `js::URLSearchParams`, con `constructor(url, base?)`,
  `createObjectURL`/`revokeObjectURL`/`canParse` estáticos y los miembros en
  camelCase del navegador: `searchParams`, `toString`, `toJSON`).
- **Construcción**: `js::URL("https://…")` se emite como `new URL("…")`; los
  constructores del host aceptan parámetros `T?` (opcionales sin valor por
  defecto) sin exigir el argumento.
- **`js::Promise<T>`** gana `then`, `catch` y `finally`, y `std/js/timers`
  añade `delay(ms) -> future<void>` para que un programa `async` pueda ceder el
  turno y dejar correr los temporizadores.
- **Futuros del host**: `await js_promise::resolve(7)` devuelve `7`. Los
  intrínsecos de `std/js/*` reciben y devuelven valores de JavaScript sin
  cajas: antes un `js::Any` se envolvía en `rt.box(...)` y el `await` entregaba
  `{ __pengu_box: "int", value: 7 }`.
- **Un objeto del host no exige `mut` para mutar**: `u.searchParams.set("y",
  "2")` ya no da E0406 (el objeto vive en el navegador y la variable guarda una
  referencia; el `mut` protege a los valores del lenguaje).
- Tests: `tests/e2e/js_t2.test.ts` (6 casos con el mock del DOM: `Math`,
  `js::URL`, miembro estático, temporizadores, futuros y `console`).

## ts-bindgen T1: `host`, tipos del navegador y catálogo `std/js`

- **Construcción `host` en el lenguaje.** `host js::Document`, `host global
  document` y `host namespace Math` describen objetos que solo existen en un
  host JavaScript. Las propiedades escribibles se marcan con `mut` (sin `mut`
  son de solo lectura, E0406), los métodos se escriben `nombre: (params) -> T`
  o `nombre(params) -> T`, se admite `constructor(...)`, `static`, índices
  (`[clave: string]: js::Any`) y herencia con `heir` (los miembros se heredan
  por la cadena).
- **Resolución perezosa de los tipos de miembro.** `host_types.ts` guarda los
  `TypeNode` y los resuelve al usarlos, con los sigilos del tipo sustituidos
  por sus argumentos (`js::Array<T>`); así `dom.d.pengu` puede referirse a
  `js::String` aunque el alias se registre en `types.d.pengu` (los `echo js::*`
  se fusionan entre módulos).
- **Emisor JavaScript**: `js::Point(1.0, 2.0)` → `new Point(1, 2)`,
  `p.scale(2.0)` → `p.scale(2)`, `document.title = "x"` tal cual,
  `Math::max(1.0, 2.0)` → `Math.max(1, 2)`. Los valores del host nunca se
  clonan ni se cajan en `any`. Las conversiones entre tipos del host
  (`as js::HTMLCanvasElement`) son libres: el tipo real lo pone el navegador.
- **Catálogo `std/js/`** (17 módulos, realms `js_<dominio>`): `types`,
  `number`, `string`, `boolean`, `array`, `object`, `map`, `set`, `promise`,
  `console`, `timers`, `events`, `dom`, `canvas`, `fetch`, `storage` y
  `performance`, con `document`, `console`, `localStorage`, `performance` como
  globales. `js::String`/`js::Number`/`js::Boolean` son `echo` sobre `string`/
  `double`/`bool`, así que los literales nativos pasan sin conversión.
- **Intrínsecos del catálogo**: tabla `CATALOG_JS` + funciones `rt.js_*` en el
  runtime (`parse_int`, `to_fixed`, `slice`, `array_from`, `json_parse`,
  `promise_all`, `set_timeout`, `fetch`…). `js_array_from`/`js_to_vector`
  copian explícitamente en la frontera para no compartir la posesión.
- **`--target cpp` rechaza `std/js`** con el código nuevo **E0518
  `host_unsupported_target`**, señalando el `invoke` del módulo y sugiriendo
  `--target js`; `pengu check --target cpp` también lo reporta.
- **Mock del DOM** (`tests/fixtures/js/dom_mock.mjs`) y tests nuevos:
  `tests/checker/host.test.ts` (29 casos), `tests/codegen/js_host.test.ts`
  (8 casos), `tests/e2e/js_dom.test.ts` (7 casos: DOM, canvas, temporizadores,
  `fetch` con `await`) y 3 casos de E0518 en `tests/cli/js_target.test.ts`.
- **Deuda C++ reparada**: el runtime generado escribía bytes NUL reales dentro
  de `'\0'` (los convertía el template literal de TypeScript), lo que hacía que
  g++ avisara en cada compilación; ahora el escape llega intacto al `.hpp`.

## ts-bindgen T0: lector de `.d.ts` y `.d.ts` comprometidos

- **Lector de `.d.ts` propio** (`src/tsbindgen/`): `dts_type.ts` (IR de tipos con
  `unsupported` para lo que no se puede traducir), `dts_ast.ts` (interfaces,
  clases, alias, variables, funciones, namespaces, enums y bloques `declare
  global`) y `dts_reader.ts` (Compiler API de TypeScript → IR, con JSDoc, índices
  de línea y contadores de cobertura).
- **`third_party/dts/`**: 65 `.d.ts` de `typescript@5.7.3` (ES5–ES2022 y DOM,
  2 MB) con `MANIFEST.json` firmado con sha256 y `LICENSE.txt`, para que
  `pengu ts-bindgen --check` sea reproducible sin red ni `bun install`.
- **`scripts/fetch_dts.ts`** (`bun run dts:prepare`, `bun run dts:check`): copia
  las librerías desde el paquete `typescript5` y verifica el manifiesto.
- `typescript5` (`npm:typescript@5.7.3`) entra como dependencia de desarrollo: la
  `typescript` instalada es la 7 nativa, que no expone la Compiler API. El
  compilador nunca importa `typescript5`.
- Códigos nuevos `E0904 ts_bindgen_failed`, `E0905 ts_bindgen_missing` y
  `E0906 ts_bindgen_stale`, documentados en `docs/errors.md`.
- Tests: `tests/tsbindgen/reader.test.ts` (19 casos, contra un fixture de todas
  las construcciones y contra `lib.dom.d.ts` real) y
  `tests/tsbindgen/manifest.test.ts` (integridad de los `.d.ts`).

## Backend JavaScript: destructores deterministas

- **Los destructores ya se ejecutan en JavaScript.** Era una deuda del plan:
  `_destroy()` se emitía pero nadie lo llamaba. Ahora `collect_destructor_runes`
  alimenta el contexto y los bloques que declaran locales de un tipo con
  `destructor` se emiten con `try/finally`, declarando esos locales con `let`
  antes del `try` (un `const` dentro del `try` no se vería en `finally`). Cubre
  cuerpos de función, ramas de `if`, cuerpos de bucle (una vez por iteración),
  `do`, `unsafe`, brazos de `switch`/`match` y el `else` de bucle; el orden de
  destrucción es el inverso al de declaración, como en C++.
- Test diferencial nuevo en `tests/e2e/js_parity.test.ts` («destructores: fin de
  ámbito, bucle y salida temprana») que compara la salida con el binario C++.
- Limitación documentada en `docs/javascript.md`: un temporal con destructor que
  no se guarda en una variable no se destruye (C++ sí lo haría).
- `--emit-cpp` con `--target js` ahora avisa de que solo aplica al backend C++
  en vez de ignorarse en silencio.

## Backend JavaScript: paridad y cierre (P7 de `plan_codegen_js.md`)

- **Suite diferencial completa**: 16 ejemplos, 10 casos de biblioteca estándar
  y 6 de `async`/`await` compilan con los dos backends y comparan la salida
  byte a byte (`tests/e2e/js_parity.test.ts`, `js_std_parity.test.ts`,
  `js_async.test.ts`).
- **Divergencias fijadas con tests** (`tests/e2e/js_divergences.test.ts`), para
  que nadie las descubra en producción: `#texto` mide bytes en C++ y unidades
  UTF-16 en JS; `map`/`set` iteran ordenados en C++ y en orden de inserción en
  JS; `--int64 number` pierde precisión por encima de 2⁵³; `os::arch()` se
  traduce a los nombres de C++.
- **Rendimiento medido**: `scripts/bench_backends.sh` compara un bucle
  aritmético de 10⁶ iteraciones — C++ ≈3 ms, JavaScript en Bun ≈36 ms (≈12×,
  arranque incluido). Anotado en `docs/javascript.md`: el backend JS prioriza
  legibilidad y corrección semántica sobre velocidad en bucles calientes.
- **Documentación de cierre**: `docs/javascript.md` reúne la forma del código
  emitido, la semántica conservada, la tabla de diferencias y todas las
  opciones; el plan queda con las ocho fases (P0–P7) marcadas como completadas.

## Backend JavaScript: CLI, caché y documentación (P6 de `plan_codegen_js.md`)

- **`--out` es el directorio de salida** del backend JavaScript y la emisión
  escribe **solo si el contenido cambia**: recompilar un proyecto sin cambios
  no toca fechas de modificación. El mensaje lo dice: `✓ <n> módulo(s)
  generados en <dir>` la primera vez, `sin cambios (caché)` o `sin cambios en
  <dir>` después, más la ruta del `index.mjs`.
- **`--jsdoc`**: comentarios `@param`/`@returns` derivados de los tipos que ya
  resolvió el checker, para funciones, runes y sus campos
  (`src/codegen/js_doc.ts`). Sin la opción no se escribe una línea extra.
- **Constructores más limpios**: si el cuerpo del constructor ya asigna `@x`,
  el emisor no repite la asignación implícita campo←parámetro.
- **Documentación**: nueva página [`docs/javascript.md`](docs/javascript.md) con
  la forma del código emitido, la semántica que se conserva, la tabla de
  diferencias con C++20 y todas las opciones; enlazada desde el `README`.
- **Pruebas**: la suite corre con `--timeout 30000` (`bun run test`) y los
  tests de paridad declaran su propio límite, porque compilar C++ y ejecutar
  `node` en paralelo supera el valor por defecto de 5 s.

## Lenguaje y backend JavaScript: `async`/`await` (P5 de `plan_codegen_js.md`)

- **`async`/`await` en el lenguaje**: `async` puede preceder a una función, a
  una lambda y a un método de `enchanting`; dentro del cuerpo, `await` liga como
  prefijo fuerte (`await f(x).y` espera el miembro, `await a + b` es
  `(await a) + b`). No hay espera implícita: la palabra clave es explícita.
- **`future<T>`**: el tipo que devuelve una función `async` (`named("future")`),
  escribible en anotaciones (`pendiente: future<int> = compute(21)`). Las
  llamadas ven `future<T>` y el cuerpo se comprueba contra `T`.
- **Diagnósticos nuevos en uso**: `E0516` (`await` fuera de `async`, incluida
  una lambda no `async` anidada, que no hereda el permiso), `E0517` (`async`
  delante de un operador o de algo que no es una función), `E0606` (un `ref<T>`
  local que cruza un punto de suspensión) y `E0501` con el mensaje que nombra
  `future<T>` cuando se espera algo que no es un futuro.
- **Backend JavaScript**: las funciones `async` se emiten `export async
  function`, `await (expr)` en las expresiones y **toda IIFE capturada que
  contenga un `await` se emite `await (async () => { … })()`**, de modo que
  `match`, `if` como valor, `do`, comprensiones y `break` con valor siguen
  funcionando dentro de una función asíncrona. Un `async main` se espera con
  top-level `await` en el lanzador.
- **Backend C++20**: `async`/`await` se rechazan con `E0804`
  (`async_unsupported_target`) y una nota que apunta a `--target js`; el
  programa no llega a emitirse.
- **Herramientas**: `async` y `await` en el autocompletado del LSP y en la
  gramática de VS Code; el formateador los trata como cualquier palabra clave.
  `docs/cheatsheet.md` documenta la semántica y las reglas.
- **`future<T>` es un identificador, no un valor**: `needs_clone` devuelve
  `false` y `rt.clone` deja pasar las `Promise`, de modo que un futuro se puede
  guardar en un `vector<future<T>>` y esperarse después sin romper el objeto.
- **Tests nuevos**: `tests/parser/parser_async.test.ts` (precedencia y
  modificadores), `tests/checker/async.test.ts` (tipos, `E0516`, `E0517`,
  `E0606`, `E0501`) y `tests/e2e/js_async.test.ts` (ejecución real con `node`,
  orden secuencial, `await` dentro de control como expresión, futuros en
  contenedores y rechazo del backend C++).
- **Tiempo límite de las pruebas**: `bun test` corre con `--timeout 30000`
  (`bun run test`); los tests de paridad que compilan C++ y ejecutan `node`
  declaran además su propio límite, porque el valor por defecto de 5 s no
  alcanza bajo carga. El `timeout` de `bunfig.toml` no lo aplica Bun 1.4.

## Backend JavaScript: biblioteca estándar completa (P4 de `plan_codegen_js.md`)

- **Runtime `pengu_rt.mjs` completo**: se añadieron fs, os, proceso, tiempo,
  azar (xorshift128+ con semilla), encoding (base64/hex/url/bytes + detección
  UTF-8), hash (FNV-1a 32/64, djb2, CRC-32, Adler-32), `std/format`
  (`fixed`/`scientific`/`radix`/plantillas), `std/log`, `std/console`,
  `crypto::sha256_raw`, `std/file` (descriptores con `Map`), `std/char`,
  límites de `std/integers`, lectura de `stdin`, `PMap`/`PHeap` con claves
  estructurales y `rt.sum`/`rt.product`. Los módulos de Node se importan al
  principio del runtime.
- **Intrínsecos de la stdlib**: `SYSTEM_JS` en `builtins_emit_js.ts` cubre todo
  lo que declaran `std/*.pengu` (io, format, log, console, crypto, char,
  encoding, hash, fs, os, process, random, time, file, integers, json).
- **Interpolación con `to_string` de rune**: `#{vec2}` usa el `to_string`
  declarado en su bloque `enchanting` (y lo aplica también dentro de
  `vector`/`array`/`set`), así que `14_geometria` imprime `(1, 2)` y no
  `[object Object]`.
- **Receptores `enchanting` más flexibles**: se prueban el tipo y sus capas
  (`optional`, `ref`, `raw`, `unique`, `shared`, `weak`) y los alias
  `seal`/`echo` desenvueltos, de modo que `enchanting Metros` con
  `echo Metros = double` enhechice `double`.
- **Ámbitos aislados por función**: `with_fresh_locals` evita que una función
  emitida desde dentro de otra herede sus locales (causaba tipados erróneos y
  `x is not defined`). Afecta a `emit_function`, `emit_enchanting` y
  `emit_rune_method`.
- **Nuevo test diferencial `tests/e2e/js_std_parity.test.ts`**: 10 casos que
  comparan `stdout` byte a byte entre el binario C++ y `node` sobre la
  biblioteca estándar (texto, vector/array, map/set, optional, math/format,
  hash/encoding/char, json, integers, fs/os/time/path y assert).
- **Bugs reparados**: `rt.range` con extremos `BigInt`; `array<T, N>` no
  reconocido por `container_kind`; llamadas a parámetros de tipo función;
  `os::arch` traducido a los nombres de `uname`; regexes del runtime que habían
  perdido sus barras invertidas al vivir en un template literal; y en el backend
  C++, `std/json` escapaba mal los bytes altos de UTF-8 (`\u0-3d`) porque `char`
  es con signo.
- **Paridad verificada**: `examples/01`…`16` idénticos byte a byte con
  `--target js` (`tests/e2e/js_parity.test.ts`, 22 casos).

## Backend JavaScript: enchanting, contenedores y operadores (P3 de `plan_codegen_js.md`)

- **Receptores de `enchanting`**: los métodos se emiten como funciones libres
  por realm (`export function string__trim(self)`) y se resuelven con la
  anotación del checker (`member_targets`), sin tocar `prototype` globales. Un
  receptor de tipo de valor (`string`, `int`, `double`…) que se muta se pasa
  como celda `rt.ref(() => x, (v) => { x = v; })`, de modo que `nombre.pop()`
  escribe de vuelta en la variable del llamante.
- **Métodos de rune**: PenguScript no tiene despacho virtual, igual que el
  backend C++. Los métodos se emiten como funciones libres
  `Animal__describir(self)` y la llamada se resuelve por el tipo estático, así
  que `ref<Animal>` ve `Animal.describir` y `Perro` ve el suyo; `class` se
  queda solo con constructor, `_clone()` y `_destroy()`.
- **Operadores de usuario**: `operator +`/`[]`/`<=>`/`+=`… se emiten como
  `<Tipo>__op_<nombre>` (`Punto__op_add`) y los operadores libres como
  `op_mul`, con conversión a `rt.Ordering` para `<=>` y derivación de `<`,
  `<=`, `>`, `>=`. Una asignación compuesta cuyo operador muta el receptor se
  emite como sentencia, no como asignación.
- **Contenedores**: `vector`/`array`/`deque`/`list` → `Array`, `set` → `Set`,
  `map` → `Map`, con la tabla de métodos de §4.6 (`push`, `pop`, `first`,
  `last`, `contains`, `insert_at`, `remove_at`, `sum`, `product`, `get`,
  `get_or`, `size`, `keys`, `values`, `insert`, `remove`, `to_vector`…) y la
  semántica de `get` como `T?` (`null` si la clave o el índice no existen).
- **Cadenas**: intrínsecos `string::*_raw` sobre el runtime JS (`trim`,
  `to_upper`, `to_lower`, `split`, `find`, `replace_first`, `reverse`,
  `parse_int`, `parse_double`, `bytes`), con el centinela `npos` de C++
  (`#texto` cuando no se encuentra) para que la stdlib compile sin cambios.
- **`T::from` / `T::try_from`** se resuelven como conversión numérica explícita
  (`Number`/`BigInt`, normalización de 32 bits y `null` si `try_from` no puede
  representar el valor).
- **C++ (deuda reparada)**: `to_upper`/`to_lower` eran byte a byte y corrompían
  UTF-8 (`pingüinos` → `PINGüINOS`). Ahora `utf8_map` decodifica puntos de
  código (Latin-1 + Latin Extended-A) y los dos backends coinciden.
- **Tests**: `tests/e2e/js_parity.test.ts` pasa de 8 a 13 ejemplos (`09_stdlib`,
  `10_ownership`, `11_polimorfismo`, `12_colecciones`, `13_enchanting`) con
  comparación byte a byte contra el binario C++.

## Backend JavaScript: tipos y control como expresión (P2 de `plan_codegen_js.md`)

- **Runes**: un rune sin `enchanting`, `constructor`, `destructor` ni `heir` se
  emite como fábrica de objeto literal (`export function Punto(x, y) { return
  { x, y }; }`), serializable con `JSON.stringify` y copiable con `rt.clone`.
  Un rune con métodos, constructor, destructor o herencia se emite como
  `class` de ES2022: `extends` para `heir`, `super(...)` para `parent(...)`,
  `this` para `@`, `_clone()` para copias por valor y `_destroy()` cuando hay
  destructor. Un constructor sin cuerpo sigue asignando los campos homónimos a
  sus parámetros, como la lista de inicialización de C++.
- **Omens**: las unitarias y `flags` se emiten como objetos congelados de
  enteros (`Object.freeze({ Red: 0, Green: 1 })`, `1/2/4…` en `flags`) y las
  algebraicas como fábricas de variante (`Circle: (_0) => ({ tag: "Circle",
  _0 })`). `match` se traduce a comparaciones de `tag`/valor con
  `rt.panic("match sin variante")` como salida imposible y soporte de `guard`,
  `else` y patrones de tupla.
- **`seal` y `echo`** se borran en runtime; sus métodos se emiten como
  funciones libres con nombre derivado del tipo (`UserId__label(self)`).
- **Control como expresión**: `if` (ternario o IIFE), `switch` y `match` como
  valor, `do`, bucles con `break valor` (tipo `T?`), `else` de bucle (con flag
  `_cortado` y slot para el valor descartado), comprensiones de `vector`,
  `map` y `set` con cláusulas anidadas y filtros.
- **Semántica de valor**: `rt.clone` en asignaciones y argumentos cuyo tipo es
  un contenedor o un rune, con `Object.create` + copia de campos como último
  recurso y respeto de `_clone()`. Las cadenas de herencia también se copian.
- **Intrínsecos de matemáticas**: `math::*`, `float::*` y `long_double::*`
  mapean a `Math.*` y a un puñado de funciones de `pengu_rt.mjs` (`round` con
  signo, `nearbyint` al par, `exp2`, `fmod`, `remainder`, `fdim`, `fma`,
  `copysign`, `signbit`, `is_infinite`, `clamp`, `gcd`, `lcm`, `infinite`,
  `nan`).
- **Bugs reparados por el camino**: un `break` con valor daba `E0809` (ahora
  asigna el slot del bucle); un `parent(...)` dentro del constructor se emitía
  después de las asignaciones de campo (en JS tiene que ser `super(...)`
  antes); el constructor no aplicaba la asignación implícita campo←parámetro
  de C++ (`nombre` quedaba `undefined` en los herederos).
- **Tests**: `tests/e2e/js_parity.test.ts` cubre ya `03_control`, `05_runes`,
  `06_omens` y `07_seal`, más dos casos fuente (runes objeto/clase/herencia y
  comprensiones/`break` con valor/`else` de bucle). Los ocho primeros
  ejemplos imprimen byte a byte lo mismo que el backend C++20.
- **Nota de secuencia**: `12_colecciones` pasa a P3 porque sus métodos
  (`vector.sort`, `string.trim`, `set.union`, `int.abs`…) son `enchanting`
  sobre incorporados y necesitan el mecanismo de receptores de P3.

## Backend JavaScript: emisión ESM (P1 de `plan_codegen_js.md`)

- **`pengu build --target js` emite código de verdad**: un archivo `.mjs` por
  `realm` más `pengu_rt.mjs` (runtime) e `index.mjs` (lanzador) en
  `.pengu-cache/js-<hash>/` o en el directorio de `--out`. `pengu run --target
  js` lo ejecuta con `bun` o `node`.
- **Emisión perezosa por alcanzabilidad**: como JavaScript no tiene enlazador,
  solo se emite lo que el programa usa. Se arranca en `main` y cada referencia
  (función o constante del mismo realm, `realm::simbolo`, import selectivo)
  emite el símbolo en su archivo si aún no existe. Así `01_hello` no arrastra
  todo `std/string`.
- **Un módulo ESM por realm, con su API exportada**: cada archivo exporta sus
  funciones y constantes (`export function`, `export const`), de modo que
  cualquier otro realm puede importarlas con `import { x } from "./realm.mjs"`.
- **Módulos nuevos**: `codegen/js_module.ts` (programa, archivos, cabeceras de
  `import`, lanzador), `js_decl.ts` (funciones y constantes), `js_stmt.ts`
  (asignaciones y sentencias), `js_expr.ts` (expresiones, control como
  expresión, `capture_lines`), `js_expr_call.ts` (llamadas, argumentos,
  variádicos), `builtins_emit_js.ts` (intrínsecos `realm::nombre` → `rt.*`) y
  `runtime_source_js.ts` (`pengu_rt.mjs`). `js_context.ts` gana `units`,
  `emitted`, `started`, `current_unit`, `resolve_realm`, `cross_reference` y
  símbolos por archivo con alias.
- **Semántica numérica**: literales `int64_t`/`uint64_t` como `BigInt` (`123n`)
  y conversiones explícitas con `BigInt()`/`Number()`; división entera con
  `Math.trunc`; normalización `|0`/`>>>0` por ancho; comparaciones estrictas
  (`===`) salvo que haya `BigInt`; formato de dobles idéntico a
  `std::ostringstream` (`%g`, 6 dígitos significativos) en `rt.fmt_float`.
- **Expresiones y control**: `if` como ternario o IIFE según las ramas; `for`,
  `while`, `repeat` y `switch` como sentencias; `break`/`continue`/`return`
  dentro de bucles; interpolación `#{...}` como plantilla con `rt.show` (los
  `string` se insertan sin comillas); parámetros con valor por defecto,
  variádicos y lambdas.
- **Runtime JS mínimo** (`pengu_rt.mjs`): `fmt_float`, `show`, `box`,
  `Ordering`, `range`, `len`, `vec_at`, `map_at`, `pop_back_checked`,
  `contains`, `panic`, `assert_that`/`assert_fail`, `or_panic`, `set_args`,
  `write_values`/`eprint_values`/`format_values` y `flush`/`is_terminal`.
- **Bugs reparados por el camino**: las constantes de un realm se emitían con
  la indentación del punto de llamada (ahora se capturan a cero); los tipos se
  consultaban en el mapa de la unidad de entrada en vez de la unidad que se
  emitía (`doble` devolvía `0`); una función emitida desde dentro de otra se
  intercalaba en su cuerpo (`SyntaxError: Unexpected token 'export'`); los
  parámetros variádicos no entraban en el ámbito; `rt` se usaba sin `import`
  dentro de `capture_lines`; un `main` sin tipo de retorno recibía un `return
  null` sintético. Además, `EPIPE` al canalizar la salida ya no imprime un
  volcado de pila.
- **Tests nuevos**: `tests/e2e/js_parity.test.ts` compila el mismo programa con
  los dos backends y compara la salida byte a byte (`01_hello`,
  `02_variables`, `04_functions`, `08_modules` y un caso de enteros, división y
  formato de dobles); `tests/cli/js_target.test.ts` reescrito para P1 (módulos
  generados, `--out`, reutilización, diagnóstico compartido).

## Backend JavaScript: andamiaje (P0 de `plan_codegen_js.md`)

- **`--target <cpp|js>`** en `build`, `run` y `check` (por defecto `cpp`, así
  que nada cambia para quien no lo pase). Un backend desconocido se rechaza con
  `backend desconocido «wasm»; los disponibles son cpp y js`.
- **Backend JS seleccionable pero aún sin emisión**: `compile_js_file` analiza
  el programa con el mismo frontend y checker que C++ (mismos diagnósticos) y,
  si está limpio, responde con `E0807` explicando que falta la emisión y cómo
  seguir con `--target cpp`. `pengu run --target js` usa `js_runner.ts`
  (`bun` o, si no está, `node`).
- **Módulos nuevos**: `driver/target.ts` (selección de backend),
  `driver/compile_js.ts` (esqueleto del driver JS), `driver/js_runner.ts`,
  `codegen/js_types.ts` (tabla de tipos `PenguType`→JS, `needs_clone`,
  `--int64`), `codegen/js_names.ts` (identificadores, alias, nombres de archivo
  y literales) y `codegen/js_context.ts` (contexto de emisión por realm con
  archivos, imports, ámbitos y nombres temporales).
- **Nuevos diagnósticos**: `E0516 await_outside_async`, `E0517
  async_not_allowed`, `E0606 borrow_across_await`, `E0804
  async_unsupported_target`, `E0806 target_invalid`, `E0807
  js_target_unsupported`, `E0808 js_intrinsic_missing` y `E0809
  js_emit_failed`, documentados en `docs/errors.md`.
- **`ProgramUnit.external`**: el análisis ahora entrega a los backends los
  `ExternalImports` que ya usaba el checker (`modules`/`selective`/`enchants`),
  necesario para resolver métodos de `enchanting` importados.
- **Bugs reparados por el camino**: `-o <ruta>` guardaba `true` en `out` (el
  valor se perdía y el binario no se copiaba de la caché); `--release` y
  `--emit-cpp` estaban documentados en `help` pero no implementados;
  `CompileOptions.keep_cpp` era código muerto.
- **Tests nuevos**: `tests/codegen/js_types.test.ts`, `js_names.test.ts`,
  `tests/driver/target.test.ts`, `tests/cli/args.test.ts`,
  `tests/cli/js_target.test.ts` y `tests/cli/build_out.test.ts` (este último
  compila de verdad y ejecuta el binario para cubrir la regresión de `-o`).
- Verificado: `bun test` **547 pass / 0 fail** (1586 expect, 85 archivos);
  `bunx tsc --noEmit` limpio; `pengu fmt --check` «89 archivo(s) ya
  formateados»; y a mano `build --release --emit-cpp`, `build -o`, `run
  --target js`, `size --target js` y `check --target js`.

## Bindings C: documentación y cierre (F7 de `plan_bindings.md`)

- **`docs/ffi.md` nuevo**: referencia completa de los enlaces con C —qué es un
  `.d.pengu`, tabla keyword → uso → C++ generado, reglas de ABI (runes, arrays,
  uniones `meld`, enums, bitfields, callbacks y agregados anónimos), punteros y
  buffers con `std/ffi`, variádicas, flujo de `pengu bindgen` con raylib y
  raygui, y catálogo de diagnósticos E0301/E0712–E0715.
- **`docs/cheatsheet.md`**: la sección de C pasa a «Interoperabilidad con C»,
  con el flujo de `bindgen` (generar, importar, `--check`) y la referencia a
  `docs/ffi.md`.
- **`README.md`**: enlaces documentados, `bindings/` en la estructura del
  repositorio y `docs/ffi.md` en la lista de documentación.
- **`--check` anota la plataforma**: el archivo generado lleva
  `-- Plataforma: linux x64 (LP64)` y `bindgen --check` avisa cuando el
  archivo se generó en otra plataforma (D7).
- Verificado: `bun test` **497 pass / 0 fail / 1392 expect / 79 archivos**
  (516 s); `bunx tsc --noEmit` limpio; `pengu fmt --check` «89 archivo(s) ya
  formateados»; `embed_std --check` y `gen_stdlib_docs --check` al día;
  `bindings/raylib` y `bindings/raygui` regenerados y al día.

## Bindings C: validación raylib y raygui (F6 de `plan_bindings.md`)

- **Enlaces comprometidos**: `bindings/raylib/raylib.d.pengu` (619 funciones,
  40 constantes) y `bindings/raygui/raygui.d.pengu` (61 funciones `Gui*`, 6
  constantes) viven en el repositorio y se regeneran con `pengu bindgen`.
- **`pengu bindgen --check`**: regenera en memoria y falla si el archivo no
  existe o está desactualizado; no escribe nada.
- **`--base cabecera.h`**: reutiliza otra cabecera al generar. Sus tipos se
  cualifican con `--base-realm` (`raylib::Rectangle`) y el archivo generado
  hace `invoke "<--base-module>"`; así `raygui.d.pengu` no duplica los tipos
  ni las constantes de raylib y ambos módulos se pueden importar juntos.
- **`link "biblioteca"` en el archivo generado** cuando se pasa `--link`, de
  modo que `pengu run` enlaza sin banderas extra.
- **Ejemplos**: `17_raylib` (ventana, `Fade`, `DrawText`, `DrawCircle`) y
  `18_raygui` (botones y etiquetas con raygui) usan los enlaces; necesitan
  sesión gráfica, así que la suite solo comprueba que compilan y enlazan.
- Regresiones: `tests/bindgen/abi.test.ts` (unión con `void*`, bitfields y
  arrays: `sizeof`/`alignof`/`offsetof` contra C++ y cruce por valor),
  `tests/bindgen/committed.test.ts` (`--check` al día y desactualizado),
  `tests/bindgen/raylib_e2e.test.ts` (enlaces comprometidos con `Fade`,
  `CheckCollisionPointRec` y `GetRandomValue`) y
  `tests/bindgen/native_examples.test.ts`.

## Bindings C: buffers y `std/ffi` (F5 de `plan_bindings.md`)

- **`std/ffi.pengu` nuevo**: rune `CString { datos: vector<char> }` (cadena
  terminada en NUL) con `mut ptr` (`raw<char>`), `text`, `len`, `capacity`,
  `is_empty`, `mut clear`, `mut set` y `to_string`; libres `cstring(texto,
  capacidad = 0)` para crear el buffer, y `read(ptr)` / `write(ptr, texto)`
  para punteros sueltos. Los accesos por puntero van dentro de `unsafe`.
- **`char*` escribible → `raw<char>`** en bindgen (`const char*` sigue siendo
  `string`): las funciones que escriben en un buffer, como `TextCopy` de
  raylib o las de raygui, se pueden llamar con `buffer.ptr()`.
- **Runtime**: `cstring_ptr`, `cstring_text`, `cstring_read`,
  `cstring_write` y `cstring_from_text`, con `#include <cstring>`.
- Regresiones: `tests/bindgen/buffers.test.ts` (fixture C que rellena y copia
  en `char*`, ABI real; y `TextCopy` de raylib escribiendo en un `CString`) y
  `tests/std/ffi.test.ts` (crear, leer, escribir y limpiar).

## Bindings C: constantes y macros (F4 de `plan_bindings.md`)

- **`pengu bindgen` traduce también las macros constantes**. Lee
  `clang -E -dM` y clasifica las macros de objeto: enteros (`int` o
  `int64_t` según el rango y el signo), decimales (`double`, incluidos
  `PI`, `DEG2RAD` y `RAD2DEG` mediante un evaluador decimal que resuelve
  referencias a otras macros), texto, caracteres, inicializadores compuestos
  como `CLITERAL(Color){200, 200, 200, 255}` (se emiten como `const Color`) y
  alias de variantes de un `omen` (`MOUSE_LEFT_BUTTON = 0`).
- **Se omiten con motivo**: macros de función, macros del compilador o de la
  plataforma (`_*`, `PLATFORM_*`, `__*`), nombres que son keyword de
  PenguScript, nombres ya emitidos por un `omen` y expresiones que no son
  constantes. El informe de `pengu bindgen` cuenta funciones y constantes.
- **Resultado medido**: `raylib.h` → 619 funciones y 40 constantes (26
  colores, versión mayor/menor/parche, `PI`, `DEG2RAD`, `RAD2DEG` y seis alias
  de enums); `raygui.h` → 680 funciones y 46 constantes. Los dos `.d.pengu`
  generados pasan `pengu check`.
- Regresiones: `tests/bindgen/macros.test.ts` cubre las seis clases de macro
  (entero, negativo, grande, decimal, expresión decimal, texto, carácter,
  color y alias de enum) contra un fixture C real y contra `raylib.h`.

## Bindings C: bindgen de tipos (F3 de `plan_bindings.md`)

- **La cabecera completa**, no solo las funciones: `pengu bindgen` emite
  `omen` para los enums (valores explícitos e implícitos; los anónimos
  heredan el nombre de su `typedef`), `rune` para los structs, `meld` para las
  uniones, `bits N campo: Tipo` para los bitfields, `echo` para los typedefs y
  `opaque` para los records incompletos.
- **Orden topológico** (`src/bindgen/records.ts`): un record se emite después
  de los tipos que usa su cuerpo; los ciclos por valor se detectan y se
  omiten con motivo. Los campos resuelven alias al tipo final y un record con
  un campo no traducible se omite entero para no romper el layout.
- **Resolución de tipos** (`src/bindgen/native_types.ts`): `array<T, N>` para
  arrays, `raw<T>` para punteros, `string` para `char*` y `raw<void>` para
  callbacks y punteros desconocidos. Los typedefs de función se reportan como
  callbacks y sus parámetros en las funciones cruzan como `raw<void>`.
- **Enums de C como enteros**: un valor `omen` unitario encaja donde se espera
  un entero (como en C) y el codegen inserta `static_cast<T>` en los
  argumentos de `extern`, lo que hace usable `SetConfigFlags(unsigned int)`.
- **`meld` y `std::hash`**: las uniones se hashean por bytes (no hay miembro
  activo conocido), requisito para meter un record con unión en un `map`.
- **Layout verificado**: las 35 records de `raylib.h` coinciden con C en
  tamaño, alineación y los 202 desplazamientos comprobados (0 discrepancias);
  `raylib.d.pengu` genera 619 funciones y solo reporta los 6 typedefs de
  callback. Conexión y llamadas reales (`Fade`, `CheckCollisionRecs`) probadas
  contra raylib 6.2.
- Regresiones: `tests/bindgen/types.test.ts` (ABI con struct anidado, unión,
  enum con saltos, alias, arrays y bitfields; `pengu size` = C) y
  `tests/bindgen/raylib_layout.test.ts` (9 tipos reales con tamaño,
  alineación y offsets iguales a C).

## Bindings C: lenguaje `.d.pengu` v2 (F2 de `plan_bindings.md`)

- **Seis construcciones nuevas** para escribir cabeceras C sin trucos:
  `link "m"` (biblioteca que el módulo necesita, transitiva y normalizada a
  `-lm`), `define NOMBRE = valor` (`inline constexpr`), `opaque Nombre`
  (`struct Nombre;`, solo usable detrás de `raw<T>`/`ref<T>`),
  `callback Nombre = (params) -> ret` (`using Nombre = R (*)(params);`),
  `meld Nombre` (unión C) y `bits N campo: Tipo` dentro de un `rune`
  (bitfield C++).
- **`meld`**: se crea vacío (`Bits()`) y se escribe el campo activo; leer un
  campo exige `unsafe` (E0714). Solo admite tipos triviales (E0713), sin
  valores por defecto ni `bits`. El constructor de cero argumentos es
  exclusivo de las uniones.
- **`bits`**: exige un tipo entero y `1 <= ancho <= bits del tipo` (E0712);
  el sondeo de `pengu size` emite `BITS` en vez de `offsetof` (que no compila
  sobre bitfields) y `--fields` muestra `bits N`. El LSP muestra el ancho en
  el hover.
- **Checker**: `reject_opaque_by_value` (E0715) en campos, parámetros,
  retornos, constantes, locales, callbacks y `extern`; `define` debe ser
  evaluable en compilación; los argumentos de `extern`/`declare` ya marcan
  `variadic` cuando la firma lo pide.
- **Driver**: las bibliotecas de `link` de todos los módulos se suman a las
  de la línea de órdenes antes de compilar y entran en la clave de caché.
- Regresiones: `tests/bindgen/meld.test.ts` (ABI con una unión C y E0714),
  `tests/bindgen/bits.test.ts` (ABI con bitfields, E0712 y `pengu size`),
  `tests/bindgen/decls.test.ts` (opacos, callbacks, `define` y `link "m"`).
- Documentado en `docs/cheatsheet.md` («Declaring C types and libraries», con
  la tabla keyword → uso → C++ generado) y `docs/errors.md` (E0712–E0715).

## Bindings C: coerción de literales (F1 de `plan_bindings.md`)

- Un literal cuyo valor cabe en el destino ya no exige `::from`:
  `Color(255, 0, 0, 255)` con campos `uint8_t`, `Fade(color, 0.5)` con un
  parámetro `float` y `SetWindowState(FLAG)` con `const FLAG: int = 0x40`
  pasan a un parámetro `uint32_t`. Vale para literales enteros, decimales y
  constantes evaluables.
- Se rechazan los valores que no caben (`Color(256, …)`, `-1` a unsigned) y
  las variables siguen necesitando la conversión explícita.
- El checker gana `src/semantic/literal_fit.ts` (`integer_value_of`,
  `literal_fits_type`), usado por argumentos (funciones, métodos y
  constructores de runes) y por las inicializaciones tipadas.
- Regresiones: `tests/checker/literals.test.ts` (9 casos) y
  `tests/bindgen/raylib_literals.test.ts` contra la raylib instalada
  (`Color`, `Fade`, `GetRandomValue`); el fixture de F0 ya no usa `::from`.
- Documentado en `docs/cheatsheet.md` («Literals take the expected type»).

## Bindings C: cimientos del FFI (F0 de `plan_bindings.md`)

- **Un `extern "C"` que devuelve `string` ya compila.** El prototipo se emite
  como `const char*` y la conversión ocurre en el punto de llamada
  (`::pengu::from_c_string`, que convierte un puntero nulo en cadena vacía);
  desaparece la sobrecarga `inline` que era ilegal en C++ por diferir solo en
  el tipo de retorno (G1).
- Los argumentos `string` de una función nativa cruzan como `const char*` con
  `::pengu::c_str`, también en las variádicas (G1).
- **`--link raylib` enlaza de verdad**: un nombre suelto se normaliza a
  `-lraylib` en el driver, las rutas (`libfoo.a`, `/ruta/foo.o`) se respetan y
  `--link -lm` ya no se traga la bandera (G8).
- **bindgen** sufija con `_` los parámetros que son palabras reservadas de
  PenguScript (`SetWindowState(flags)` → `flags_: uint32_t`) y mapea los
  enteros de C a tipos de ancho fijo LP64 (`unsigned int` → `uint32_t`,
  `long` → `int64_t`, `unsigned long long` → `uint64_t`) para que no aparezcan
  tipos de dos palabras en las firmas (G2, G4 parcial).
- Si el nombre de una función C es palabra reservada, bindgen la omite con el
  motivo en el reporte: renombrarla rompería el símbolo del enlazador.
- `pengu bindgen -I <dir>` ahora pasa de verdad los directorios de includes a
  clang (antes se anunciaba en la ayuda y se ignoraban), y `pengu help` de
  `build`/`run`/`bindgen` documenta `--link`.
- Nuevas regresiones: `tests/bindgen/extern_string.test.ts`,
  `tests/bindgen/native_types.test.ts` (struct por valor, enum y `uint64_t`
  contra C real) y `tests/cli/link.test.ts`.
- Verificación: `bun test` **462 pruebas en 65 archivos**; `tsc --noEmit`
  limpio; `pengu fmt --check` sin cambios.

### Verificación final del LSP (F6 de `plan_lsp_errores.md`)

- Binario y `.vsix` reinstalados. La sonda JSON-RPC sobre los archivos del
  informe (y sobre el resto de `std/` y `examples/`) da **0 diagnósticos**
  tanto ejecutada desde el repositorio (usa el `std/` del proyecto) como desde
  un directorio sin proyecto (usa la std empotrada).
- `pengu doctor` en el repositorio confirma que la huella del proyecto y la del
  binario coinciden; en un proyecto con un `std/` distinto avisa con la orden
  de reinstalar.
- `bun test`: **456 pruebas en 62 archivos**; `tsc --noEmit` limpio;
  `pengu fmt --check` sin cambios; `embed_std.ts --check` y
  `gen_stdlib_docs.ts --check` al día.
- README: receta de diagnóstico para «el LSP marca lo que el CLI no ve».

### Higiene de diagnósticos y guía de desajustes (F5 de `plan_lsp_errores.md`)

- Retirados `E0002 manifest_missing` y `E0003 manifest_invalid`: el manifiesto
  es opcional y ningún camino del compilador los emitía, así que solo
  confundían al leer el catálogo.
- `docs/errors.md`: nueva sección «Cuando el LSP marca errores que el CLI no
  ve», con el orden de comprobación (stdlib distinta → `pengu doctor`, raíz
  distinta → `pengu.toml`, binario viejo, buffer sin guardar).
- `editors/vscode/README.md`: el mismo diagnóstico desde el editor, con la
  orden de reinstalar y recargar la ventana.

### LSP: raíz del workspace (F4 de `plan_lsp_errores.md`)

- El servidor de lenguaje usa `rootUri` (o `workspaceFolders`) como raíz del
  proyecto: las importaciones absolutas se resuelven contra el workspace y no
  contra el directorio del archivo abierto. Sin raíz explícita se mantiene el
  comportamiento anterior (deducirla del archivo).
- Si el `std/` del proyecto no coincide con el del compilador, el servidor
  envía un único `window/showMessage` con las dos huellas y la orden para
  reinstalar, en vez de publicar diagnósticos que solo existen por ese
  desajuste.
- Nuevo `src/lsp/workspace.ts`; `AnalyzeOptions.root`, `LoadOptions.root`,
  `ProjectOptions.root` y `ProjectState.root`. Regresiones en
  `tests/lsp/root.test.ts` y `docs/lsp.md` actualizado.

### Identidad del compilador (F3 de `plan_lsp_errores.md`)

- `src/project/std_bundle.ts` (generado) exporta `STD_FINGERPRINT` y
  `STD_FILE_COUNT`: sha256 sobre rutas y contenido de `std/`, estable entre el
  script de empaquetado y el binario. `scripts/embed_std.ts --check` falla si
  la std cambió sin regenerar el paquete.
- `pengu doctor` deja de responder lo mismo para cualquier binario: muestra la
  huella de la std empotrada, la raíz del proyecto y si su `std/` coincide
  (con el aviso de reinstalar cuando no). `--json` está implementado de
  verdad, con la misma información en forma de datos.
- Nuevo `src/cli/doctor_command.ts`; regresiones en `tests/cli/doctor.test.ts`.

### Proyecto real en el repositorio (F2 de `plan_lsp_errores.md`)

- **`pengu.toml` en la raíz** (nuevo): el repositorio es un proyecto, así que
  su `std/` es la biblioteca que usan el compilador y el LSP, en lugar de la
  copia empotrada en el binario instalado. Sin él, la raíz era el directorio
  del archivo abierto y `invoke "std/char"` caía en la std del binario (vieja),
  que es lo que producía los errores fantasma del LSP.
- `docs/cheatsheet.md` y `README.md`: la raíz del proyecto es el directorio con
  `pengu.toml` (opcional para archivos sueltos), orden de resolución
  `foo.pengu` → `foo.d.pengu` → `foo/index.pengu`, y el `std/` del proyecto
  gana al empotrado.
- Regresiones en `tests/project/root.test.ts`, incluida una que exige que el
  repositorio conserve su manifiesto.
- Binario y `.vsix` reconstruidos e instalados: la sonda LSP sobre los cuatro
  archivos del informe pasa de 28 diagnósticos a 0.

### LSP: importaciones `std/` inexistentes (F1 de `plan_lsp_errores.md`)

- Una importación `std/…` que no resuelve ya no se ignora en silencio: se
  reporta `E0301 no se encuentra el módulo` con las rutas buscadas, igual que
  cualquier otro módulo. Antes el grafo se saltaba el módulo y el usuario solo
  veía errores de miembros («el tipo «char» no tiene el miembro «is_space»»),
  que apuntaban al sitio equivocado.
- Regresiones nuevas en `tests/project/imports.test.ts`.

### Biblioteca estándar: F9 (documentación)

- **`scripts/gen_stdlib_docs.ts`** (nuevo): genera `docs/stdlib_api.md` desde el
  parser real — runes con campos y constructor, enchantings con firmas,
  funciones con valores por defecto, omens con variantes e intrínsecos. El
  modo `--check` falla si el documento no está al día y la suite lo comprueba
  (`tests/std/docs.test.ts`).
- **`README.md`**: sección «Recetas» con tres programas completos (física,
  CLI con flags y JSON, tiro parabólico) verificados con `pengu run`.
- **`docs/stdlib.md`**: enlace a la referencia generada y módulos previstos
  ajustados a 0.2.0.
- `version` sigue en `0.1.0`: la 0.1.0 se publica cuando termine la fase F9
  (documentación, extensión y `.vsix`).

#### Corregido en F9

- **`!` de prefijo** negaba mal: el parser solo reconocía `not valor`, así que
  `if !opciones.is_ok()` producía `E0403 «__error__»` y rompía el bloque
  siguiente. Ahora `!` en posición de prefijo es negación booleana (el `!` de
  sufijo sigue siendo el desarrollo del opcional). Pruebas en
  `tests/checker/checker.test.ts`.
- **`docs/cheatsheet.md`** citaba `std/fmt`, que no existe: ahora dice
  `std/format`.

### Biblioteca estándar: F8 (avanzados)

- **`std/file.pengu`** (nuevo): rune `File` sobre un manejador nativo con
  `open`, `create`, `append`, `read_line`, `read_all`, `write`, `write_line`,
  `flush`, `is_eof`, `close`, `path` y `mode`; libres `read_text`,
  `write_text` y `append_text`. Los errores se devuelven como `T?`/`bool`.
- **`std/process.pengu`** (nuevo): `run` (código de salida), `status`,
  `output` (captura la salida estándar) y `exit`.
- **`std/crypto.pengu`** (nuevo): `sha256` y `sha256_hex` con una
  implementación propia en el runtime (vectores conocidos verificados).
- Estudio de los módulos restantes en la bitácora del plan: `std/thread`,
  `std/channel`, `std/net` y `std/regex` se aplazan a 0.2.0 porque necesitan
  garantías de concurrencia, red o un motor de expresiones que 0.1.0 no debe
  prometer; `std/debug` se reduce a lo que ya cubre `std/assert`.
- `tests/std/advanced.test.ts` (nuevo): archivos con manejador, procesos,
  SHA-256 y una herramienta de huellas que lee un archivo y lo verifica.

#### Corregido en F8

- **Importaciones selectivas con alias**: `invoke {sqrt as raiz} from "std/math"`
  ahora emite la llamada al símbolo real (`std::sqrt`), no `math::raiz`; dos
  `invoke {…} from "mismo/módulo"` se acumulan en lugar de perder el segundo.
  Las tablas de intrínsecos viven en `src/codegen/builtins_emit.ts` para que el
  emisor de valores y el de llamadas las consulten sin ciclos de imports.
- `process::run` devuelve el código de salida del programa (antes el estado
  en bruto de `std::system`).
- El helper de lectura por líneas escapa correctamente `\n` y `\r` en el
  runtime embebido.

### Biblioteca estándar: F7 (datos y CLI)

- **`std/encoding.pengu`** (nuevo): `base64`, `base64_decode`, `base64_bytes`,
  `base64_to_bytes`, `hex`, `hex_decode`, `hex_bytes`, `hex_to_bytes`,
  `url_encode`, `url_decode`, `bytes`, `from_bytes` e `is_utf8`, con soporte
  UTF-8 real (no solo ASCII).
- **`std/hash.pengu`** (nuevo): `fnv1a32`, `fnv1a64`, `djb2`, `crc32`,
  `adler32`, `hex32`, `hex64` y las variantes `*_hex`; los valores coinciden con
  las referencias públicas (FNV, CRC-32, Adler-32).
- **`std/cli.pengu`** (nuevo): runes `Flag` y `Parsed`, constructores `flag`,
  `option`, `short_flag`, `short_option`, `parse` y `usage`. Acepta
  `--nombre=valor`, `--nombre valor`, `-n valor`, `-n=valor`, `--`, posicionales
  y falla con mensajes claros en opciones desconocidas o sin valor.
- **`std/console.pengu`** (nuevo): estilos ANSI, colores de 4, 8 y 24 bits,
  `paint*`, `strip`, limpieza de pantalla y control del cursor.
- **`std/json.pengu`** (nuevo): `Value` recursivo (`Null`, `Bool`, `Number`,
  `Text`, `Array`, `Object`), constructores, accesos, `stringify`, `pretty` y un
  analizador completo con escapes y pares sustitutos `\uXXXX`; `parse` y
  `error` informan del motivo y la posición.
- `tests/std/data.test.ts` (nuevo): codificación, huellas de referencia, CLI,
  consola, JSON de ida y vuelta y una herramienta de aceptación que combina
  banderas, archivo y JSON.
- Nuevo ejemplo `examples/16_herramienta`: una herramienta de línea de comandos
  que lee banderas con `std/cli`, calcula una huella con `std/hash` y escribe un
  documento JSON con `std/json`.

#### Corregido en F7

- El `else` de un `match` usado como sentencia se ejecutaba siempre: ahora se
  emite solo si ninguna variante coincidió (afectaba a `get`/`pretty` de JSON).
- Las variantes nulas de un `omen` algebraico se emiten como valor
  (`Value::Null()`); antes se emitía el nombre de la función estática.
- Los `omen` recursivos se declaran antes de sus variantes, así que
  `Array(vector<Value>)` compila.
- `to_string` del runtime distingue `int8_t`/`uint8_t` de `char` y el formato
  de números usa `format::fixed`.

### Biblioteca estándar: F6 (juegos)

- **`std/geometry.pengu`** (nuevo): runes `Vec2`, `Vec3`, `Rect` y
  `Transform2D` con operadores (`+`, `-`, `*`, `/`, `==`, `<=>`), productos
  escalar y vectorial, normalización, rotación, distancias, intersecciones y
  transformaciones afines 2D.
- **`std/easing.pengu`** (nuevo): curvas `linear`, `smoothstep`, `smootherstep`,
  `ping_pong`, `steps` y las familias `quadratic`, `cubic`, `quartic`,
  `quintic`, `sine`, `exponential`, `circular`, `back`, `bounce` y `elastic`
  con variantes `in`, `out` e `in_out`.
- **`std/noise.pengu`** (nuevo): `value_1d`, `value_2d`, `signed_2d`,
  `fractal_2d`, `turbulence_2d` y `ridged_2d`, deterministas por semilla.
- **`std/color.pengu`** (nuevo): rune `Color` con conversiones a `#RRGGBB`/
  `#RRGGBBAA`, `lerp`, `luminance`, `inverted`, `to_hsv` y constructores
  `rgb`, `rgba`, `from_rgb8`, `from_hex` y `from_hsv`.
- **`std/physics.pengu`** (nuevo): rune `Body` con gravedad, impulsos,
  amortiguación, integración y rebotes en suelo y paredes; `step` es funcional
  (`cuerpo = physics::step(cuerpo, gravedad, 0.0, 0.016)`).
- Nuevos ejemplos `examples/14_geometria` (rectángulos, intersecciones y
  transformaciones) y `examples/15_juego` (bucle con gravedad, rebote, easing
  y color).

#### Corregido en F6

- Los métodos de un rune importado se emiten como miembros (`Rect.contains`,
  `Color.to_hex`) en vez de caer en el miembro incorporado del mismo nombre.
- `pengu size` mide también las constantes: el sondeo de tamaños emite solo las
  constantes (sin cuerpos de funciones), así que las cachés siguen siendo
  estables y `sizeof` de cada valor existe.

### Biblioteca estándar: F5 (algoritmos)

- **`std/iter.pengu`** (nuevo): `map`, `filter`, `fold`, `count_if`, `any`,
  `all`, `none_of`, `find`, `position`, `zip`, `enumerate`, `take`, `skip`,
  `chain` y `flatten`, genéricos y con los sigilos explícitos.
- **`std/sort.pengu`** (nuevo): `insertion_sort`, `is_sorted`,
  `binary_search_sorted` y `sorted_copy`; funcionan con `vector<T>` y con
  runes que declaren `operator <=>`.
- **`std/result.pengu`** (nuevo): rune `Result<T, E>` con `is_ok`, `is_err`,
  `value`, `value_or`, `error`, `error_or`, `expect` y `to_string`; libres
  `ok`, `err`, `map`, `map_err`, `and_then` y `from_optional`.
- **`std/test.pengu`** (nuevo): `is_true`, `is_false`, `equal`, `not_equal`,
  `is_some` e `is_none`.
- Los tipos de módulos importados se pueden nombrar cualificados
  (`result::Result<int, string>`, `time::Duration`) y el checker sugiere el
  nombre completo cuando falta el alias.

#### Corregido en F5

- Los constructores de runes genéricos conservan sus argumentos de tipo
  (`Caja<int>(valor)`), y las llamadas a genéricos importados sustituyen sus
  sigilos (`iter::map<int, string>`).
- `mut items: ref<vector<T>>` se emite como `T&` (antes `const T&`), se puede
  indexar un `ref<secuencia>` y `f(mut ref(xs))` valida la variable prestada.
- Una función puede devolver un tipo cualificado con argumentos
  (`-> result::Result<int, string>`), que antes se confundía con una
  expresión.

### Biblioteca estándar: F4 (sistema)

- **`std/fs.pengu`**: `read_to_string`, `read_bytes`, `write_string`,
  `write_bytes`, `append_string`, `append_line`, `read_lines`, `write_lines`,
  `exists`, `is_file`, `is_dir`, `remove`, `remove_if_exists`, `create_dir`,
  `ensure_dir`, `list_dir`, `file_size`, `rename`, `copy`, `canonicalize`,
  `read_or` y `write_new`.
- **`std/path.pengu`** (nuevo): `separator`, `is_absolute`, `join`,
  `join_all`, `file_name`, `extension`, `stem`, `parent_dir`,
  `with_extension`, `normalize` y `components`.
- **`std/time.pengu`**: runes `Duration`, `Instant` y `DateTime` con
  aritmética, comparación, `Display` y conversiones; `duration_from_*`,
  `instant_now`, `datetime_now` y los intrínsecos de reloj.
- **`std/random.pengu`**: `seed`, `seed_from_time`, `float_range`, `chance`,
  `int_range` y los miembros `shuffle()`/`choose()` en secuencias.
- **`std/os.pengu`**: `args`, `get_env`, `set_env`, `env_or`, `has_env`,
  `pid`, `home_dir`, `temp_dir`, `current_dir`, `platform`, `arch` y
  `cpu_count`.
- **`std/io.pengu`**: `read_all`, `flush`, `is_terminal`, `read_char` y
  `read_line_trimmed`.

#### Corregido en F4

- Los runes declarados en un módulo importado ya resuelven campos, métodos,
  operadores, `<=>` y `Display` (nuevo `src/semantic/rune_lookup.ts`).
- El runtime imprime cualquier rune que declare `to_string` mediante una
  sobrecarga restringida de `::pengu::to_string`.
- Los milisegundos de `std/time` usan `int64_t`: `int` es de 32 bits en
  PenguScript y truncaba las fechas.
- `path::with_extension` conserva el directorio de la ruta original.

## [0.1.0] - 2026-11-20

Primera versión funcional del *toolchain* completo, escrita en TypeScript y
ejecutada con Bun. La versión del lenguaje que documenta `docs/cheatsheet.md`
es la 0.2.0; la del compilador y sus herramientas es la 0.1.0.

### Añadido

- **Compilador a C++20**: lexer con bloques por indentación, parser con AST
  inmutable, checker de tipos, resolución de módulos, análisis de posesión v1
  (`unique`/`shared`/`weak`, `ref`, `mut` y uso tras movimiento) y generación de
  C++20 por *realm* con runtime propio (`pengu_rt.hpp`).
- **CLI `pengu`** con los comandos `run`, `build`, `check`, `fmt`, `lsp`,
  `bindgen`, `init`, `clean` y `doctor`; caché de compilación por contenido y
  enlace de objetos nativos (`--link`).
- **Servidor LSP** por stdio sin dependencias: diagnósticos, *hover* con tipos
  inferidos, autocompletado, ir a la definición, símbolos de documento y
  formateo.
- **Formateador** idempotente: indentación de 2 espacios, espaciado de
  operadores, comentarios y líneas en blanco, genéricos y `operator`.
- **`pengu bindgen`**: lee el AST JSON de `clang++` y genera módulos
  `*.d.pengu` con `extern "C"`, incluidas conversiones `string` ↔ `const char*`.
- **Biblioteca estándar inicial** en `std/` con el nuevo bloque `declare`:
  `math`, `fs`, `time`, `random`, `os` y `assert`; `io`, `format` y `log` son
  intrínsecas hasta que el lenguaje soporte variádicas.
- **Soportes del lenguaje** incorporados en esta versión: `switch`/`match` con
  exhaustividad, `break` con valor, bucles con `else`, comprensiones de vector,
  mapa y conjunto, omens unitarios, flags y algebraicos, `echo`/`seal`,
  `enchanting` con operadores, cierres, genéricos con `needs` y módulos con
  `invoke` selectivo y alias.
- **Extensión de VS Code** en `editors/vscode`: gramática TextMate,
  configuración del lenguaje y cliente LSP.
- **Ejemplos** de `examples/01_hello` a `examples/12_colecciones`, todos
  compilables y ejecutables, más fixtures de bindgen nativo.
- **Scripts de instalación** en `scripts/`: `install.sh`/`install.ps1` compilan
  con Bun y dejan `pengu` en el PATH sin editar perfiles de shell;
  `vsix.sh`/`vsix.ps1` empaquetan e instalan la extensión.
- **Documentación**: `README.md` reescrito, `docs/stdlib.md` con el estado de la
  implementación y plan escalable en `scratch/plan_typescript.md`.

### Añadido en las fases G1–G6

- **`enchanting` sobre tipos incorporados**: un bloque `enchanting string`,
  `enchanting vector<T>`, `enchanting map<K, V>` o `enchanting tuple<A, B>`
  añade métodos a un tipo de la biblioteca sin tocar el compilador. Los
  métodos se registran por tipo base y aridad, admiten sobrecargas, respetan
  `mut` solo en tipos por referencia y se resuelven en este orden: propios,
  importados y, por último, la tabla nativa. Se añadieron los códigos E0707
  (firma duplicada), E0708 (ambigüedad entre módulos), E0709 (destino
  desconocido), E0710 (`mut` sobre un tipo por valor) y E0711 (aridad del
  patrón).
- **Biblioteca de colecciones en `std/`**: `std/string`, `std/vector`,
  `std/array`, `std/map`, `std/set`, `std/optional`, `std/pair`, `std/tuple`
  (pares y ternas), `std/int`, `std/double` y `std/ordering`. Cada módulo se
  importa explícitamente; sin el `invoke` los métodos no existen.
- **Codegen de métodos enhechizados**: funciones libres cualificadas por
  realm, `realm::metodo(receptor, ...)`, `std::get<N>` para tuplas y
  parámetros genéricos no deducidos con `std::type_identity_t` para permitir
  conversiones como `or_else(size_t?, 0)`.
- **LSP**: *hover* con la firma del método enhechizado y su realm,
  autocompletado de miembros tras `.` sobre receptores incorporados y
  `documentSymbol` para los bloques `enchanting`.
- **Documentación**: sección «Enchanting built-in types» en
  `docs/cheatsheet.md`, tabla de módulos enhechizados en `docs/stdlib.md` y
  `docs/errors.md` con E0707–E0711.
- **Pruebas**: `tests/regression/g2.test.ts` (resolución, sobrecargas, `mut`,
  ambigüedad), `tests/regression/g4.test.ts` (los once módulos de colecciones)
  y seis casos de conformidad nuevos (`g1_string` … `g6_ambiguedad`).

### Cambiado

- El proyecto pasa de la implementación anterior en Python a TypeScript + Bun,
  con estilo `snake_case`, sin clases y módulos pequeños.
- `docs/cheatsheet.md` actualizado a la versión 0.2.0 del lenguaje.

### Eliminado

- La implementación anterior en Python (`src/penguscript/`, `pyproject.toml`,
  `uv.lock` y sus pruebas).

Cobertura completa del lenguaje documentado en `docs/cheatsheet.md` (0.2.0):
las fases F1–F9 del plan `scratch/plan_compiler_completo.md`, sin deuda
técnica conocida en el compilador.

### Añadido en las fases F1–F9

- **Funciones variádicas** `(...xs: T)` con *spread* `f(...xs)`, tipo
  `function<(...T) -> R>` y `any` empaquetado en `::pengu::Value`; `stdio`,
  `format` y `log` pasan a escribirse en PenguScript sobre `declare`.
- **Tipos compuestos**: `array<T,N>`, literales con prefijo de tipo
  (`vector<int>[...]`, `set<T>{...}`, `map<K,V>{...}`), `pair`/`tuple`,
  `stack`, `queue`, `priority_queue`, `bitset`, `list`, `forward_list`,
  `multiset`, `unordered_*`, `span`, `variant`, `any`, `init_list`, `complex`,
  `atomic`, `mutex`, `shared_mutex`, `condition_variable` y `thread`.
- **Genéricos completos**: sigilos en funciones, runes, omens, `echo` y `seal`,
  instanciación explícita (`Caja<int>(7)`, `Resultado<int>::Ok(5)`) e
  inferencia, y restricciones `needs` comprobadas (E0513).
- **Runes**: herencia con `parent(...)`, `virtual` cuando hay herederos,
  *upcast* explícito `ref<Animal>(ref(d))`, operadores de usuario (`[]`, `+=`,
  unarios, `()`, `<=>`, libres por ADL) y `enchanting` sobre omens y sellos.
- **Memoria**: Ley de Exclusividad con préstamos por ámbito (E0602), contrato
  `mut` en la llamada (E0406), movimiento por campo e índice (E0601) y `unsafe`
  obligatorio para `raw`, `static mut`, `get_unchecked` y llamadas `unsafe`
  (E0603).
- **Módulos**: `const` evaluable en compilación (`constexpr`), `static mut` como
  variable de módulo (E0308 si no es evaluable), realms reabiertos con símbolos
  fusionados (E0304 al duplicar tipos) e importación por nombre de realm.
- **Diagnósticos**: conversiones numéricas portables y `T::try_from`/`T::from`,
  `Ordering` con `<=>`, mensajes con sugerencia de nombre y arreglo para la
  indentación, y `Display` obligatorio en interpolaciones y variádicas `any`.
- **CLI**: `pengu run`, `build` y `check` sin argumentos usan el `entry` del
  `pengu.toml` del proyecto; `check --json` escribe siempre en stdout y un
  archivo ausente aparece como E0005 en el propio JSON.
- **Herramientas**: `pengu check --json`, `docs/errors.md` con el catálogo de
  códigos y banco de conformidad en `tests/conformance/`.

### Cambiado en las fases F1–F9

- `checker_expr.ts` y `cpp_expr.ts` se dividieron en módulos por
  responsabilidad (llamadas, control y operadores) para mantener los archivos
  legibles.
- El nombre con que se importa un módulo es el de su **realm** salvo que se
  escriba `as`.

### Corregido en las fases F1–F9

- BOM UTF-8 que rompía `invoke`, `static mut`, `mut ref<T>`, `array<T,N>`,
  `function<Sig>`, `if ... then` con bloque y la aridad con argumentos por
  defecto.

### Añadido en la fase E (extensión de VS Code)

- Extensión completa en `editors/vscode/`: gramática para todo el lenguaje
  (palabras clave, tipos primitivos, contenedores, cadenas, ancho fijo,
  `declare`, `Ordering`, operadores y `...`), configuración de lenguaje con
  `wordPattern` y reglas de sangría, y 49 snippets validados por el parser.
- Comandos para ejecutar, compilar, verificar y formatear el archivo actual,
  ejecutar el proyecto, `bindgen`, `init`, `doctor`, reiniciar el servidor y
  configurar el ejecutable; menús del editor y del explorador, atajos
  `Ctrl+Alt+R/B/K`, terminal dedicada, barra de estado y canal de salida.
- Tareas `"type": "pengu"` con el *problem matcher* `$pengu`, verificación
  opcional al guardar (`pengu.check.onSave`) y reinicio automático del LSP al
  cambiar `pengu.executable` o la traza.
- Pruebas de la extensión en `tests/extension/` (36 pruebas) que comparan la
  gramática con las tablas del compilador, parsean los snippets y validan el
  manifiesto, las tareas y los módulos, y una prueba de humo que activa la
  extensión con un `vscode` simulado.
- `match` admite `else` al final, como documenta el *cheatsheet*.

### Añadido en las fases H1–H7

- **Rangos como valores**: `range<T>` se anota, se pasa, se devuelve, se mide
  con `#`, se prueba con `in` y se recorre con `for`.
- **`std/memory.pengu`**: `unique<T>` y `shared<T>` ganan `get` y `mut set`;
  `weak<T>` gana `is_alive`.
- **`std/string`**: `get(i) -> char?` y `mut pop() -> char?`.
- **`std/set`**: `intersection`, `difference`, `symmetric_difference` e
  `is_subset`.
- **Hash sintetizado** para runes y sellos, de modo que pueden usarse como
  claves de `unordered_map`/`unordered_set`.
- **Banco de conformidad H1–H6** en `tests/conformance/` (21 casos).

### Cambiado en las fases H1–H7

- La herencia usa **despacho estático**: ya no se emite `virtual`. Así lo
  documenta el lenguaje y así lo muestran `examples/11_polimorfismo` y las
  pruebas de F6.
- A partir de `operator <=>` se derivan `<`, `>`, `<=` y `>=`.
- `pengu bindgen` ya enlaza funciones C variádicas.

### Corregido en las fases H1–H7

- `any` no se puede convertir con `as` (E0514) ni `mut`/`unsafe` son valores de
  primera clase (E0515).
- Un índice fuera de rango imprime `panic: índice 5 fuera de rango (tamaño 2)`
  y termina con código 1 en lugar de abortar sin mensaje.
- `@ = valor` funciona en métodos `mut`; un método `mut` sobre un temporal da
  E0406.
- Un `return` dentro de un `for`/`while` usado como sentencia sale de la
  función (antes salía de una lambda).
- La interpolación evalúa sus partes de izquierda a derecha.
- `for k, v in mapa` liga la clave y el valor (antes ligaba un índice entero).
- El formateador escribe `ref<set<T>>` pegado y `#@ then` con espacio.
- `map{}` sin argumentos de tipo funciona cuando el contexto lo anota.

### Añadido en las fases I1–I8 (IntelliSense y tamaños)

- **Análisis de proyecto en el LSP**: el servidor reconstruye el grafo completo
  (documento abierto, sus `invoke` y `std/`) con *overlays* de los buffers sin
  guardar, publica diagnósticos por archivo y comparte un índice de símbolos.
- **Autocompletado completo**: ámbitos con sombreado, miembros de runes
  (heredados), omens, sellos, ecos, tipos incorporados y métodos enhechizados
  de `std/` y de módulos propios; `::` ofrece variantes y exportaciones; tras
  `:` y `->` se ofrecen tipos del proyecto, `vector<T>`, `map<K, V>` y `T?`.
- **Hover y ayuda de firma**: firma, documentación extraída de los comentarios
  `--`, contenedor, tamaño y desplazamiento de campos; `signatureHelp` marca el
  parámetro activo, también en variádicas.
- **Navegación y refactor**: definición de locales, parámetros, campos, métodos
  y símbolos de `std/`; referencias y renombrado por proyecto con sombreado;
  `prepareRename`; `std/` protegido contra renombrado; símbolos jerárquicos del
  documento y símbolos del workspace.
- **`pengu size`**: mide bytes y alineación reales compilando un programa de
  sondeo con el mismo toolchain (`--json`, `--type`, `--fields`). Cubre tipos
  primitivos, runes, omens, sellos, ecos, constantes y funciones (retorno +
  parámetros, y tamaño de `std::function`). La tabla se cachea por contenido y
  nunca inventa cifras: sin compilador informa y falla.
- **Inlay hints** de tipos inferidos (`x = 1` → `: int`) con opción de añadir el
  tamaño; **tokens semánticos**, **plegado** y **acciones de código**
  (arreglos rápidos y «añadir tipo explícito»).
- **Extensión**: ajustes `pengu.inlayHints.types`, `pengu.inlayHints.sizes`,
  `pengu.completion.docs` y `pengu.statusBar.size`, barra de estado con el
  tamaño del símbolo bajo el cursor y comando «Mostrar tamaño del símbolo».

### Corregido en las fases I1–I8

- La extensión encuentra `pengu` aunque VS Code no herede el `PATH` del shell:
  busca en el `PATH` del proceso y en `~/.local/bin`, `~/.bun/bin`, `~/bin`,
  `/usr/local/bin`, `/opt/homebrew/bin` y `/usr/bin`, y usa la ruta absoluta
  para la terminal, las tareas, los diagnósticos y el LSP. El aviso de
  ejecutable ausente explica el problema, abre los ajustes y muestra los
  directorios consultados en la salida.

- El autocompletado de miembros ya no pierde los métodos enhechizados del
  módulo propio y calcula bien el receptor con un prefijo a medio escribir.
- La finalización de `string` incluye `compare`, `trim`, `split`… y los
  métodos enhechizados aparecen primero.
- Los símbolos de función llevan su tipo `function<…>`, lo que habilita la
  ayuda de firma y el hover con firma.
- Los tokens semánticos usan el formato de cinco enteros por token exigido por
  el protocolo.
- La biblioteca estándar viaja **dentro** del ejecutable (`src/project/std_bundle.ts`,
  generado por `scripts/embed_std.ts`): antes, un binario instalado fuera del
  repositorio calculaba mal `std/` y, con ello, el LSP no veía `trim`, `join`,
  `sort`… aunque `bun run` sí. `bun run build` regenera el paquete y una prueba
  verifica que no quede desactualizado.
- El cliente LSP 11 de la extensión usa `LogOutputChannel` y toma `Trace` de
  `vscode-jsonrpc`; sin eso, el arranque del servidor fallaba con un mensaje
  engañoso («no respondió a `--version`»).
- La medición de tamaños cualifica los tipos de cada realm y omite `void`.

### Rendimiento del LSP (fases L1–L6)

- **Sincronización incremental de verdad**: `src/lsp/sync.ts` aplica cada
  `contentChanges[].range` sobre el texto actual. Antes el servidor anunciaba
  cambios incrementales pero reemplazaba el documento por el último fragmento.
- **Análisis agrupado**: una ráfaga de teclas espera 120 ms y produce un solo
  análisis y una sola publicación; `didSave` analiza de inmediato.
- **Diagnósticos por diferencia**: cada archivo tiene una huella; si su lista
  no cambió, no se reenvía (`src/lsp/publish.ts`). Los módulos empotrados
  (`std:…`) no se publican.
- **Sin errores fantasma al escribir**: `E0403`/`E0506` que tocan el tramo
  recién editado se filtran hasta 800 ms después del reposo, cuando se publica
  la lista definitiva.
- **Tamaños que no bloquean**: `src/lsp/sizes_state.ts` mantiene la última
  tabla válida y agenda la medición 400 ms después del último cambio. Hover,
  inlay hints y `pengu/sizeAt` responden al instante; al terminar se pide
  `workspace/inlayHint/refresh`. Nueva petición `pengu/refreshSizes` y
  `pengu/perf` con los tiempos del último análisis/publicación/medición.
- **Sondeo estable**: `generate_program` admite `declarations_only`; el sondeo
  de tamaños ya no incluye cuerpos, así que editar una función no recompila.
- **Caché de parseo** por contenido (hash FNV-1a) en `ParseCache`, compartida
  por el servidor entre pulsaciones.
- **Extensión**: debounce de 250 ms para `pengu/sizeAt` desde la barra de
  estado (`editors/vscode/src/debounce.js`) y ajuste `pengu.hover.sizes`.
- Cifras medidas en `examples/13_enchanting`: hover tras editar 1975 → 10 ms;
  reanálisis 6 ms; la medición de tamaños (1,8 s) pasa a segundo plano.

### Corregido en las fases L1–L6

- El servidor LSP corrompía el documento al recibir cambios incrementales
  (reemplazaba todo el texto por el fragmento insertado).
- El hover compilaba el sondeo C++ dentro de la propia petición (hasta 1975 ms).
- Cada pulsación publicaba los diagnósticos de todos los archivos del proyecto.
- El sondeo de tamaños cambiaba de hash al editar cualquier cuerpo, lo que
  invalidaba la caché y forzaba una compilación de ~1,9 s.

### Biblioteca estándar: F0 (cimientos)

- `emit_member_call` emite el C++ real de `pop` (devuelve `T`),
  `remove_at`, `insert(indice, valor)`, `remove`, `insert_or_assign`,
  `keys`/`values` y `first`/`last`, además de `find` de `string` como
  `optional<size_t>`. Antes generaba métodos que no existen en C++
  (`.remove`, `.keys`, `.first`) o `insert` con un solo argumento.
- Nuevos helpers del runtime `::pengu::pop_back_checked`, `erase_at`,
  `insert_at`, `remove_value`, `remove_from_set`, `map_assign`, `map_keys`,
  `map_values` y `find_opt`, más `to_fixed`, `to_scientific` y `to_radix`.
- `array<T, N>` y `span<T>` rechazan los cambios estructurales (el cheatsheet
  ya lo prometía).
- `std/log` compila: `log` pasa a los reinos reservados y se emite como
  `namespace log_rt` para no chocar con `log()` de `<math.h>`.
- Los métodos `mut` sobre `unique`/`shared` reciben el puntero por `const&`:
  la escritura va por `(*self)`, así que un `shared_ptr` const ya compila.
- Los métodos de un rune admiten argumentos por defecto (`MethodInfo.required`)
  y dos métodos con el mismo nombre son un error E0707 en vez de
  sobrescribirse en silencio.
- `format::fixed(valor, decimales)`, `format::scientific` y
  `format::radix(valor, base)` con precisión y base explícitas.
- Pruebas nuevas: `tests/std/bugs.test.ts` (7 regresiones de la auditoría) y
  `tests/std/modules.test.ts` (los 21 módulos compilan juntos con g++);
  `tests/std/std.test.ts` revisa los `declare` de cualquier archivo de `std/`
  y que todos los módulos se analicen sin diagnósticos.

### Biblioteca estándar: F1 (núcleo numérico)

- `std/math` pasa a `std/math.pengu`: constantes (`pi`, `e`, `tau`, `phi`,
  `sqrt2`, `ln2`, `ln10`), la trigonometría completa (directas e inversas,
  hiperbólicas), `exp*`, `ln`, `log2`, `log10`, `cbrt`, `hypot`, `fmod`,
  `remainder`, `trunc`, `nearbyint`, `fdim`, `fmax`, `fmin`, `copysign`, `fma`,
  `signbit`, `is_finite`, `is_infinite`, `is_nan`, `infinite`,
  `not_a_number`, `gcd` y `lcm`, más utilidades puras para física y juegos
  (`lerp`, `inverse_lerp`, `remap`, `clamp01`, `smoothstep`, `smootherstep`,
  `deg_to_rad`, `rad_to_deg`, `wrap`, `wrap_angle`, `lerp_angle`,
  `move_towards`, `damp`, `approx_eq`, `sign`, `min3`, `max3`, `average`,
  `ipow`, `is_power_of_two`, `next_power_of_two`, `align_up`).
- `std/int` añade `div_floor`, `div_ceil`, `mod_floor`, `mod_euclid`, `pow`,
  `wrap`, `next_multiple_of`, `abs_diff`, `digits`, `is_power_of_two`,
  `between`, `is_positive`, `is_negative`, `is_zero`, `to_float`, `to_int64`,
  `to_size` y `to_radix`.
- `std/double` añade redondeos (`fract`, `round_to`), raíces y exponenciales
  (`sqrt`, `cbrt`, `pow`, `exp`, `ln`, `log2`, `log10`), `hypot`, las
  comprobaciones de `NaN`/infinito, `signum`, `lerp`, `approx_eq`, ángulos
  (`to_radians`, `to_degrees`), texto con precisión (`to_fixed`,
  `to_scientific`) y conversiones seguras.
- Nuevos `std/float` y `std/long_double` con la misma superficie, con las
  primitivas de `<cmath>` declaradas por tipo para conservar el ancho.
- Nuevo `std/integers` (generado por `scripts/gen_integers.ts`): límites y
  métodos para `int8_t`…`uint64_t`. `size_t` y `ptrdiff_t` son alias de
  `uint64_t`/`int64_t` en LP64 y se convierten con `as`.
- Nuevo `std/char`: clasificación ASCII (`is_digit`, `is_alpha`,
  `is_alphanumeric`, `is_space`, `is_upper`, `is_lower`, `is_ascii`,
  `is_hex_digit`, `is_control`, `is_punctuation`), `code`, `digit_value`,
  `hex_value`, `to_upper` y `to_lower`.
- Correcciones de la fase: `::pengu::try_from_int` ya convierte a los destinos
  de 64 bits sin signo (`size_t::from(1)` paniqueaba siempre); `to_string` de
  `int8_t`/`uint8_t` los imprime como número y no como carácter; los literales
  `char` escapan `\r`, `\v`, `\f`, `\0` y los caracteres de control; las
  llamadas a métodos de `std/integers` con literales `int` ya no son ambiguas
  en C++ (el codegen convierte cada argumento a su tipo de parámetro); el
  formateador conserva `long double` y la resta tras `@`/`#@`.
- Pruebas nuevas: `tests/std/numbers.test.ts` (int, double, float,
  long double, integers y char) y `tests/std/math.test.ts` (constantes,
  utilidades y la aceptación de caída libre con rebote), más casos del
  formateador para nombres compuestos y operadores tras `@`.

### Biblioteca estándar: F2 (contenedores)

- `std/vector` crece hasta la API completa: consulta (`get_or`, `first_or`,
  `last_or`, `min`, `max`, `is_sorted`), mutación (`remove`, `remove_all`,
  `extend`, `retain`, `fill`, `swap`, `rotate_left`, `rotate_right`,
  `transform`, `sort_by`, `dedup`), orden superior (`any`, `all`, `none`,
  `count_if`, `find_if`, `position_if`, `fold`, `map`, `filter`), orden y
  búsqueda (`sorted`, `sorted_by`, `binary_search`) y partes (`take`, `skip`,
  `slice`, `chunks`, `windows`, `enumerate`), además de `sum`/`product`.
- `std/array` añade `to_vector`, `reversed`, `slice`, `join`, `min`, `max`,
  `find_if`, `any`, `all`, `none` (y hereda `sum`/`product`); sigue sin
  permitir cambios de tamaño.
- `std/map` añade `get_or_insert`, `update`, `entries`, `first_key`,
  `last_key`, `merge` y `retain`.
- `std/set` añade `is_superset`, `is_disjoint`, `insert_all`, `remove_all`,
  `extend`, `retain`, `first`, `last`, `map`, `filter` y `to_sorted_vector`.
- `std/optional` añade `map`, `and_then`, `or_else_get`, `zip` y `any`.
- Nuevo `std/deque` con doble extremo (`push_front`, `pop_front`, `insert_at`,
  `remove_at`) más `first`, `last`, `get_or`, `index_of`, `contains`,
  `to_vector` y `join`.
- `std/ordering` añade `to_int` y `then_with`; `std/tuple<A, B, C>` añade
  `first` y `second`.
- Adaptadores: `pop` de `stack`/`queue`/`priority_queue` devuelve el elemento
  (antes era `void`) y `clear` existe en los tres; `sum`/`product` funcionan
  con cualquier secuencia.
- Correcciones de la fase: `for clave, valor in ref(mapa)` itera el mapa y no
  por índice; el receptor de `mut` sobre `shared<T>` es constante; los
  métodos `ref<T>` de un método `mut` se pasan con `ref(x)`.
- Pruebas nuevas: `tests/std/containers.test.ts` (vector en tres bloques,
  array, map, set, optional, deque, adaptadores y bitset, ordering/tuplas y la
  comprobación de que mutar durante `for` sigue siendo `E0602`).

### Biblioteca estándar: F3 (texto)

- `std/string` crece hasta la API completa: búsqueda (`rfind`, `find_from`,
  `count`, `compare_ignore_case`), recorte (`trim_start`, `trim_end`,
  `trim_matches` y sus variantes), caja (`capitalize`, `decapitalize`,
  `title_case`), reemplazo (`replace`, `replace_first`), prefijos y sufijos,
  partes (`split_whitespace`, `split_lines`, `chars`, `bytes`, `char_count`),
  relleno (`pad_start`, `pad_end`, `pad_center` y `_with`), cortes
  (`insert_at`, `remove_range`, `truncate`, `substring`), predicados `is_*`,
  conversiones (`to_int`, `to_double`, `to_bool`) y `escape`/`unescape`.
- Intrínsecos nuevos del runtime: `rfind_raw`, `find_from_raw`,
  `replace_first_raw`, `split_whitespace_raw`, `char_count_raw` (cuenta
  puntos de código UTF-8), `reverse_raw` (invierte sin romper secuencias),
  `parse_int_raw`/`parse_double_raw` (`std::from_chars` con consumo completo)
  y `template_values`.
- `std/format` añade `hex`, `bin`, `oct`, `pad_left`, `pad_right`, `center`
  (y sus variantes `_with`), `join`, `separated` y `template`, que sustituye
  cada `{}` por el siguiente valor.
- `std/log` gana el omen `Level` (`Debug`, `Info`, `Warn`, `Error`) con
  `name()` y `to_int()`, y las funciones `set_level`, `level`, `enabled` y
  `timestamped`; el runtime filtra por nivel (`info` por defecto) y antepone
  `[nivel] [HH:MM:SS]` cuando la marca de tiempo está activa.
- Correcciones de la fase: una llamada variádica con parámetros fijos delante
  (`f(a, ...resto)`) empaquetaba también `a` en el vector; los métodos de un
  omen declarado en un módulo importado ya se resuelven (`log::level().name()`)
  y el codegen los emite cualificados por su realm; un omen importado con
  variantes unitarias implementa `Display`.
- Pruebas nuevas: `tests/std/text.test.ts` (8 casos, incluidos UTF-8, escape
  y niveles de log comprobando `stdout` y `stderr`).

### Verificado

- `bun test`: 482 pruebas en 70 archivos (lexer, parser, checker, formateador,
  LSP de integración, de consultas, de sincronización y de rendimiento,
  medición de tamaños, bindgen, biblioteca estándar, conformidad y e2e de los
  ejemplos, de las fases F1–F9, G1–G6, H1–H7, I1–I8, L1–L6 y de la biblioteca
  estándar (F0–F8), la documentación generada de la stdlib y las importaciones
  selectivas, y de la extensión de VS Code, más las regresiones del plan
  `lsp_errores` (importaciones, raíz del proyecto, doctor y raíz del LSP) y de
  las fases F0–F2 del plan `bindings` (tipos nativos, literales, uniones,
  bitfields, opacos, callbacks, `define` y `link`).
- `tsc --noEmit` sin errores y `pengu fmt --check` sin cambios pendientes.
- Los 15 ejemplos de `examples/` compilan y ejecutan con el compilador final.
