# Librerías y bindings de PenguScript

Estado: **F8, constitución del ecosistema**. Este documento define qué se
considera una librería pura, un binding y una capa híbrida, cómo se nombran y
qué debe demostrar cada una antes de publicarse.

No es una lista de deseos. Es el contrato que deben cumplir las librerías
oficiales y la guía que deben seguir las de terceros.

## 1. Principio

Portar una librería a PenguScript es una inversión, no un objetivo.

- Si la API es manejable y la seguridad o la ergonomía mejoran, se porta.
- Si la librería es enorme, profesional, madura o depende de ABI nativa, se
  hace un binding.
- Si hace falta un núcleo nativo para rendir, pero la API puede ser idiomática,
  se hace una capa híbrida explícita.

Un port incompleto, lento o peor probado que el original es peor que un binding
honesto. Un binding que se presenta como puro es peor que ambos.

## 2. Decisión: portar, bindear o híbrido

Antes de escribir código, la librería debe tener una decisión registrada.

| Pregunta | Si la respuesta es sí | Consecuencia |
| --- | --- | --- |
| ¿La API cabe en un puñado de módulos y tipos? | sí | Candidata a port puro |
| ¿La seguridad de PenguScript elimina una clase de bugs real? | sí | Favorece el port puro |
| ¿El rendimiento depende de SIMD, GPU, kernel o una ABI concreta? | sí | Favorece binding o híbrido |
| ¿El upstream es enorme, activo y con años de casos límite? | sí | Binding primero |
| ¿Un port razonable podría pasar la batería de tests del upstream? | no | No portar todavía |
| ¿Hay un mantenedor dispuesto a owns del port y sus benchmarks? | no | No publicar |

### Árbol de decisión

1. ¿La librería es una utilidad pequeña, estable y con una API acotada?
   → **port puro**.
2. ¿La librería es grande, profesional, con ABI nativa o rendimiento extremo?
   → **binding**.
3. ¿Necesitamos el núcleo nativo pero queremos una API PenguScript cómoda?
   → **híbrido explícito**.
4. ¿No hay mantenedor, tests ni benchmarks?
   → **no se publica**.

No se acepta “lo portamos porque Rust lo tiene”. La pregunta es qué problema
de seguridad, DX o rendimiento resuelve y a qué coste de mantenimiento.

## 3. Contratos

### 3.1 Librería pura

Una librería pura usa `kind = "pengu"` y cumple:

- No contiene código nativo, `c_sources` ni `[native]`.
- No expone `extern` en su API pública.
- No obliga al usuario a escribir `unsafe` ni a manejar `raw<T>`.
- El código seguro del usuario no puede producir UB.
- Puede usar `unsafe` internamente solo si está justificado, aislado, probado y
  documentado; nunca como escape de una API pública.
- Tiene tests unitarios, de conformidad, adversariales y de integración.
- Tiene benchmarks reproducibles cuando promete rendimiento.
- Tiene documentación de API generada con `pengu doc`.
- Tiene ejemplos ejecutables y un README que explica el problema, no solo la
  sintaxis.
- Tiene un nombre mágico y un `realm` con el mismo nombre.

Una librería pura no puede ser un wrapper de una librería nativa disfrazado.

### 3.2 Binding

Un binding usa `kind = "cpp"`, `"js"` o `"hybrid"` y cumple:

- Conserva el nombre del upstream (`raylib`, `raygui`, `webui`, `sqlite`,
  `libcurl`, etc.). No se disfraza de librería pura.
- Declara la versión y el checksum del upstream que envuelve en `[binding]`
  (ver [`docs/bindings.md`](bindings.md)).
- Documenta:
  - propiedad y vida de la memoria;
  - nulabilidad y errores nativos;
  - hilos y callbacks;
  - qué partes son `unsafe`;
  - plataformas soportadas y limitaciones;
  - cómo se actualiza el binding.
- No ejecuta scripts de instalación.
- No promete seguridad sobre el código nativo.
- Puede ofrecer una API ergonómica, pero no puede ocultar que hay una frontera
  nativa.
- Tiene tests de ciclo de vida, callbacks, buffers, errores y plataformas.

Un binding honesto es preferible a un port malo. Un binding que oculta su
naturaleza no es aceptable. El contrato operativo de esta sección —fijación del
upstream, reproducibilidad, ABI, propiedad, callbacks y límites— está en
[`docs/bindings.md`](bindings.md).

### 3.3 Híbrido

Un híbrido usa `kind = "hybrid"` y cumple:

- Separa explícitamente el núcleo nativo de la API PenguScript.
- Documenta qué módulo es nativo, por qué y con qué versión/checksum.
- No presenta el núcleo nativo como código seguro de PenguScript.
- Mantiene la API pública en PenguScript cuando sea posible.
- Tiene tests que cubren la frontera y las dos capas.

El híbrido no es una excusa para mezclar capas sin contrato.

## 4. Nombres

### 4.1 Librerías puras

Una librería pura debe tener:

- un nombre corto, en minúsculas, preferentemente un sustantivo mágico en
  español o neutro;
- un `realm` con exactamente el mismo nombre;
- una frase de propósito de una línea;
- un nombre que no sea una keyword del lenguaje (`rune`, `omen`,
  `enchanting`, `seal`, `echo`, etc.);
- un nombre que no sea el nombre de un upstream;
- una entrada en el grimorio oficial.

El nombre no sustituye a la documentación. `tinta` puede ser una librería HTTP,
pero su README debe decir “HTTP” en la primera línea.

### 4.2 Bindings

Los bindings conservan el nombre del upstream. Si hay colisión, se usa un
sufijo explícito y documentado, nunca un nombre mágico que sugiera que es puro.

### 4.3 Prohibiciones

- Un binding no puede llamarse como una librería pura.
- Una librería pura no puede llamarse como un upstream.
- No se reservan nombres por intuición ni por squatting.
- No se aceptan nombres que oculten el dominio o el coste de mantenimiento.

## 5. Grimorio inicial

El grimorio es una lista curada de nombres puros aprobados. Es una convención
y una revisión humana, no una validación lingüística automática.

| Nombre | Dominio propuesto | Estado |
| --- | --- | --- |
| `tinta` | HTTP / cliente y servidor | Propuesto |
| `bruma` | JSON / serialización | Propuesto |
| `sello` | Criptografía / firmas | Propuesto |
| `eco` | Logs / eventos | Propuesto |
| `umbral` | Routing / middleware | Propuesto |
| `vela` | Configuración | Propuesto |
| `faro` | Observabilidad / métricas | Propuesto |

Los nombres se reservan solo cuando hay un mantenedor, un alcance y un plan de
tests. Una propuesta de nombre no es una librería.

`pengu publish` debe avisar si una librería pura no está en el grimorio. El
aviso no sustituye a la revisión; el registro no es un juez lingüístico.

## 6. Reglas de API pública

- Todo es público por defecto; `_` es solo convención.
- No hay clases ni globals implícitas.
- Una librería pura no expone `raw<T>`, `unsafe` ni `extern` como parte de su
  contrato normal.
- Una operación que puede fallar devuelve `T?` o un error explícito; no hay
  excepciones del lenguaje.
- Los errores usan códigos estables y mensajes accionables en español.
- Los callbacks con captura se rechazan en la frontera C.
- Los bindings documentan la propiedad de cada puntero y cada buffer.
- Ninguna API nueva puede ser una caja negra: debe estar en la cheatsheet, en
  los tests y en la documentación.

## 7. Calidad mínima

Antes de publicar:

- tests unitarios y de conformidad;
- tests adversariales de seguridad si toca memoria, FFI, hilos o aritmética;
- tests e2e de instalación y ejecución;
- benchmarks reproducibles si promete rendimiento;
- documentación de API generada con `pengu doc`;
- ejemplos ejecutables;
- checksum reproducible en el registro;
- CI en Linux, macOS y Windows, con las limitaciones documentadas;
- revisión de nombres y de contrato.

Un README con un ejemplo que no compila no es documentación.

## 8. Revisión de admisión

Checklist para aceptar una librería en el ecosistema:

- [ ] Decisión registrada: pura, binding o híbrida.
- [ ] Mantenedor identificado.
- [ ] Nombre conforme a este documento.
- [ ] Licencia compatible y upstream citado.
- [ ] Versión y checksum fijados.
- [ ] Sin scripts de instalación.
- [ ] Tests y benchmarks presentes.
- [ ] Documentación de límites y partes `unsafe`.
- [ ] `pengu audit` limpio.
- [ ] CI verde.

## 9. Roadmap

- **F8 — Constitución del ecosistema**: este documento, `AGENTS.md`, grimorio,
  plantilla de librería y guardarraíles de revisión.
- **F9 — Puentes confiables**: bindgen/ts-bindgen reproducibles, ABI,
  callbacks, buffers, versiones fijadas y pruebas de raylib/WebUI.
- **F10 — Grimorio nativo**: tres librerías puras con tests, benchmarks, API
  docs y sin `unsafe` público.
- **F11 — Bindings profesionales**: tres bindings con ciclo de vida, callbacks,
  errores y plataformas documentadas.
- **F12 — Puerta 1.0**: test/doc/audit/semver/registro, CI multiplataforma,
  política de versiones y deprecación, FFI documentada y benchmarks
  reproducibles.

## 10. Decisiones abiertas

- ¿El grimorio debe ser una lista cerrada o una revisión con aviso?
- ¿Se permite `unsafe` interno en librerías puras? ¿Con qué auditoría?
- ¿Cuáles son las tres primeras librerías puras?
- ¿Cuáles son los tres primeros bindings profesionales?
- ¿El registro remoto y las firmas entran en 1.0 o después?

## 11. Reglas duras

- No se porta solo porque la librería exista.
- No se presenta un binding como librería pura.
- No se usa el nombre de un upstream para una librería pura.
- No se publica un port sin tests, docs, benchmarks y mantenedor.
- No se publica un binding sin documentar memoria, hilos, callbacks y errores.
- No se promete seguridad sobre código nativo.
- No se ejecutan scripts de instalación.
- No se acepta squatting de nombres en el grimorio.
