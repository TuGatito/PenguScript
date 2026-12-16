# Migración del contrato de seguridad

Este documento acompaña a [docs/safety.md](safety.md). Fija cómo se introducen
las garantías pendientes sin romper programas válidos de forma silenciosa.

## Política de versiones

- El toolchain y el lenguaje se versionan por separado (`src/version.ts`).
- Una regla nueva compatible (diagnóstico o garantía que no rechaza programas
  antes válidos) puede entrar en una versión menor de lenguaje.
- Una regla que rechace programas antes aceptados o cambie el significado de
  una construcción exige subir `LANGUAGE_VERSION` y documentar la migración en
  este archivo, `docs/cheatsheet.md`, `docs/errors.md` y `CHANGELOG.md`.
- No se introduce un modo que desactive silenciosamente una garantía de
  seguridad. Si existe una compatibilidad temporal, es explícita, se anuncia
  en la CLI y tiene fecha de retiro.

## Criterios de diagnóstico

Todo rechazo nuevo usa un código estable del catálogo de `docs/errors.md`,
incluye al menos una nota o sugerencia accionable y aparece en un test
negativo. Los códigos E0601–E0609 congelados por
`tests/checker/diagnostics_golden.test.ts` solo cambian si el contrato cambia
de forma deliberada y documentada.

## Estado de la Fase 1

La Fase 1 introduce la IR semántica versionada, la unidad tipada, el validador
estructural, el verificador único y el intérprete de referencia. El cambio de
autoridad es explícito y por familias:

- **Migrado:** E0601–E0611 se emiten únicamente desde el verificador. E0610
  (`uninitialized_use`) y E0611 (`invalid_drop`) salen del CFG de la IR
  semántica; E0601–E0609 se deciden en los dominios del verificador
  (`src/ir/semantic/security/`) sobre la sesión de hechos tipados. El checker
  no contiene sus emisiones, ni `moved`/`borrowed` en `VarInfo`.
- **Taxonomía resuelta:** un uso de un lugar movido es E0601, no E0610; un
  lugar nunca inicializado o destruido es E0610; un drop inválido es E0611.
  Un evento no produce dos códigos. El test estructural
  `tests/ir/security_authority.test.ts` fija la autoridad y la ausencia de
  duplicados.
- **Sin flag de usuario:** no hay dos comprobadores seleccionables. La IR
  legacy de `src/ir/` permanece solo para el callback del codegen y sus tests.
- **Fail-closed:** una función con tipos incompletos (`type_complete: false`)
  no recibe garantías del verificador; el intérprete rechaza esas funciones,
  `unsafe`, FFI, `await` y operaciones opacas. Un fallo de IR en un programa sin
  errores previos lanza `IrInternalError` con volcado.
- **Sin cambio de lenguaje:** no se rechazan programas antes aceptados por una
  regla nueva; las pruebas diferenciales comparan aceptación/rechazo con la IR
  legacy.

## Estado del codegen tras la migración de entrada

- El driver recibe `VerifiedModule` por el callback `semantic_ir` y construye
  cada unidad de emisión con `VerifiedModule.hir`: copia tipada congelada con
  tipos y destinos de métodos remapeados. `ProgramUnit.program` ya no es el AST
  del parser.
- C++ y JS importan sus tipos de nodo desde `src/ir/semantic/hir.ts`, no de
  `src/frontend/ast*`. El emisor rechaza una unidad sin HIR verificada.
- La IR legacy (`src/ir/*.ts`), el callback `ir`, la opción `ir_diagnostics` y
  `lower_program` fueron eliminados. El intérprete y los diagnósticos de
  seguridad siguen usando la IR semántica de `src/ir/semantic/`.
- Base LIR añadida en `src/codegen/ir/` (`lower_verified_to_lir`,
  `validate_lir`): deriva del `VerifiedModule`, conserva CFG e instrucciones,
  adjunta el plan de drops por bloque y bloquea explícitamente funciones con
  operaciones opacas o tipos incompletos. No consulta HIR ni AST.
- Pendiente de arquitectura: sustituir la emisión estructural desde la HIR por
  lowering directo de instrucciones/bloques con el plan de drops del
  verificador; hoy la seguridad se decide en el verificador y la HIR solo
  transporta el programa tipado congelado.

## Reglas futuras y programas afectados

| Fase | Regla futura | Programas que podrían verse afectados | Estrategia de migración |
|------|--------------|----------------------------------------|-------------------------|
| B | Inicialización definitiva y drop exacto | Código que lee una variable solo inicializada en una rama o que mueve parcialmente un campo sin reconstruirlo | Diagnóstico con la rama/campo exacto; reconstruir o inicializar antes de leer; `defer` sigue las mismas reglas |
| B | Resúmenes interprocedurales de ownership | Funciones que devuelven o consumen valores sin firma clara | Anotar parámetros/retorno con los tipos existentes; migrar a `unique<T>`/`ref<T>` explícitos |
| C | Regiones inferidas y referencias almacenadas | Código que usaba `raw<T>` + `unsafe` para guardar referencias en runes o contenedores | Sustituir el puntero crudo por `ref<T>` cuando la región sea válida; el rechazo histórico de almacenamiento `E0605` se abre solo con región demostrable |
| C | Referencias en closures/hilos | Programas que capturaban referencias por copia | Capturar por valor o usar `shared<T>`/`Mutex<T>`; no se permite escapar una región |
| D | `async`/`await` en C++ | Código que usaba `async` solo en JS | La API se vuelve portable donde el runtime lo garantice; lo no soportado mantiene diagnóstico explícito |
| E | Auditoría de frontera `unsafe`/FFI | Paquetes híbridos y bindings con shims nativos | Mantener el `unsafe` interno aislado y documentado; APIs públicas sin `unsafe` |
| F | Paridad JS y CI de plataforma | Programas que esperaban hilos/FFI en JS o Windows nativo | Usar la construcción soportada o aceptar el diagnóstico estable; no se simula seguridad ausente |
| G | Build de librerías/ABI C | Proyectos que consumían una librería Rust desde C/C++ | Exportar `extern "C"` explícito y generar cabecera; el contrato de ABI queda versionado |

## Evidencia

Cada fase debe actualizar la tabla de estado de `docs/safety.md` con el test o
la orden que demuestra la garantía. Los tests dorados de E060x y la suite
`tests/docs` son la puerta mínima antes de marcar una fila como
**Implementado**.
