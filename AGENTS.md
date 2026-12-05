# AGENTS.md — contrato de trabajo de PenguScript

Este archivo describe cómo se trabaja en este repositorio. No es una lista de
aspiraciones: es el contrato que cualquier agente o colaborador debe cumplir.

## 1. Producto y esencia del lenguaje

PenguScript es un lenguaje con sintaxis indentada, tipado estático, sin clases
y sin globales implícitas. Compila a C++20 (backend principal) y a JavaScript
ESM (web). El objetivo es escribir aplicaciones serias con seguridad y rapidez,
sin el coste de un borrow checker al estilo Rust.

La personalidad no se negocia:

- sintaxis mágica y legible al estilo CoffeeScript/MoonScript;
- `rune`, `omen`, `enchanting`, `seal`, `echo`, `realm` y `sigil` forman parte
  de la identidad del lenguaje;
- cero cajas negras: cada regla debe ser explicable, documentada y testeada;
- minimalismo: no se añade una función solo porque otro lenguaje la tenga;
- seguridad sin anotaciones de lifetimes;
- el código seguro no puede producir comportamiento indefinido (UB).

Si una garantía no está implementada, la documentación lo dice. Una promesa
falsa de seguridad es un bug crítico, no un detalle de redacción.

## 2. Fuentes de verdad

Antes de cambiar algo, lee lo que ya existe:

1. `docs/cheatsheet.md` — especificación del lenguaje 0.2.0 y estado real del
   toolchain 0.1.0. Las secciones **Estado en 0.1.0** describen lo implementado.
2. `docs/errors.md` — catálogo de códigos estables. No inventes códigos.
3. `docs/libraries.md` — constitución del ecosistema: librerías puras,
   bindings, híbridos, nombres mágicos y criterios de admisión.
4. `docs/ffi.md`, `docs/bindings.md`, `docs/javascript.md`,
   `docs/packages.md`, `docs/lsp.md`, `docs/testing.md`, `docs/api_docs.md`,
   `docs/releases.md`, `docs/templates.md` — contratos de cada superficie.
5. `src/version.ts` — fuente única de `VERSION` y `LANGUAGE_VERSION`.
6. `CHANGELOG.md` — historia y formato de cambios.

Si el código y la documentación discrepan, primero reproduce el comportamiento
real. Después decide si corriges el código o la documentación; nunca dejes la
discrepancia sin dueño.

## 3. Mapa del repositorio

- `src/frontend/` — lexer, parser, AST y sintaxis indentada.
- `src/semantic/` — checker, tipos, módulos, realms, préstamos léxicos,
  `E060x`, `E07xx` y `E08xx`. Aquí viven las garantías.
- `src/codegen/` — C++20 (`cpp_*`, `runtime_source.ts`) y JS
  (`js_*`, `runtime_source_js.ts`). Todo cambio semántico debe tener paridad o
  una divergencia documentada.
- `src/driver/` — análisis, caché, toolchain, build/run nativo y JS.
- `src/cli/` — comandos, ayuda, argumentos y errores de usuario.
- `src/lsp/` — servidor de lenguaje y navegación.
- `src/formatter/` — formato de tokens.
- `src/project/` y `src/packages/` — manifiesto, lock, Git, registro estático,
  semver, auditoría, publicación y capas nativas.
- `src/bindgen/` y `src/tsbindgen/` — puentes C/C++ y TypeScript.
- `src/docs/` — extracción de firmas y utilidades de documentación.
- `std/` — biblioteca estándar; `std/js/` — superficie web.
- `tests/` — unitarios, conformance, e2e, regresión, seguridad, LSP, paquetes,
  formatter, release y docs.
- `examples/` — programas que deben compilar y ejecutarse.
- `scripts/` — generación de stdlib, shards, release y utilidades de repo.

## 4. Comandos

```sh
bun install
bun run typecheck
bun run test:docs
bun run test                     # suite completa (~15 min)
bun test tests/checker/...       # foco durante el desarrollo
SHARD=0 SHARDS=4 bun run test:shard
bun run src/main.ts check <archivo|dir>
bun run src/main.ts run <archivo.pengu>
bun run src/main.ts test
bun run src/main.ts doc
bun run src/main.ts build <archivo.pengu> --target cpp|js
bun run src/main.ts fmt --check <archivo|dir>
bun run src/main.ts audit
```

`bun run test:docs` compila los bloques marcados `<!-- compile -->` del README
y `docs/cheatsheet.md`. Si añades un ejemplo completo, márcalo; si es un
fragmento, déjalo sin marca y no lo presentes como programa autónomo.

## 5. Estilo de código TypeScript

- TypeScript estricto, ESM y Bun. Nada de `any`; usa uniones discriminadas y
  `readonly` cuando corresponda.
- Sin estado global mutable. Las funciones reciben sus dependencias.
- Nombres `snake_case` para funciones y variables, `PascalCase` para tipos,
  como el resto del compilador.
- No introduzcas jerarquías de clases en el compilador: usa funciones y datos.
  Las clases `Error` existentes son la única excepción puntual.
- Los diagnósticos van en español, con código estable y al menos una nota
  accionable cuando el error no sea obvio.
- No silencies errores de C++, JS, procesos o red. Si un backend falla, el
  usuario debe ver el diagnóstico y el stderr relevante.
- No añadas dependencias si la biblioteca estándar de Bun/Node resuelve el
  problema.

## 6. Prohibiciones

- No clases en el lenguaje ni globales implícitas.
- No estado compartido sin `static mut` + `unsafe`.
- No cajas negras: nada de magia que no esté en la cheatsheet y en un test.
- No deuda técnica: nada de `TODO` huérfano, código muerto, flags sin usar,
  ramas “temporales” o tests desactivados sin issue.
- No prometas seguridad no implementada. En particular, a día de hoy:
  - `ThreadSafe`/`Send`/`Sync` **no** existen como nombres en el checker;
  - la captura de closures es por copia; capturar `ref<T>`, `@`, un valor no
    copiable o una rune con destructor propio es `E0607`, y mutar una captura
    es `E0608`;
  - `E0605` comprueba el **origen** de una referencia, no demuestra que el
    préstamo dure lo suficiente;
  - `thread` aplica una comprobación estructural conservadora de capturas
    (`E0609`), no analiza globales, cuerpos de funciones de nivel superior ni
    bibliotecas nativas;
  - la aritmética entera C++ está comprobada, pero float, strings y operadores
    de runes definidos por el usuario conservan la semántica nativa.
- No añadas `[&]` a mano en codegen nuevo. Las IIFEs internas del generador
  pueden usarlo; las lambdas del usuario deben llevar su lista explícita.
- No emitas `std::hash` incondicional para un `rune` con campos no hashables.
- No ejecutes scripts de instalación de paquetes ni publiques con CI en rojo.
- No cambies la sintaxis para “modernizar” sin justificar el problema de
  seguridad o de DX, el coste de complejidad y el impacto en el minimalismo.

## 7. Política de librerías

La regla completa está en `docs/libraries.md`. Resumen operativo:

- **Portar es una inversión, no un objetivo.** Se porta una librería pequeña,
  estable, crítica para la seguridad o con una API que PenguScript pueda
  poseer. No se porta una librería masiva solo por tenerla “en el lenguaje”.
- **Binding honesto > port malo.** Librerías grandes, profesionales o con ABI
  pesada se enlazan; no se reescriben para aparentar pureza.
- **Híbrido solo si está explícito:** núcleo nativo para rendimiento/ABI y API
  PenguScript encima, con la frontera documentada.

### Librería pura (`kind = "pengu"`)

- Sin código nativo, sin `c_sources`, sin `extern` en la API pública.
- Sin `raw<T>` ni requisitos de `unsafe` en la API pública.
- El código seguro no puede producir UB. `unsafe` interno solo si está
  justificado, aislado y testeado.
- Debe tener tests, conformance, casos adversariales, e2e, benchmarks, API docs
  y ejemplos.
- Nombre mágico de una sola palabra, en minúsculas, que no sea una keyword ni
  el nombre de la librería original. Debe existir un `realm` con el mismo
  nombre y un propósito de una línea.
- Los nombres oficiales viven en el grimorio de `docs/libraries.md`. `pengu
  publish` avisa si una librería pura no está en el grimorio; no se hace
  validación lingüística dura.

### Binding (`kind = "cpp" | "js" | "hybrid"`)

- Conserva el nombre de la librería original (`raylib`, `sqlite`, `webui`).
- Nunca se presenta como librería pura.
- Documenta propiedad de memoria, nulabilidad, hilos, callbacks, errores
  nativos, partes `unsafe` y plataformas.
- Fija la versión/checksum del upstream en `[binding]`; `pengu audit` verifica
  el árbol vendorizado y los `.d.pengu` generados, y distingue el checksum
  declarativo cuando no hay fuente vendorizada.
- No promete seguridad sobre el código nativo.
- No usa scripts de instalación.
- Un binding opcional es un paquete independiente: una familia pura no lo
  declara como dependencia y el nativo solo entra si el proyecto declara el
  binding.

### Nombres

- Puras de F10: `bruma` (JSON/TOML/CSV), `sello` (criptografía), `eco` (logs),
  `vela` (configuración).
- Puras de F11.A: `tinta` (HTTP), `umbral` (routing), `faro` (observabilidad).
- Desde F11.B, `tinta` y `umbral` son híbridos: conservan la API pura, pero
  `tinta` aporta el transporte nativo y `umbral` la capa de servidor que depende
  de él. `faro` sigue puro y no depende de `tinta` ni de `umbral`.
- Bindings: nombre upstream. Las capacidades oficiales usan el sufijo
  documentado `familia-capacidad` (`bruma-yaml`, `sello-tls`, `sello-aes`,
  `sello-sign`) y nunca se presentan como puras.
- Híbridos: nombre mágico si la API pública es pura; nombre upstream si la API
  pública expone el binding. La documentación debe decirlo sin ambigüedad.

### Fase 11.B.0 — contrato de `tinta` completa

- `tinta` es una sola librería: no se crea `tinta-core` ni paquetes paralelos
  para tipos o transporte.
- El cliente C++ es bloqueante con event loop interno; el servidor C++ usa
  event loop y pool de workers. No se añade `async/await` a C++.
- El servidor HTTP es solo C++. El backend JavaScript ofrece cliente con
  `fetch`/`Promise`; las APIs de servidor responden `E0812`.
- La capa nativa usa upstreams fijados y auditados. La metadata
  `[binding.upstreams.<id>]` declara versión, licencia y checksum por upstream;
  no se acepta un checksum agregado que oculte varios.
- `Zlib` es una licencia permitida desde F11.B.0. GPL/AGPL/LGPL/MPL/SSPL siguen
  rechazadas; Zstandard se usa solo como `BSD-3-Clause`.
- B.0 es documental: no implementa sockets, TLS, wire HTTP, servidores ni
  código nativo. B.1 abre la implementación.

## 8. Investigar y reparar errores

1. Reproduce el fallo con un programa `.pengu` mínimo, fuera de tests si hace
   falta (`/tmp/opencode` es el directorio temporal preferido).
2. Ejecuta `pengu check`, luego `pengu run` y, si el backend falla, conserva el
   stderr y el código C++/JS generado. No ocultes errores del compilador.
3. Distingue checker, codegen C++, codegen JS, runtime, CLI, LSP, paquetes o
   FFI. El dueño del fallo determina el test que debe añadirse.
4. Añade primero un test que falle. Después corrige. Si la garantía es de
   runtime, ejecuta el binario; que el checker acepte algo no demuestra que sea
   seguro.
5. Ejecuta el test focalizado, luego `bun run typecheck`, `bun run test:docs` y
   la suite completa o los shards de CI.
6. No dejes un test desactivado, un `TODO` huérfano ni una salida de error
   silenciada. Si no puedes cerrar el fallo, dilo explícitamente.

## 9. Añadir contenido

### Lenguaje

Un cambio de sintaxis o semántica toca, según el caso:

- `src/frontend/` (lexer/parser/AST);
- `src/semantic/` (tipos, checker, diagnósticos);
- `src/codegen/cpp_*` y `src/codegen/js_*`;
- `src/lsp/` y `src/formatter/`;
- `tests/conformance/`, `tests/checker/`, `tests/e2e/`;
- `docs/cheatsheet.md`, `docs/errors.md` y `CHANGELOG.md`.

No añadas una feature sin decisión explícita sobre paridad JS o divergencia
documentada.

### Biblioteca estándar

- Implementa en `std/` y, si aplica, `std/js/`.
- Añade tests en `tests/std/` y paridad/divergencia JS.
- Regenera `docs/stdlib_api.md` y `docs/stdlib_js.md` con los scripts; no los
  edites a mano.
- Mantén la API pequeña, documentada y sin globals.

### Librería pura

- Sigue `docs/libraries.md`.
- Plantilla `pengu new lib`, sin código nativo, sin `extern` público y sin
  `unsafe` público.
- Incluye README, API docs, ejemplos, tests, benchmarks y casos adversariales.
- Nombre del grimorio o propuesta aprobada.

### Binding o híbrido

- Usa `.d.pengu`, bindgen/ts-bindgen y fija versión/checksum.
- Documenta ownership, nullabilidad, hilos, callbacks y errores nativos.
- Añade pruebas de ABI (`sizeof`/`alignof`/`offsetof`) y de ciclo de vida.
- No uses scripts de instalación.
- No presentes el binding como librería pura.

### Paquetes

- Manifiesto y lock en `src/project/manifest.ts` y `src/packages/`.
- Dependencias Git con `ref` o `version`; nunca ambas.
- Registro estático local con `pengu publish`/`pengu yank`; sin servidor todavía.
- `pengu audit` debe seguir verificando manifiesto, lock y checksums.

## 10. Tests que acompañan a un cambio

Todo cambio de comportamiento necesita, según el caso:

- un test unitario en `tests/` que falle antes y pase después;
- un caso de conformance si toca sintaxis, tipos o codegen;
- un e2e si toca CLI, paquetes, FFI, LSP o ejecución real;
- una prueba de seguridad adversarial si toca memoria, `unsafe`, closures,
  hilos, aritmética o FFI;
- compilación C++ con `-Wall -Wextra` sin warnings nuevos;
- paridad JS o una divergencia añadida a `docs/javascript.md`;
- un snippet marcado `<!-- compile -->` si el cambio se documenta;
- una prueba de formato/idempotencia si toca el formatter.

Un test que solo comprueba que el checker acepta algo no demuestra que el
programa sea seguro: ejecuta el binario cuando la garantía sea de runtime.

## 11. Documentación

Actualiza en el mismo cambio:

- `docs/cheatsheet.md` si cambia sintaxis, semántica o una garantía;
- `docs/errors.md` si aparece o cambia un código;
- `docs/libraries.md` si cambia la política de ecosistema;
- `docs/ffi.md`, `docs/javascript.md`, `docs/packages.md`, `docs/lsp.md`,
  `docs/testing.md`, `docs/api_docs.md`, `docs/releases.md` o
  `docs/templates.md` si cambia su contrato;
- `CHANGELOG.md` con una entrada bajo el encabezado de la fase o del cambio;
- `README.md` si cambia el recorrido de inicio o la versión.

`docs/stdlib_api.md` y `docs/stdlib_js.md` se generan con
`bun run scripts/gen_stdlib_docs.ts` y `bun run scripts/gen_stdlib_js_docs.ts`;
no se editan a mano. `src/project/std_bundle.ts` se genera con
`bun run embed:std`.

## 12. Cierre de fase

Una fase no termina cuando “compila”. Termina cuando:

1. `bun run typecheck` pasa;
2. `bun run test:docs` pasa;
3. la suite completa pasa (o CI la pasa en los cuatro shards);
4. no hay `TODO` huérfano ni documentación que contradiga el código;
5. `CHANGELOG.md` y la documentación afectada están actualizados;
6. el cambio está en un commit con prefijo (`compiler:`, `checker:`,
   `codegen:`, `runtime:`, `cli:`, `lsp:`, `formatter:`, `packages:`,
   `bindgen:`, `tsbindgen:`, `std:`, `docs:`, `tests:`, `ci:`);
7. el commit está en `main` y se ha hecho push;
8. CI está verde en GitHub.

Si algo de esto no se puede cumplir, se dice explícitamente; no se finge que
la fase está cerrada.

## 13. FFI y bindings

- `extern "C"` es una frontera de confianza: C puede retener punteros y violar
  las reglas de PenguScript.
- `raw<T>` exige `unsafe` para crear y desreferenciar.
- Los callbacks solo aceptan funciones de nivel superior o `const`; las
  closures con capturas se rechazan.
- Documenta ownership, nullabilidad, hilos, callbacks, errores y plataformas.
- Fija versión/checksum del upstream en `[binding]`, verifica con `pengu
  audit` y comprueba el ABI.
- No hay scripts de instalación.
- No prometas seguridad sobre el código nativo; la promesa es sobre la parte
  PenguScript y la frontera documentada. El contrato operativo y sus límites
  están en `docs/bindings.md`.

## 14. Definición de “listo para librerías satélite / 1.0”

Antes de promocionar PenguScript para librerías de terceros:

- el código seguro no puede producir UB ni traps no diagnosticados;
- referencias, closures, hilos, aritmética y FFI tienen reglas explícitas y
  tests adversariales;
- existen `pengu test`, `pengu doc`, `pengu audit`, semver y registro local;
- hay versiones y releases claras, CI Linux/macOS/Windows con límites
  documentados y paquetes reproducibles;
- la API de una librería se puede documentar y consumir sin leer el codegen;
- las librerías puras no exponen `unsafe`/`raw`/`extern` público;
- los bindings documentan su frontera nativa y no se disfrazan de puros;
- el formatter es estable, hay política de deprecación y benchmarks
  reproducibles;
- se decide explícitamente si el registro remoto y las firmas entran en 1.0.

## 15. Regla final

Si tienes que elegir entre una feature nueva y una garantía existente, elige la
garantía. PenguScript no compite por cantidad de keywords: compite por escribir
programas serios sin mentir sobre su seguridad.
