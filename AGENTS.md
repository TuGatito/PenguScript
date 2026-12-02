# AGENTS.md — contrato de trabajo de PenguScript

Este archivo es para cualquier agente o colaborador que toque el repositorio.
No describe aspiraciones: describe cómo se trabaja aquí y qué no se acepta.

## 1. Producto y contrato

PenguScript es un lenguaje con sintaxis indentada, tipado estático, sin clases
y sin globales implícitas. Compila a C++20 (backend principal) y a JavaScript
ESM (web). El objetivo es escribir aplicaciones serias con seguridad y rapidez,
sin el coste de un borrow checker al estilo Rust.

La personalidad no se negocia:

- sintaxis mágica y legible al estilo CoffeeScript/MoonScript;
- cero cajas negras: cada regla debe ser explicable y documentada;
- minimalismo: no se añade una función solo porque otro lenguaje la tenga;
- seguridad sin annotations de lifetimes;
- el código seguro no puede producir comportamiento indefinido (UB).

Si una garantía no está implementada, la documentación lo dice. Una promesa
falsa de seguridad es un bug crítico, no un detalle de redacción.

## 2. Fuentes de verdad

Antes de cambiar algo, lee lo que ya existe:

1. `docs/cheatsheet.md` — especificación del lenguaje 0.2.0 y estado real del
   toolchain 0.1.0. Las secciones **Estado en 0.1.0** son las que describen lo
   implementado.
2. `docs/errors.md` — catálogo de códigos estables. No inventes códigos.
3. `docs/ffi.md`, `docs/javascript.md`, `docs/packages.md`, `docs/lsp.md`,
   `docs/templates.md` — contratos de cada superficie.
4. `src/version.ts` — fuente única de `VERSION` y `LANGUAGE_VERSION`.
5. `CHANGELOG.md` — historia y formato de cambios.

Si el código y la documentación discrepan, primero reproduce el
comportamiento real. Después decide si corriges el código o la documentación;
nunca dejes la discrepancia sin dueño.

## 3. Mapa del repositorio

- `src/frontend/` — lexer, parser y AST. La indentación es sintaxis.
- `src/semantic/` — checker, tipos, módulos, realms, préstamos léxicos,
  `E060x` y `E07xx`. Aquí viven las garantías.
- `src/codegen/` — C++20 (`cpp_*`, `runtime_source.ts`) y JS
  (`js_*`, `runtime_source_js.ts`). Todo cambio semántico debe tener paridad o
  una divergencia documentada.
- `src/driver/` — análisis, caché, toolchain, build/run nativo y JS.
- `src/cli/` — comandos, ayuda, argumentos y errores de usuario.
- `src/lsp/` — servidor de lenguaje y navegación.
- `src/formatter/` — formato de tokens.
- `src/project/` y `src/packages/` — manifiesto, lock, Git, capas nativas.
- `src/bindgen/` y `src/tsbindgen/` — puentes C/C++ y TypeScript.
- `std/` — biblioteca estándar; `std/js/` — superficie web.
- `tests/` — unitarios, conformance, e2e, regresión, LSP, paquetes y docs.
- `examples/` — programas que deben compilar y ejecutarse.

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
bun run src/main.ts build <archivo.pengu> --target cpp|js
bun run src/main.ts fmt --check <archivo|dir>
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
- Los diagnósticos van en español, con código estable y al menos una nota
  accionable cuando el error no sea obvio.
- No silencies errores de C++, JS, procesos o red. Si un backend falla, el
  usuario debe ver el diagnóstico y el stderr relevante.
- No añadas dependencias si la biblioteca estándar de Bun/Node resuelve el
  problema.

## 6. Prohibiciones

- No clases en el lenguaje. En el compilador no introduzcas jerarquías de
  clases: usa funciones y datos; las clases `Error` existentes son la única
  excepción puntual.
- No globales implícitas ni estado compartido sin `static mut` + `unsafe`.
- No cajas negras: nada de magia que no esté en la cheatsheet y en un test.
- No deuda técnica: nada de `TODO` huérfano, código muerto, flags sin usar,
  ramas “temporales” o tests desactivados sin issue.
- No prometas seguridad no implementada. En particular, a día de hoy:
  - `thread` aplica una comprobación estructural conservadora de capturas
    (`E0609`): valores copiables sin estado mutable compartido, y `shared<T>`
    solo para `atomic`/`mutex`/`shared_mutex`/`condition_variable`. No existen
    `Send`/`Sync` como nombres ni se analizan globales, cuerpos de funciones de
    nivel superior o bibliotecas nativas;
  - las closures capturan **por copia**; capturar `ref<T>`, `@`, un valor no
    copiable o una rune con destructor propio es `E0607`, y mutar una captura
    es `E0608`. La captura por referencia y los valores move-only requieren una
    fase posterior;
  - `E0605` comprueba el **origen** de una referencia (retorno local, campo o
    contenedor), pero no demuestra que el préstamo dure lo suficiente; las
    funciones `unsafe` y los `extern` siguen siendo escapatorias explícitas.
- No añadas `[&]` a mano en codegen nuevo. Las IIFEs internas del generador
  pueden usarlo; las lambdas del usuario deben llevar su lista explícita.
- No emitas `std::hash` incondicional para un `rune` con campos no hashables.
- No ejecutes scripts de instalación de paquetes ni publiques con CI en rojo.
- No cambies la sintaxis para “modernizar” sin justificar el problema de
  seguridad o de DX, el coste de complejidad y el impacto en el minimalismo.

## 7. Tests que acompañan a un cambio

Todo cambio de comportamiento necesita, según el caso:

- un test unitario en `tests/` que falle antes y pase después;
- un caso de conformance si toca sintaxis, tipos o codegen;
- un e2e si toca CLI, paquetes, FFI, LSP o ejecución real;
- una prueba de seguridad adversarial si toca memoria, `unsafe`, closures,
  hilos, aritmética o FFI;
- compilación C++ con `-Wall -Wextra` sin warnings nuevos;
- paridad JS o una divergencia añadida a `docs/javascript.md`;
- un snippet marcado `<!-- compile -->` si el cambio se documenta.

Un test que solo comprueba que el checker acepta algo no demuestra que el
programa sea seguro: ejecuta el binario cuando la garantía sea de runtime.

## 8. Documentación

Actualiza en el mismo cambio:

- `docs/cheatsheet.md` si cambia sintaxis, semántica o una garantía;
- `docs/errors.md` si aparece o cambia un código;
- `docs/ffi.md`, `docs/javascript.md`, `docs/packages.md`, `docs/lsp.md` o
  `docs/templates.md` si cambia su contrato;
- `CHANGELOG.md` con una entrada bajo el encabezado de la fase o del cambio;
- `README.md` si cambia el recorrido de inicio o la versión.

`docs/stdlib_api.md` y `docs/stdlib_js.md` se generan con
`bun run scripts/gen_stdlib_docs.ts` y `bun run scripts/gen_stdlib_js_docs.ts`;
no se editan a mano. `src/project/std_bundle.ts` se genera con
`bun run embed:std`.

## 9. Cierre de fase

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

## 10. Definición de “listo para librerías satélite”

Antes de promocionar PenguScript para librerías de terceros:

- el código seguro no puede producir UB ni traps no diagnosticados;
- referencias, closures, hilos, aritmética y FFI tienen reglas explícitas y
  tests adversariales;
- existe un runner `pengu test` y los ejemplos de la documentación se compilan;
- hay versiones y releases claras, CI multiplataforma y paquetes reproducibles;
- la API de una librería se puede documentar y consumir sin leer el codegen.
