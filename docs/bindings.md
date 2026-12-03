# Bindings confiables

Estado: **F9, contrato de confianza de los puentes**. Este documento define qué
debe demostrar un binding de PenguScript antes de considerarse confiable. No
sustituye a `docs/ffi.md`, que explica la mecánica de `.d.pengu`, `pengu
bindgen` y el codegen; aquí se fija qué se puede prometer, qué no y cómo se
verifica.

Un binding es una frontera de confianza: el código nativo puede retener
punteros, violar sus propias reglas o cambiar de comportamiento entre versiones.
La promesa de PenguScript alcanza al código PenguScript y a la frontera
documentada, nunca al interior de la biblioteca nativa.

## 1. Qué promete un binding

Un binding confiable se compromete a:

- fijar el nombre, la versión y, cuando exista, el checksum del upstream;
- generar un `.d.pengu` reproducible y verificable con `pengu bindgen --check`;
- probar el ABI que cruza la frontera (`sizeof`, `alignof`, `offsetof`);
- documentar propiedad, vida, nulabilidad, callbacks, buffers y errores;
- marcar explícitamente la parte `unsafe`;
- declarar plataformas, compilador y versión nativa probadas;
- no ejecutar scripts de instalación.

No promete:

- que el código C/C++ sea seguro o esté libre de UB;
- que la biblioteca nativa no retenga punteros después de una llamada;
- que el layout de bitfields sea idéntico en todos los compiladores;
- que una versión distinta del upstream mantenga la misma ABI;
- que el binding sea una librería pura de PenguScript.

Un binding que oculta su frontera nativa no es confiable, aunque compile.

## 2. Identidad y fijación del upstream

Todo binding debe declarar, en su README y en su manifiesto cuando el campo
exista:

- **nombre upstream exacto** (`raylib`, `raygui`, `sqlite`, `webui`…), sin
  rebautizarlo como librería pura;
- **versión o tag** del upstream que se enlaza;
- **checksum** del tarball, cabecera o artefacto cuando el upstream lo publique;
- **origen** (URL, commit o paquete del sistema) y **subpath** si aplica;
- **plataformas y compiladores** probados;
- **flags** necesarios (`-DRAYGUI_IMPLEMENTATION`, `-I`, `--link`…).

El paquete debe usar `kind = "cpp"`, `"js"` o `"hybrid"`; nunca `"pengu"`. Una
dependencia Git se fija con `ref` o `version` en `pengu.toml`, y `pengu.lock`
guarda el commit y el checksum del árbol del paquete. Eso protege el contenido
del binding, no la cabecera ni la biblioteca nativa del sistema.

### Estado real y límite conocido

Hoy el manifiesto **no tiene** una tabla `[binding]` ni campos para versión o
checksum del upstream. `pengu audit` verifica el lock y los checkouts de
dependencias, no la cabecera nativa. El checksum del registro cubre el árbol del
paquete publicado, no el upstream que ese paquete enlaza.

Por tanto, la fijación del upstream es una **convención documentada**:

1. se escribe en el README del binding;
2. se fija la dependencia del propio binding en `pengu.toml`/`pengu.lock`;
3. el `.d.pengu` generado se compromete y se valida con `--check` en CI;
4. no se inventa un campo de manifiesto que el compilador todavía no valida.

Cuando exista un formato validado para versión/checksum del upstream, este
documento y `docs/packages.md` deben actualizarse juntos.

## 3. `.d.pengu` reproducible y `bindgen --check`

El archivo generado es parte del contrato, no un artefacto desechable:

- se genera desde una cabecera concreta y se **compromete en el repositorio**;
- dos ejecuciones con la misma cabecera, clang, plataforma, `--realm`,
  `--link`, `--base` y `--base-module` deben producir **bytes idénticos**;
- el archivo lleva la cabecera de origen y una línea
  `-- Plataforma: <os> <arch> (LP64)`;
- `pengu bindgen <cabecera> --out <archivo.d.pengu> --check` regenera en
  memoria, no escribe y sale con código 1 si el archivo no existe, está
  desactualizado o se generó en otra plataforma;
- el informe final lista funciones, constantes y omisiones con su motivo.

La reproducibilidad se prueba en
`tests/bindgen/reproducibility.test.ts`: el fixture
`tests/fixtures/native/bridge.h` mezcla callback, buffer `char *`, unión,
struct, bitfields, array y constantes; el test ejecuta bindgen dos veces y
compara el texto byte a byte, y después manipula el `.d.pengu` para comprobar
que `--check` detecta la deriva sin reescribirlo.

`pengu ts-bindgen` sigue la misma regla para el catálogo del navegador: salida
determinista y `--check`. Su frontera no es ABI de C, sino objetos del host
JavaScript; los límites están en `docs/javascript.md`.

## 4. Sondas de ABI

Cada binding debe probar el ABI de los tipos que cruzan por valor o por
referencia. La sonda no es opcional: que el checker acepte una firma no
demuestra que el layout coincida con el compilador nativo.

Patrón mínimo, ya usado por `tests/bindgen/abi.test.ts`:

1. un programa C/C++ imprime `sizeof`, `alignof` y `offsetof` de los tipos
   relevantes;
2. un programa PenguScript declara los mismos tipos y llama a `pengu size
   --fields` para medir bytes, alineación y desplazamientos;
3. el test compara ambos resultados;
4. además, se cruza una llamada real por valor en ambos sentidos.

El fixture debe incluir, cuando el binding los use:

- structs con campos primitivos, arrays y otros structs;
- uniones (`meld`);
- bitfields (`bits N`);
- enums y typedefs;
- callbacks con la firma exacta.

Reglas vigentes:

- `array<T, N>` comparte layout con `T[N]`;
- un `rune` sigue el orden y la alineación de C++;
- un `meld` usa el tamaño del miembro mayor y la alineación máxima;
- los enums usan `enum class` con el tipo declarado (`int`, `uint64_t` o
  `flags`);
- los bitfields tienen layout *implementation-defined*; la paridad está
  verificada con GCC/Clang en LP64, no con MSVC;
- `long` se traduce a `int64_t` en LP64 y `unsigned long` a `uint64_t`;
- los agregados anónimos que no se pueden reproducir se omiten y se reportan.

Si un binding solo se publica para Linux x86-64, debe decirlo. Un `.d.pengu`
generado en otra plataforma no se considera verificado hasta regenerarlo y
repetir las sondas allí.

## 5. Propiedad, vida y nulabilidad

La documentación del binding debe responder, para cada puntero o buffer:

- **quién asigna** y **quién libera**;
- **cuánto vive** el valor y si la biblioteca puede retenerlo;
- **si puede ser `nullptr`** y qué significa;
- **si la función lo muta** o solo lo lee;
- **qué pasa si la llamada falla**.

Reglas del lenguaje:

- `raw<T>` es un puntero sin comprobaciones: se crea con `raw<T>(ref(x))` o
  `nullptr` y se desreferencia dentro de `unsafe`;
- `ref<T>` es una referencia C++ (`T&`) y no demuestra que el préstamo dure lo
  suficiente;
- un retorno `string` se convierte desde `const char*`, y `NULL` se lee como
  cadena vacía;
- un `char*` de retorno sigue como `raw<char>` porque la propiedad es de la
  biblioteca;
- un `char*` dentro de un callback o de un campo de `rune` sigue como
  `raw<char>`;
- PenguScript no libera automáticamente memoria nativa.

Un binding no puede afirmar que un préstamo es seguro solo porque `E0605`
acepte su origen. La duración real es responsabilidad del contrato documentado
y del código nativo.

## 6. Callbacks y capturas

Un callback solo puede ser:

- una función de nivel superior con la firma exacta; o
- un `const` de nivel superior con la firma exacta; o
- `nullptr`.

No cruza una closure con capturas ni un valor local de tipo `function<...>`.
El codegen inserta un adaptador sin captura que respeta la ABI C y convierte
`string`/`const char*`.

El binding debe documentar:

- si el callback se llama durante la llamada o más tarde;
- si la biblioteca guarda el puntero y durante cuánto tiempo;
- en qué hilo se invoca;
- qué pasa si el callback lanza o falla;
- si se puede pasar `nullptr` y qué efecto tiene.

No hay trampolines: si la biblioteca nativa necesita un cierre C++, hace falta
una función C intermedia. Un callback que la biblioteca retiene después de que
su contexto muera es un bug del binding, aunque el checker lo acepte.

## 7. Buffers, `char *` y `ffi::CString`

Un `char *` escribible en un parámetro de función externa se traduce a
`mut buffer: ref<ffi::CString>`:

- el llamador crea el buffer con `ffi::cstring(texto, capacidad)`;
- el `mut ref(buffer)` expresa que C puede escribir;
- el codegen pasa `.ptr()` sin exigir `unsafe` en el sitio de uso;
- `ffi::CString` guarda un `vector<char>` terminado en NUL y ofrece `ptr()`,
  `text()`, `len()`, `capacity()`, `clear()` y `set()`.

Un `const char *` de entrada cruza como `string`. Un `char *` de retorno o
dentro de un callback/campo cruza como `raw<char>`.

El binding debe documentar la capacidad mínima, si C escribe el terminador NUL,
si trunca, si devuelve longitud y quién es dueño del resultado. Un buffer
demasiado pequeño es un error del contrato, no algo que el checker pueda
detectar.

## 8. Frontera `unsafe` explícita

La frontera debe verse en la API:

- `raw<T>` exige `unsafe` para crearse y desreferenciarse;
- leer un campo de `meld` exige `unsafe`;
- los punteros que C crea o retiene no se pueden validar desde PenguScript;
- una función externa puede escribir en memoria que el binding no controla.

Un binding puede exponer `raw<T>`, `unsafe` o funciones que requieren cuidado;
lo que no puede es presentar esa superficie como si fuera segura. La parte
PenguScript debe ser explicable, y cada requisito de `unsafe` debe tener una
nota que diga por qué y qué invariantes debe mantener el llamador.

## 9. Plataformas y documentación de versión

El README de un binding debe incluir una tabla o lista con:

- upstream, versión/tag y checksum;
- sistema operativo, arquitectura y compilador probados;
- versión de la biblioteca nativa y cómo se instaló (paquete del sistema,
  artefacto del proyecto, etc.);
- flags de compilación y enlace;
- limitaciones conocidas (bitfields en MSVC, callbacks en hilos, símbolos
  ausentes, plataformas no probadas);
- comandos exactos para regenerar los enlaces y ejecutar las pruebas.

El `.d.pengu` generado anota la plataforma de generación. `--check` avisa si
el archivo se generó en otra. Eso no sustituye a probar el binding en esa
plataforma: solo evita comparar artefactos incompatibles.

## 10. Verificación mínima

Antes de publicar o actualizar un binding:

```sh
# 1. Regenerar y comprobar que el archivo comprometido sigue al día.
pengu bindgen cabecera.h --realm nombre --link biblioteca \
  --out bindings/nombre/nombre.d.pengu --check

# 2. Reproducibilidad y deriva del generador.
bun test tests/bindgen/reproducibility.test.ts

# 3. ABI y cruce real de llamadas.
bun test tests/bindgen/abi.test.ts

# 4. Checker, compilación y ejecución real del ejemplo o e2e.
pengu check examples/<binding>/main.pengu
pengu run examples/<binding>/main.pengu

# 5. Cierre de fase.
bun run typecheck
bun run test:docs
bun run test
```

Además:

- no se ejecutan scripts de instalación del upstream;
- no se publica con CI en rojo;
- no se ocultan warnings del compilador C/C++;
- no se acepta un binding sin pruebas de ciclo de vida, callbacks, buffers,
  errores y plataforma.

## 11. Límites actuales

- No hay campos de manifiesto para versión/checksum del upstream; ver §2.
- `pengu audit` no inspecciona cabeceras nativas ni ABI.
- Las sondas de ABI se escriben a mano por binding; no hay generación
  automática de sondas para cualquier cabecera.
- El layout de bitfields es *implementation-defined* y solo está verificado en
  GCC/Clang LP64.
- `ts-bindgen` comparte la reproducibilidad y `--check`, pero su contrato es de
  objetos del host JavaScript, no de ABI de C.
- No hay firma criptográfica de binarios nativos ni verificación de símbolos de
  una `.so`/`.dll` ya compilada.

Estos límites no se tapan con documentación optimista: si una garantía no está
implementada, se dice.

## 12. Referencias

- [`docs/ffi.md`](ffi.md): mecánica de `.d.pengu`, `pengu bindgen`, ABI,
  punteros y buffers.
- [`docs/libraries.md`](libraries.md): decisión entre librería pura, binding e
  híbrido, nombres y admisión.
- [`docs/javascript.md`](javascript.md): backend JavaScript y `ts-bindgen`.
- [`docs/packages.md`](packages.md): manifiesto, lock, checksums y registro.
- [`docs/errors.md`](errors.md): códigos de diagnóstico estables.
- `tests/bindgen/reproducibility.test.ts`: reproducibilidad y `--check`.
- `tests/bindgen/abi.test.ts`: sondas `sizeof`/`alignof`/`offsetof`.
