# Arquitectura del compilador y autoridad semántica

Este documento fija el flujo oficial de compilación de PenguScript y quién
tiene autoridad para cada decisión. Es normativo para el desarrollo del
toolchain: si una implementación toma una decisión de seguridad en un lugar
distinto del indicado aquí, el bug es de la implementación.

El estado actual y el objetivo se distinguen de forma explícita. Una sección
marcada como **objetivo** describe el contrato que deben cumplir las fases de
endurecimiento; no se presenta como una garantía ya disponible.

## 1. Flujo oficial

Flujo objetivo para código seguro:

```text
fuente
  → parseo y AST
  → checker de nombres, tipos, genéricos y resolución de llamadas
  → lowering a IR semántica con obligaciones explícitas
  → verificador único de seguridad de la IR
  → IR verificada (con decisiones y contratos)
  → lowering de target por backend
  → C++20 + runtime       o       JavaScript ESM + runtime
  → ejecución
```

El flujo actual (0.4.0) es una transición:

```text
fuente → AST → checker (tipos + hechos tipados)
       → lowering a IR semántica + sesión de verificación
       → validador estructural → verificador único de seguridad de la IR
       → IR verificada (CFG + HIR congelada; E0601–E0611)
       → codegen C++ o JS desde VerifiedModule.hir
```

La antigua IR de `src/ir/` fue eliminada. La IR semántica de
`src/ir/semantic/` es la entrada del verificador único: decide E0601–E0611, con
E0601–E0609 sobre hechos de la sesión de verificación (préstamos, regiones,
capturas, hilos y fronteras `unsafe`) y E0610/E0611 sobre el CFG y los lugares.
El checker ya no emite esos diagnósticos ni conserva `moved`/`borrowed`.

El codegen consume el **HIR congelado** (`VerifiedModule.hir`): una copia
tipada y resuelta del programa que el lowering crea antes de verificar y que
se transporta dentro del módulo verificado. Los emisores C++ y JS ya no
importan el AST del parser, no leen cuerpos de `Program` y fallan cerrados si
una unidad no lleva su HIR verificada; el driver ya no llama a `lower_program`
ni expone el callback `ir`. El codegen consume la IR verificada y no la
re-baja desde el AST fuente. Queda como siguiente hito bajar esta HIR a una
representación target-neutral de instrucciones para consumir directamente los
planes de drops y préstamos del CFG, en lugar de reconstruir la estructura de
control desde la HIR; es una optimización de arquitectura, no un segundo
comprobador de seguridad.

### 1.2 Estado de la Fase 1

Lo implementado en la Fase 1 es un núcleo vertical deliberadamente acotado:

- **IR semántica versionada** (`src/ir/semantic/ir.ts`): formato
  `pengu.semantic-ir` versión 1, IDs de función/símbolo/local/lugar/bloque,
  lugares con proyecciones (campo, tupla, índice, desreferenciado), CFG,
  instrucciones de inicialización/copia/movimiento/drop/préstamo/suspensión,
  clasificación `checked`/`wrapping`/`unchecked`/`unsafe`, fronteras y
  serialización JSON con rechazo de versiones desconocidas.
- **Unidad tipada** (`src/semantic/typed_unit.ts`): el checker entrega tipos de
  firmas y parámetros explícitos; el mapa `ExprNode -> PenguType` queda como
  vista derivada para el codegen.
- **Validador estructural** (`src/ir/semantic/validate.ts`): comprueba IDs,
  referencias, bloques, terminadores y ausencia de `UNKNOWN` en funciones
  tipadas. Un fallo lanza `IrInternalError` con volcado de la IR; es un error
  interno, no un diagnóstico de usuario.
- **Verificador único** (`src/ir/semantic/verify.ts` y
  `src/ir/semantic/security/`): análisis de flujo por lugar con estado de
  inicialización, movimientos (incluidas proyecciones), drops y préstamos,
  punto fijo con unión conservadora, planes de drops y diagnósticos
  E0601–E0611. Los dominios de préstamos/regiones, movimientos, `unsafe`,
  closures e hilos se ejecutan sobre la sesión de hechos recogida durante el
  recorrido tipado (`src/ir/semantic/session.ts`) y sus diagnósticos se
  incorporan a `VerifiedModule` sin duplicados. `VerifiedModule` sigue siendo
  opaco (marca de tipo y símbolo en runtime). Las funciones
  `type_complete: false` (errores de tipos o construcciones no representadas)
  se omiten en la IR y no reciben garantías.
- **Resúmenes por ID y SCC** (`src/ir/semantic/summary.ts`): contratos de
  consumo/préstamo indexados por `FunctionId`, grafo de llamadas y componentes
  fuertemente conexas con punto fijo monótono.
- **Intérprete de referencia** (`src/ir/semantic/interpreter.ts`): ejecuta solo
  `VerifiedModule` en el subconjunto puro (literales, aritmética, control,
  llamadas del módulo, agregados básicos), con límite de pasos, traza de drops
  y fallo cerrado (`InterpreterError`) ante `unsafe`, FFI, `await`, efectos
  opacos, préstamos en llamadas o funciones no verificadas.

La migración de autoridad está completada:

- E0601–E0611 se deciden solo en el verificador; el checker no conserva estado
  `moved`/`borrowed` ni emite códigos de seguridad.
- El lowering congela la HIR tipada en `VerifiedModule.hir`; el driver la
  entrega como única representación de cuerpos a C++ y JS.
- `src/ir/` legacy, `lower_program`, `analyze_module`, el callback `ir` y la
  opción `ir_diagnostics` fueron eliminados.
- `tests/codegen/verified_hir.test.ts` comprueba que los emisores no importan
  AST ni IR legacy, que una unidad sin HIR falla cerrada y que mutar el AST
  original no altera el código emitido.

Se añadió la base del siguiente corte en `src/codegen/ir/`: un modelo LIR
target-neutral derivado solo de `VerifiedModule`, que conserva el CFG, adjunta
el plan de drops por bloque y marca `codegen_blockers` cuando una función aún
contiene operaciones opacas o tipos incompletos. `validate_lir` puede exigir
`require_codegen_ready`; los tests están en `tests/codegen/lir.test.ts`. Los
emisores C++/JS todavía no consumen LIR: hoy emiten desde la HIR estructural, y
el plan de drops se adjunta/valida pero aún no se ejecuta instrucción por
instrucción en esos emisores.

Pendiente explícito para siguientes incrementos: bajar la HIR a una
representación target-neutral de instrucciones que consuma directamente el CFG
y los planes de drops (hoy la HIR conserva la estructura del lenguaje y el
verificador decide la seguridad por separado), serializar las obligaciones de
la sesión dentro de la IR semántica, compilar incrementalmente por contratos
de módulo y ampliar el intérprete a toda la stdlib. El codegen ya no usa AST
fuente ni IR legacy, pero todavía no traduce instrucción por instrucción el
CFG.

### 1.1 Responsabilidades

| Etapa | Decide | No decide |
|-------|--------|-----------|
| Parser | Sintaxis, spans y AST | Tipos, propiedad, regiones |
| Checker de tipos | Nombres, tipos, genéricos, resolución de sobrecargas/métodos | Préstamos, inicialización, drops ni `Send`/`Sync` |
| Lowering a IR | Lugares, proyecciones, orden de evaluación y obligaciones | Si una obligación es válida |
| Verificador de seguridad | Inicialización, movimientos, drops, préstamos, regiones, efectos, `unsafe` y concurrencia | Representación concreta del target |
| Validador estructural | Instruction set, tipos de operandos, bloques, SSA/CFG y presencia de anotaciones | Inferencia semántica nueva |
| Emisor de target | Representación, ABI, layout, calling convention y glue de drops/pánicos | Cualquier regla de seguridad |
| Runtime | Operaciones que dependen de datos: bounds, checked, locks, pánicos | Garantías estáticas |

Un fallo del validador estructural o del emisor ante IR verificada es un error
interno del compilador. Debe producir un volcado reproducible de la IR, no un
diagnóstico de usuario con sintaxis inventada. Los diagnósticos de seguridad
del usuario se producen una sola vez, en el verificador de la IR.

## 2. Decisión: una sola autoridad de seguridad

No habrá dos comprobadores de préstamos, movimientos o regiones. El checker de
tipos puede resolver hechos necesarios para el lowering —tipo de cada lugar,
sobrecarga, genéricos— pero las garantías del subconjunto seguro se deciden
sobre la IR.

El verificador:

1. consume IR completa; `UNKNOWN` está prohibido en código seguro;
2. emite diagnósticos con span de origen y decisión accionable;
3. devuelve una IR verificada con las decisiones ya fijadas: puntos de
   movimiento, plan de drops, préstamos y regiones, operaciones checked o
   wrapping, llamadas con contrato y marcas de `unsafe`;
4. rechaza la IR si falta una anotación obligatoria.

El emisor no vuelve a calcular esas decisiones. Puede implementar el glue
necesario —por ejemplo, un drop condicional mediante un flag de inicialización—
siempre que el plan de la IR determine exactamente cuándo y qué se destruye.

### 2.1 Oráculo semántico

La IR dispone de un intérprete de referencia para el subconjunto seguro. Su
ejecución es el oráculo de pruebas frente a C++ y JS. El intérprete no es un
backend de producción ni una segunda autoridad de comprobación: ejecuta la IR
ya verificada y sirve para detectar divergencias del lowering de target.

## 3. Modelo de memoria y validez

El contrato seguro se define sobre lugares PenguScript, no sobre punteros C++.

- Un **lugar** es una variable, campo, índice o desreferenciado. Tiene un tipo,
  una región y un estado de inicialización/movimiento/destrucción.
- Un préstamo compartido permite lectura y préstamos compartidos; uno mutable
  es exclusivo mientras su región está activa.
- Una referencia es válida mientras el lugar prestado siga vivo, inicializado
  y no sea movido ni reasignado. Las referencias almacenadas conservan esta
  obligación a través de campos, contenedores, omens y genéricos.
- La mutación compartida solo existe mediante primitivas auditadas. El
  subconjunto seguro no expone punteros, aritmética de punteros ni casts de
  memoria cruda.
- El C++ emitido para código seguro pertenece a un subconjunto restringido:
  sin aritmética de punteros arbitraria, sin casts no validados, sin overflow
  firmado, sin lecturas sin inicializar, sin uniones inválidas y sin
  excepciones cruzando `extern "C"`.

Estas reglas determinan qué debe demostrar el verificador. El modelo de
provenance y aliasing de la representación concreta de cada backend se
documenta en su contrato de backend; un wrapper como `::pengu::Ref<T>` no
convierte por sí solo una referencia inválida en válida.

### 3.1 Inicialización, drops y pánico

El estado de inicialización es sensible al flujo. Un valor movido no se
destruye; un lugar inicializado se destruye exactamente una vez al salir de su
región, en orden inverso, incluyendo `return`, `?`, `break`/`continue`, `defer`,
pánico y cancelación cooperativa. El orden y el comportamiento de un
destructor que falla durante otro pánico deben estar definidos antes de emitir
glue de excepción.

## 4. Contrato de módulos y compilación incremental

El usuario no escribe lifetimes visibles. El compilador sintetiza para cada
elemento exportado un contrato con:

- tipos, firmas, genéricos y restricciones;
- consumo, préstamos y relaciones de región;
- efectos relevantes para la seguridad y `Send`/`Sync`;
- requisitos de `unsafe` y resultados de coherencia que crucen módulos.

Ese contrato forma parte de la interfaz de módulo. Si un cambio de cuerpo
modifica el contrato exportado, es un cambio de interfaz y se invalidan los
dependientes. Si no lo modifica, el cuerpo puede recompilarse sin invalidarlos.
Los resúmenes no exportados de una función privada nunca se usan para justificar
un objeto de otro módulo sin volver a comprobarlo.

La clave de caché incluye contenido, versión del compilador y del lenguaje,
stdlib, flags, target, sanitizers, perfil y contrato de módulo. La caché se
escribe de forma atómica y se valida antes de reutilizarla. La salida de una
compilación incremental debe coincidir con la limpia.

## 5. Concurrencia, `unsafe` y FFI

- `Send` y `Sync` se calculan sobre la IR a partir de campos, genéricos y
  primitivas auditadas. `unsafe inscribe` es una frontera explícita con invariante
  documentado.
- Las guardas son préstamos con región. No pueden cruzar un `await` ni escapar
  a una tarea o hilo.
- Canales, tareas, mutex, condición y cancelación tienen contrato de runtime
  propio. La cancelación tiene puntos definidos y ejecuta los drops del estado
  inicializado.
- `unsafe` habilita una operación concreta; no desactiva inicialización,
  préstamos, regiones, aritmética ni `Send`/`Sync`.
- Toda función segura construida sobre `unsafe` debe declarar su invariante y
  tener pruebas adversariales. Un pánico no cruza una frontera C.

## 6. Contratos de backend

Cada backend declara qué garantías implementa y cómo. Una construcción que no
pueda conservar una garantía se rechaza antes del codegen con un diagnóstico
estable, no se aproxima con comportamiento distinto.

| Aspecto | C++20 | JavaScript ESM |
|---------|-------|----------------|
| Memoria | Ownership y préstamos verificados; runtime acotado | GC del host; las reglas de préstamo se conservan estáticamente para aceptar/rechazar el mismo código |
| Drops | Deterministas, generados desde el plan de IR | Llamadas explícitas en las salidas; el GC no sustituye el orden contractual |
| Enteros | Comprobación nativa del runtime | `BigInt` por defecto; `--int64 number` es divergencia documentada con pérdida |
| Pánico | Excepción controlada, sin cruzar C | Excepción controlada del runtime |
| Hilos/FFI | Sujeto al contrato de runtime y `unsafe` | No soportados; rechazo explícito |
| `async` | Modelo de tareas del runtime C++ | Promises; las diferencias de scheduling y cancelación se documentan |

Las divergencias existentes están en [docs/javascript.md](javascript.md). Un
backend no puede presentar como paridad una diferencia de seguridad.

## 7. Alcance de plataformas y TCB

- **Verificadas:** host Linux y macOS con la toolchain soportada; JS con el
  runtime documentado.
- **Parciales:** Android y Emscripten según [docs/platforms.md](platforms.md);
  sus garantías de runtime no se extrapolan sin pruebas y sanitizers propios.
- **Parcial:** Windows como host nativo sigue fuera de alcance hasta que exista
  CI y runtime verificado; el target cruzado Windows x64 con MinGW-w64
  (`--target-os windows`) está soportado a nivel de compilación, sin prometer
  seguridad de runtime en esa plataforma.

La TCB incluye checker, lowering, verificador, validador estructural, emisores,
runtimes, stdlib núcleo, concurrencia, FFI, aritmética y caché incremental en
lo que afecte a artefactos. Los paquetes de terceros y bindings nativos quedan
fuera del contrato seguro salvo su superficie PenguScript comprobada. La
stdlib es parte de la TCB aunque no sea una biblioteca oficial de ecosistema.

## 8. Reglas de cambio

1. La semántica se decide antes de modificar la IR o los emisores.
2. Una garantía se implementa verticalmente: checker/lowering, IR, verificador,
   emisor C++/JS y runtime.
3. Durante una migración pueden coexistir caminos por familia de constructos,
   con pruebas diferenciales; no se mantienen dos caminos permanentes.
4. Cada fase actualiza `docs/safety.md`, `CHANGELOG.md`, tests y, si cambia una
   regla visible, `docs/cheatsheet.md`, `docs/errors.md` y
   `docs/safety-migration.md`.
5. Los límites que no se puedan cerrar se registran con fase o issue; no se
   ocultan con una fila “objetivo” sin dueño.
