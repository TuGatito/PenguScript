# Librerías y bindings de PenguScript

Estado: **F10.7 completado; F11.A completada; F11.B completada con la puerta
B.6f cerrada**. `tinta` es una sola librería híbrida: núcleo portable C++/JS y
transporte C++ con cliente y servidor HTTP/1.1, HTTP/2 y HTTP/3, TLS cliente y
servidor, mTLS, WebSocket RFC 6455, SSE, `multipart/form-data`, compresión
gzip/deflate/Brotli/Zstandard de cliente y de respuestas bufferizadas del
servidor, cookies, redirects, proxy HTTP y `CONNECT`, pool y multiplexación
HTTP/2, streaming de respuesta y de petición, hooks explícitos de observabilidad
y routing con `umbral`. B.6f cierra la puerta con la auditoría de cada gate, una
integración local determinista, un benchmark agregado, la decisión explícita
sobre c-ares y el handoff a F12. **Siguen fuera de F11.B**: handler concurrente,
reactor no bloqueante completo, DNS asíncrono con c-ares, multiplexación/pool/
0-RTT/migración/push/prioridades/mTLS de HTTP/3, streaming de respuesta y de
petición HTTP/3, WebSocket sobre HTTP/2/HTTP/3, compresión incremental de
respuestas y un servidor HTTP en JavaScript. Nada de eso se presenta como
implementado.

Las familias oficiales de este repositorio se importan con su nombre bajo `std/`
(`invoke "std/bruma"`, `invoke "std/tinta/cpp"`). No se copian a `std/`: el
compilador resuelve el paquete local de `packages/` y conserva su identidad
nativa. La stdlib real siempre gana si hay colisión de nombres. Los bindings y
librerías satélite externos no viven en `std/`: se importan por su alias de
dependencia (`invoke "raylib_penguscript/native/raylib.d"`).

F8 fijó la constitución
del ecosistema: qué es una librería pura, un binding y una capa híbrida. F10.0
clasifica las familias oficiales de la fase 10, su inclusión condicional y el
contrato de API. `bruma` existe como paquete `kind = "pengu"` en
`packages/bruma` con JSON, TOML, CSV y esquemas; `bruma-yaml` existe como
binding `kind = "cpp"` en `packages/bruma-yaml` sobre libyaml 0.2.5, con
límites, árbol vendorizado y auditoría. `sello` existe como paquete
`kind = "pengu"` en `packages/sello` con SHA-256/512/SHA3-256, HMAC, HKDF,
PBKDF2, comparación constante, borrado, entropía y UUID v4/v7. `sello-aes`
existe como binding `kind = "cpp"` en `packages/sello-aes` sobre EVP de
OpenSSL 3 (Apache-2.0), sin vendorizar, con vectores NIST y auditoría
declarativa. `sello-sign` existe como binding `kind = "cpp"` en
`packages/sello-sign` sobre Ed25519 de OpenSSL 3, con vectores RFC 8032 y
auditoría declarativa. `sello-tls` existe como binding `kind = "cpp"` en
`packages/sello-tls` con el cliente TLS bloqueante sobre OpenSSL 3, CA del
sistema o archivo PEM, SNI, verificación de nombre, TLS 1.2/1.3, ALPN opcional
y auditoría declarativa; el servidor TLS (`accept`, `PrivateKey`) queda fuera
de este corte. `eco` existe como paquete `kind = "pengu"` en `packages/eco` con
niveles, registros, campos, sinks de texto/JSON/archivo/memoria/multi y logger
explícito. `vela` existe como paquete `kind = "pengu"` en `packages/vela` con
capas, precedencia explícita, procedencia, entorno con nombres declarados,
argumentos, rutas escapadas y accesos tipados.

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
| `bruma` | JSON / TOML / CSV / serialización | Aprobado para F10 |
| `sello` | Criptografía / entropía / UUID | Aprobado para F10 |
| `eco` | Logs / eventos | Aprobado para F10 |
| `vela` | Configuración | Aprobado para F10 |
| `tinta` | HTTP / cliente y servidor | Aprobado para F11.A (núcleo puro); `kind = "hybrid"` desde F11.B |
| `umbral` | Routing / middleware | Aprobado para F11.A (puro); `kind = "hybrid"` desde F11.B |
| `faro` | Observabilidad / métricas | Aprobado para F11.A; puro también en F11.B |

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

## 9. Fase 10 — familias de paquetes oficiales

F10 entrega cuatro familias oficiales en este orden: **bruma → sello → eco →
vela**. `tinta`, `umbral` y `faro` no forman parte de F10: pasan a F11.

Esta sección es el contrato de F10.0. No implementa ninguna librería, no añade
código nativo y no crea diagnósticos nuevos. Cada API descrita aquí se
implementará en su corte correspondiente y no se anunciará como disponible
hasta que exista, tenga tests y pase la auditoría.

### 9.1 Tres capas que no se mezclan

| Capa | Ubicación | `kind` | Código nativo | Presencia | Ejemplos |
| --- | --- | --- | --- | --- | --- |
| Núcleo estándar | `std/` | no aplica | Solo runtime del compilador; nunca un upstream de terceros | Siempre embebido | `std/json`, `std/log`, `std/crypto` |
| Paquete oficial puro | Paquete separado | `pengu` | Ninguno | Opt-in | `bruma`, `sello`, `eco`, `vela` |
| Binding oficial | Paquete separado | `cpp`, `js` o `hybrid` | Upstream fijado y opcional | Opt-in | `bruma-yaml`, `sello-tls`, `sello-aes`, `sello-sign` |

El núcleo estándar no es el lugar para una librería de terceros. Un paquete
oficial puro no declara `[native]`, no expone `unsafe`, `raw<T>` ni `extern` en
su API y no depende de un binding. Un binding conserva la naturaleza nativa y
se documenta como tal.

La biblioteca estándar actual está embebida y no tiene *tree-shaking*. Por eso
las familias oficiales son paquetes separados: el usuario declara solo la
familia pura que necesita y, si la necesita, la capacidad nativa concreta. Un
paquete puro no arrastra el nativo de sus bindings.

### 9.2 Inclusión condicional

- El paquete puro (`bruma`, `sello`, `eco`, `vela`) no contiene `[native]`,
  `c_sources`, `static_libs`, `shared_libs` ni `links` de terceros.
- Cada capacidad nativa es un paquete de binding independiente. Instalar o
  declarar `sello` no instala `sello-tls`, `sello-aes` ni `sello-sign`.
- El código nativo de un binding solo entra en el plan de compilación si ese
  paquete de binding figura en el grafo de dependencias del proyecto. No hay
  *features* opcionales ni activación implícita por invocar un símbolo.
- Una familia pura no puede depender de un binding. La dependencia va en el
  sentido contrario: el binding puede usar los tipos y errores de la familia,
  nunca al revés.
- En `--target js` se ignora `[native]`; el núcleo puro debe funcionar en ambos
  targets. Un binding `js` solo se usa con JavaScript y uno `cpp` solo con C++.
- `pengu audit` verifica versión, checksum, árbol vendorizado y `.d.pengu`
  generados. Un binding sin esa metadata no cumple este contrato.
- Los nombres de las capacidades nativas son `familia-capacidad`
  (`bruma-yaml`, `sello-tls`, `sello-aes`, `sello-sign`). Es una excepción
  explícita y documentada a la regla de “el binding conserva el nombre del
  upstream”: el sufijo identifica la familia, el paquete sigue siendo un
  binding, y su README debe decir en la primera línea qué upstream envuelve.

No se promete que un binding declarado pero no usado quede fuera del enlace:
hoy el plan nativo recorre el grafo de dependencias completo. La garantía es
más simple y verificable: **si el paquete de binding no está en el grafo, no
hay código nativo suyo**.

Las primitivas mínimas del runtime que necesita un paquete puro —por ejemplo,
entropía del sistema o borrado seguro— no son un binding: viven en el runtime
del compilador, se auditan con el núcleo y no arrastran un upstream. La
inclusión condicional se aplica al código nativo de terceros.

### 9.3 Política de licencias

Solo se aceptan estas licencias, tanto en paquetes puros como en bindings:

| Licencia | SPDX | Estado |
| --- | --- | --- |
| MIT | `MIT` | Permitida |
| BSD de 2 cláusulas | `BSD-2-Clause` | Permitida |
| BSD de 3 cláusulas | `BSD-3-Clause` | Permitida |
| Apache 2.0 | `Apache-2.0` | Permitida |
| ISC | `ISC` | Permitida |
| zlib | `Zlib` | Permitida desde F11.B.0 |

Se rechazan GPL, AGPL, LGPL, MPL, SSPL, Commons Clause, licencias ausentes y
cualquier copyleft fuerte o cláusula de campo de uso. La lista anterior es
cerrada: una licencia que no aparezca en ella no se admite sin una decisión
explícita que modifique este documento.

`Zlib` se añade porque la licencia de zlib es permisiva, compatible con MIT y
Apache-2.0, exige conservar el aviso y no impone copyleft. No se acepta la
opción GPL de una dependencia dual: Zstandard se usa únicamente bajo
`BSD-3-Clause`, nunca bajo su alternativa GPL-2.0.

Todo binding debe incluir:

- `license` con el identificador SPDX en `pengu.toml`;
- el texto de `LICENSE` del upstream y un `NOTICE` cuando la licencia lo exija
  (Apache 2.0);
- `upstream`, `version`, `source` y `checksum` en `[binding]`, sin ramas ni
  comodines;
- el árbol vendorizado, si existe, con su licencia y su checksum verificable;
- los `.d.pengu` generados con su checksum en `[binding.generated]`;
- `pengu audit` limpio y la atribución visible en el README del paquete.

La licencia del upstream no se copia al núcleo estándar. Un binding sigue
siendo un binding aunque su licencia sea compatible.

### 9.4 Familias y decisiones de F10

| Familia | Rol | Núcleo puro | Bindings opcionales de F10 |
| --- | --- | --- | --- |
| `bruma` | Serialización y configuración de documentos | JSON, TOML y CSV | `bruma-yaml` (libyaml, MIT) |
| `sello` | Criptografía, entropía e identificadores | SHA-256/512/SHA3-256, HMAC, HKDF, PBKDF2, comparación en tiempo constante, zeroize, bytes aleatorios y UUID v4/v7 | `sello-tls`, `sello-aes`, `sello-sign` |
| `eco` | Logs y eventos estructurados | Niveles, registros, campos, sinks y logger explícito | Ninguno en F10 |
| `vela` | Configuración por capas | Capas, precedencia, rutas, accesos tipados y procedencia | Ninguno en F10; usa `bruma-yaml` si se necesita YAML |

`tinta` (HTTP), `umbral` (routing) y `faro` (observabilidad) se reservan para
F11. No se implementan, no se documentan como disponibles y no se incluyen en
la matriz de entrega de F10.

#### Decisión sobre YAML en `bruma`

YAML no se implementa como parser puro en F10. El núcleo puro de `bruma` cubre
JSON, TOML y CSV; YAML queda en el binding opcional `bruma-yaml`, sobre
libyaml (MIT). La razón es de seguridad y de coste: YAML 1.1/1.2 incluye
anclas, alias, etiquetas, claves de fusión, tipado implícito, múltiples
documentos y una superficie adversarial enorme. Un port apresurado sería una
caja negra peor que un binding honesto. `bruma-yaml` debe aplicar límites de
profundidad, número de nodos, alias y tamaño, rechazar etiquetas desconocidas
y documentar que su semántica es la de libyaml, no una promesa de YAML puro.

Implementación F10.2: `packages/bruma-yaml` fija libyaml 0.2.5 con árbol
vendorizado y checksum, y expone `parse_yaml`, `parse_all_yaml`, `to_yaml` y
`validate_yaml` sobre `bruma::Value`. Los alias se expanden contando nodos y
bytes, las claves duplicadas se rechazan por defecto, las etiquetas locales y
las claves de fusión se rechazan, y cada error conserva línea y columna. El
paquete es `kind = "cpp"`: no hay paridad JavaScript.

### 9.5 Matriz de cobertura

| Capacidad | `std` 0.1.0 | F10 | F11 |
| --- | --- | --- | --- |
| JSON | `std/json` con `Value`, `parse`, `stringify` y `pretty` | `bruma` con modelo unificado y límites explícitos | — |
| TOML | No existe | `bruma` (TOML 1.0) | — |
| CSV | No existe | `bruma` (RFC 4180) | — |
| YAML | No existe | Solo binding opcional `bruma-yaml` | — |
| SHA-256 | `std/crypto::sha256` | `sello` con `Algorithm` y `Digest` | — |
| SHA-512 y SHA3-256 | No existen | `sello` | — |
| HMAC, HKDF y PBKDF2 | No existen | `sello` | — |
| Comparación en tiempo constante y zeroize | No existen | `sello` | — |
| Entropía criptográfica | No existe; `std/random` no es CSPRNG | `sello` | — |
| UUID v4/v7 | No existe; `std/uuid` solo está previsto | `sello` | — |
| Logs estructurados | `std/log` con niveles y texto | `eco` con campos, sinks y logger explícito | — |
| Configuración por capas | No existe | `vela` | — |
| HTTP | No existe | — | `tinta` |
| Routing y middleware | No existe | — | `umbral` |
| Observabilidad y métricas | No existe | — | `faro` |

`std/json`, `std/crypto` y `std/log` siguen siendo válidos. F10 no los elimina
ni cambia su contrato: `bruma`, `sello` y `eco` son paquetes nuevos con una API
propia. Cualquier migración del núcleo a una familia se decide en F12, no en
F10.

### 9.6 Contrato de API por librería

Las firmas son el contrato de F10.0. Se escribirán en el lenguaje cuando se
implementen; aquí fijan tipos, métodos, errores y límites para que la
implementación no invente una API distinta.

#### 9.6.1 `bruma` — serialización

Realm `bruma`, paquete `kind = "pengu"`. JSON, TOML y CSV son puros; YAML no.

| Tipo | Forma | Métodos y constructores |
| --- | --- | --- |
| `Value` | `omen` con `Null`, `Bool(bool)`, `Int(int)`, `Float(double)`, `Text(string)`, `Datetime(string)`, `Array(vector<Value>)` y `Object(vector<Member>)` | `is_null`, `as_bool`, `as_int`, `as_float`, `as_number`, `as_text`, `as_datetime`, `as_array`, `as_object`, `get(string)`, `at(int)`, `length`, `type_name` |
| `Member` | `rune { key: string, value: Value }` | `key()`, `value()` |
| `ParseOptions` | `rune { max_depth: int, max_bytes: size_t, reject_duplicate_keys: bool }` | `default()` con profundidad 128, 8 MiB y duplicados rechazados |
| `CsvOptions` | `rune { delimiter: char, quote: char, has_header: bool, allow_ragged: bool }` | `default()` y `rfc4180()` |
| `Table` | `rune { header: vector<string>, rows: vector<vector<string>> }` | `row_count`, `column_count`, `column_index(string)`, `cell(int, int)`, `row(int)`, `to_object_rows()` |
| `ErrorKind` | `omen` con `Syntax`, `UnexpectedEnd`, `InvalidUtf8`, `DuplicateKey`, `DepthLimit`, `SizeLimit`, `UnsupportedFeature`, `InvalidNumber`, `CsvShape` | `name()` |
| `Error` | `rune { kind: ErrorKind, message: string, line: int, column: int, path: string }` | `kind()`, `message()`, `line()`, `column()`, `path()`, `to_string()` |

Funciones del núcleo puro:

| Firma | Contrato |
| --- | --- |
| `parse_json(text: string, options: ParseOptions = ParseOptions::default()) -> Result<Value, Error>` | RFC 8259; números enteros como `Int`, con fracción o exponente como `Float`; rechaza UTF-8 inválido y claves duplicadas por defecto |
| `stringify_json(value: Value, pretty: bool = false) -> string` | Salida determinista; orden de `Object` preservado; `Datetime` se emite como texto RFC 3339 y no conserva el tipo al releer |
| `parse_toml(text: string, options: ParseOptions = ParseOptions::default()) -> Result<Value, Error>` | TOML 1.0; fechas y horas como `Datetime` canónico; tablas y claves duplicadas rechazadas |
| `stringify_toml(value: Value) -> Result<string, Error>` | Solo emite valores representables en TOML; `Null` es `UnsupportedFeature` |
| `parse_csv(text: string, options: CsvOptions = CsvOptions::default()) -> Result<Table, Error>` | RFC 4180; comillas, comas y saltos embebidos; filas irregulares rechazadas salvo `allow_ragged` |
| `stringify_csv(table: Table, options: CsvOptions = CsvOptions::default()) -> string` | Escapa comillas y delimitadores; salida determinista |
| `parse(text: string, format: Format, options: ParseOptions = ParseOptions::default()) -> Result<Value, Error>` | Despacho explícito para JSON/TOML; CSV usa `parse_csv` |
| `null_value()`, `bool_value(bool)`, `int_value(int)`, `float_value(double)`, `text_value(string)`, `datetime_value(string)`, `array_value(vector<Value>)`, `object_value(vector<Member>)` | Constructores sin estado global |

`Format` es un `omen` con `Json` y `Toml`; CSV tiene su propia API y no se
mezcla con `Value`. No hay autodetección por extensión en `bruma`; la
autodetección pertenece a `vela`.

Contrato de `bruma-yaml` (binding, no núcleo puro):

| Elemento | Contrato |
| --- | --- |
| Paquete | `bruma-yaml`, `kind = "cpp"`, realm `bruma_yaml` |
| Upstream | libyaml 0.2.x, licencia MIT; versión y checksum exactos en `[binding]` |
| API | `parse(text: string, options: YamlOptions = YamlOptions::safe()) -> Result<bruma::Value, bruma::Error>`, `parse_all(text: string, options: YamlOptions = YamlOptions::safe()) -> Result<vector<bruma::Value>, bruma::Error>`, `stringify(value: bruma::Value) -> Result<string, bruma::Error>` |
| Límites | YAML 1.1 de libyaml; un documento por `parse`; alias y profundidad acotados; etiquetas personalizadas rechazadas; sin resolución de objetos del host |
| Seguridad | El binding documenta que libyaml es código nativo; no promete memoria segura ni semántica YAML 1.2 completa |

#### 9.6.2 `sello` — criptografía

Realm `sello`. El paquete `sello` es puro y no contiene código nativo. Las
operaciones que necesitan el sistema operativo (entropía y borrado seguro) usan
primitivas auditadas del runtime, no un binding de terceros. La API pública no
expone `unsafe` ni `raw<T>`.

| Tipo | Forma | Métodos |
| --- | --- | --- |
| `Algorithm` | `omen` con `Sha256`, `Sha512`, `Sha3_256` | `name()`, `digest_size()` |
| `Digest` | `rune { algorithm: Algorithm, bytes: vector<uint8_t> }` | `algorithm`, `bytes`, `len`, `is_empty`, `to_hex`, `to_base64`, `equals_ct(Digest)`, `from_hex(Algorithm, string) -> Result<Digest, Error>` |
| `Secret` | `rune { bytes: vector<uint8_t> }` | `from_bytes(vector<uint8_t>)`, `len`, `is_empty`, `constant_time_eq(Secret)`, `copy_to(mut vector<uint8_t>)`, `mut zeroize()` |
| `Uuid` | `rune { bytes: array<uint8_t, 16> }` | `parse(string) -> Result<Uuid, Error>`, `to_string`, `version`, `variant`, `is_nil`, `bytes` |
| `UuidV7Generator` | `rune { last_millis: int64, counter: uint16 }` | `next() -> Result<Uuid, Error>`; mantiene monotonía dentro del mismo milisegundo sin estado global |
| `ErrorKind` | `omen` con `InvalidLength`, `InvalidKey`, `InvalidIterations`, `InvalidOutputLength`, `InvalidEncoding`, `EntropyUnavailable`, `InvalidUuid`, `BackendUnavailable`, `BackendFailure` | `name()` |
| `Error` | `rune { kind: ErrorKind, message: string }` | `kind()`, `message()` |

Funciones del núcleo puro:

| Firma | Contrato |
| --- | --- |
| `hash(algorithm: Algorithm, data: vector<uint8_t>) -> Digest` | Sin asignación dinámica oculta; acepta datos vacíos |
| `sha256`, `sha512`, `sha3_256` | Atajos de `hash` con el algoritmo fijo |
| `hmac(algorithm: Algorithm, key: vector<uint8_t>, message: vector<uint8_t>) -> Result<Digest, Error>` | Clave vacía permitida; error de longitud solo si el algoritmo no la admite |
| `hkdf(algorithm: Algorithm, ikm: vector<uint8_t>, salt: vector<uint8_t>, info: vector<uint8_t>, length: int) -> Result<vector<uint8_t>, Error>` | RFC 5869; `length` acotado a `255 * digest_size` |
| `pbkdf2(algorithm: Algorithm, password: vector<uint8_t>, salt: vector<uint8_t>, iterations: int, length: int) -> Result<vector<uint8_t>, Error>` | RFC 8018; `iterations >= 1` y `length >= 1`; los valores fuera de rango son error, sin límite superior silencioso |
| `constant_time_eq(a: vector<uint8_t>, b: vector<uint8_t>) -> bool` | Compara longitudes y contenido sin cortocircuito dependiente de los datos |
| `random_bytes(length: int) -> Result<vector<uint8_t>, Error>` | CSPRNG del sistema; sin fallback a `std/random`; error si la entropía no está disponible |
| `random_secret(length: int) -> Result<Secret, Error>` | Igual que `random_bytes`, pero devuelve `Secret` |
| `uuid_v4() -> Result<Uuid, Error>` | RFC 9562, versión 4, bits de variante correctos |
| `uuid_v7() -> Result<Uuid, Error>` | RFC 9562, versión 7, tiempo Unix en milisegundos y entropía |
| `uuid_v7_at(unix_millis: int64) -> Result<Uuid, Error>` | Igual que `uuid_v7`, con tiempo explícito; no usa reloj global |
| `uuid_parse(text: string) -> Result<Uuid, Error>` | Acepta la forma canónica con guiones; rechaza longitudes y caracteres inválidos |
| `mut zeroize(data: mut vector<uint8_t>)` | Borrado que no se elimina por optimización; no promete borrar copias ya hechas |
| `mut zeroize_secret(secret: mut Secret)` | Borra el buffer del secreto y lo deja vacío |

Bindings opcionales de `sello` (todos `kind = "cpp"`, nunca puros):

| Paquete | Upstream y licencia | API F10 | Límite explícito |
| --- | --- | --- | --- |
| `sello-tls` | OpenSSL 3.x, Apache-2.0 | `TlsConfig`, `TlsStream`, `Certificate`; `connect`, `read`, `write`, `close`, `peer_certificate`, `alpn` (solo cliente; `accept`, `PrivateKey` y servidor pendientes) | TLS sobre OpenSSL; no sustituye a la validación de certificados del usuario; no promete seguridad del código nativo |
| `sello-aes` | OpenSSL 3.x EVP, Apache-2.0 | `AesKey`, `AesGcm`; `seal(nonce, aad, plaintext)`, `open(nonce, aad, ciphertext)` con AES-256-GCM | Solo AEAD; no se exponen ECB, CBC sin autenticación ni modos obsoletos |
| `sello-sign` | OpenSSL 3.x EVP Ed25519, Apache-2.0 | `SigningKey`, `VerifyKey`, `Signature`; `generate_keypair`, `sign`, `verify` | Solo Ed25519 puro; no se inventan formatos de firma ni se reescribe la criptografía |

Reglas de seguridad de `sello`:

- Las implementaciones puras de hash, HMAC, HKDF y PBKDF2 se contrastan con
  vectores publicados; no se acepta “parece que funciona”.
- La comparación en tiempo constante no se implementa con `==` de vectores.
- `zeroize` usa una primitiva que impide el borrado muerto; aun así, no puede
  borrar copias que el usuario haya hecho antes.
- No hay generador pseudoaleatorio propio, semilla global ni estado compartido.
- Los errores nunca incluyen claves, contraseñas, sales ni material secreto.
- La garantía es de corrección funcional y de disciplina de implementación; no
  se promete inmunidad formal a canales laterales.
- TLS, AES y firmas no se implementan a mano en el paquete puro.

Implementación F10.3: `packages/sello` es `kind = "pengu"` y usa solo las
primitivas auditadas del runtime para entropía (`/dev/urandom` o
`BCryptGenRandom`) y borrado seguro; no declara `[native]`, no expone `unsafe`,
`raw<T>` ni `extern` y no depende de `sello-tls`, `sello-aes` ni `sello-sign`.
La suite cubre FIPS 180-4, FIPS 202, RFC 4231, RFC 5869, RFC 8018 y RFC 9562,
además de entradas vacías/largas, chunking, longitudes inválidas, comparación
constante, borrado, entropía no disponible y formato/versión/variante de UUID.
El ejemplo y la suite tienen paridad C++/JavaScript con el modo `bigint` por
defecto; SHA-512, SHA3-256 y los KDF con SHA-512 no prometen paridad con
`--int64 number`. Por la limitación del codegen de C++ —los métodos se emiten
dentro de la definición del rune—, `Digest::from_hex`, `Secret::from_bytes` y
los constructores UUID se exponen como funciones libres (`digest_from_hex`,
`secret_from_bytes`, `uuid_parse`, `uuid_v4`, `uuid_v7`); la semántica y los
errores son los del contrato.

Implementación F10.4 (primer corte): `packages/sello-aes` es `kind = "cpp"` y
envuelve la API EVP de OpenSSL 3 (Apache-2.0) con `links = ["crypto"]`. No hay
árbol vendorizado: `[binding]` fija OpenSSL 3.0.0 como referencia mínima y su
checksum publicado, que `pengu audit` reporta como declarativo; la versión
enlazada se consulta con `sello_aes::backend_version()`. La API expone `AesKey`
(32 bytes), `Nonce` (12), `GcmTag` (16), `AesGcm`, `encrypt`/`decrypt` y
errores propios (`invalid_key`, `invalid_nonce`, `invalid_tag`,
`authentication_failed`, `input_too_large`, `entropy_unavailable`,
`backend_failure`); `seal` es una palabra clave del lenguaje, así que los
nombres son `encrypt`/`decrypt` con la semántica del contrato. El paquete no
modifica la API pura de `sello` y no se presenta como puro. La suite cubre
vectores NIST CAVS `gcmEncryptExtIV256.rsp`, plaintext vacío y de 1 MiB,
AAD, nonce/clave/tag/AAD alterados, ciphertext truncado, longitudes inválidas,
ABI del struct de estado y la frontera nativa. No hay paridad JavaScript:
`--target js` responde E0812.

Implementación F10.4 (segundo corte): `packages/sello-sign` es `kind = "cpp"` y
envuelve Ed25519 de OpenSSL 3 (Apache-2.0) con `links = ["crypto"]`. El
contrato F10.0 preveía libsodium 1.0.x (ISC), pero este corte usa el mismo
upstream ya fijado y auditado por `sello-aes`: Ed25519 vive en la misma API EVP,
no se añade un segundo árbol criptográfico ni se vendoriza libsodium, y
`pengu audit` conserva el checksum declarativo de OpenSSL 3.0.0. La API expone
`SigningKey` (semilla de 32 bytes), `VerifyKey` (32), `Signature` (64),
`Keypair`, `keypair_from_seed`, `generate_keypair`, `public_key`,
`sign`/`verify` y errores propios (`invalid_seed`, `invalid_public_key`,
`invalid_signature`, `invalid_hex`, `entropy_unavailable`, `backend_failure`).
Las firmas son Ed25519 detached y deterministas (RFC 8032), sin prehash,
contexto ni ASN.1. `generate_keypair` toma la entropía de `sello`; la semilla es
el único secreto y `SigningKey::zeroize()` solo borra la copia local. La API no
expone `raw<T>`, `unsafe` ni `extern` y no modifica el núcleo puro. La suite
cubre los vectores 1–3 de RFC 8032 §7.1, mensaje vacío y de 1 MiB, firma
determinista, mensaje/firma alterados, clave incorrecta, longitudes inválidas,
generación y derivación de claves, ABI del struct de estado y la frontera
nativa. No hay paridad JavaScript: `--target js` responde E0812.

Implementación F10.4 (tercer corte): `packages/sello-tls` es `kind = "cpp"` y
envuelve la API libssl de OpenSSL 3 (Apache-2.0) con
`links = ["ssl", "crypto", "pthread"]`. No hay árbol vendorizado: `[binding]`
fija OpenSSL 3.0.0 como referencia mínima y su checksum publicado, que
`pengu audit` reporta como declarativo; la versión enlazada se consulta con
`sello_tls::backend_version()`. Este corte es **solo cliente**: no implementa
`accept`, `PrivateKey` ni certificados de cliente. La API expone `TlsConfig`,
`TlsStream`, `Certificate`, `connect`, `read`, `write`, `close`,
`peer_certificate`, `alpn`, `version` y errores propios (`invalid_host`,
`invalid_port`, `invalid_ca_file`, `invalid_alpn`, `invalid_argument`,
`connect_failed`, `handshake_failed`, `certificate_verification`,
`hostname_mismatch`, `closed`, `io_failure`, `input_too_large`,
`backend_failure`). La verificación del certificado y del nombre está activa
siempre: no existe un flag inseguro. `ca_file` vacío usa el almacén del sistema;
un archivo PEM lo sustituye. SNI se envía para nombres DNS; una IP literal se
verifica contra los SAN de IP. El handshake exige TLS 1.2 o 1.3. ALPN se
configura antes del handshake con `TlsConfig::with_alpn` y se consulta después
con `TlsStream::alpn`; no hay `set_alpn` posterior porque OpenSSL no permite
negociarlo tras el handshake. El shim usa un identificador opaco validado en una
tabla con generación y referencias, no expone `raw<T>`/`unsafe`/`extern` y
limita cada lectura o escritura a 16 MiB. La suite sin red cubre configuración y
validación; `tests/packages/sello_tls.test.ts` compila un servidor TLS local,
usa una CA y un certificado de prueba con `SAN=DNS:localhost`, y cubre
handshake, SNI, ALPN, TLS 1.2/1.3, certificado, huella, mensaje pequeño, 1 MiB
en bloques de 64 KiB, cierre idempotente, CA equivocada, nombre incorrecto,
almacén del sistema sin confianza, servidor en claro, ABI de los cuatro structs
de estado y `-Wall -Wextra -Werror`. No hay paridad JavaScript: `--target js`
responde E0812.

#### 9.6.3 `eco` — logs y eventos

Realm `eco`, paquete `kind = "pengu"`. No hay logger global: el usuario crea y
pasa un `Logger`. El núcleo es síncrono y no abre hilos.

| Tipo | Forma | Métodos |
| --- | --- | --- |
| `Level` | `omen` con `Trace`, `Debug`, `Info`, `Warn`, `Error`, `Fatal` y `Off` | `name()`, `severity()`, `level_from_text(string) -> Level?`; `Off` desactiva el logger y nunca produce un `Record` |
| `FieldValue` | `omen` con `Null`, `Bool(bool)`, `Int(int)`, `Float(double)`, `Text(string)`, `Redacted(string)`, `List(vector<FieldValue>)` | `type_name()` |
| `Field` | `rune { key: string, value: FieldValue }` | `key()`, `value()` |
| `Record` | `rune { timestamp_millis: int64, level: Level, target: string, message: string, fields: vector<Field> }` | `field(string) -> FieldValue?`, `has(string)`, `with_field(Field)` |
| `Sink` | `rune { name: string, write: function<(ref<Record>) -> bool>, flush: function<() -> bool> }` | `name()`, `write(ref<Record>)`, `flush()` |
| `Logger` | `rune { min_level: Level, target: string, fields: vector<Field>, sinks: vector<Sink> }` | `with_field`, `with_fields`, `with_target`, `child`, `enabled(Level)`, `log(Level, string, vector<Field>) -> bool`, `trace`, `debug`, `info`, `warn`, `error`, `fatal`, `flush() -> bool` |
| `ErrorKind` | `omen` con `SinkFailed`, `InvalidLevel`, `InvalidField`, `Io` | `name()` |
| `Error` | `rune { kind: ErrorKind, message: string, sink: string }` | `kind()`, `message()`, `sink()` |

Funciones:

| Firma | Contrato |
| --- | --- |
| `field(key: string, value: FieldValue) -> Field` | Constructor; clave vacía es `InvalidField` |
| `redacted(label: string) -> FieldValue` | Marca explícita; no inspecciona ni adivina secretos |
| `logger(target: string, sinks: vector<Sink>) -> Logger` | Nivel mínimo `Info`; sin estado global |
| `console_sink() -> Sink` | Escribe una línea de texto estable |
| `text_sink(write: function<(string) -> bool>) -> Sink` | Formato de texto documentado |
| `json_sink(write: function<(string) -> bool>) -> Sink` | Un objeto JSON por registro, con claves ordenadas |
| `file_sink(path: string) -> Result<Sink, Error>` | Abre en modo append; el error de E/S se conserva |
| `format_text(record: ref<Record>) -> string` | Determinista y sin ANSI por defecto |
| `format_json(record: ref<Record>) -> string` | JSON válido y determinista; `Redacted` se emite como texto marcado |

Contrato y límites:

- `log` devuelve `false` si algún sink falla; no silencia errores.
- Los campos conservan el orden de inserción y las claves duplicadas se
  rechazan en el constructor del logger.
- No hay buffering asíncrono, rotación, sampling, syslog, journald ni envío de
  red en F10.
- `redacted` es una marca del usuario, no un detector de secretos. La
  documentación dirá que nunca se deben registrar claves.
- `eco` no depende de `bruma` para no arrastrar un parser; su formato JSON es
  propio y estable.

Implementación F10.5: `packages/eco` es `kind = "pengu"`, no declara
`[native]`, no expone `unsafe`, `raw<T>` ni `extern` y no depende de ningún
binding. La API entrega `Level` (con `Off`), `FieldValue`, `Field`, `Record`,
`Sink`, `Logger`, `Format`, `ErrorKind`/`Error` y los constructores del
contrato, además del sink de memoria y `multi_sink`. Los sinks de texto y JSON
reciben callbacks; `stderr_sink` es el valor por defecto de `logger`; el sink
de archivo abre en append y conserva el fallo de E/S. `log` devuelve `true`
cuando filtra y `false` solo ante un campo inválido o un sink que falla;
`multi_sink` intenta todos sus sinks. El formato de texto conserva el orden de
inserción de los campos y usa `YYYY-MM-DD HH:MM:SS.mmm`, y el JSON ordena las
claves de `fields` y usa milisegundos Unix. `redacted` es una marca explícita,
no un detector de secretos. El paquete no depende de `bruma`: su escape y su
orden son propios. Por la limitación conocida del codegen de C++ con métodos
de omen que reciben argumentos, `Level::from_text` se expone como
`level_from_text`; los métodos de registro son `mut` porque el sink de memoria
conserva los registros en el `Logger` (sin `shared<T>` ni estado global). La
suite cubre niveles, filtros, `Off`, orden y duplicados, logger hijo,
texto/JSON, escapes, `Redacted`, listas, archivo, memoria, multi-sink, fallo de
sink, flush/close idempotente y paridad C++/JavaScript; `tests/packages/eco.test.ts`
ejecuta la suite, el ejemplo, la auditoría y comprueba que el paquete es puro.

#### 9.6.4 `vela` — configuración

Realm `vela`, paquete `kind = "pengu"`. Depende de `bruma` para el modelo de
documentos y de `bruma-yaml` solo si el proyecto necesita YAML. No hay lectura
implícita de entorno ni configuración global.

| Tipo | Forma | Métodos y constructores |
| --- | --- | --- |
| `Source` | `omen` con `Defaults`, `File(string)`, `Env(string)`, `Json(string)`, `Toml(string)` y `Args` | `name()`, `label()`; helpers `source_name`, `source_label`, `source_defaults`, `source_file`, `source_env`, `source_json`, `source_toml`, `source_args` |
| `Layer` | `rune { source: Source, value: bruma::Value, priority: int }` | `source()`, `value()`, `priority()` |
| `Config` | `rune { layers: vector<Layer> }` | `get`, `has`, `keys`, `get_string`, `get_int`, `get_float`, `get_bool`, `get_list`, `get_table`, `require`, `require_string`, `require_int`, `require_float`, `require_bool`, `require_list`, `require_table`, `default`, `provenance`, `to_value`, `to_redacted_value`, `to_string` |
| `LoadOptions` | `rune { env_prefix: string, parse_env_scalars: bool, required: bool }` | `default()` |
| `ConfigErrorKind` | `omen` con `Missing`, `TypeMismatch`, `Parse`, `DuplicateLayer`, `InvalidPath`, `UnsupportedFormat`, `Io` | `name()` |
| `ConfigError` | `rune { kind: ConfigErrorKind, path: string, message: string }` | `kind()`, `path()`, `message()`, `to_string()` |
| Resultados | `PathResult`, `LayerResult`, `ConfigResult`, `ValueResult`, `TextResult`, `IntResult`, `FloatResult`, `BoolResult`, `ListResult`, `MembersResult` | `is_ok()`, `is_err()`, `value()`, `error()`; `value_or` cuando aplica |

Funciones:

| Firma | Contrato |
| --- | --- |
| `defaults(value: bruma::Value) -> Layer` | Prioridad 0; capa base |
| `layer(source: Source, value: bruma::Value) -> Layer` | Prioridad derivada de la fuente explícita |
| `from_text(text: string, format: bruma::Format, source: Source = Source::Defaults) -> LayerResult` | Parsea con `bruma`; conserva el error de parseo |
| `from_json(text: string, nombre: string = "<json>") -> LayerResult` | Fuente `Json(nombre)`, prioridad de documento |
| `from_toml(text: string, nombre: string = "<toml>") -> LayerResult` | Fuente `Toml(nombre)`, prioridad de documento |
| `from_file(path: string) -> LayerResult` | Extensión `.json` o `.toml`; `.yaml`/`.yml` es `UnsupportedFormat` y exige `bruma-yaml` por separado |
| `from_env(prefix: string, names: vector<string> = [], options: LoadOptions = LoadOptions::default()) -> Layer` | Lee solo los nombres indicados; `__` separa niveles; no lee nada si el prefijo está vacío |
| `from_env_values(prefix: string, values: vector<EnvValue>, options: LoadOptions = LoadOptions::default()) -> Layer` | Igual que `from_env` con pares inyectados; determinista y sin globals |
| `from_args(arguments: vector<string>) -> LayerResult` | Acepta `--clave=valor`, `--clave valor`, `--clave` como `true`, `--no-clave` como `false` y `--` como fin |
| `load(layers: vector<Layer>, options: LoadOptions = LoadOptions::default()) -> ConfigResult` | Ordena por prioridad y luego por declaración; la última capa gana |
| `merge(base: Config, layer: Layer) -> ConfigResult` | Devuelve una configuración nueva; no muta la anterior |
| `get(config: Config, path: string) -> bruma::Value?` | Acceso estricto; `none` si falta o la ruta es inválida |
| `get_string`, `get_int`, `get_float`, `get_bool`, `get_list`, `get_table` | Opcionales; no convierten texto a número salvo entorno con `parse_env_scalars` |
| `require(config: Config, path: string) -> ValueResult` | `Missing` si falta; `InvalidPath` si la ruta no se puede analizar |
| `require_string`, `require_int`, `require_float`, `require_bool`, `require_list`, `require_table` | Resultado tipado con `Missing` o `TypeMismatch` |
| `default(config: Config, path: string, fallback: bruma::Value) -> bruma::Value` | Valor efectivo o respaldo |
| `has(config: Config, path: string) -> bool` | Existencia, incluso si el valor es `null` |
| `keys(config: Config, path: string = "") -> vector<string>` | Claves de un objeto; vacío si falta o no es objeto |
| `provenance(config: Config, path: string) -> Source?` | Fuente de la capa efectiva |
| `validate(config: Config, required: vector<string> = []) -> ConfigResult` | Comprueba que las rutas requeridas existan |
| `parse_path(path: string) -> PathResult` | Segmentos por `.`, índices `[n]`, escape `\.`; sin evaluación dinámica |
| `format_path(segments: vector<string>) -> string` | Inversa de `parse_path` |
| `type_name(value: bruma::Value) -> string` | Nombre estable para mensajes de error |

Contrato y límites:

- La precedencia es explícita: `Defaults` < `File`/`Json`/`Toml` < `Env` <
  `Args`, y dentro de la misma prioridad gana la última capa declarada.
  `provenance` dice de dónde salió el valor efectivo.
- La fusión es profunda para objetos. Un array de una capa superior reemplaza
  al array completo; no se concatena.
- Los accesos son estrictos: `get_int` no convierte texto a número salvo que
  la capa de entorno se haya construido con `parse_env_scalars = true`. Los
  argumentos interpretan escalares de forma explícita.
- Una ruta inexistente devuelve `none` en `get*` y `Missing` en `require*`.
- `from_env` exige la lista de nombres porque el núcleo estándar solo expone
  `os::get_env`, no la enumeración del entorno. La alternativa es
  `from_env_values`; no se ejecuta un shell ni se lee el entorno de forma
  implícita.
- `to_string` redacta por nombre de clave (`password`, `secret`, `token`,
  `credential`, claves privadas, cookies y sesiones) para logs y depuración.
  No es un detector de secretos; `to_value` y los `get*` devuelven el valor
  real.
- No hay includes, interpolación, recarga en caliente, fuentes remotas,
  gestor de secretos, esquema DSL ni lectura implícita de variables.
- `vela` no serializa ni reescribe archivos: solo lee y compone capas.

Implementación F10.6: `packages/vela` es `kind = "pengu"`, no declara
`[native]`, no expone `unsafe`, `raw<T>` ni `extern` y no depende de ningún
binding. Usa `bruma` mediante una importación relativa del monorepo y deja YAML
a `bruma-yaml`. La API entrega `Source`, `Layer`, `Config`, `LoadOptions`,
`EnvValue`, `ConfigErrorKind`/`ConfigError` y los resultados concretos, además
de `defaults`, `layer`, `from_text`, `from_json`, `from_toml`, `from_file`,
`from_env`, `from_env_values`, `from_args`, `load`, `merge`, `get*`, `require*`,
`default`, `has`, `keys`, `provenance`, `validate`, `parse_path`, `format_path`
y `type_name`. La suite cubre precedencia y orden estable, procedencia,
ausencias, tipos estrictos, listas, tablas, rutas y escapes, entorno con
prefijo y escalares, argumentos, carga JSON/TOML, errores de archivo,
`load`/`merge`/`validate` sin mutación y redacción de secretos, con paridad
C++/JavaScript. `tests/packages/vela.test.ts` ejecuta la suite en ambos
backends, el ejemplo, la auditoría y las comprobaciones de paquete puro. La
única diferencia de forma es que los constructores de `Source` se exponen
también como funciones (`source_file`, `source_args`, etc.) porque el codegen
de C++ no emite métodos sobre una variante de omen recién construida; la
semántica es la del contrato.

Implementación F10.7: la integración no añade APIs ni paquetes oficiales.
`examples/900_f10_integration/main.pengu` compone `bruma` + `vela` + `sello` +
`eco` en un flujo determinista con paridad C++/JavaScript: capas de
configuración, KDF sobre el secreto real, huella del volcado redactado y
registro JSON con campos ordenados. `packages/bruma-yaml/examples/vela_integration.pengu`
convierte YAML nativo en `bruma::Value`, lo usa como capa de `vela`, calcula
una huella con `sello` y registra con `eco`; es C++ porque `bruma-yaml` es un
binding. `packages/sello-aes/examples/pipeline.pengu` y
`packages/sello-sign/examples/pipeline.pengu` integran cada binding con el
núcleo puro y `eco`, sin presentar los shims como código seguro.
`packages/sello-tls/examples/signed_session.pengu` autentica con HMAC de
`sello` un mensaje que viaja por TLS local y lo registra con `eco`.
`tests/fixtures/f10_integration/` enlaza los shims de `sello-aes` y
`sello-sign` en un binario de prueba para demostrar que ambos bindings
interoperan sin fusionar sus paquetes publicados.

La integración destapó dos defectos de codegen ajenos a la API de las
librerías: los tipos homónimos de módulos distintos (`Error`, `ErrorKind`,
`Format`) se cualificaban con el primer realm que los declaraba, y una local de
un cuerpo podía contaminar el tipo de un parámetro de una función emitida de
forma perezosa en JavaScript. Ambos se corrigieron en `src/codegen/` y quedan
cubiertos por los ejemplos de integración; no cambia la sintaxis ni el
contrato de ninguna familia.

`scripts/bench_f10.sh` ejecuta los benchmarks de los ocho paquetes F10 en
orden y sin inventar cifras: imprime la medición real de cada uno. Los
benchmarks de bindings requieren su cadena nativa (libyaml vendorizado u
OpenSSL 3 del sistema); el de `sello-tls` mide solo el camino de validación sin
red, porque el handshake pertenece a OpenSSL y se ejerce en la prueba local.

### 9.7 Criterios de completez y aceptación

Una familia no está completa por compilar. Se acepta cuando cumple todo lo que
aplique a su naturaleza:

| Familia | Pruebas mínimas | Completez |
| --- | --- | --- |
| `bruma` | Vectores RFC 8259, TOML 1.0, RFC 4180; ida y vuelta; UTF-8 inválido; anidamiento y tamaño límite; claves duplicadas; números extremos; CSV irregular; casos adversariales sin pánico | JSON/TOML/CSV completos; `bruma-yaml` separado, con límites y auditoría; API docs, ejemplos y benchmarks |
| `sello` | FIPS 180-4 (SHA-2), FIPS 202 (SHA-3), RFC 4231 (HMAC), RFC 5869 (HKDF), RFC 8018 (PBKDF2), RFC 9562 (UUID); comparación constante; zeroize; fallo de entropía; vectores cruzados con una implementación de referencia | Núcleo puro completo; TLS/AES/firma solo como bindings opcionales; ninguna promesa de canal lateral no probada |
| `eco` | Niveles y filtros; campos y orden; sinks de texto/JSON/archivo; fallo de sink; concurrencia no requerida; formato determinista | Logger explícito, sinks, campos y errores; sin estado global; API docs y ejemplos |
| `vela` | Precedencia; procedencia; rutas y escapes; entorno con prefijo; tipos estrictos; errores de parseo; YAML opcional ausente | Capas, accesos tipados y errores completos; sin fuentes remotas ni recarga |

Criterios transversales:

- [ ] El paquete puro no declara `[native]` ni expone `unsafe`/`raw`/`extern`.
- [ ] Cada binding fija upstream, versión y checksum; incluye LICENSE/NOTICE y
  SPDX; `pengu audit` pasa.
- [ ] Tests unitarios, de conformidad, adversariales y e2e según el riesgo.
- [ ] Benchmarks reproducibles cuando se prometa rendimiento.
- [ ] `pengu doc` genera la API sin intervención manual.
- [ ] Ejemplos ejecutables y README con el problema, no solo la sintaxis.
- [ ] Paridad JavaScript o divergencia documentada en `docs/javascript.md`.
- [ ] Sin `TODO` huérfano, sin tests desactivados y sin errores silenciados.
- [ ] `docs/libraries.md`, `CHANGELOG.md` y la documentación de la familia
  actualizados en el mismo corte.
- [ ] CI en Linux, macOS y Windows con los límites de cada binding declarados.

### 9.8 Orden de ejecución F10.0–F10.7

| Corte | Entrega | Puerta de salida |
| --- | --- | --- |
| F10.0 | Este contrato, el test de documentación y los enlaces de README/AGENTS | Sin implementación, sin nativos, sin diagnósticos nuevos |
| F10.1 | `bruma` puro: JSON, TOML y CSV | **Completado**: vectores, límites, ida y vuelta y API docs |
| F10.2 | `bruma-yaml` como binding opcional | **Completado**: libyaml 0.2.5 fijado, LICENSE/NOTICE, límites y auditoría |
| F10.3 | `sello` puro: hashes, HMAC, HKDF, PBKDF2, comparación, zeroize, entropía y UUID | **Completado**: vectores FIPS/RFC, fallo de entropía, cero estado global, paridad C++/JS |
| F10.4 | `sello-tls`, `sello-aes` y `sello-sign` como bindings opcionales | **En curso**: cliente TLS, AES y firmas entregados con OpenSSL, vectores NIST/RFC 8032, handshake local, ABI, ciclo de vida y auditoría; servidor TLS (`accept`, `PrivateKey`) pendiente |
| F10.5 | `eco` puro | **Completado**: niveles, campos, sinks, errores, formato determinista y paridad C++/JS |
| F10.6 | `vela` puro | **Completado**: capas, precedencia, procedencia, entorno explícito y tipos con paridad C++/JS |
| F10.7 | Integración de las cuatro familias | **Completado**: flujos puros con paridad C++/JS, integraciones C++ de YAML/AES/Ed25519/TLS, fixture de interoperabilidad entre bindings, `scripts/bench_f10.sh`, `pengu audit`, `pengu bindgen --check` y CI |

No se empieza un corte si el anterior no ha cerrado su puerta. F10.0 no
implementa F10.1 ni crea paquetes vacíos.

### 9.9 No objetivos de F10

- No se implementan `tinta`, `umbral` ni `faro`; pertenecen a F11.
- No se añade sintaxis, palabra clave ni diagnóstico nuevo para estas
  librerías.
- No se implementan TLS, AES ni firmas en código puro.
- No se implementa un parser YAML puro ni XML.
- No se añade un runtime asíncrono, buffering, rotación, syslog, journald,
  métricas, sampling ni envío de red.
- No se añade configuración remota, recarga en caliente, includes,
  interpolación ni gestor de secretos.
- No se elimina ni se cambia el contrato de `std/json`, `std/crypto` o
  `std/log`.
- No se permite `unsafe`, `raw<T>` ni `extern` en la API pública de un paquete
  puro.
- No se usa `std/random` como fuente criptográfica.
- No se promete seguridad sobre libyaml, OpenSSL, libsodium ni ningún código
  nativo.
- No se toca el registro, las firmas de paquetes ni el protocolo de publicación.

### 9.10 Puerta de librerías 1.0 para F10

La puerta no promociona las librerías a 1.0: verifica que las ocho entregas de
F10 tienen decisión, licencia, fijación, pruebas, auditoría, benchmark y
límites documentados. Los paquetes puros (`bruma`, `sello`, `eco`, `vela`) no
declaran `[native]`, no exponen `unsafe`/`raw<T>`/`extern` y no dependen de un
binding. Los bindings (`bruma-yaml`, `sello-aes`, `sello-sign`, `sello-tls`)
siguen siendo paquetes separados y opcionales.

| Paquete | Tipo | Licencia | Fijación | C++ / JS | Auditoría | Benchmark y pruebas | Límite conocido |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `bruma` | puro | MIT | `pengu.lock` | ambos | lock íntegro | `benchmarks/bench.pengu`; RFC 8259/TOML/CSV | YAML fuera del núcleo puro |
| `bruma-yaml` | binding C++ | MIT (libyaml) | libyaml 0.2.5 vendorizado | solo C++ | árbol vendorizado y `.d.pengu` | `benchmarks/bench.pengu`; límites de alias/nodos | semántica libyaml, no YAML 1.2 completo |
| `sello` | puro | MIT | `pengu.lock` | ambos (SHA-512/SHA3 y KDF con modo `bigint`) | lock íntegro | `benchmarks/bench.pengu`; FIPS/RFC | sin promesa formal de canales laterales |
| `sello-aes` | binding C++ | Apache-2.0 (OpenSSL) | OpenSSL 3.0.0 declarativo | solo C++ | checksum declarativo y `.d.pengu` | `benchmarks/bench.pengu`; NIST CAVS | solo AES-256-GCM; nonce único obligatorio |
| `sello-sign` | binding C++ | Apache-2.0 (OpenSSL) | OpenSSL 3.0.0 declarativo | solo C++ | checksum declarativo y `.d.pengu` | `benchmarks/bench.pengu`; RFC 8032 | solo Ed25519 detached; sin prehash/contexto |
| `sello-tls` | binding C++ | Apache-2.0 (OpenSSL) | OpenSSL 3.0.0 declarativo | solo C++ | checksum declarativo y `.d.pengu` | `benchmarks/bench.pengu`; servidor TLS local | solo cliente; sin servidor, mTLS, OCSP/CRL ni timeouts |
| `eco` | puro | MIT | `pengu.lock` | ambos | lock íntegro | `benchmarks/bench.pengu`; formatos y sinks | sin async, rotación, sampling ni syslog |
| `vela` | puro | MIT | `pengu.lock` | ambos | lock íntegro | `benchmarks/bench.pengu`; capas y procedencia | sin recarga, includes ni fuentes remotas |

Verificación reproducible de la puerta:

```sh
bun run typecheck
bun run test:docs
bun test tests/packages/f10_integration.test.ts tests/docs/f10_gate.test.ts
(cd packages/bruma-yaml && pengu audit && pengu bindgen native/include/bruma_yaml.h \
  --out bindings/bruma_yaml/bruma_yaml.d.pengu --realm bruma_yaml_native --check)
(cd packages/sello-aes && pengu audit && pengu bindgen native/include/sello_aes.h \
  --out bindings/sello_aes/sello_aes.d.pengu --realm sello_aes_native --check)
(cd packages/sello-sign && pengu audit && pengu bindgen native/include/sello_sign.h \
  --out bindings/sello_sign/sello_sign.d.pengu --realm sello_sign_native --check)
(cd packages/sello-tls && pengu audit && pengu bindgen native/include/sello_tls.h \
  --out bindings/sello_tls/sello_tls.d.pengu --realm sello_tls_native --check)
scripts/bench_f10.sh
```

Límites transversales de la puerta:

- Los benchmarks no publican cifras universales; cada máquina mide lo suyo.
- Los bindings C++ no tienen paridad JavaScript y `--target js` responde
  E0812.
- El checksum de OpenSSL es declarativo: `pengu audit` no descarga ni compara
  el artefacto remoto.
- La CI completa la ejecuta Linux; macOS ejecuta typecheck y documentos
  portables, y Windows la parte portable de documentos. Los bindings nativos
  solo se consideran probados en la plataforma donde se ejecutó su suite.
- Combinar dos bindings en un binario requiere declararlos en el grafo del
  proyecto. El fixture `tests/fixtures/f10_integration/` demuestra AES+Ed25519,
  pero no convierte a los paquetes publicados en híbridos ni en dependencias
  entre sí.

## 10. Fase 11 — red y observabilidad

Estado de F11.A.4: **F11.A completada**. `tinta`, `umbral` y `faro` están entregados y probados; F11.B completó después el transporte real y cerró su puerta en B.6f. F11.A.0 fijó el alcance, la API, las
dependencias, los límites y los criterios de aceptación de `tinta`, `umbral` y
`faro`. No implementa paquetes, no añade código nativo, no crea diagnósticos
nuevos y no anuncia una API como disponible antes de su corte y sus tests.

F11 se divide en dos mitades con una frontera explícita:

- **F11.A — núcleo puro sin red.** `tinta` aporta los tipos HTTP mínimos que
  necesita el routing (`Method`, `Url`, `Headers`, `Body`, `Request`,
  `Response`); `umbral` aporta el router y el middleware; `faro` aporta
  métricas, spans y exportadores deterministas. Los tres son paquetes
  `kind = "pengu"`, con licencia MIT, sin `[native]`, sin `c_sources`, sin
  `[binding]`, sin `extern` público, sin `raw<T>` público y sin exigir
  `unsafe` al usuario.
- **F11.B — transporte y bindings.** Sockets, TLS, HTTP/1.1 de wire, HTTP/2,
  HTTP/3, servidor, cliente real y cualquier binding nativo quedan fuera de
  F11.A. `tinta` siguió siendo una sola librería: F11.B completó su transporte
  sin renombrarla ni crear `tinta-core`; el cierre está en §10.11.40.

La regla es la de F10: un paquete puro no depende de un binding y no disfraza
código nativo. `faro` no depende de `tinta` ni de `umbral`: observabilidad y
HTTP se pueden usar por separado. `umbral` depende del núcleo de `tinta`
porque sus handlers reciben y devuelven `tinta::Request` y `tinta::Response`.

### 10.1 Decisiones de F11.A

| Familia | Rol | Decisión F11.A | Dependencias | Núcleo puro |
| --- | --- | --- | --- | --- |
| `tinta` | HTTP | Paquete único; solo tipos y utilidades de mensaje | Ninguna | `Method`, `Url`, `Headers`, `Body`, `Request`, `Response`, errores |
| `umbral` | Routing y middleware | Router síncrono, sin red ni hilos | `tinta` | `Router`, `Route`, `Params`, `Context`, `Handler`, `Middleware`, `MatchResult`, errores |
| `faro` | Observabilidad | Métricas, spans y exportadores en proceso | Ninguna | `Attributes`, `Counter`, `Gauge`, `Histogram`, `Meter`, `Span`, `Tracer`, `Exporter`, errores |

No hay registro global de routers, métricas ni trazas. Cada valor se crea y se
pasa explícitamente. No hay logger implícito ni estado compartido entre
paquetes.

### 10.2 Nombres y licencias

Los nombres mágicos `tinta`, `umbral` y `faro` ya estaban reservados en el
grimorio de F10 y pasan a **Aprobado para F11.A**. Cada paquete declara un
`realm` con el mismo nombre, una descripción de una línea y licencia `MIT`
(permitida por la lista cerrada de §9.3).

- `tinta` significa “HTTP”: el README lo dice en la primera línea.
- `umbral` significa “routing y middleware”.
- `faro` significa “observabilidad”: métricas, spans y exportación.

No se usa el nombre de un upstream. No se crea `tinta-core`, `tinta-http` ni
un paquete separado para los tipos. Las capacidades nativas de F11.B, si
existen, serán paquetes de binding con nombre de upstream y sufijo explícito,
nunca una dependencia de los paquetes puros.

### 10.3 `tinta` — núcleo HTTP puro

Paquete `packages/tinta`, `kind = "pengu"`, realm `tinta`, entrada
`src/tinta.pengu`. La API pública no expone sockets, TLS, resolución DNS,
wire HTTP, hilos ni E/S. Solo construye y valida mensajes HTTP en memoria.

| Tipo | Forma | Métodos y constructores |
| --- | --- | --- |
| `Method` | `omen` con `Get`, `Post`, `Put`, `Patch`, `Delete`, `Head`, `Options` | `name()`, `is_safe()`, `is_idempotent()`; `method_from_text(string) -> Method?` |
| `Url` | `rune { scheme, host, port, path, query, fragment }` | `url_parse(string) -> UrlResult`, `url_join(Url, string) -> UrlResult`, `url_encode(string) -> string`, `url_decode(string) -> string?`; instancia `scheme()`, `host_name()`, `port()`, `explicit_port()`, `path()`, `query()`, `fragment()`, `to_string()` |
| `Headers` | `rune { entries }` | `headers_new()`, `get(string) -> string?`, `get_all(string) -> vector<string>`, `set(string, string) -> HeaderResult`, `add(string, string) -> HeaderResult`, `remove(string) -> bool`, `has(string) -> bool`, `keys() -> vector<string>`, `len() -> size_t`, `entries()` |
| `Body` | `omen` con `Empty`, `Text(string)`, `Bytes(vector<uint8_t>)`, `Json(string)` | `body_type_name`, `body_is_blank`/`body_is_empty`, `body_len`, `body_as_text() -> string?`, `body_as_bytes() -> vector<uint8_t>?`, `body_content_type()` |
| `Request` | `rune { method, url, headers, body }` | `request_new(Method, Url)`, `request_with_header(Request, string, string) -> RequestResult`, `with_headers(Headers)`, `with_body(Body)`, `method()`, `url()`, `headers()`, `body()` |
| `Response` | `rune { status, headers, body }` | `response_new(int) -> ResponseResult`, `response_with_header(Response, string, string) -> ResponseResult`, `with_headers(Headers)`, `with_body(Body)`, `status()`, `headers()`, `body()`, `reason()` |
| `HttpErrorKind` | `omen` con `InvalidUrl`, `UnsupportedScheme`, `RelativeUrl`, `InvalidHost`, `InvalidPort`, `InvalidPath`, `InvalidEscape`, `InvalidHeaderName`, `InvalidHeaderValue`, `InvalidStatus`, `InvalidRequest` | `name()` |
| `HttpError` | `rune { kind, message, detail }` | `kind()`, `message()`, `detail()`, `to_string()` |

Resultados concretos: `UrlResult`, `RequestResult`, `ResponseResult` y
`HeaderResult` con `is_ok()`, `is_err()` y `error()`; los tres primeros
también ofrecen `value()`. `HeaderResult` solo transporta el error porque las
operaciones mutan la colección. No hay excepciones del lenguaje ni códigos de
diagnóstico nuevos.

El codegen actual obliga a exponer constructores y operaciones que devuelven
un resultado como funciones libres (`url_parse`, `url_join`, `headers_new`,
`request_new`, `request_with_header`, `response_new`,
`response_with_header`) y a llamar `host_name()` porque `host` es palabra
reservada. Los accesos de `Body` son funciones libres por la emisión de
alias de métodos de omen en JavaScript. La semántica es la del contrato.

Contrato de `Url`:

- Solo se aceptan URLs absolutas `http://` y `https://`; cualquier otro
  esquema es `UnsupportedScheme`. Una referencia sin esquema es `RelativeUrl`
  y se resuelve con `join` si el usuario la pasa a un `Url` base.
- El host no puede estar vacío; se admiten nombres DNS, IPv4 y literales IPv6
  entre corchetes. El puerto explícito debe estar entre 1 y 65535; si falta,
  `port()` devuelve el puerto efectivo (80 para `http`, 443 para `https`).
- `path` empieza por `/` y es `/` cuando la URL no trae ruta. `query` y
  `fragment` no incluyen sus delimitadores; vacío significa ausente.
- `encode` aplica porcentaje RFC 3986 sobre los bytes no no-reservados
  (`A-Z a-z 0-9 - . _ ~`), con hexadecimal en mayúsculas y `%20` para el
  espacio. `decode` valida las secuencias `%HH` y devuelve `none` si están
  truncadas o no son hexadecimales; no convierte `+` en espacio.
- `join` implementa la resolución de referencias RFC 3986 necesaria para
  rutas relativas (`/x`, `x`, `../x`, `?q`, `#f`), elimina segmentos `.` y
  `..` sin escapar del host y conserva el esquema, host y puerto del base.
- La serialización canónica omite el puerto si es el efectivo, usa el esquema
  y el host en minúsculas, y nunca produce una URL sin `path`.

Contrato de `Headers`:

- Los nombres son case-insensitive y se normalizan a minúsculas para `keys`;
  los valores conservan su texto original.
- `set` reemplaza todos los valores de un nombre; `add` conserva los
  anteriores. `get` devuelve el primero y `get_all` todos, en orden de
  inserción. `len` cuenta pares nombre/valor, no nombres distintos.
- Se rechaza un nombre vacío, con separadores, espacios o caracteres fuera
  del token HTTP; se rechaza un valor con CR, LF o NUL. El error es
  `InvalidHeaderName` o `InvalidHeaderValue` y la colección no se modifica.
- No hay límite silencioso de tamaño; el usuario puede imponer el suyo antes
  de construir el mensaje. F11.A no envía cabeceras por la red.

Contrato de `Body` y mensajes:

- `Text` y `Json` guardan texto UTF-8 sin validarlo; `Bytes` guarda bytes
  arbitrarios. `Json` no parsea ni serializa: el usuario aporta el texto JSON
  ya construido o usa `bruma` para producirlo.
- `Request::new` valida el método y la URL ya construidos. `Response::new`
  exige un estado entre 100 y 599. `with_header` devuelve un mensaje nuevo
  (no muta el original) y propaga el error de cabecera.
- `to_string` de un error es estable y está en español; nunca incluye
  secretos de cabeceras ni cuerpos.

Implementación F11.A.1: `packages/tinta` es `kind = "pengu"` y no declara
`[native]`, no expone `unsafe`, `raw<T>` ni `extern` y no contiene sockets,
TLS ni E/S. La suite cubre URLs absolutas y relativas, puertos, IPv6, join y
normalización, porcentaje UTF-8, cabeceras case-insensitive y múltiples,
validación de CR/LF, cuerpos, mensajes, errores y paridad C++/JavaScript. El
ejemplo es determinista en ambos backends. `tests/packages/tinta.test.ts`
ejecuta la suite, el ejemplo, la auditoría y las comprobaciones de paquete
puro. Las diferencias de forma (`url_parse`, `url_join`, `headers_new`,
`request_new`, `request_with_header`, `response_new`, `response_with_header`,
`host_name` y los accesos libres de `Body`) están documentadas en el README y
no cambian la semántica del contrato.

### 10.4 `umbral` — routing y middleware puros

Paquete `packages/umbral`, `kind = "pengu"`, realm `umbral`, entrada
`src/umbral.pengu`. Declara la dependencia de `tinta` mediante la importación
relativa del monorepo, igual que `vela` usa `bruma`; no hay `[native]`, no hay
binding y no hay red.

| Tipo | Forma | Métodos y constructores |
| --- | --- | --- |
| `Router` | `rune` con rutas, middleware, prefijo y handlers especiales | `router()`, `group(string)`, `use(funcion)`, `use_middleware(Middleware)`, `mount(Router) -> RouteResult`, `get/post/put/patch/delete/head/options(string, funcion) -> RouteResult`, `not_found(funcion)`, `method_not_allowed(funcion)`, `error_handler(funcion)`, `routes() -> vector<Route>`, `match_request(tinta::Request) -> MatchResult`, `dispatch(tinta::Request) -> tinta::Response` |
| `Route` | `rune` con método, patrón, handler y orden | `method()`, `path()`, `handler()`, `middlewares()`, `order()` |
| `Params` | `rune` con pares nombre/valor ordenados | `get(string) -> string?`, `get_all(string) -> vector<string>`, `has(string)`, `keys()`, `len()` |
| `Context` | `rune { request, params, query, allowed }` | `request()`, `method()`, `path()`, `param(string) -> string?`, `query(string) -> string?`, `params()`, `query_params()`, `allowed()`, `json(string) -> tinta::Response`, `text(string)`, `html(string)`, `redirect(string, int = 302)`, `status(int)`, `with_header(string, string) -> tinta::ResponseResult` |
| `Handler` | `omen` con `Final(function<(ref<Context>) -> tinta::Response>)` | `call(ref<Context>) -> tinta::Response`; helpers `handler(function<...>)` |
| `Middleware` | `omen` con `Callback(function<(ref<Context>) -> MiddlewareDecision>)` | `call(ref<Context>) -> MiddlewareDecision`; constructores `middleware(function<...>)` |
| `MiddlewareDecision` | `omen` con `Continue`, `Respond(tinta::Response)` | `name()` |
| `RouteErrorKind` | `omen` con `InvalidPath`, `InvalidParam`, `InvalidWildcard`, `DuplicateRoute`, `InvalidMiddleware`, `NotFound`, `MethodNotAllowed`, `Internal` | `name()` |
| `RouteError` | `rune { kind, path, method, message }` | `kind()`, `path()`, `method()`, `message()`, `to_string()` |
| `RouteResult` | `rune { route, error }` | `is_ok()`, `is_err()`, `route()`, `error()` |
| `MatchResult` | `rune { kind, route, params, allowed }` | `is_found()`, `is_not_found()`, `is_method_not_allowed()`, `route() -> Route?`, `params()`, `allowed()`, `kind()` |
| `MatchKind` | `omen` con `Found`, `NotFound`, `MethodNotAllowed` | `name()` |

Contrato de matching:

- Prioridad por patrón: **estático > parámetro > wildcard**, comparando
  segmento a segmento de izquierda a derecha y, en empate, por orden de
  registro. Una ruta más específica gana aunque su método no coincida; el
  resultado es 405, no un fallback a una ruta menos específica.
- `:nombre` captura exactamente un segmento no vacío. `*nombre` captura el
  resto de segmentos (cero o más) y debe ser el último del patrón. Los valores
  capturados y los parámetros de query se decodifican con `tinta::Url::decode`;
  una secuencia inválida no se inventa y el segmento se compara sin decodificar.
- Las rutas empiezan por `/`. Se ignoran las barras finales sobrantes para
  comparar, salvo la raíz `/`. El matching de segmentos estáticos es
  case-sensitive.
- `HEAD` cae sobre la ruta `GET` cuando no hay `HEAD` explícito.
  `dispatch` devuelve el estado y las cabeceras del `GET` pero con cuerpo
  `Empty`.
- `OPTIONS` es automático cuando el patrón existe y no hay `OPTIONS`
  explícito: devuelve 204 con `Allow` ordenado y sin cuerpo. Si hay una ruta
  `OPTIONS`, se usa esa.
- 404 y 405 son estados distintos. Un 405 incluye `Allow` con los métodos
  permitidos del patrón más específico. `not_found` y `method_not_allowed`
  permiten sustituir el handler por defecto; `dispatch` los usa.
- El middleware se ejecuta **en orden de registro antes del handler**. Es un
  guardián síncrono: devuelve `Continue` o `Respond`; un `Respond` corta la
  cadena con esa respuesta. No hay middleware “onion” con `next` en F11.A
  porque exigiría capturar estado mutable por referencia; esa decisión se
  revisará en F11.B si el transporte lo necesita.
- `group(prefijo)` devuelve un router hijo con el prefijo compuesto y copia
  del middleware actual. Sus rutas se incorporan al padre con `mount`, que
  compone prefijos y conserva el orden de registro. `mount` detecta rutas
  duplicadas con `RouteError`; el valor copiado evita ciclos de identidad.
- `error_handler` configura el handler de errores internos; `handle_error`
  (función libre) lo invoca con un `RouteError` y, si no hay uno propio,
  devuelve un 500 de texto. No hay excepciones del lenguaje que capturar.
- `dispatch` es síncrono, no abre hilos, no hace E/S y no consulta el reloj.
  No hay servidor, sockets, TLS, parseo de wire ni cliente HTTP en F11.A.

Implementación F11.A.2: `packages/umbral` es `kind = "pengu"` y depende de
`tinta` mediante la importación relativa del monorepo; no declara `[native]`,
no expone `unsafe`, `raw<T>` ni `extern` y no contiene red, hilos ni servidor.
La API entrega `Router`, `Route`, `Params`, `Context`, `Handler`, `Middleware`,
`MiddlewareDecision`, `ErrorHandler`, `RouteErrorKind`/`RouteError`,
`RouteResult`, `MatchKind`/`MatchResult`, `router`, `param`, `params_new`,
`middleware`, `handler`, `handle_error`, `continue_decision`,
`respond_decision` y `allow_value`. `match_request` sustituye a `match`
porque `match` es palabra clave; los registros aceptan funciones y las envuelven
en `Handler`. La suite cubre prioridad, params y query, middleware en orden y
cortocircuito, 404/405, HEAD/OPTIONS, grupos, mount, errores de registro y
paridad C++/JavaScript. `tests/packages/umbral.test.ts` ejecuta la suite, el
ejemplo, la auditoría y las comprobaciones de paquete puro y dependencia.

### 10.5 `faro` — observabilidad pura

Paquete `packages/faro`, `kind = "pengu"`, realm `faro`, entrada
`src/faro.pengu`. No depende de `tinta` ni de `umbral`. No hay registro
global, exportador por variables de entorno, agente remoto ni envío de red.

| Tipo | Forma | Métodos y constructores |
| --- | --- | --- |
| `Unit` | `omen` con `Count`, `Milliseconds`, `Seconds`, `Bytes`, `Ratio` | `name()` |
| `MetricKind` | `omen` con `Counter`, `Gauge`, `Histogram` | `name()` |
| `Attributes` | `rune` con pares ordenados | `attributes_new()`, `get`, `get_all`, `set`, `add`, `remove`, `has`, `keys`, `len`, `items`, `redacted()`; limita nombre y cardinalidad |
| `Counter` | `rune` con nombre, unidad, atributos y valor | `inc() -> FaroError?`, `add(double) -> FaroError?`, `value()`, `reset()`, `name()`, `unit()`, `attributes()`, `kind()` |
| `Gauge` | `rune` con nombre, unidad, atributos y valor | `set(double) -> FaroError?`, `add(double) -> FaroError?`, `value()`, `name()`, `unit()`, `attributes()`, `kind()` |
| `Histogram` | `rune` con cubos, cuentas, suma, mínimo y máximo | `observe(double) -> FaroError?`, `count()`, `sum()`, `min()`, `max()`, `buckets()`, `bucket_counts()`, `reset()` |
| `Meter` | `rune` con nombre, atributos, instrumentos y spans registrados | `meter(string)`, `counter(string, Unit = Count, Attributes = new())`, `gauge(...)`, `histogram(...)`, `record_counter/gauge/histogram/span -> FaroError?`, `mut export(Exporter) -> ExportResult`, `flush() -> bool`, `mut shutdown() -> bool`, `series_count()`, `memory_exports()`, `memory_count()`, `clear_memory()` |
| `Span` | `rune` con nombre, IDs, tiempos, atributos y estado | `name()`, `trace_id()`, `span_id()`, `parent_id()`, `start_millis()`, `end_millis() -> int64_t?`, `duration_millis() -> int64_t?`, `attributes()`, `status()`, `error_message()`, `ended()`, `attribute(string, string) -> Span`, `mut end_at(int64_t)`, `mut end()`, `mut record_error(string)` |
| `Tracer` | `rune` con nombre, atributos, contadores de IDs y spans | `tracer(string)`, `start_span(string)`, `start_span_at(string, int64_t)`, `end_span(Span)`, `end_span_at(Span, int64_t)`, `record_span(Span) -> FaroError?`, `spans()`, `flush()`, `shutdown()` |
| `Exporter` | `rune` con tipo y límite | `json_exporter()`, `memory_exporter()`, `name()`, `kind()` |
| `FaroErrorKind` | `omen` con `InvalidName`, `InvalidAttribute`, `AttributeLimit`, `InvalidValue`, `LimitExceeded`, `Shutdown`, `ExportFailed` | `name()` |
| `FaroError` | `rune` con tipo, mensaje y detalle | `kind()`, `message()`, `detail()`, `to_string()` |

Contrato de métricas y trazas:

- Los instrumentos son valores mutables explícitos. `Meter::counter`,
  `gauge` y `histogram` construyen instrumentos con nombre, unidad y
  atributos; el usuario los registra con `record_*` cuando quiere que el
  medidor los exporte. No hay `shared<T>` ni registro global escondido.
- `Counter` solo crece: `inc` suma 1 y `add` exige un delta finito y no
  negativo. `Gauge` acepta `set` y `add` con valores finitos. `Histogram`
  acepta observaciones finitas, usa cubos por defecto documentados
  (`0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10`) y conserva
  `count`, `sum`, `min` y `max`. Un valor no finito es `InvalidValue`.
- Los nombres de métricas, spans y atributos se limitan a 128 bytes y no
  pueden estar vacíos. `Attributes` limita a 32 pares; `set` reemplaza y `add` conserva
  valores repetidos; `Meter` limita a 1024 series registradas y
  `Tracer` a 1024 spans. Superar un límite devuelve `AttributeLimit` o
  `LimitExceeded`, nunca trunca en silencio.
- `Attributes::redacted()` y la exportación redactan por nombre de clave
  (`password`, `passwd`, `secret`, `token`, `credential`, `authorization`,
  `api_key`, `access_key`, `private_key`, `cookie`, `session`). Es una marca
  por nombre, no un detector de secretos; los accesos `get` devuelven el
  valor real.
- Los IDs de `Tracer` son deterministas y locales al tracer, derivados de sus
  contadores; no se promete unicidad global ni se usa entropía. `start_span`
  usa el reloj monótono del runtime; `start_span_at` y `end_span_at` permiten
  pruebas deterministas sin reloj.
- `Span::record_error` marca el estado como error y añade atributos
  `error=true` y `error.message`. `end_span` fija el fin una sola vez; un
  span ya terminado no cambia. `flush` es síncrono y devuelve `true` si el
  medidor no está cerrado; `shutdown` es idempotente y bloquea nuevos
  registros con `Shutdown`.
- `json_exporter` produce JSON determinista: métricas ordenadas por nombre,
  tipo y atributos canónicos; claves de atributos ordenadas; spans ordenados
  por `start_millis`, `trace_id` y `span_id`. Flotantes no finitos se
  serializan como `null` y los valores finitos con formato estable.
  `memory_exporter` conserva el mismo texto en el `Meter` para tests
  (`memory_exports`, `memory_count`, `clear_memory`) y no escribe en disco.
- No hay Prometheus, OTLP, StatsD, sampling, agregación entre procesos,
  exportador remoto ni recolección automática en F11.A. Se deciden después.

Implementación F11.A.3: `packages/faro` es `kind = "pengu"`, no declara
`[native]`, no expone `unsafe`, `raw<T>` ni `extern` y no depende de `tinta`
ni de `umbral`. La API entrega `Unit`, `MetricKind`, `Attribute`, `Attributes`,
`Counter`, `Gauge`, `Histogram`, `Span`, `Tracer`, `Meter`, `Exporter`,
`ExportResult`, `FaroErrorKind`/`FaroError`, `attributes_new`, `attribute`,
`meter`, `tracer`, `json_exporter`, `memory_exporter`, `default_buckets` y los
helpers de exportación determinista. Los instrumentos son valores mutables y
`Meter` recibe copias con `record_*`; no hay `shared<T>` ni registro global.
La suite cubre atributos y redacción, límites de cardinalidad, contadores,
gauges, histogramas, spans, IDs deterministas, shutdown, JSON exacto,
memory exporter y paridad C++/JavaScript. `tests/packages/faro.test.ts` ejecuta
la suite, el ejemplo, la auditoría y las comprobaciones de paquete puro y de
independencia de `tinta`/`umbral`. Los nombres de rune `Counter`, `Gauge` y
`Histogram` conviven con las variantes homónimas de `MetricKind`; el usuario
normalmente los crea con `Meter.counter/gauge/histogram`.

### 10.6 Criterios de completez y aceptación de F11.A

| Paquete | Pruebas mínimas | Completez F11.A |
| --- | --- | --- |
| `tinta` | URL absolutas/relativas, puertos, IPv6, join y normalización, encode/decode, cabeceras case-insensitive y múltiples, CR/LF, cuerpos, errores y estados | Tipos y validación completos; sin sockets, TLS, wire ni servidor; API docs, ejemplo, benchmark y README |
| `umbral` | estático/param/wildcard, prioridad, params y query, middleware en orden, 404/405, HEAD/OPTIONS, grupos, mount, errores y dispatch | Router síncrono completo; depende solo de `tinta`; sin red, hilos ni servidor |
| `faro` | contadores, gauges, histogramas, labels, límites, redacción, spans, errores, JSON determinista, memory exporter, flush/shutdown | Métricas, spans y exporters en proceso; sin `tinta`, sin registro global y sin red |

Criterios transversales de F11.A:

- [ ] Los tres paquetes son `kind = "pengu"`, licencia MIT, con `pengu.lock`,
  API docs generadas, README, ejemplo y benchmark.
- [ ] No declaran `[native]`, `c_sources`, `[binding]`, `extern` público,
  `raw<T>` público ni requisitos de `unsafe` públicos.
- [ ] `tinta` no contiene sockets, TLS, DNS, wire HTTP ni servidor.
- [ ] `umbral` depende de `tinta` en la dirección correcta; `tinta` no depende
  de `umbral` ni `faro`.
- [ ] `faro` no depende de `tinta` ni de `umbral`.
- [ ] Paridad C++/JavaScript de los tres paquetes o divergencia documentada en
  `docs/javascript.md`.
- [ ] Sin estado global, sin tests desactivados, sin `TODO` huérfano y sin
  errores silenciados.
- [ ] `docs/libraries.md`, `CHANGELOG.md` y README actualizados en el mismo
  corte.

### 10.7 Orden de ejecución F11.A.0–F11.A.4

| Corte | Entrega | Puerta de salida |
| --- | --- | --- |
| F11.A.0 | Este contrato y el test de documentación | Sin implementación, sin nativos, sin diagnósticos nuevos |
| F11.A.1 | `tinta` núcleo puro | **Completado**: URL, headers, bodies, mensajes, errores, tests C++/JS, docs, ejemplo y benchmark |
| F11.A.2 | `umbral` puro | **Completado**: router, matching, middleware, 404/405, HEAD/OPTIONS, docs, ejemplo y benchmark |
| F11.A.3 | `faro` puro | **Completado**: métricas, spans, exporters, límites, docs, ejemplo y benchmark |
| F11.A.4 | Integración y puerta F11.A | **Completado**: ejemplo conjunto sin red, runner de benchmarks, tests de integración, gate documental y regresión de codegen |

No se empieza un corte si el anterior no ha cerrado su puerta. F11.A.0 no crea
paquetes vacíos ni anuncia APIs implementadas.

### 10.8 No objetivos de F11.A

- No se implementan sockets, `connect`, `bind`, `listen`, `accept`, TLS,
  HTTP/1.1 de wire, HTTP/2, HTTP/3, WebSocket, DNS ni proxy.
- No se implementa un servidor HTTP, un cliente real ni codegen de red.
- No se añaden bindings nativos, `c_sources`, `[binding]`, `extern` público,
  `raw<T>` público ni `unsafe` público.
- No se añade un runtime asíncrono, hilos, colas, buffering ni timeouts.
- No se implementa Prometheus, OTLP, StatsD, sampling, agentes ni exportación
  remota.
- No se añade sintaxis, palabra clave ni diagnóstico nuevo para estas
  librerías.
- No se promete seguridad sobre una futura capa nativa de F11.B.

### 10.9 Qué quedaba para F11.B

F11.B completó `tinta` con el transporte real (cliente y servidor, sockets,
TLS, HTTP/1.1 de wire y HTTP/2/3), sin renombrar el paquete ni duplicar tipos.
Esta sección conserva el alcance histórico de F11.A.4; el estado final, la
puerta y los límites restantes están en §10.11.40. La capa es explícita: un
binding nativo documentado, nunca presentado como núcleo puro. `umbral` y
`faro` conservaron su API pura y pueden integrarse con el transporte. La
decisión sobre Prometheus/OTLP y sobre un servidor TLS se resolvió en F11.B
(servidor TLS sí; exportadores remotos no).

### 10.10 Puerta de librerías F11.A

F11.A se cierra con tres paquetes puros, sin red y sin bindings:

| Paquete | Tipo | Dependencia | C++ / JS | Auditoría | Benchmark y pruebas | Límite conocido |
| --- | --- | --- | --- | --- | --- | --- |
| `tinta` | puro | ninguna | ambos | lock íntegro | `benchmarks/bench.pengu`; URL, headers, bodies y errores | sin sockets, TLS, wire ni servidor |
| `umbral` | puro | `tinta` | ambos | lock íntegro | `benchmarks/bench.pengu`; matching, dispatch y query | sin red, hilos ni middleware `onion` |
| `faro` | puro | ninguna | ambos | lock íntegro | `benchmarks/bench.pengu`; métricas, spans y JSON | sin Prometheus/OTLP, agentes ni exportación remota |

La tabla describe el cierre histórico de F11.A. Desde F11.B.1.2a, `tinta` y
`umbral` son `kind = "hybrid"`: conservan el núcleo portable descrito aquí y
añaden capas por backend; `faro` sigue siendo `kind = "pengu"`.

La integración F11.A.4 añade `examples/910_f11_integration/main.pengu`, que compone
`tinta` (URL, request y response), `umbral` (router, matching y dispatch) y
`faro` (contador, span y export JSON) en un flujo determinista sin red, con
paridad C++/JavaScript. `scripts/bench_f11.sh` ejecuta los tres benchmarks en
orden y no publica cifras universales. `tests/packages/f11_integration.test.ts`
ejecuta el flujo y comprueba la paridad; `tests/docs/f11_gate.test.ts`
verifica que los tres paquetes son puros, que no exponen `unsafe`/`raw<T>`/
`extern`, que `tinta` no contiene red, que `umbral` depende de `tinta` y que
`faro` no depende de ninguno de los dos.

Verificación reproducible de la puerta:

```sh
bun run typecheck
bun run test:docs
bun test tests/packages/f11_integration.test.ts tests/docs/f11_gate.test.ts
(cd packages/tinta && pengu test . && pengu audit)
(cd packages/umbral && pengu test . && pengu audit)
(cd packages/faro && pengu test . && pengu audit)
scripts/bench_f11.sh
```

La integración destapó un defecto real de codegen JavaScript: un local
homónimo (`ruta: Url`) en el programa que provocaba una emisión perezosa podía
contaminar el tipo de la variable de un `for ruta in vector<Route>` en otro
módulo. `src/codegen/js_expr.ts` ahora declara el tipo de las variables de
`for` a partir del iterable, y `tests/regression/f11_codegen.test.ts` conserva
la regresión. No cambia la sintaxis ni el contrato de las librerías.

Límites de la puerta F11.A: los benchmarks no publican cifras universales; la
paridad es funcional, no de rendimiento; no se prueba red porque no existe; y
F11.B deberá fijar versión/checksum si introduce un binding.

### 10.11 Fase 11.B — contrato de `tinta` completa

Estado: **F11.B completada; la puerta B.6f está cerrada**. B.0 fijó el
contrato, la arquitectura, la paridad funcional, las licencias y la metadata de
`tinta` completa. B.1 convirtió `packages/tinta` en `kind = "hybrid"` y entregó
el shim TCP POSIX, el cliente HTTP/1.1, TLS cliente, un servidor HTTP/1.1 con
keep-alive, HTTP/1.0, `Connection: close`, timeout idle, límite de peticiones y
chunked con extensiones y trailers. B.2 añadió redirects, gzip/deflate,
cookies y `CookieJar`, `ClientSession` con pool keep-alive, streaming de
respuesta, proxy HTTP y `CONNECT` con TLS de extremo a extremo, y adoptó
llhttp 9.5.0. B.3 entregó el acceptor `poll`, las colas acotadas, el pool de
workers de transporte, la parada ordenada y el routing con `umbral`. B.4 añadió
HTTP/2 cliente y servidor sobre nghttp2 1.71.0, TLS servidor, mTLS, h2c de
conocimiento previo, multiplexación, lotes y streaming con flow control. B.5
añadió WebSocket RFC 6455, SSE, `multipart/form-data`, respuesta de servidor en
vivo con backpressure y streaming de petición HTTP/1.1 y HTTP/2. B.6a añadió
Brotli 1.2.1 y Zstandard 1.6.0 opt-in al cliente; B.6b el servidor HTTP/3 sobre
ngtcp2 1.26.0 y nghttp3 1.19.0; B.6c el cliente HTTP/3 real; B.6d la compresión
de respuestas bufferizadas del servidor en HTTP/1.1, HTTP/2 y HTTP/3; B.6e los
hooks explícitos de observabilidad; y B.6f cierra la fase con la auditoría de
cada gate, la integración local multi-protocolo, el benchmark agregado, la
decisión de diferir c-ares a F12 y el handoff de los límites restantes.

La superficie cerrada es la que sigue: HTTP/1.1 y HTTP/2 cliente/servidor con
TLS, ALPN y h2c; HTTP/3 cliente/servidor con QUIC y TLS 1.3; WebSocket
cliente/servidor sobre HTTP/1.1 y TLS; SSE portable y cliente nativo; multipart
portable; compresión de cliente gzip/deflate/Brotli/Zstandard y compresión
opt-in de respuestas bufferizadas del servidor; cookies, redirects, proxy y
`CONNECT`; pool y multiplexación HTTP/2; streaming de respuesta y de petición;
límites explícitos, graceful shutdown y hooks. **No se implementan** el handler
concurrente, el reactor no bloqueante completo, c-ares/DNS asíncrono, la
multiplexación o el pool HTTP/3, 0-RTT, migración de conexión, push,
prioridades, mTLS de servidor HTTP/3, streaming de respuesta o de petición
HTTP/3, WebSocket sobre HTTP/2/HTTP/3, compresión incremental de respuestas ni
un servidor HTTP en JavaScript. El detalle de la puerta y de los límites está
en §10.11.40.

#### 10.11.1 Una sola `tinta`, ahora híbrida

`tinta` sigue siendo **una sola librería**. No se crea `tinta-core`,
`tinta-http`, `tinta-client` ni un paquete separado para los tipos. En F11.B el
paquete pasa a `kind = "hybrid"`, conserva la API pura de F11.A y añade dos
capas explícitas:

| Capa | Contenido | Backend | Estado |
| --- | --- | --- | --- |
| Núcleo portable | `Method`, `Url`, `Headers`, `Body`, `Request`, `Response`, errores, cookies, opciones, políticas de redirect y límites | C++ y JS | Conserva la API de F11.A; se amplía sin romperla |
| Transporte C++ | Cliente bloqueante con event loop interno, servidor con event loop y pool de workers, TLS, HTTP/1.1, HTTP/2, HTTP/3, WebSocket y SSE | Solo C++ | Nativo y auditado; no se presenta como código puro |
| Cliente JS | No hay capa de transporte propia en F11.B; el núcleo portable compila en JS y el host usa su `fetch` directamente | Solo JS | Sin wrapper de `tinta`, sin servidor y sin HTTP/2/3/WS/SSE de red; las APIs C++ responden `E0812` |

La frontera se documenta en el README de `tinta`, en `docs/bindings.md` y en
`docs/javascript.md`. El núcleo portable no expone `unsafe`, `raw<T>` ni
`extern`; las APIs que solo existen en C++ sí deben decirlo y responder con un
error claro en el backend JavaScript. No se promete seguridad sobre OpenSSL,
llhttp, nghttp2, nghttp3, ngtcp2, zlib, Brotli, Zstandard ni c-ares.

`umbral` también pasa a `kind = "hybrid"` en F11.B porque su capa C++ sirve
handlers al servidor de `tinta` y su capa JS acompaña al cliente `fetch`. Su
API de routing sigue siendo la misma; el código nativo vive en `tinta`.
`faro` sigue siendo `kind = "pengu"` y no depende de `tinta` ni de `umbral`.

#### 10.11.2 Matriz de paridad funcional

La referencia no es una promesa de copiar APIs, sino de cubrir el mismo
problema de ingeniería. Las columnas de Node.js, Python y Go describen el
ecosistema habitual (stdlib más la librería madura de facto), no una única API.

| Capacidad | Node.js / undici | Python (stdlib / httpx) | Go (`net/http`) | Objetivo de `tinta` F11.B | Corte |
| --- | --- | --- | --- | --- | --- |
| HTTP/1.1 | `http`, `undici`: cliente y servidor | `http.client`/`http.server`; `httpx` para cliente moderno | Cliente y servidor | Cliente y servidor; `CONNECT` para proxy | B.2/B.3 |
| HTTP/2 | `http2`: cliente y servidor, incluido h2c | `httpx[http2]`/`h2`; la stdlib no lo trae | `net/http` con TLS/ALPN; h2c con `x/net/http2` | Cliente persistente con multiplexación, pool, lotes y streaming; h2c de conocimiento previo explícito; servidor h2/h2c con streams secuenciales | B.4a/B.4c/B.4d |
| HTTP/3 | Fuera de la stdlib; ecosistema QUIC | `aioquic`/`httpx` experimental | Fuera de la stdlib; `quic-go` | Cliente y servidor QUIC/HTTP/3 con ngtcp2 + nghttp3; cliente directo, sin proxy, pool, redirects ni streaming | B.6b/B.6c/B.6f |
| TLS 1.2/1.3 | `tls` | `ssl` | `crypto/tls` | OpenSSL 3, verificación de cadena y nombre siempre activa en el cliente; certificado, clave y bounds en el servidor | B.2/B.4b |
| mTLS | `tls` con `requestCert`/`pfx` | `ssl` con `verify_mode` y cadena de cliente | `tls.Config.ClientAuth` | Certificado de cliente y CA de confianza explícitos; servidor con CA de cliente y handshake obligatorio | B.2/B.4b |
| WebSocket | `ws`, `undici` | `websockets` | `gorilla/websocket`, `coder/websocket` | Cliente y servidor RFC 6455 | B.5 |
| SSE | `EventSource`/lectura manual | `sseclient`, lectura manual | Lectura manual de `text/event-stream` | Parser y formateador portables, cliente bloqueante con reconexión acotada, helper de respuesta y servidor en vivo con `ResponseWriter` | B.5b/B.5d1 |
| Streaming | `Readable`/`Writable` y `fetch` streams | `io`/async iterables | `io.Reader`/`io.Writer` | Cuerpos de respuesta de cliente y servidor por bloques en HTTP/1.1, TLS y HTTP/2; petición por bloques HTTP/1.1 chunked/longitud fija y HTTP/2 con DATA incremental | B.2/B.5d1/B.5d2/B.5d3/B.5d4 |
| Backpressure | Streams con `highWaterMark` | `asyncio` y `io` | `io.Reader`/`Writer`; el bloqueo es explícito | Escritura de cliente y servidor bloqueante con timeout y flow control HTTP/2 real de lectura y envío, sin cola de aplicación; `WouldBlock` aún pendiente | B.5d1/B.5d2/B.5d3/B.5d4 |
| Cookies | `undici`/`tough-cookie` | `http.cookiejar`, `httpx` | `net/http/cookiejar` | `Cookie`, `CookieJar` y política explícita | B.2c |
| Redirects | `undici`/`fetch` con `redirect` | `urllib` y `httpx` | `Client.CheckRedirect` | Política configurable, límite y método preservado según 301/302/303/307/308 | B.2a |
| Proxy | `ProxyAgent` de undici | `httpx`/`urllib` | `http.Transport.Proxy` | Proxy HTTP para `http://` y túnel `CONNECT`; `NoProxy` explícito, sin variables de entorno | B.2f/B.2g |
| Compresión | gzip/deflate; Brotli y Zstd por ecosistema | gzip/deflate; Brotli y Zstd por ecosistema | gzip; Brotli/Zstd por ecosistema | gzip y deflate obligatorios; Brotli y Zstd opcionales en el cliente; compresión de servidor opt-in en respuestas bufferizadas HTTP/1.1, HTTP/2 y HTTP/3, con qvalues, `Vary` y límites | B.2b/B.6a/B.6d/B.6f |
| Multipart | `FormData`/`undici` | `email`/`requests`/`httpx` | `mime/multipart` | Parser y constructor `multipart/form-data` con límites y helper de servidor/cliente | B.5c |
| Pooling | `undici` | `httpx` | `http.Transport` | Keep-alive por origen, límite de idle y cierre ordenado | B.2 |
| Límites | Configurables por cliente/servidor | Configurables | Configurables | Límites explícitos por mensaje, conexión y pool; nunca truncar en silencio | B.1–B.3 |
| Graceful shutdown | `server.close`/`closeAllConnections` | `shutdown` del servidor | `Server.Shutdown` | Deja de aceptar, drena, vence el plazo y cierra de forma idempotente | B.3 |
| Observabilidad | `diagnostics_channel`, hooks | `logging`, instrumentación | `httptrace`, `ConnState` | Hooks de conexión, petición, respuesta y error; sin Prometheus en F11.B | B.6/B.6e/B.6f |

La paridad es funcional, no de API ni de rendimiento. `tinta` no copia los
nombres de Node, Python o Go. Donde una capacidad depende del host —por ejemplo
el cliente JS en un navegador—, `tinta` documenta la divergencia en
`docs/javascript.md` y devuelve un error explícito en lugar de fingir soporte.

#### 10.11.3 No objetivos de F11.B

- **HTTP/2 push**: no se implementa. Los servidores modernos lo ignoran y los
  navegadores lo retiraron; añadirlo sería superficie sin demanda real.
- **FTP, SMTP, WebDAV, IMAP, POP3**: fuera del alcance. `tinta` es HTTP, no una
  biblioteca de protocolos de Internet.
- **Servidor HTTP en JavaScript**: no existe. El backend JS solo ofrece
  cliente; cualquier API de servidor responde `E0812` con una nota que indica
  que el servidor es exclusivo de C++.
- **`async/await` en C++**: no se añade `async/await` a C++ ni sintaxis
  asíncrona al lenguaje. El cliente C++ es bloqueante y el servidor usa event
  loop con pool de workers.
- **Proxy inverso completo, caché HTTP, terminación ACME, MITM, balanceador o
  gateway**: no forman parte de `tinta`; una aplicación los compone encima.
- **Extensiones propietarias y negociación automática de todo**: no se
  prometen. HTTP/1.1 es la base; el servidor acepta HTTP/1.0 mínimo (sin
  `Host` obligatorio y con keep-alive solo explícito), pero no pipelining
  paralelo ni prioridades. Lo demás se decide con tests.
- **Reimplementar HPACK, QPACK, TLS, QUIC o compresión**: se usan los
  upstreams fijados; no se escribe criptografía ni protocolos de transporte a
  mano.
- **Prometheus/OTLP en `faro`**: siguen fuera de F11.B; la observabilidad de
  `tinta` son hooks que el usuario conecta a `faro` o a su sistema.

#### 10.11.4 Fases B.0–B.6 y puertas de salida

| Corte | Entrega | Puerta de salida |
| --- | --- | --- |
| B.0 | Este contrato, la matriz, la política de licencias, el diseño multi-upstream y los tests documentales | Sin transporte, sin código nativo, sin cambio de manifiesto y sin diagnósticos nuevos |
| B.1 | Esqueleto híbrido de `tinta` y primer cliente HTTP/1.1: `kind = "hybrid"`, `[targets.cpp]`/`[targets.js]`, shim TCP POSIX, metadata multi-upstream cuando haya upstream | B.1.1 cierra la metadata; B.1.2a entrega cliente HTTP/1.1 en claro con tests locales; B.1.2b añade TLS cliente con OpenSSL 3, timeouts, SNI y verificación obligatoria; B.1.2c entrega un servidor HTTP/1.1 básico, una conexión por vez, sin TLS servidor ni pool; B.1.2d añade keep-alive secuencial, HTTP/1.0, timeout idle, límite de peticiones y chunked con extensiones y trailers. El núcleo F11.A sigue pasando en C++ y JS |
| B.2 | Cliente HTTP/1.1 real: DNS, TCP, TLS, llhttp, redirects, cookies, proxy, pool, gzip/deflate y streaming de respuesta. B.2a entrega redirects; B.2b entrega gzip/deflate; B.2c entrega cookies; B.2d entrega el pool keep-alive de `ClientSession`; B.2e entrega streaming de respuesta; B.2f entrega proxy HTTP para `http://`; B.2g entrega `CONNECT` y TLS sobre el túnel para `https://`; B.2h adopta llhttp 9.5.0 para la línea inicial y las cabeceras de cliente y servidor; streaming de petición queda fuera de este corte | Pruebas locales de cliente, timeouts, certificados, proxy y límites; streaming de respuesta bloqueante; paridad JS documentada |
| B.3 | Servidor HTTP/1.1: acceptor `poll`, pool acotado de workers de transporte, routing con `umbral`, límites y graceful shutdown. B.3a entrega acceptor/workers/límites/parada; B.3b entrega routing. El reactor libuv completo, el handler concurrente y el cuerpo por bloques quedan pendientes y documentados | Servidor local bajo carga, 404/405, drenaje, cancelación y ausencia de fugas; el keep-alive secuencial ya está en B.1.2d; E0812 en JS |
| B.4 | HTTP/2 cliente y servidor con nghttp2: ALPN, multiplexación, flow control, trailers y h2c explícito. B.4a entrega el cliente de un stream; B.4b entrega TLS servidor; B.4c el servidor HTTP/2; B.4d cierra el pool/multiplexación de cliente y el streaming | Interoperabilidad con un servidor/cliente de referencia, límites de streams y pruebas de flujo; B.4d cierra sesión persistente, lote, GOAWAY, RST_STREAM, reintento idempotente y flow control de streaming |
| B.5 | WebSocket, SSE, multipart y streaming bidireccional con backpressure. B.5a entrega WebSocket RFC 6455 cliente y servidor sobre HTTP/1.1 y TLS; B.5b entrega SSE portable y cliente nativo; B.5c entrega multipart portable, constructor y helpers de cliente/servidor; B.5d1 entrega respuesta de servidor en vivo HTTP/1.1/TLS con backpressure bloqueante y SSE en vivo; B.5d2 entrega la misma respuesta en vivo sobre HTTP/2 con DATA, flow control, HEAD/204/304, RST_STREAM, GOAWAY, timeout y SSE; B.5d3 entrega streaming de petición HTTP/1.1 chunked y longitud fija con `RequestWriter`, backpressure bloqueante, abort, longitud exacta y política sin replay; B.5d4 entrega el mismo `RequestWriter` sobre HTTP/2 con HEADERS/DATA incrementales, flow control de envío, WINDOW_UPDATE, END_STREAM, RST_STREAM/GOAWAY, timeout, abort, sesiones persistentes y sin replay | Handshake, frames, fragmentación, cierre, límites y pruebas adversariales; B.5a cierra `ws`/`wss`, masking, ping/pong, close, UTF-8, timeout y servidor secuencial; B.5b cierra parser, formateador, cliente SSE, reconexión acotada y límites; B.5c cierra parser, constructor, límites, inyección CRLF, binario, duplicados y roundtrip C++/JS; B.5d1 cierra chunked, longitud fija, HEAD/204/304, TLS, keep-alive, desconexión, timeout, lector lento y SSE real; B.5d2 cierra h2/h2c/TLS, DATA incremental, WINDOW_UPDATE, lector lento, RST_STREAM, GOAWAY, timeout, longitudes y SSE sobre h2; B.5d3 cierra chunked/fijo de petición, 8 MiB/32 MiB, lector lento, desconexión, timeout, abort, redirect sin replay, proxy, cookies, pool y rechazo explícito de h2 en proxy; B.5d4 cierra h2c/TLS, longitud desconocida/fija, 8 MiB, lector lento, WINDOW_UPDATE, END_STREAM, RST_STREAM, GOAWAY, timeout, abort, cookies, pool y ausencia de replay |
| B.6 | HTTP/3 con ngtcp2 + nghttp3, Brotli/Zstd opcionales, c-ares opcional, hooks de observabilidad y puerta final. B.6a entrega Brotli/Zstd en el cliente; B.6b entrega el servidor HTTP/3; B.6c entrega el cliente HTTP/3; B.6d entrega compresión de respuestas bufferizadas del servidor HTTP/1.1, HTTP/2 y HTTP/3; B.6e entrega hooks explícitos de conexión, petición, respuesta y error en cliente y servidor HTTP/1.1, HTTP/2 y HTTP/3, con cola nativa acotada y descarte explícito; B.6f cierra la puerta con auditoría de gates, integración local, benchmark agregado y decisión de c-ares | Servidor probado con `curl --http3-only`; cliente probado contra el servidor B.6b con TLS/QUIC real, límites, timeouts, certificado/hostname y cierre; B.6d probado con `Accept-Encoding` gzip/deflate/br/zstd, qvalues, comodín, cabeceras malformadas, `Vary`, HEAD/204/304, umbrales, límites, h2 y h3 reales; B.6e probado con hooks desactivados por defecto, eventos de conexión nativos, orden, bytes, duración, errores, ausencia de secretos, fallo de hook, desbordamiento de cola y servidor h1/h2/h3 real; B.6f audita cada afirmación, ejecuta la integración local multi-protocolo y el benchmark agregado, y documenta que c-ares se difiere a F12 porque el cliente sigue siendo bloqueante y usa `getaddrinfo`; auditoría multi-upstream, benchmarks, docs y CI |

No se empieza un corte si el anterior no ha cerrado su puerta. Una fase no se
considera completa porque compile: necesita tests de runtime, pruebas
adversariales, auditoría, documentación y, cuando prometa rendimiento,
benchmark reproducible.

#### 10.11.5 API pública de alto nivel

Las firmas siguientes fijan tipos y semántica; la implementación puede exponer
constructores como funciones libres si el codegen lo exige, como ya ocurre en
F11.A. Ninguna firma de esta sección se anuncia como disponible hasta su corte.

| Tipo | Forma | Métodos y constructores |
| --- | --- | --- |
| `Client` | `rune` con configuración, event loop y pool | `client(ClientConfig) -> Result<Client, TransportError>`, `request(Request, RequestOptions = ...) -> Result<Response, TransportError>`, `open_stream(Request, RequestOptions) -> Result<ResponseStream, TransportError>`, `open_request(Method, string, BodyFraming) -> Result<RequestWriter, TransportError>`, `websocket(Request, WebSocketOptions) -> Result<WebSocket, TransportError>`, `mut close() -> void`, `is_closed() -> bool` |
| `ClientConfig` | `rune` con TLS, DNS, proxy, límites y pool | `default()`, `with_tls(TlsOptions)`, `with_proxy(Proxy)`, `with_limits(Limits)`, `with_pool(PoolOptions)`, `with_dns(DnsOptions)`. **`DnsOptions`/`with_dns` no se implementan en F11.B**: el cliente usa `getaddrinfo` bloqueante y c-ares se decide en F12 (§10.11.40) |
| `RequestOptions` | `rune` con timeouts, redirects, cookies, compresión y cuerpo | `default()`, `with_timeout(Duration)`, `with_redirects(RedirectPolicy)`, `with_cookie_jar(ref<CookieJar>)`, `with_compression(Compression)`, `with_max_body(size_t)` |
| `ResponseStream` | `rune` con estado, cabeceras y lector | `status()`, `headers()`, `mut read(max_bytes: int) -> StreamReadResult`, `mut close() -> void`, `is_eof()`, `is_closed()`, `last_error()`; `eof()` marca el fin del cuerpo. Implementado en B.2e para el cliente C++ |
| `RequestWriter` / `BodyFraming` | `rune` con estado de escritura y framing `Chunked`/`Fixed(int)` sobre HTTP/1.1 o HTTP/2 | `url()`, `framing()`, `is_chunked()`, `is_http2()`, `declared_length()`, `bytes_written()`, `is_open()`, `is_finished()`, `is_aborted()`, `is_failed()`, `last_error()`, `jar()`, `mut write(vector<uint8_t>) -> HttpError?`, `mut write_text(string) -> HttpError?`, `mut finish() -> Result<Response, TransportError>`, `mut abort() -> void`. `ClientSession.finish_request(writer)` termina y actualiza el jar. Implementado en B.5d3 para HTTP/1.1 y en B.5d4 para HTTP/2; solo C++ |
| `Server` | `rune` con configuración, event loop y workers | `server(ServerConfig) -> Result<Server, TransportError>`, `mut serve(Handler) -> Result<void, TransportError>`, `mut shutdown(ShutdownOptions = ...) -> void`, `local_addr() -> SocketAddr?`, `is_running() -> bool` |
| `Http3Options` / `H3Client` | `rune` con CA, timeouts y límites; cliente HTTP/3 explícito | `http3_options()`, `with_ca_file`, `with_timeout`, `with_idle_timeout`, `with_handshake_timeout`, `with_limits`, `with_max_streams`; `http3_client(Http3Options)`, `http3_available()`, `request`, `send`, `get`, `post`, `put`, `patch`, `delete`, `head`, `options`, `close`, `is_closed`, `last_error`. Solo `https://` directo; sin proxy, redirects, pool, multiplexación ni streaming. Implementado en B.6c para C++ |
| `ServerConfig` | `rune` con bind, TLS, protocolos, workers, límites y compresión | `default()`, `bind(string, int)`, `with_tls(ServerTlsOptions)`, `with_workers(int)`, `with_limits(Limits)`, `with_protocols(Protocols)`, `with_graceful(ShutdownOptions)`, `with_compression(ServerCompressionOptions?)` |
| `ConnectionInfo` | `rune` con par, TLS, protocolo y SNI | `peer_addr()`, `local_addr()`, `protocol()`, `tls_version()`, `sni()`, `alpn()`, `is_secure()` |
| `TlsOptions` / `ServerTlsOptions` | `rune` con CA, certificado, clave y mTLS | `system_roots()`, `with_ca_file(string)`, `with_client_identity(string, string)`, `with_min_version(TlsVersion)`; el servidor usa `server_tls(cert_pem, key_pem)`, `server_tls_mutual(cert_pem, key_pem, client_ca_pem)`, `with_client_ca(string)`, `with_alpn(string)`, `with_min_version(TlsVersion)`, `with_max_version(TlsVersion)` y `with_handshake_timeout(int)` |
| `Cookie` / `CookieJar` | `rune` con pares y política | `cookie_jar_new()`, `CookieJar::add(Cookie)`, `get(string)`, `remove(string)`, `clear()`, `cookies()`, `header_for(url)`, `store_from_response(url, headers)`; `ClientSession` añade `add_cookie`, `remove_cookie`, `clear_cookies` y `cookie_header` |
| `Proxy` | `omen` con `None`, `Http(Url)`, `Https(Url)`, `NoProxy(vector<string>)` | `proxy_from_env()` solo si el usuario lo pide; no hay lectura implícita |
| `RedirectPolicy` | `omen` con `None`, `Manual`, `Follow(int)` | `follow(int)` acota el número de saltos entre 1 y 20; el valor por defecto es 10. Implementado en B.2a para el cliente C++ |
| `PoolOptions` | `rune` con `enabled`, `max_idle_per_origin`, `max_total` e `idle_timeout_ms` | `pool_options()`, `with_enabled(bool)`, `with_max_idle_per_origin(int)`, `with_max_total(int)` y `with_idle_timeout(int)`; por defecto activo, 4 por origen, 8 en total y 30 s. Implementado en B.2d para `ClientSession` |
| `Compression` | `omen` con `Identity`, `Gzip`, `Deflate`, `Brotli`, `Zstd` | `name()`, `is_required()`, `is_optional()`. Implementado en B.6a para C++ y JS |
| `CompressionOptions` | `rune` con `gzip`, `deflate`, `brotli` y `zstd` habilitados | `default_compression_options()`, `compression_none()`, `with_coding`, `without_coding`, `with_gzip`, `with_deflate`, `with_brotli`, `with_zstd`, `has`, `allows`, `is_enabled()` y `accept_encoding()`; por defecto gzip/deflate. `Client.with_brotli`/`with_zstd` son opt-in. Implementado en B.6a; la decodificación real es C++ |
| `ServerCompressionOptions` | `rune` con `CompressionOptions`, `min_size`, `max_size`, `max_output` y `level` | `server_compression()`, `validate_server_compression()`, `with_options`, `with_min_size`, `with_max_size`, `with_max_output`, `with_level`, `with_gzip`, `with_deflate`, `with_brotli`, `with_zstd`; por defecto gzip/deflate, 1 KiB mínimo, 16 MiB máximo, 16 MiB de salida y nivel 6. `ServerConfig.with_compression`/`H3ServerConfig.with_compression` lo activan; sin él no se comprime. Implementado en B.6d para C++ |
| `Multipart` | `rune` con partes y límites | `multipart_new()`/`multipart_with_boundary(string)`, `add_field(string, string)`, `add_file(string, string, Body)`, `finish() -> MultipartBodyResult`; `MultipartBody` expone `body()`, `content_type()` y `boundary()`. El parser `multipart_parse(string, vector<uint8_t>, MultipartOptions)` devuelve `MultipartParseResult` con `MultipartForm`; `multipart_from_request(Request, MultipartOptions)` es el helper de servidor y `multipart_request`/`multipart_attach` el de cliente. Implementado en B.5c para C++ y JS |
| `WebSocket` | `rune` con estado y transporte | `websocket_connect(url, WebSocketOptions) -> Result<WebSocket, TransportError>`, `send_text(string)`, `send_binary(vector<uint8_t>)`, `ping(vector<uint8_t>)`, `mut receive(int) -> WebSocketReceiveResult`, `mut close(int, string)`, `is_open()`, `is_closed()`, `close_code()`, `close_reason()`. Implementado en B.5a para C++ |
| `WebSocketOptions` | `rune` con timeout, límites, CA y Origin | `websocket_options()`, `with_timeout(int)`, `with_max_frame(size_t)`, `with_max_message(size_t)`, `with_max_header(size_t)`, `with_ca_file(string)`, `with_origin(string)`. Por defecto 30 s, 1 MiB de frame, 16 MiB de mensaje y 64 KiB de handshake |
| `WebSocketMessage` / `WebSocketReceiveResult` | `rune` con mensaje completo o error | `kind()`, `is_text()`, `is_binary()`, `is_close()`, `text()`, `bytes()`, `close_code()`, `close_reason()`; el resultado distingue mensaje, error y cierre. `Server::accept_websocket(Request, WebSocketOptions)` hace el upgrade desde HTTP/1.1/TLS |
| `SseEvent` / `SseParser` / `EventStream` | `rune` con evento, parser portable y lector nativo | `SseEvent` expone `data()`, `event()`, `id()`, `has_id()`, `retry()` y `last_event_id()`; `SseParser.feed`/`feed_text`, `next_event()`, `finish()`, `error()`, `last_event_id()` y `retry_ms()`; `EventStream.connect(url, SseOptions)`, `mut next_event()`/`receive()`, `close()`, `last_event_id()`, `retry_ms()` y `reconnects()`. Parser/formateador en C++ y JS; cliente solo C++ (B.5b) |
| `Limits` | `rune` con cotas explícitas | `default()`, `with_max_header_bytes(size_t)`, `with_max_body_bytes(size_t)`, `with_max_connections(size_t)`, `with_timeouts(Timeouts)` |
| `TransportErrorKind` | `omen` con `Dns`, `Connect`, `Tls`, `Timeout`, `Protocol`, `Limit`, `Closed`, `Io`, `Proxy`, `Upgrade`, `Unsupported` | `name()` |
| `TransportError` | `rune` con tipo, mensaje, detalle y origen | `kind()`, `message()`, `detail()`, `source()`, `to_string()` |

Reglas de forma:

- La API conserva los tipos de F11.A; `Request` y `Response` no se duplican.
- `Client` y `Server` son valores explícitos: no hay cliente, servidor, pool ni
  cookie jar globales.
- Los errores de transporte son valores; no hay excepciones del lenguaje.
- Ninguna operación bloqueante se disfraza de asíncrona. En C++ el cliente
  bloquea el hilo que llama; el event loop interno sigue atendiendo E/S.
- Las APIs de servidor son solo C++. En JS, `server`, `serve`, `shutdown` y
  `ServerConfig` responden `E0812`.
- `TlsOptions` no tiene un flag “inseguro”: si no se puede verificar la cadena
  o el nombre, la conexión falla.

#### 10.11.6 Concurrencia, backpressure y límites

La concurrencia no se resuelve con `async/await` en C++ ni con hilos por
conexión. B.0 describía un event loop basado en libuv; B.3a implementa por ahora
un acceptor `poll` con pool acotado de workers de transporte y deja el reactor
libuv completo pendiente. El estado real de B.3 es:

- **Cliente C++**: una llamada bloqueante ejecuta su E/S hasta completar la
  petición o agotar el plazo. El usuario puede usar un `Client` desde varios
  hilos solo si cada hilo tiene su propio cliente o si serializa el acceso; no
  hay estado compartido implícito.
- **Cliente HTTP/2 (B.4d)**: `ClientSession` conserva una sesión nghttp2 por
  origen y configuración; `send_batch` abre varios streams en esa sesión y los
  avanza hasta completarlos, devolviendo las respuestas en orden. La API es
  bloqueante y un solo hilo avanza la sesión; no hay handler concurrente ni
  promesa de callbacks paralelos. `open_stream` entrega bloques con flow
  control real: solo consume los bytes que el llamador lee. `Client` sin pool
  abre y cierra una sesión por petición, también multiplexable dentro de un
  lote.
- **Servidor C++ (B.3a)**: un acceptor basado en `poll` acepta conexiones y las
  encola en una cola acotada. Un pool acotado de workers de **transporte** toma
  una conexión, lee y parsea una petición y la entrega a una segunda cola. El
  handler se ejecuta en el hilo que llama a `serve`, de forma serializada, y
  escribe la respuesta. No hay callback C hacia closures ni handler concurrente.
  Las colas nunca crecen sin límite. Un worker puede quedar ocupado por un
  cuerpo lento; el timeout de petición acota ese tiempo. Las conexiones idle
  keep-alive también pueden ocupar un worker hasta el timeout idle.
- **Limitación arquitectónica**: un pool de handlers real exige que la closure
  del handler cruce a `thread`, pero `ThreadSafe` rechaza capturar
  `function<...>` (`E0609`) y no existe `Send`/`Sync` ni un contenedor
  compartido de handlers. Las opciones son (a) cambiar el lenguaje para
  permitir un handler `ThreadSafe` explícito, (b) exigir un handler de nivel
  superior y un registro global con sincronización probada, o (c) mantener el
  despachador serializado y añadir un reactor no bloqueante para que los
  workers solo toquen peticiones completas. B.3a elige (c) en su parte de
  acceptor y documenta el límite; no promete paralelismo de handler.
- **JS**: `fetch`/`Promise`; no hay servidor ni pool controlable. Las
  capacidades que el host no ofrece se documentan como divergencia.

Límites por defecto del contrato (todos configurables; superarlos devuelve
`Limit`, nunca trunca en silencio):

| Límite | Valor por defecto | Nota |
| --- | --- | --- |
| Línea de petición | 8 KiB | Incluye método, target y versión |
| Bloque de cabeceras | 64 KiB | Suma de nombres y valores |
| Número de cabeceras | 100 | Evita amplificación |
| Cuerpo bufferizado | 16 MiB | El streaming no bufferiza el cuerpo completo |
| Compresión de servidor | 1 KiB..16 MiB de entrada, 16 MiB de salida | Opt-in; solo respuestas bufferizadas; `min_size`, `max_size`, `max_output` y `level` configurables |
| Bloque de escritura de petición | 16 MiB | Límite del shim HTTP/1.1 y HTTP/2; un bloque mayor devuelve `invalid_request` |
| Conexiones concurrentes | 1024 | Por servidor |
| Backlog de accept | 128 | Configurable por plataforma |
| Workers del servidor | `min(8, max(2, CPUs))` | Nunca se crean hilos por conexión |
| Timeout de conexión/TLS | 10 s cada uno | El handshake no queda abierto |
| Timeout de petición | 30 s | Incluye cabeceras y cuerpo |
| Timeout idle | 60 s | Keep-alive y HTTP/2 |
| Pool por origen | 16 idle | Total 128; idle 90 s |
| Redirecciones | 10 | `Follow(n)` puede reducirlo |
| Streams HTTP/2 concurrentes | 100 | Anunciado en SETTINGS; B.4d respeta el máximo negociado por el par |
| Frame / mensaje WebSocket | 1 MiB / 16 MiB | 64 KiB de handshake; timeout 30 s |
| HTTP/3 cliente: cabeceras/cuerpo | 64 KiB / 16 MiB | Configurable con `with_limits`; el cuerpo se bufferiza |
| HTTP/3 cliente: timeout/handshake/idle | 30 s / 10 s / 60 s | Configurables; el plazo total acota toda la petición |
| HTTP/3 cliente: streams/streams uni | 100 / 8 | `max_streams` acota los bidi; el cliente abre 3 streams uni |
| Conexiones HTTP/3 del servidor | 32 | Límite B.6b; 8 connection IDs por conexión |
| Drenaje de shutdown | 10 s | Luego se fuerza el cierre |

Backpressure:

- En B.2e, `ResponseStream::read` es bloqueante: espera al socket hasta el
  timeout y devuelve bytes, EOF o un error; no hay `WouldBlock` ni acumulación
  sin cota. `max_body` acota el total y el parser no bufferiza el cuerpo
  completo. Un modelo con `WouldBlock` y agua alta/baja pertenece al servidor y
  a los cortes asíncronos posteriores, no a este cliente C++.
- B.5d1 usa escritura bloqueante con timeout, no agua alta/baja con
  `WouldBlock`. No hay cola de aplicación: cada `ResponseWriter.write` espera
  al socket hasta `ServerConfig.timeout_ms`; si el cliente no lee, el productor
  se frena y, al vencer el plazo, la conexión se cierra con `timeout`. El único
  búfer es el del núcleo, acotado por el sistema operativo. Una desconexión se
  detecta como `closed`. No se consume memoria sin límite.
- B.5d2 aplica el mismo modelo sobre HTTP/2: `tinta_h2_server_write` bloquea
  hasta que nghttp2 entrega todos los bytes al transporte o vence el plazo.
  Respeta la ventana remota; si el par no envía WINDOW_UPDATE, el productor se
  frena. El proveedor DATA devuelve `NGHTTP2_ERR_DEFERRED` cuando no hay datos,
  así que nghttp2 no acumula un cuerpo no escrito. Un RST_STREAM se devuelve
  como `http2_stream_reset`; una desconexión, como `closed`. No se promete
  `WouldBlock` ni un reactor no bloqueante.
- B.5d3 aplica el mismo modelo a la petición HTTP/1.1: `RequestWriter.write`
  llama al shim TCP/TLS y bloquea hasta que el socket acepta el bloque o vence
  el timeout del cliente. No hay cola de aplicación entre el productor y el
  socket; un servidor que no lee frena al productor y un plazo vencido devuelve
  `timeout`. Una desconexión devuelve `closed`/`io_failure`; `abort` cierra la
  conexión. La petición es chunked o de longitud fija, nunca bufferiza el
  cuerpo completo ni se reintenta o reproduce tras un redirect.
- B.5d4 aplica el mismo modelo a la petición HTTP/2: `tinta_h2_client_write_stream`
  bloquea hasta que nghttp2 entrega el bloque al transporte o vence el plazo.
  Respeta la ventana de stream y de conexión y `SETTINGS_MAX_FRAME_SIZE`; si el
  par no envía WINDOW_UPDATE, el productor se frena. El proveedor DATA devuelve
  `NGHTTP2_ERR_DEFERRED` entre escrituras, así que no hay cola de aplicación ni
  cuerpo acumulado. RST_STREAM/GOAWAY devuelven `http2_stream_reset`/
  `http2_goaway`; un plazo vencido, `timeout`; `abort` emite RST_STREAM y
  descarta la sesión. La sesión vuelve al pool solo tras END_STREAM y respuesta
  completa.
- HTTP/2 respeta el flow control del protocolo en cliente y servidor. B.4d
  desactiva la actualización automática de ventana en el cliente y consume cada
  bloque cuando lo entrega al llamador; `open_stream` frena al servidor si el
  usuario no lee. El pool no reutiliza una sesión con streams a medias ni
  después de GOAWAY.
- `shutdown` pasa por `Running → Draining → Stopped`: deja de aceptar, termina
  las peticiones en curso, vence el plazo y cierra. Es idempotente.

#### 10.11.7 Stack nativo, licencias y fijación

La capa nativa de `tinta` es un binding agregado: varios upstreams, cada uno
con su versión, licencia y checksum. La metadata multi-upstream se diseña en
[`docs/bindings.md`](bindings.md#21-bindings-agregados-varios-upstreams); no se
oculta un upstream dentro de un único checksum.

| Upstream | Rol | Licencia | Decisión | Versión de referencia verificada |
| --- | --- | --- | --- | --- |
| OpenSSL 3 | TLS, X.509, ALPN, mTLS | `Apache-2.0` | Obligatorio | 3.6.5 (última 3.x verificada; los paquetes existentes siguen fijando 3.0.0 como mínimo) |
| libuv | Event loop, TCP, DNS base, timers | `MIT` | **No enlazado en F11.B**; el servidor usa `poll` + workers y el reactor no bloqueante queda para F12 | 1.53.0 (referencia, sin pin activo) |
| llhttp | Parser HTTP/1.1 | `MIT` | Obligatorio; vendorizado desde B.2h | 9.5.0 |
| nghttp2 | HTTP/2 y HPACK | `MIT` | Obligatorio para H2 | 1.71.0 |
| nghttp3 | HTTP/3 y QPACK | `MIT` | Obligatorio para H3 | 1.19.0 |
| ngtcp2 | QUIC y transporte H3 | `MIT` | Obligatorio para H3 | 1.26.0 |
| zlib | gzip/deflate | `Zlib` | Obligatorio | 1.4 |
| Brotli | `br` | `MIT` | Opcional | 1.2.1 |
| Zstandard | `zstd` | `BSD-3-Clause` | Opcional; solo la opción BSD, nunca GPL-2.0 | 1.6.0 |
| c-ares | DNS asíncrono | `MIT` | **Opcional; diferido a F12** (decisión B.6f) | 1.34.9 (referencia, sin pin activo) |
| IDNA/punycode | Nombres internacionales | — | **No implementado en F11.B**; el host se pasa tal cual a `getaddrinfo` y F12 decide | Sin upstream |

Las versiones de la tabla se verificaron el **2026-12-04** con la documentación
resuelta en Context7 y con las releases y los archivos `LICENSE` oficiales de
cada upstream. Son referencias, no un pin de B.0: **B.1 debe fijar el tag/commit
exacto y el checksum real de cada upstream**; este documento no inventa
checksums. OpenSSL 4.x existe, pero B.0 mantiene la línea 3.x que ya usan
`sello-tls`, `sello-aes` y `sello-sign`; migrar de major es una decisión
separada con su propia auditoría. Las licencias se aceptan solo si están en la lista cerrada de §9.3.
Zstandard es dual (`BSD-3-Clause` o `GPL-2.0`); se elige la primera y la segunda
se rechaza. OpenSSL exige `NOTICE`; los demás conservan su `LICENSE`.

El manifiesto final de `tinta` fija **ocho** upstreams reales:
`openssl`, `zlib`, `brotli`, `zstd`, `llhttp`, `nghttp2`, `ngtcp2` y
`nghttp3`. OpenSSL y zlib son checksums declarativos; Brotli, Zstandard,
llhttp, nghttp2, ngtcp2 y nghttp3 se auditan como árbol vendorizado íntegro.
`libuv` no se enlaza (el acceptor es `poll` + workers) y `c-ares` no se enlaza
(DNS bloqueante con `getaddrinfo`); ninguno de los dos aparece como upstream
activo en el manifiesto. IDNA/punycode no está implementado: un nombre
internacional se pasa tal cual al resolvedor del sistema y F12 decide si se
añade. No se finge que estas tres piezas existan.

No se ejecutan scripts de instalación. La compilación nativa se declara en
`[native]` (incluye `include_dirs`, `links`, `c_sources` y, si aplica,
`static_libs`) y se documenta por plataforma. Linux es la plataforma con suite
nativa completa; macOS y Windows se prueban en CI con los límites que se
declaren. Si un upstream no compila en una plataforma, la capacidad se marca
como no disponible allí, no se finge paridad.

#### 10.11.8 `umbral` híbrido y `faro` puro

`umbral` conserva su contrato de routing y middleware, pero en F11.B su
manifiesto pasa a `kind = "hybrid"`:

- La capa C++ conecta `umbral::Router::dispatch` con el servidor de `tinta`, sin
  añadir hilos ni E/S al router.
- La capa JS mantiene el router puro para aplicaciones de cliente o pruebas sin
  servidor.
- `umbral` no declara upstreams propios: el código nativo y los upstreams
  pertenecen a `tinta`. Si en el futuro necesita un binding propio, se documenta
  como un paquete separado, nunca dentro del núcleo puro.
- El middleware sigue siendo un guardián síncrono en F11.B; cualquier
  middleware “onion” con `next` exigiría una decisión explícita y tests de
  captura de estado.

`faro` sigue siendo `kind = "pengu"`, sin `[native]`, sin `[binding]` y sin
dependencia de `tinta` o `umbral`. Prometheus, OTLP, StatsD y exportación
remota quedan para después de F11.B. Desde F11.B.6e `tinta` ofrece hooks
explícitos y opcionales; la aplicación decide si los conecta a `faro` o a su
sistema, y `faro` conserva su independencia.

#### 10.11.9 Paridad JavaScript y `E0812`

El backend JavaScript de `tinta` conserva el **núcleo portable**, pero **no
incluye una capa de transporte propia en F11.B**:

- No hay cliente `fetch`/`Promise` empaquetado por `tinta`, ni sockets, TLS
  crudo, HTTP/2 de bajo nivel, HTTP/3, proxy, mTLS, servidor, WebSocket nativo,
  SSE de red ni hooks de transporte en JavaScript. El servidor HTTP es solo C++.
  La aplicación usa el `fetch` del host directamente y asume su semántica, sin
  prometer la de `tinta`.
- El núcleo portable (`Method`, `Url`, `Headers`, `Body`, `Request`, `Response`,
  errores, cookies, redirects, compresión, multipart, SSE parser y tipos de
  hooks) sí compila en C++ y JavaScript con paridad funcional.
- Las APIs C++ nativas responden `E0812` con una nota que indica que el
  transporte es exclusivo de C++. Esto incluye `Client`, `ClientSession`,
  `ResponseStream`, `RequestWriter`, `Server`, `ServerConfig`, `H3Server`,
  `H3Client`, `WebSocket`, `EventStream`, `ResponseWriter` y `with_hooks` de
  transporte.
- `Hooks`, `HookEvent`, `HookKind`, `HookDirection` y `HookOutcome` son tipos
  puros y existen en el núcleo portable para que una aplicación JS pueda
  construir o probar eventos. El transporte nativo no emite hooks en JS.
- No hay `async/await` nuevo en el lenguaje: el cliente C++ sigue siendo
  bloqueante y JavaScript usa las promesas que ya ofrece el host.

La matriz de divergencias está en `docs/javascript.md`.

#### 10.11.10 Criterios de aceptación de F11.B.0

F11.B.0 se acepta cuando:

- [x] `docs/libraries.md` contiene la matriz de paridad, los no objetivos, las
  fases B.0–B.6, la API de alto nivel, la concurrencia y los límites.
- [x] `docs/bindings.md` contiene el diseño multi-upstream compatible con
  `pengu audit`, sin un checksum agregado que oculte upstreams.
- [x] La política de licencias incluye `Zlib` y mantiene el rechazo de
  GPL/AGPL/LGPL/MPL/SSPL.
- [x] `tinta` y `umbral` se documentan como híbridos de F11.B; `faro` sigue
  puro.
- [x] El servidor JS y `async/await` en C++ quedan explícitamente fuera.
- [x] No se añaden códigos de diagnóstico nuevos; se reutilizan `E0310` para el
  manifiesto y `E0326` para la integridad del binding.
- [x] `README.md`, `AGENTS.md` y `CHANGELOG.md` reflejan el corte.
- [x] `bun run typecheck`, `bun run test:docs` y `git diff --check` pasan.
- [x] B.1 no se implementó en el corte B.0; el manifiesto de `packages/tinta`
  era `kind = "pengu"` entonces y B.1.2a lo convirtió en `kind = "hybrid"`
  (estado final en §10.11).

#### 10.11.11 F11.B.1.2a — cliente HTTP/1.1 nativo

B.1.2a convierte `packages/tinta` en `kind = "hybrid"` y entrega el primer
corte vertical del transporte:

- **Núcleo portable:** `src/tinta.pengu` conserva la API de F11.A y sigue
  compilando con `--target js`. `Response` añade `header`, `text`, `bytes`,
  `json`, `is_ok` y `error` sin duplicar el tipo.
- **Capa C++:** `src/cpp.pengu` expone `Client`, `client()` y las operaciones
  `request`, `send`, `get`, `post`, `put`, `patch`, `delete`, `head`,
  `options` y `close`. Es bloqueante; cada petición abre una conexión y envía
  `Connection: close`.
- **Shim TCP:** `native/src/tinta_tcp.c` usa sockets POSIX y ofrece `connect`,
  `read`, `write` y `close` con timeouts independientes de conexión, lectura y
  escritura. Los handles son opacos y se validan en una tabla con generación.
  No hay TLS, DNS asíncrono, event loop ni hilos por conexión.
- **Metadata:** el manifiesto declara `[native]` con
  `include_dirs`/`c_sources` y `[native.linux].links = ["pthread"]`. **No
  declara `[binding]`** porque en este corte no enlaza un upstream externo:
  usa la interfaz de sockets del sistema. OpenSSL, libuv y llhttp se fijarán
  con versión, licencia y checksum reales cuando se usen; no se inventan
  checksums.
- **HTTP/1.1:** se parsean línea de estado, cabeceras, `Content-Length` y
  cuerpo. Se admite cuerpo delimitado por cierre ordenado. `HEAD`, `204` y
  `304` no llevan cuerpo. `Transfer-Encoding: chunked` se rechaza con
  `chunked_unsupported`. Una respuesta malformada es `invalid_response`.
- **Límites:** 64 KiB de cabeceras y 16 MiB de cuerpo por defecto, timeout de
  30 s por operación, todos configurables. Superarlos devuelve
  `header_too_large`, `body_too_large` o `timeout`; nunca se trunca en
  silencio.
- **Fuera de este corte histórico:** TLS cliente en B.1.2a
  (`tls_unsupported`; B.1.2b lo añade), servidor (B.1.2c), HTTP/2, HTTP/3,
  redirects automáticos, cookies, proxy, compresión, pooling, keep-alive,
  chunked y streaming. El cliente JavaScript con `fetch`/`Promise` tampoco se
  implementa: `src/js.pengu` solo expone el núcleo portable y el servidor
  responde `E0812` cuando se pide la capa C++ con `--target js`.
- **Plataformas:** el shim es POSIX; Linux y macOS son las plataformas
  previstas en B.1.2a. Windows queda fuera de este corte y no se finge paridad.
- **`umbral`:** pasa a `kind = "hybrid"` porque depende de `tinta` híbrida.
  Conserva su router portable y sus tests; sus capas `cpp`/`js` son reexports
  del núcleo. B.1.2c entrega el servidor de `tinta`, pero no rediseña `umbral`:
  conectarlo al servidor con un adaptador explícito queda para B.3.
- **Cierre:** `tests/packages/tinta_client.test.ts` levanta un servidor
  HTTP/1.1 local y cubre GET, POST, cabeceras repetidas, estados no 2xx,
  timeout, conexión rechazada, límites, respuesta malformada y chunked
  rechazado. `pengu audit`, `pengu bindgen --check`, la compilación del shim
  con `-Wall -Wextra -Werror` y la suite completa forman parte de la puerta.

#### 10.11.12 F11.B.1.2b — TLS cliente

B.1.2b añade HTTPS al cliente nativo sin ampliar el alcance a servidor,
HTTP/2, HTTP/3, redirects, cookies, proxy, pooling ni chunked:

- **Decisión:** `sello-tls` se examinó primero. Su API permite leer y escribir
  sobre un `TlsStream`, pero no acepta timeouts: `connect` no tiene plazo y
  `read`/`write` pueden esperar indefinidamente. Un cliente HTTP que ignore los
  plazos de `tinta` no cumple el contrato de límites, y el plan nativo de
  `tinta` solo compila fuentes de su propio paquete. Por eso B.1.2b implementa
  un shim TLS mínimo propio sobre el mismo OpenSSL 3 ya fijado y auditado, sin
  duplicar la librería criptográfica.
- **API:** `TlsOptions` con `tls_system_roots()`, `tls_options(ca_file = "",
  alpn = "http/1.1")`, `ca_file()`, `alpn()`, `with_ca_file(ruta)` y
  `with_alpn(protocolos)`. `Client.with_tls(opciones)` sustituye la
  configuración; sin llamada explícita, `https://` usa las CAs del sistema y
  anuncia `http/1.1`. No existe un flag para desactivar la verificación.
- **TLS:** OpenSSL 3, TLS 1.2/1.3, SNI para nombres DNS, verificación de IP
  contra los SAN de IP, CA del sistema o archivo PEM, ALPN opcional y error
  `alpn_mismatch` si el servidor negocia algo distinto de `http/1.1`.
- **Transporte:** el shim `native/src/tinta_tls.c` usa el mismo esquema de
  socket no bloqueante y `poll` que el TCP. El plazo de `with_timeout` cubre
  conexión TCP, handshake, lectura y escritura. Los handles son opacos,
  validados por generación y referencia. Límites de 64 KiB de cabeceras, 16 MiB
  de cuerpo y máximo de 600000 ms se conservan.
- **Metadata:** `pengu.toml` declara `[binding.upstreams.openssl]` con OpenSSL
  3.0.0, Apache-2.0 y el checksum declarativo ya usado por `sello-tls`;
  `[binding.generated]` fija `tinta_tcp.d.pengu` y `tinta_tls.d.pengu`.
  `NOTICE` y `licenses/openssl.txt` conservan la atribución.
- **Fuera de este corte:** servidor TLS, mTLS, OCSP/CRL, cliente JS con
  `fetch`/`Promise`, HTTP/2 y HTTP/3. `umbral` no cambia su API.
- **Cierre:** `tests/packages/tinta_client.test.ts` levanta servidores HTTP y
  TLS locales con la PKI de `sello-tls` y una fixture caducada propia. Cubre
  GET/POST HTTPS, SNI, ALPN, CA incorrecta, hostname incorrecto, certificado
  caducado, servidor en claro contra HTTPS, timeout, límites, chunked y
  `http://`. Se añaden ABI de los structs TLS, compilación con
  `-Wall -Wextra -Werror`, `pengu audit`, `pengu bindgen --check` y la
  comprobación de que no hay API pública insegura.

#### 10.11.13 F11.B.1.2c — servidor HTTP/1.1 básico

B.1.2c añade el primer servidor HTTP/1.1 de `tinta`, solo C++/POSIX y sin
callback C. El handler vive en PenguScript con un modelo explícito:

- **API:** `ServerConfig(host, port, backlog, timeout_ms, max_header_bytes,
  max_body_bytes, keep_alive)`, `server_config()`, `server(config)` y `Server`
  con `bind()`, `local_port()`, `accept_request(timeout_ms)`,
  `send_response(response)`, `close_connection()` y `close()`. `Request`
  conserva `method()`, `headers()`, `body()`, `version()`, `path()` y
  `query()`; `Response` es el mismo tipo de F11.A.
- **Modelo:** `accept_request` acepta una conexión y lee exactamente una
  petición. Un timeout se devuelve con `ServerAcceptResult::is_timed_out()`. Un
  error de parseo deja la conexión pendiente para que el handler envíe
  `server_error_response(error)` o su propia respuesta; `send_response` añade
  `Connection: close` y `Content-Length`, no escribe cuerpo en `HEAD` y cierra
  la conexión.
- **Shim POSIX:** `native/include/tinta_server.h` y
  `native/src/tinta_server.c` ofrecen `bind` (puerto efímero incluido),
  `accept`, `read`, `write` y `close` con timeouts y handles opacos validados
  por generación. El C solo transporta bytes; el parser HTTP/1.1 y los límites
  viven en `server_support.pengu`. No hay TLS servidor, hilos, event loop ni
  pool.
- **HTTP/1.1 estricto:** línea de petición `METHOD SP /target SP HTTP/1.1`,
  `CRLF`, `Host` obligatorio, cabeceras válidas, `Content-Length` y cuerpos.
  `HEAD` no lleva cuerpo. Se rechazan `Transfer-Encoding: chunked`
  (`chunked_unsupported`), métodos desconocidos (`unsupported_method`),
  cabeceras excesivas (`header_too_large` → 431), cuerpos excesivos
  (`body_too_large` → 413) y peticiones malformadas (`invalid_request` → 400).
  Un ClientHello TLS se detecta y devuelve `tls_unsupported`; no se finge TLS
  servidor.
- **Concurrencia en este corte:** una conexión por vez y sin keep-alive real;
  cada respuesta cierra la conexión. B.1.2d sustituye esta limitación por
  reutilización secuencial; el event loop, el pool de workers y el drenaje
  siguen fuera.
- **Metadata:** el manifiesto añade `native/src/tinta_server.c` y fija
  `bindings/tinta/tinta_server.d.pengu` con su SHA-256. No se añade ningún
  upstream nuevo: el servidor usa sockets del sistema.
- **JS:** el servidor no existe en `--target js`. Usar la capa
  `invoke "tinta/cpp"` con target JavaScript responde `E0812`; no hay stubs que
  simulen aceptar peticiones.
- **Cierre:** `tests/packages/tinta_server.test.ts` ejecuta un binario del
  servidor en otro proceso con puerto efímero y cubre GET/POST, método, ruta,
  query, versión, cabeceras, cuerpo, `HEAD`, 404, 405, 400, 413, 431, método
  desconocido, chunked, intento TLS, puerto ocupado, timeout de accept y
  `E0812` en JS. La suite sin red del paquete prueba configuración, bind
  efímero, puerto ocupado y cierre. El shim compila con `-Wall -Wextra
  -Werror`, se mide su ABI y `pengu audit`/`pengu bindgen --check` cierran la
  puerta.

#### 10.11.14 F11.B.1.2d — keep-alive y chunked

B.1.2d completa la semántica HTTP/1.1 del servidor y del cliente de `tinta`
sin añadir código nativo ni upstreams:

- **Keep-alive:** en HTTP/1.1 la conexión se reutiliza salvo
  `Connection: close`; en HTTP/1.0 solo con `Connection: keep-alive`
  explícito. `accept_request` lee la siguiente petición de la misma conexión,
  conserva el resto ya leído y responde con la versión recibida.
  `ServerAcceptResult::is_disconnected()` distingue un cierre ordenado del par
  de un timeout o un error de parseo.
- **Límites de conexión:** `idle_timeout_ms` (60 s por defecto) y
  `max_requests` (100 por defecto) se configuran con `with_idle_timeout` y
  `with_max_requests`. El timeout idle cierra sin fabricar un error; el límite
  de peticiones fuerza `Connection: close` en la última respuesta permitida.
- **Chunked de entrada:** `Transfer-Encoding: chunked` se decodifica con
  extensiones de chunk y trailers. Se exige CRLF tras cada trozo, se validan
  los trailers, se limita el tamaño de la línea, el número de trozos, el cuerpo
  y las cabeceras de trailer, y se comprueba el tamaño declarado antes de
  reservar memoria. Un chunk no hexadecimal, un trailer sin `:` o un cuerpo
  truncado producen 400; superar `max_body` produce 413. HTTP/1.0 con chunked
  petición sigue siendo `chunked_unsupported` (501).
- **Chunked de salida:** `response_chunked(response)` marca la respuesta para
  emitir `Transfer-Encoding: chunked` sin `Content-Length`. El cuerpo se
  codifica completo en memoria en trozos de 16 KiB; `HEAD` no escribe cuerpo y
  una respuesta a HTTP/1.0 se degrada a `Content-Length`. No hay streaming
  incremental ni backpressure.
- **Cliente:** decodifica respuestas chunked con extensiones, trailers y los
  mismos límites; ya no devuelve `chunked_unsupported` ante una respuesta
  chunked válida. Un chunk malformado o truncado es `invalid_response` y un
  cuerpo excesivo es `body_too_large`.
- **HTTP/1.0:** el servidor no exige `Host` y responde con `HTTP/1.0`. Un
  ClientHello TLS se detecta tras la primera lectura y devuelve
  `tls_unsupported` con 400, sin cerrar en silencio.
- **Cierre:** los tests de servidor cubren extensiones/trailers, chunk y
  trailer malformados, límites, chunked en HTTP/1.0, respuestas chunked,
  `HEAD`, peticiones secuenciales y encadenadas, `Connection: close`, HTTP/1.0,
  timeout idle y `max_requests`. El cliente cubre chunked válido, malformado,
  CRLF inválido y límite. Siguen fuera B.2b/B.3, TLS servidor, event loop,
  pool de workers, streaming incremental, HTTP/2 y HTTP/3.

#### 10.11.15 F11.B.2a — redirects del cliente

B.2a entrega el primer corte de B.2: redirects del cliente HTTP/1.1 nativo,
sin cookies, proxy, pool, compresión, streaming ni cambios en el servidor.

- **API portable:** `RedirectPolicy` es un `omen` con `None`, `Manual` y
  `Follow(int)`; `follow(n)` construye `Follow(n)` y `redirect_limit` devuelve
  el límite (-1 para `None`/`Manual`). El rango válido es 1..20 y el valor por
  defecto de `client()` es `Follow(10)`. `Client.with_redirects(policy)` y
  `Client.redirects()` completan la API inmutable; el constructor de `Client`
  conserva sus argumentos anteriores y añade la política con valor por
  defecto.
- **Semántica de método y cuerpo:** 301, 302 y 303 convierten `POST` en `GET`
  sin cuerpo; en 301/302 los demás métodos conservan método y cuerpo, mientras
  que 303 conserva el método distinto de `POST` pero elimina el cuerpo. 307 y
  308 conservan método y cuerpo. `HEAD` sigue siendo `HEAD` y nunca lleva
  cuerpo en un salto, incluso si la petición original tenía uno.
- **Location:** se acepta una URL absoluta o una referencia relativa resuelta
  contra la URL actual con `url_join` (incluye `//host` y rutas con `..`). Un
  `Location` ausente o vacío es `invalid_response`; una URL inválida conserva
  el error de URL estable (`invalid_url`, `invalid_host`, `invalid_path`…). No
  se inventa un destino si el 3xx no lo trae.
- **Límite y bucles:** cada salto debe apuntar a una URL no visitada. Un bucle
  por URL repetida o agotar `Follow(n)` devuelve `too_many_redirects`
  (código nuevo y estable). Una política `Follow(n)` fuera de 1..20 no se
  recorta en silencio: `with_redirects` deja un error de configuración y la
  primera petición devuelve `invalid_limit`.
- **`None` y `Manual`:** ambos devuelven la respuesta 3xx sin seguirla; no hay
  una diferencia de comportamiento oculta entre ellos. `Manual` existe para
  que el código exprese que la decisión es del llamador.
- **Cross-origin:** si cambia esquema, host o puerto, el siguiente salto
  elimina `Authorization`, `Proxy-Authorization` y `Cookie`, y elimina `Host`
  para que el cliente calcule el del nuevo origen. Las cookies todavía no
  existen como API; la cabecera se elimina por si el usuario la puso a mano.
  El cliente no resucita credenciales si la cadena vuelve al origen original.
- **HTTP y HTTPS:** un redirect puede cambiar de `http` a `https` o al revés.
  El salto `https` usa `TlsOptions` del cliente con la misma verificación de
  cadena y nombre; no hay opción insegura. Cada salto abre su propia conexión
  TCP/TLS porque B.2a no introduce pooling.
- **Errores:** se reutilizan `invalid_limit`, `invalid_response` y los errores
  de URL; solo se añade `too_many_redirects` a `HttpErrorKind`.
- **Fuera de B.2a:** cookies, `CookieJar`, proxy, `CONNECT`, compresión,
  pooling, streaming, reintentos, `Retry-After`, `Referer`, HTTP/2, HTTP/3 y
  cualquier cambio de servidor. No se implementa B.2b ni B.3.
- **Cierre:** `tests/packages/tinta_client.test.ts` levanta dos servidores HTTP
  locales (uno para cross-origin) y uno TLS; la integración cubre 301/302/303/
  307/308, relativo, absoluto, cross-origin con credenciales, límite, bucle,
  `Location` ausente/inválido, `None`/`Manual`, `POST 303 -> GET`, cuerpo
  preservado en 307/308, `HEAD`, HTTP -> HTTPS y política fuera de rango. El
  test de TypeScript verifica método, path, cabeceras y cuerpo recibidos por
  el servidor. También se añade una regresión de codegen para variantes sin
  payload de un `omen` cualificado con realm.

#### 10.11.16 F11.B.2b — gzip y deflate en el cliente

B.2b entrega la compresión de respuesta del cliente HTTP/1.1 nativo. No añade
cookies, proxy, `CONNECT`, pooling, streaming incremental, compresión de
servidor ni cambios de protocolo.

- **Negociación:** `client()` envía `Accept-Encoding: gzip, deflate` si el
  usuario no fijó esa cabecera. `Client.with_compression(bool)` y
  `Client.compression()` permiten desactivar la negociación; con `false` se
  envía `Accept-Encoding: identity` y una respuesta gzip/deflate devuelve
  `unsupported_encoding` en lugar de descomprimirse en silencio. Una cabecera
  `Accept-Encoding` puesta a mano se conserva.
- **Decodificación:** se admiten `Content-Encoding: gzip` y
  `Content-Encoding: deflate`; `identity` atraviesa sin cambios. El `deflate`
  puede ser el formato zlib (RFC 1950) o el deflate crudo (RFC 1951): el
  formato se decide por la cabecera zlib y no se reintenta una segunda
  decodificación. Una cadena de varias codificaciones o una codificación
  desconocida devuelve `unsupported_encoding`.
- **Límite y bombas:** `max_body` se aplica al cuerpo **descomprimido**. El
  shim zlib comprueba el límite mientras infla, así que no reserva ni produce
  más bytes que el límite. El cuerpo recibido en el wire conserva el mismo
  límite como cota de memoria. Un cuerpo descomprimido que supera `max_body`
  devuelve `body_too_large`.
- **Verificación:** gzip usa el trailer RFC 1952 y zlib comprueba CRC-32 e
  ISIZE. Un gzip truncado, corrupto, con CRC/tamaño incorrecto, con basura al
  final o un deflate inválido devuelve `invalid_response`. Un `deflate` con
  diccionario preajustado se rechaza. No se aceptan miembros gzip concatenados
  en este corte.
- **Sin doble decodificación:** `Content-Encoding: gzip, deflate` no se
  interpreta como dos pasadas; es `unsupported_encoding`. Tampoco se decodifica
  un cuerpo que ya venga vacío: `HEAD`, 204 y 304 no tienen cuerpo.
- **Cabeceras de respuesta:** tras una decodificación correcta se eliminan
  `Content-Encoding` y `Content-Length`, porque ya no describen el cuerpo
  entregado. `Transfer-Encoding: chunked` se conserva por compatibilidad con
  B.1.2d, pero el cuerpo expuesto ya está ensamblado y descomprimido.
- **Redirects y chunked:** el cuerpo se decodifica después de resolver
  `Content-Length`/chunked y solo en el salto final; un redirect a un recurso
  comprimido funciona con la misma política. TLS, timeouts y límites actuales
  no cambian.
- **Upstream nativo:** `native/include/tinta_zlib.h` y
  `native/src/tinta_zlib.c` son un shim mínimo sobre zlib con handles opacos;
  no exponen `raw<T>`, `unsafe` ni `extern`. `pengu.toml` declara
  `[binding.upstreams.zlib]` con zlib 1.4, licencia `Zlib`, URL oficial y el
  SHA-256 real del tarball. `pengu audit` lo reporta como checksum declarativo
  porque no hay árbol vendorizado; `licenses/zlib.txt` y `NOTICE` conservan la
  atribución. La capa nativa enlaza la zlib del sistema con `links = ["z"]`.
- **Errores:** se añade `unsupported_encoding` a `HttpErrorKind`. Los errores
  de formato reutilizan `invalid_response`; superar el límite reutiliza
  `body_too_large`.
- **Fuera de B.2b:** cookies, `CookieJar`, proxy, `CONNECT`, pooling,
  streaming, compresión de peticiones, compresión de servidor, Brotli,
  Zstandard, HTTP/2, HTTP/3 y B.2c/B.3–B.6. No se implementa ninguna API de
  servidor nueva.
- **Cierre:** `tests/packages/tinta_client.test.ts` sirve respuestas gzip,
  deflate zlib, deflate crudo, gzip chunked, gzip con redirect, gzip grande,
  gzip truncado, gzip corrupto, CRC incorrecto, codificación desconocida,
  doble codificación y una bomba que supera `max_body`. La integración
  PenguScript comprueba `Accept-Encoding` por defecto y desactivado, `HEAD` y
  204 sin cuerpo, cabecera manual y todos los errores estables. El shim compila
  con `-Wall -Wextra -Werror`, se mide su ABI y `pengu audit`/`pengu bindgen
  --check` cierran la puerta.

#### 10.11.17 F11.B.2c — cookies del cliente

B.2c entrega cookies HTTP de cliente. No añade proxy, `CONNECT`, pooling,
streaming, compresión de servidor ni cambios de protocolo, y no crea un jar
global.

- **API portable:** `SameSite` es un `omen` con `Unspecified`, `Lax`, `Strict`
  y `None`. `Cookie` contiene nombre, valor, dominio, path, `expires_at`
  (epoch en segundos o `none` para cookie de sesión), `Secure`, `HttpOnly`,
  `SameSite` y el flag interno `host_only`. `CookieJar` es un valor con
  `add`, `get`, `remove`, `clear`, `cookies`, `header_for(url)`,
  `store_from_response(url, headers)` y variantes `*_at(..., ahora)` para
  pruebas deterministas. `cookie_jar_new()` construye un jar vacío. Los tipos
  y el jar compilan en C++ y JavaScript; no usan `extern`, `raw<T>` ni
  `unsafe`.
- **Parser `Set-Cookie`:** acepta `Domain`, `Path`, `Expires` (RFC 1123),
  `Max-Age`, `Secure`, `HttpOnly` y `SameSite`. `Max-Age` prevalece sobre
  `Expires`; un `Max-Age` no positivo o un `Expires` pasado elimina la cookie
  existente con la misma identidad (nombre, dominio, path). Un nombre, valor o
  dominio inválido, una cabecera sin `=` o un `Secure` emitido por http se
  ignoran sin romper la respuesta ni las demás `Set-Cookie`.
- **Dominio:** sin `Domain` la cookie es host-only y solo se envía al host que
  la emitió. Con `Domain` se acepta el host exacto o un subdominio; se
  rechazan dominios de una sola etiqueta, TLD sueltos, dominios no relacionados
  y dominios sobre un host IP que no coincidan exactamente. El punto inicial
  se normaliza. **No se implementa una lista de sufijos públicos**: la regla
  conservadora de dos etiquetas no sustituye a la PSL.
- **Path y `Secure`:** sin `Path` se usa el directorio de la URL que emitió la
  cookie; un `Path` que no empieza por `/` también cae en ese valor por
  defecto. El matching es por segmento (`/a` cubre `/a/b`, no `/ab`). Una
  cookie `Secure` solo se envía por https y no se almacena si llega por http.
  `HttpOnly` y `SameSite` se conservan como metadatos; `tinta` no ejecuta
  JavaScript, así que `HttpOnly` no cambia el envío HTTP.
- **`ClientSession`:** `client_session(client)` y
  `client_session_with(client, jar)` construyen una sesión con jar propio.
  `Client` sigue siendo el cliente sin estado. `ClientSession` expone
  `client()`, `jar()`, `cookies()`, `cookie_header(target)`, `with_client`,
  `with_jar`, `add_cookie`, `remove_cookie`, `clear_cookies`, `close` y las
  mismas peticiones (`request`, `send`, `get`, `post`, `put`, `patch`,
  `delete`, `head`, `options`) que `Client`, pero como métodos `mut` porque
  actualizan el jar. Dos sesiones no comparten cookies.
- **Envío y redirects:** cada petición construye `Cookie` con las cookies del
  jar que casan con la URL, ordenadas por path más largo. Se guardan las
  `Set-Cookie` de todos los saltos, no solo del final. Al cambiar de origen se
  descarta la cookie manual del usuario, pero el jar vuelve a decidir por
  dominio: una cookie host-only no viaja a otro host y una cookie de dominio
  solo viaja a su dominio o subdominios. Las cookies no se separan por puerto,
  igual que en HTTP.
- **Cookie manual:** una cabecera `Cookie` puesta por el usuario se conserva si
  no hay jar. Con jar se combina con la del jar sin repetir nombres; si hay
  conflicto, gana la manual. El valor se elimina solo en un redirect
  cross-origin.
- **Errores:** no se añade ningún `HttpErrorKind`. Una cookie malformada no es
  un error de transporte; el parser la ignora. No hay excepciones ni estado
  global.
- **Fuera de B.2c:** proxy, `CONNECT`, pooling, streaming, cookies de
  servidor, PSL, partición por sitio (`SameSite` no se aplica porque no hay
  navegador), `Partitioned`, `Priority`, prefijos `__Host-`/`__Secure-`,
  persistencia en disco, HTTP/2, HTTP/3 y B.2d/B.3–B.6. No se implementa
  compresión de servidor ni de peticiones.
- **Cierre:** `packages/tinta/tests/cookies.test.pengu` cubre host-only, dominio,
  subdominio, path, `Secure`, `HttpOnly`, `SameSite`, `Expires`, `Max-Age`,
  borrado, valores malformados, múltiples `Set-Cookie`, orden por path y dos
  jars independientes en C++ y JavaScript. `tests/integration.pengu` y
  `tests/packages/tinta_client.test.ts` levantan servidores HTTP y TLS locales
  y comprueban que la siguiente petición envía la cookie, que dos sesiones no
  la comparten, la cookie manual, path, expiración, borrado, dominio no
  relacionado, redirect con `Set-Cookie`, cross-origin sin filtrado y
  `Secure` solo por https.

#### 10.11.18 F11.B.2d — pool de conexiones del cliente

B.2d añade keep-alive reutilizable al cliente HTTP/1.1 nativo. El pool es
**explícito y de sesión**: no hay pool global, no se comparte con otra
`ClientSession` y `Client` sigue abriendo y cerrando una conexión por petición.
No añade proxy, `CONNECT`, streaming, HTTP/2, HTTP/3, llhttp ni B.3.

- **API:** `PoolOptions(enabled = true, max_idle_per_origin = 4, max_total = 8,
  idle_timeout_ms = 30000)` con `enabled()`, `max_idle_per_origin()`,
  `max_total()`, `idle_timeout_ms()`, `with_enabled(bool)`,
  `with_max_idle_per_origin(int)`, `with_max_total(int)` y
  `with_idle_timeout(int)`. `pool_options()` construye la política por
  defecto y `validate_pool_options` valida el rango (1..1024 por origen,
  1..4096 total, 1..600000 ms). `ClientSession` añade `pool_options()`,
  `is_pool_enabled()`, `idle_connections()`, `with_pool(PoolOptions)` y
  `with_pool_enabled(bool)`. `with_pool`, `with_pool_enabled`, `with_client` y
  `with_jar` son `mut` y cierran el pool anterior antes de devolver la sesión
  nueva: así no se comparten handles entre sesiones ni se filtran conexiones
  con una configuración vieja.
- **Clave de origen:** esquema + host + puerto + configuración TLS relevante
  (CA y ALPN para https). Un cambio de CA, ALPN, host, puerto o esquema impide
  reutilizar. La clave no incluye cookies ni cabeceras de aplicación.
- **Reutilización:** una conexión vuelve al pool solo si la respuesta no pide
  `Connection: close`, la petición tampoco lo pidió y el cuerpo quedó
  completamente enmarcado (`Content-Length`, chunked o sin cuerpo por `HEAD`,
  204 y 304). Un cuerpo delimitado por EOF no se reutiliza. La conexión se
  toma del pool antes de conectar; si no hay una compatible, se abre una nueva.
- **Límites:** `max_idle_per_origin` acota las conexiones ociosas por clave y
  `max_total` las de toda la sesión. Al liberar una conexión que no cabe se
  cierra en el acto; no se evicta una conexión viva. `idle_timeout_ms` se mide
  con `monotonic_millis`; una conexión vencida se cierra y se descarta antes de
  buscar una nueva.
- **Errores y cierre:** un fallo de escritura, lectura o parseo cierra y
  descarta la conexión sin devolverla al pool. `ClientSession.close()` vacía el
  pool y después marca el cliente como cerrado; es idempotente. No quedan
  handles sin cerrar en los caminos de error. Una conexión reutilizada que el
  servidor cerró entre peticiones produce el error de transporte normal; B.2d
  no reintenta peticiones no idempotentes.
- **Redirects, cookies, compresión y TLS:** cada salto usa el mismo mecanismo;
  al ser blocking y secuencial, una sesión mantiene como máximo una conexión
  en uso y, por tanto, como máximo una ociosa por origen en la práctica. Los
  redirects, el jar, gzip/deflate, chunked, TLS y los timeouts conservan su
  semántica. El pool no cambia `max_body` ni `max_header`.
- **Nativo:** no se añade upstream ni shim. El pool reutiliza los handles de
  `tinta_tcp.c` y `tinta_tls.c`; `HttpStream` ya cierra de forma idempotente y
  valida generaciones. `pengu audit` y `pengu bindgen --check` siguen igual.
- **Fuera de B.2d:** proxy, `CONNECT`, streaming/backpressure, reintentos,
  `Retry-After`, HTTP/2, HTTP/3, pool de servidor, B.2e, B.3, B.4–B.6 y
  cualquier cambio de protocolo. No se implementa compresión de servidor ni de
  peticiones.
- **Cierre:** `tests/pool.test.pengu` cubre opciones, validación y sesión sin
  red; `tests/integration.pengu` y `tests/packages/tinta_client.test.ts`
  levantan servidores keep-alive que cuentan conexiones por etiqueta y
  comprueban dos GET con una conexión, `Connection: close`, distinto origen,
  límite total, timeout idle, pool desactivado, aislamiento entre sesiones,
  cierre de sesión, redirect + cookie y descarte tras un error de parseo. El
  test de TypeScript también verifica que no quedan sockets abiertos al
  terminar.

#### 10.11.19 F11.B.2e — streaming de respuesta

B.2e añade lectura incremental del cuerpo en el cliente HTTP/1.1 nativo. No
implementa proxy, `CONNECT`, llhttp, HTTP/2, HTTP/3, streaming de petición,
WebSocket, SSE, multipart ni B.3. El cliente sigue siendo bloqueante: `read`
espera al socket hasta el timeout, no devuelve `WouldBlock`.

- **API:** `Client.open_stream(metodo, target, cuerpo)` y
  `ClientSession.open_stream(metodo, target, cuerpo)` devuelven
  `StreamOpenResult` (`is_ok`, `is_err`, `value() -> ResponseStream`, `error()`)
  en cuanto llegan las cabeceras. `ResponseStream` expone `status()`,
  `headers()`, `read(max_bytes) -> StreamReadResult`, `close()`, `is_eof()`,
  `is_closed()` y `last_error()`. `StreamReadResult` ofrece `is_ok`, `is_err`,
  `value()`/`bytes()`, `eof()` y `error()`. La API de streaming no expone
  handles, `raw<T>`, `unsafe` ni `extern`.
- **Framing:** `Content-Length`, `Transfer-Encoding: chunked` con extensiones y
  trailers, y cuerpo delimitado por cierre. `HEAD`, 204 y 304 terminan en la
  primera lectura. El chunked se decodifica de forma incremental: el parser
  mantiene un búfer de bytes, el estado del chunk y los trailers, sin acumular
  el cuerpo completo. `max_body` se aplica al total entregado, un chunk cuyo
  tamaño exceda el resto permitido devuelve `body_too_large` y el número de
  trozos se limita como en el parser bufferizado. El límite de trailers usa
  `max_header`. Un chunk o trailer malformado es `invalid_response`.
- **Pool:** el estado del pool se comparte por `shared<ClientPool>` entre la
  sesión y los streams abiertos, sin pool global. Al llegar al EOF, el stream
  devuelve el handle al pool solo si el cuerpo se consumió completo, el búfer
  quedó vacío, la petición/respuesta no pidieron cerrar y el framing es
  reutilizable. Un error o `close()` anticipado cierran el socket. Si la sesión
  cerró su pool mientras un stream sigue activo, la liberación posterior cierra
  el handle en vez de insertarlo en un pool cerrado. `Client` no tiene pool:
  cierra al terminar o al llamar a `close()`.
- **Redirects y cookies:** `open_stream` no sigue redirects, con independencia
  de la política; un 3xx se entrega como stream normal. En `ClientSession`, el
  jar envía sus cookies al abrir y guarda las `Set-Cookie` de las cabeceras en
  ese momento. Un cambio de origen no existe porque no hay saltos.
- **Compresión:** el streaming no decodifica gzip/deflate de forma incremental.
  La petición anuncia `identity` salvo que el usuario fije `Accept-Encoding` a
  mano; el cuerpo se entrega tal cual y las cabeceras de entidad siguen
  visibles. La decodificación incremental queda para un corte posterior.
- **Ciclo de vida:** `ResponseStream` es un valor explícito sin destructor
  implícito, igual que `HttpStream`: hay que consumirlo o cerrarlo. Copiarlo
  comparte el handle y el pool; el contrato documenta no copiarlo. Un `read`
  posterior al EOF devuelve `eof` sin bytes; un `read` posterior a un cierre
  anticipado también termina sin leer más datos.
- **Nativo:** no se añade upstream ni shim. Se reutilizan los handles de
  `tinta_tcp.c` y `tinta_tls.c`; `ResponseStream` conserva el token opaco y
  `HttpStream` gana `detach()` para transferir la conexión al pool sin
  cerrarla. `pengu audit` y `pengu bindgen --check` siguen igual.
- **JavaScript:** el núcleo portable sigue compilando en JS, pero `open_stream`
  y `ResponseStream` son exclusivos de C++; `--target js` responde `E0812`. La
  alternativa documentada es `fetch`/`Promise` y los streams del host, sin
  `ResponseStream` de `tinta`.
- **Cierre:** `tests/client_offline.test.pengu` valida tipos y errores sin red;
  `tests/integration.pengu` y `tests/packages/tinta_client.test.ts` levantan
  servidores reales y cubren `Content-Length` en trozos, chunked con
  extensión/trailer, cuerpo hasta cierre, `HEAD`/204/304, `max_body` declarado y
  acumulado, lectura parcial, `close` anticipado, error a mitad, `Connection:
  close`, redirect no seguido, cookies al abrir y reutilización/no
  reutilización del pool contando conexiones aceptadas. El test de TypeScript
  comprueba que no quedan sockets abiertos al terminar.

#### 10.11.20 F11.B.2f — proxy HTTP

B.2f añade proxy HTTP para peticiones `http://`. No implementa `CONNECT`, proxy
HTTPS/TLS, llhttp, HTTP/2, HTTP/3 ni B.3. El proxy es una configuración
explícita del cliente: no se leen `http_proxy`, `https_proxy` ni `no_proxy` del
entorno.

- **API portable:** `Proxy` es un `omen` del núcleo que compila en C++ y
  JavaScript: `None`, `Http(Url)`, `Https(Url)` y `NoProxy(vector<string>)`.
  `proxy_http(url)`, `proxy_https(url)`, `proxy_no_proxy(hosts)`, `proxy_name`,
  `proxy_url`, `proxy_mode`, `proxy_bypasses` y `validate_proxy` no dependen de
  sockets. `Client.with_proxy(proxy)` sustituye la configuración; `proxy()` la
  consulta y el valor por defecto es `None`. `ClientSession` usa siempre la
  configuración del `Client` que posee. Una `Url` de proxy inválida no lanza:
  se guarda como error de configuración y la primera petición lo devuelve.
- **Transporte:** con `Http(proxy)` y un destino `http://`, el cliente conecta
  al host/puerto del proxy y envía el request-target en forma absoluta
  `http://host[:puerto]/ruta?query`. El `Host` sigue siendo el del destino y
  las cabeceras del usuario se conservan. El fragmento nunca viaja. En B.2f no
  se aplicaba proxy a `https://`: esa combinación devolvía
  `proxy_connect_unsupported`, igual que una configuración `Https(proxy)`,
  porque exigía `CONNECT` o TLS contra el proxy. B.2g implementa el túnel
  `CONNECT`; `Https(proxy)` sigue fuera por no implementar TLS contra el proxy.
- **`NoProxy`:** es el modo directo con una lista de hosts exentos. El matching
  es exacto o por sufijo de subdominio con punto (`example.com` coincide con
  `example.com` y `api.example.com`, no con `notexample.com`); ignora
  mayúsculas y un punto inicial. No interpreta puertos, CIDR, comodines ni
  variables de entorno. En este corte no hay una variante que combine proxy y
  lista de exclusión: `NoProxy` siempre conecta directo.
- **Sin autenticación de proxy:** una cabecera `Proxy-Authorization` con un
  proxy HTTP activo devuelve `invalid_request` antes de conectar, con un
  mensaje que la nombra. No hay credenciales implícitas, ficheros de
  credenciales ni desafío 407.
- **Pool, redirects, cookies y streaming:** la clave del pool incluye el proxy
  y el destino, así que una conexión al proxy nunca se mezcla con una conexión
  directa ni con otro origen. `ClientSession` reutiliza conexiones al proxy con
  el mismo `Connection: keep-alive` y los mismos límites. Los redirects usan el
  proxy en cada salto `http://`; un salto a `https://` devolvía
  `proxy_connect_unsupported` en B.2f. B.2g convierte ese salto en un túnel
  `CONNECT`. El jar envía y guarda cookies con el origen del
  destino, no con el proxy. `open_stream` también usa el request-target
  absoluto y el pool de la sesión. gzip/deflate, chunked, timeouts, `max_body`
  y `max_header` conservan su semántica.
- **Errores en B.2f:** `proxy_connect_unsupported` era estable y se usaba para
  `https://` con proxy y para `Https(proxy)`. B.2g lo sustituye por
  `proxy_connect_failed` (el proxy rechaza el túnel) y `proxy_tls_unsupported`
  (`Https(proxy)`). Un proxy caído conserva el error de
  transporte normal (`connection_refused`, `dns_failure`, `timeout`). Un proxy
  `Http` con una URL que no sea `http://` se rechaza con `unsupported_scheme`.
- **Nativo:** no se añade upstream, shim ni `.d.pengu`. Se reutilizan los
  handles de `tinta_tcp.c`; `pengu audit` y `pengu bindgen --check` siguen
  igual. La API pública no expone `unsafe`, `raw<T>` ni `extern`.
- **JavaScript:** `Proxy` y sus helpers son portables, pero el transporte sigue
  siendo exclusivo de C++; `Client`/`ClientSession` con proxy responden `E0812`
  con `--target js`. La alternativa es `fetch`/`Promise` y el proxy del host.
- **Fuera de B.2f:** `CONNECT`, proxy HTTPS/TLS, autenticación de proxy,
  variables de entorno, llhttp, HTTP/2, HTTP/3, B.2g, B.3 y B.4–B.6.
- **Cierre:** `tests/client_offline.test.pengu` cubre la configuración, el
  matching, los errores sin red y la cabecera de autenticación;
  `tests/proxy_integration.pengu` y `tests/packages/tinta_client.test.ts`
  levantan un proxy real que reenvía `GET`/`POST` y responde directamente a
  rutas controladas, y comprueban request-target absoluto, `Host`, cabeceras,
  `NoProxy`, proxy caído, `https://` con proxy, `Proxy-Authorization`,
  redirects, cookies, pool y streaming. El test de TypeScript verifica que no
  quedan sockets abiertos.

#### 10.11.21 F11.B.2g — CONNECT y TLS sobre proxy

B.2g añade `CONNECT` para `https://` sobre un proxy HTTP. El TLS se hace de
extremo a extremo dentro del túnel: el proxy ve `CONNECT` y bytes TLS, nunca el
tráfico HTTP en claro. No implementa TLS contra el proxy (`Https`),
autenticación de proxy, llhttp, HTTP/2, HTTP/3 ni B.3.

- **Transporte:** con `Http(proxy)` y un destino `https://`, el cliente conecta
  al proxy, envía `CONNECT host:puerto HTTP/1.1\r\nHost: host:puerto\r\n\r\n`
  (autoridad siempre con puerto, corchetes para IPv6) y exige una respuesta
  2xx. Las cabeceras se leen con `max_header`; un cuerpo tras la respuesta
  `CONNECT` en un 2xx es un error de protocolo. El fallo del proxy devuelve
  `proxy_connect_failed` con el código HTTP en el detalle y cierra el socket.
  Un destino `http://` conserva el request-target absoluto de B.2f.
- **TLS sobre el túnel:** el handshake usa el hostname del destino para SNI y
  para verificar el certificado; no se resuelve DNS de nuevo. La cadena y el
  nombre se verifican siempre con la CA del sistema o el PEM de
  `TlsOptions.ca_file()`; ALPN sigue siendo `http/1.1`. Una CA incorrecta
  devuelve `certificate_verification` y un nombre que no coincide con el
  certificado devuelve `hostname_mismatch`, igual que en TLS directo.
- **Propiedad del mirror:** el shim TCP transfiere el socket al shim TLS
  mediante una función interna (`tinta_tcp_detach_fd`), no pública. A partir de
  la transferencia el handle TCP queda cerrado; si el handshake falla, el shim
  TLS cierra el mirror, y si termina bien `tinta_tls_close` lo libera. Un
  handle inventado o ya transferido devuelve `closed` sin desreferenciar.
  `tinta_tls_connect_adopted` se declara en `tinta_tls.h` y el `.d.pengu`
  generado se verifica con `pengu bindgen --check`.
- **`Proxy::Https`:** exigiría TLS contra el proxy y devuelve
  `proxy_tls_unsupported` antes de abrir red. No hay autenticación de proxy:
  `Proxy-Authorization` sigue devolviendo `invalid_request`. `NoProxy` sigue
  siendo modo directo y no abre túneles.
- **Pool:** la clave incluye el proxy, el destino y la configuración TLS
  (CA/ALPN). El túnel vuelve al pool solo si la respuesta no pide cerrar y el
  cuerpo quedó completo; un error de `CONNECT`, TLS, framing o E/S cierra el
  socket y no deja handles. `ClientSession` reutiliza el mismo túnel en
  peticiones y streams al mismo origen.
- **Redirects, cookies y streaming:** cada salto `https://` con `Http(proxy)`
  usa `CONNECT` y TLS; el jar indexa por el origen del destino, no por el
  proxy. `open_stream` usa el mismo túnel y devuelve la conexión al pool al
  llegar al EOF. Un 3xx se entrega como respuesta normal en streaming, igual
  que en B.2e.
- **JavaScript:** `Proxy`, `proxy_mode` y el matching siguen siendo portables;
  el túnel, TLS y el transporte con proxy son exclusivos de C++. Un programa
  que use `Client`/`ClientSession` con proxy y `--target js` responde `E0812`.
- **Fuera de B.2g:** TLS contra el proxy (`Https`), autenticación de proxy,
  llhttp, HTTP/2, HTTP/3, streaming de petición, B.2h y B.3–B.6.
- **Cierre:** `tests/proxy_connect_integration.pengu` y
  `tests/packages/tinta_client.test.ts` levantan un proxy `CONNECT` real y un
  servidor TLS de fixture. Cubren GET/POST con TLS verificado, `Host` y
  cabeceras, CA incorrecta, hostname incorrecto, proxy que rechaza el túnel,
  `Https(proxy)`, `NoProxy`, `Proxy-Authorization`, pool con un solo túnel,
  cierre sin sockets y streaming. Se añade
  `examples/client_proxy_connect.pengu` y
  `benchmarks/proxy_connect_bench.pengu`.

#### 10.11.22 F11.B.2h — llhttp 9.5.0 en el parser HTTP/1.1

B.2h adopta llhttp 9.5.0 (MIT) como parser de la línea inicial y las
cabeceras de cliente y servidor. No implementa B.3, HTTP/2, HTTP/3,
WebSocket, SSE, multipart, autenticación de proxy, TLS contra el proxy,
streaming de petición ni un event loop de servidor.

- **Decisión de empaquetado:** llhttp se **vendoriza** en
  `packages/tinta/third_party/llhttp` con `include/llhttp.h` y los tres
  fuentes que produce la release (`src/llhttp.c`, `src/api.c`, `src/http.c`).
  Se elige árbol vendorizado, no enlace del sistema, porque el parser forma
  parte de la garantía de protocolo: la versión compilada debe ser siempre
  9.5.0, no la que tenga el host. `[binding.upstreams.llhttp]` declara
  versión, URL, licencia `MIT`, `vendored` y el SHA-256 del árbol;
  `pengu audit` lo reporta como **árbol vendorizado íntegro**, no como
  checksum declarativo. `LICENSE`, `LICENSE-MIT`, `README.md`,
  `licenses/llhttp.txt` y `NOTICE` conservan la atribución.
- **Frontera nativa:** `native/include/tinta_http.h` y
  `native/src/tinta_http.c` envuelven llhttp con una API C de resultado y un
  formato textual de solo hexadecimal. No se devuelven punteros a llhttp ni
  se expone `raw<T>`, `unsafe` o `extern` en la API pública de `tinta`. El
  shim compila con `-Wall -Wextra -Werror`; llhttp se compila como upstream
  vendorizado.
- **Cobertura:** `tinta_http_parse_request_head` y
  `tinta_http_parse_response_head` parsean línea inicial, cabeceras, orden y
  duplicados, `Content-Length`, `Transfer-Encoding: chunked` y flags de
  conexión. `llhttp_set_lenient_chunked_length` conserva el comportamiento
  histórico de aceptar `Transfer-Encoding` junto con `Content-Length` (gana
  chunked y la cabecera sigue visible). Se exige HTTP/1.1 en respuestas
  normales, HTTP/1.0/1.1 donde el contrato ya lo permitía (`CONNECT` y
  peticiones del servidor) y un rango de estado explícito. Un método
  desconocido conserva `unsupported_method`; una petición malformada
  conserva `invalid_request`.
- **Compatibilidad:** llhttp es el parser principal, pero se conserva el
  parser histórico como **fallback** cuando llhttp rechaza una forma que
  `tinta` aceptaba antes y el parser histórico sí acepta. El caso documentado
  es `Content-Length` duplicado con el mismo valor: llhttp lo rechaza con
  `HPE_UNEXPECTED_CONTENT_LENGTH` y `tinta` sigue aceptándolo; si los valores
  difieren, sigue siendo un error. Este fallback no cambia la API pública ni
  oculta el uso de llhttp: los binarios enlazan `llhttp_execute` y el shim, y
  una prueba lo verifica por símbolos, no por texto de log.
- **Cuerpo y framing:** el cuerpo, el chunked incremental, las extensiones,
  los trailers, `HEAD`/204/304, los límites `max_header`/`max_body` y los
  cuerpos delimitados por cierre siguen en los decodificadores PenguScript ya
  probados. B.2h no reescribe el streaming ni cambia el pool, redirects,
  cookies, compresión o proxy. La migración del decodificador de cuerpo a
  llhttp queda como trabajo posterior, si se justifica.
- **Límites declarados:** el shim recibe un bloque de cabeceras ya delimitado
  por el llamador; no parsea el cuerpo ni decide por sí mismo cuándo termina
  un mensaje con cuerpo. `max_header` se comprueba en el llamador y en el
  shim. Windows sigue fuera de la capa nativa. El parser histórico se
  conserva solo por compatibilidad y no se anuncia como parser principal.
- **Fuera de B.2h:** B.3 (event loop, pool de workers, routing con `umbral`,
  graceful shutdown), HTTP/2, HTTP/3, WebSocket, SSE, multipart, streaming de
  petición, autenticación de proxy y TLS contra el proxy.
- **Cierre:** `tests/packages/tinta_http.test.ts` compila el shim contra la
  copia vendorizada, comprueba llhttp 9.5.0, flags de framing, `CONNECT`
  1.0/1.1, duplicados, límites y errores estables, y exige que los binarios de
  cliente y servidor enlacen `llhttp_execute` y el shim. `tinta_client.test.ts`
  añade lecturas byte a byte, cabeceras divididas, cabeceras duplicadas,
  bytes sobrantes y streaming fragmentado; `tinta_server.test.ts` añade
  peticiones byte a byte, cabeceras divididas y `Content-Length` duplicado.
  `pengu audit`, `pengu bindgen --check`, `pengu test .`, `-Wall -Wextra
  -Werror` y la suite completa cierran la puerta.

#### 10.11.23 F11.B.3a/B.3b — servidor con acceptor, pool y routing

B.3a entrega el servidor que acepta varias conexiones a la vez y B.3b lo
conecta con `umbral`. No se entrega un reactor libuv completo ni un pool de
handlers; la limitación es explícita.

- **Acceptor y colas:** `native/src/tinta_server.c` añade
  `tinta_server_queue_*`, `tinta_server_accept_loop_*`,
  `tinta_server_loop_stop` y `tinta_server_close_connections`. El acceptor usa
  `poll` con un plazo corto y alimenta una cola acotada (1024 mensajes) con
  handles opacos. Las colas son thread-safe, con `pthread_mutex`/`cond`, y
  nunca crecen sin límite: un empuje lleno devuelve `queue_full`.
- **Workers:** `Server::serve_until(handler, max_requests)` arranca
  `config.workers()` hilos de PenguScript (`with_workers`, 1..64). Cada worker
  toma una conexión, llama al parser HTTP/1.1 existente y entrega cabeza,
  cuerpo y sobrante al despachador por la cola de peticiones. No ejecuta el
  handler. El handler corre serializado en el hilo de `serve`; no hay callback
  C hacia closures. Un cuerpo lento puede retener un worker hasta el timeout de
  petición; una conexión idle keep-alive puede retenerlo hasta el timeout idle.
- **Límites:** `with_max_connections` (1..65536) limita las conexiones vivas
  por listener. Se conservan `max_header`, `max_body`, timeout de petición,
  idle, `max_requests` por conexión y keep-alive HTTP/1.1/1.0. El cuerpo se
  bufferiza hasta `max_body`; B.3a no expone un lector incremental de socket.
  Las respuestas se escriben completas o chunked en memoria, sin streaming
  incremental.
- **Parada ordenada:** SIGTERM/SIGINT marcan la parada. `serve` deja de
  aceptar, drena la cola de peticiones hasta `drain_timeout_ms`, cierra las
  conexiones ociosas y, al vencer el plazo, fuerza el cierre con `shutdown` y
  reporta `forced_connections()`. `shutdown` es idempotente fuera del bucle;
  llamarlo desde el hilo que sirve devuelve un error, no finge drenaje.
- **Routing:** `umbral::serve_router(server, router, max_requests)` usa
  `Router::dispatch_wire`. Se cubren 404, 405 con `Allow`, HEAD sobre GET
  (conserva `Content-Length`, omite cuerpo), OPTIONS automático y explícito,
  middleware y error handler. `Router::dispatch` mantiene el contrato F11.A de
  vaciar el cuerpo en HEAD; la variante de wire solo la usa el servidor.
- **JS:** las APIs de servidor siguen respondiendo `E0812`. No hay stub que
  simule aceptar peticiones.
- **Fuera de B.3:** reactor libuv completo, handler concurrente, streaming
  bidireccional de petición/respuesta, HTTP/2, HTTP/3, WebSocket, SSE,
  multipart, TLS servidor y autenticación de proxy.
- **Cierre:** `tests/packages/tinta_server_loop.test.ts` cubre routing, 64
  conexiones concurrentes, cabecera lenta, cancelación, SIGTERM con drenaje,
  SIGTERM forzado y puerto cerrado; `tests/packages/tinta_server.test.ts`
  conserva el servidor explícito B.1.2c/d. `tests/server_offline.test.pengu`
  prueba la configuración nueva. `pengu audit`, `pengu bindgen --check`,
  `pengu test .`, `pengu fmt --check`, `-Wall -Wextra -Werror` y la suite
  completa cierran la puerta.

#### 10.11.24 F11.B.4a — cliente HTTP/2 sobre nghttp2

B.4a entrega el cliente HTTP/2 nativo de un solo stream. No entrega servidor
HTTP/2, multiplexación entre peticiones concurrentes, HTTP/3, WebSocket, SSE ni
multipart; esas capacidades siguen en B.4d–B.6.

- **API explícita:** `Http2Mode` (`Disabled`, `Tls`, `TlsFallback`,
  `PriorKnowledge`) y `Http2Options` (modo, máximo de streams y ventana inicial)
  viven en la capa C++. `Client.with_http2(opciones)` sustituye la
  configuración y `Client.http2()` la consulta; el valor por defecto es
  `Disabled`, así que HTTP/1.1 no cambia. `http2_tls()`, `http2_tls_fallback()`
  y `http2_prior_knowledge()` construyen las políticas habituales.
  `validate_http2_options` acota streams a 1..1000 y la ventana a
  16 KiB..16 MiB; un valor fuera de rango es `invalid_limit`.
- **TLS y ALPN:** `Tls` exige que el servidor seleccione `h2`; si no hay
  selección o se elige otro protocolo, devuelve `alpn_mismatch`.
  `TlsFallback` anuncia `h2,http/1.1` y, si el servidor elige HTTP/1.1 o no
  elige ALPN, continúa HTTP/1.1 por la misma conexión TLS. El shim TLS amplía
  su resultado con el ALPN negociado mediante `tinta_tls_connect_negotiated`;
  `tinta_tls_connect` conserva la semántica histórica de aceptar solo
  `http/1.1`. La verificación de cadena, nombre, SNI, CA y timeouts no se
  relaja y no existe un modo inseguro.
- **h2c:** `PriorKnowledge` habla HTTP/2 en claro solo sobre `http://`, sin
  `Upgrade` ni `HTTP2-Settings`. `Tls` sobre `http://`, `PriorKnowledge` sobre
  `https://` y cualquier modo HTTP/2 con proxy devuelven `http2_unsupported`;
  no se degrada el protocolo ni se ignora la configuración en silencio.
- **Wire y nghttp2:** `native/src/tinta_h2.c` usa nghttp2 1.71.0 para
  HEADERS/DATA, pseudo-campos, HPACK, SETTINGS, flow control, trailers,
  GOAWAY y RST_STREAM. Una llamada abre un stream, envía la petición, lee hasta
  el cierre ordenado y devuelve la respuesta; no hay sesión persistente,
  `async/await` ni multiplexación. Se anuncian
  `SETTINGS_MAX_CONCURRENT_STREAMS`, `SETTINGS_INITIAL_WINDOW_SIZE`,
  `SETTINGS_MAX_HEADER_LIST_SIZE` y `SETTINGS_ENABLE_PUSH=0`. El cuerpo de
  petición se entrega con un data provider y el de respuesta se acumula hasta
  `max_body`; superar el límite aborta con `body_too_large`.
- **Validación:** las cabeceras de petición se normalizan a minúsculas y se
  validan con nghttp2; `Connection`, `Proxy-Connection`, `Keep-Alive` y
  `Upgrade` se descartan; `Host` y `Content-Length` se sustituyen por
  `:authority` y por el tamaño real del cuerpo; `Transfer-Encoding` y `Expect`
  devuelven `invalid_request`; `TE` solo admite `trailers`. La respuesta se
  valida contra `max_header`, no admite pseudo-campos fuera de `:status`, y un
  valor con NUL/CR/LF es `invalid_response`.
- **Errores estables:** `http2_unsupported`, `http2_goaway` y
  `http2_stream_reset` se añaden a `HttpErrorKind`. `RST_STREAM` y
  `REFUSED_STREAM` se reportan como `http2_stream_reset`; el resto de fallos
  reutilizan `timeout`, `closed`, `io_failure`, `body_too_large`,
  `header_too_large`, `invalid_response`, `alpn_mismatch` y
  `certificate_verification`.
- **Trailers:** `Response` gana `trailers()` y `trailer(nombre)` sin duplicar
  el tipo ni romper el constructor existente. HTTP/1.1 y las respuestas sin
  trailers devuelven un `Headers` vacío.
- **Cookies, redirects y compresión:** el cliente reutiliza el jar de
  `ClientSession`, la política de redirects y gzip/deflate. Cada salto HTTP/2
  abre su propia conexión. El jar guarda `Set-Cookie` y aplica el mismo
  matching de dominio/path/secure.
- **Pool y streaming:** B.4a no reutiliza conexiones HTTP/2 ni multiplexa.
  `ClientSession.idle_connections()` sigue en cero con HTTP/2 y cada petición
  abre y cierra su conexión; `open_stream` devuelve `http2_unsupported`. Un
  pool HTTP/2 y `ResponseStream` quedan para B.4d.
- **Upstream:** `[binding.upstreams.nghttp2]` fija nghttp2 1.71.0, licencia
  `MIT`, URL de la release y el SHA-256 real del tarball, con
  `vendored = "third_party/nghttp2"`. `pengu audit` lo verifica como árbol
  vendorizado íntegro. El árbol conserva `lib/` y `COPYING`; el envoltorio
  `nghttp2_posix.c` solo aporta las declaraciones POSIX que el `config.h`
  generado por upstream habría activado y no modifica las fuentes. Se enlaza
  estáticamente desde las fuentes, no la `libnghttp2` del host.
- **Cierre:** `tests/packages/tinta_http2.test.ts` levanta servidores HTTP/2
  locales sobre TLS y h2c, comprueba versión y símbolos de nghttp2, GET/POST,
  trailers, cuerpos grandes/flow control, compresión, cookies, redirects,
  RST_STREAM, GOAWAY, timeout, h2c, fallback, ALPN incorrecto,
  certificado/hostname y límites. `pengu audit`, `pengu bindgen --check`,
  `pengu test .`, `pengu fmt --check`, `-Wall -Wextra -Werror` y la suite
  completa cierran la puerta.

#### 10.11.25 F11.B.4b — TLS servidor sobre OpenSSL 3

B.4b entrega TLS servidor en el acceptor/worker existente. No entrega servidor
HTTP/2, multiplexación HTTP/2, HTTP/3, WebSocket, SSE ni multipart; esas
capacidades siguen en B.4d–B.6.

- **API explícita:** `ServerTlsOptions` se construye con `server_tls(cert_pem,
  key_pem)` o `server_tls_mutual(cert_pem, key_pem, client_ca_pem)`; los
  métodos `with_client_ca`, `with_alpn`, `with_min_version`, `with_max_version`
  y `with_handshake_timeout` devuelven una copia. `ServerConfig.with_tls`
  activa TLS y `ServerConfig.tls()` lo consulta; `none` mantiene el servidor en
  claro. El certificado es la cadena PEM (hoja primero) y la clave es PEM sin
  contraseña. No existe un modo inseguro ni un flag para desactivar la
  verificación.
- **mTLS:** `client_ca_pem` no vacío configura `SSL_VERIFY_PEER |
  SSL_VERIFY_FAIL_IF_NO_PEER_CERT`, añade la CA al almacén y a la lista
  `CertificateRequest`. Sin CA de cliente no se pide certificado.
- **Versiones y ALPN:** `TlsVersion::Tls12` y `TlsVersion::Tls13` acotan el
  rango (por defecto 1.2..1.3). El servidor solo anuncia `http/1.1`; una lista
  con `h2` u otro protocolo devuelve `invalid_alpn` en el bind porque el
  servidor HTTP/2 no existe en B.4b. Si el cliente ofrece ALPN sin
  intersección, el handshake falla con `no_application_protocol`; si no ofrece
  ALPN, HTTP/1.1 sigue siendo válido.
- **Handshake:** `tinta_server.c` crea un `SSL_CTX` por listener, hace
  `SSL_accept` no bloqueante en el worker con `poll` y un timeout explícito por
  conexión. `SSL_CTX_up_ref` comparte el contexto con las conexiones vivas.
  Un fallo de handshake (cliente en claro, CA/hostname, mTLS, ALPN o timeout)
  cierra el socket y devuelve un código estable: `tls_handshake_failed`,
  `tls_client_auth_failed`, `invalid_alpn`, `timeout`, `closed` o
  `io_failure`. El acceptor y el resto de conexiones siguen vivos.
- **Lectura y escritura:** `tinta_server_read` y `tinta_server_write` eligen
  `SSL_read`/`SSL_write` cuando la conexión tiene TLS y conservan los mismos
  límites, timeouts, hexadecimal en la frontera y `SSL_ERROR_WANT_READ/WRITE`
  con `poll`. El keep-alive reutiliza el `SSL *` y su contexto; el cierre hace
  `SSL_shutdown` best-effort, `SSL_free` y `close`.
- **Integración:** el acceptor sigue entregando handles; el worker hace el
  handshake antes de parsear, así un handshake lento no bloquea al acceptor.
  `max_connections`, `workers`, timeout de petición/idle, límite de peticiones,
  drenaje, SIGTERM/SIGINT y `shutdown` conservan su semántica. El modo
  secuencial `accept_request` también hace handshake y devuelve el error en
  lugar de fabricar una petición.
- **Errores nuevos:** `TlsCertificateInvalid` (`tls_certificate_invalid`) para
  certificado/clave PEM inválidos o vacíos y `TlsClientAuthFailed`
  (`tls_client_auth_failed`) para un certificado de cliente ausente o no
  confiable. No se añaden códigos de diagnóstico del compilador.
- **Upstream:** no hay upstream nuevo. El servidor usa el OpenSSL 3 ya fijado
  en `[binding.upstreams.openssl]` (Apache-2.0, checksum declarativo) y enlaza
  `ssl`/`crypto` como el cliente. No se vendoriza OpenSSL.
- **Fuera de B.4b:** servidor HTTP/2, ALPN `h2`, multiplexación de peticiones,
  h2c servidor, prioridades HTTP/2, push, HTTP/3, WebSocket, SSE, multipart,
  streaming incremental de petición/respuesta y handler concurrente.
- **Cierre:** `tests/packages/tinta_server_tls.test.ts` compila el shim con
  `-Wall -Wextra -Werror` y levanta el servidor TLS real con los fixtures de
  `tests/fixtures/tls/`: CA correcta, CA incorrecta, hostname distinto, cliente
  en claro, timeout de handshake, mTLS aceptado/rechazado, keep-alive, cuerpo
  grande, SIGTERM con drenaje, cliente nativo de `tinta`, bindgen y
  `pengu audit`. `pengu test .`, `pengu fmt --check` y la suite completa
  cierran la puerta.

#### 10.11.26 F11.B.4c — servidor HTTP/2 sobre nghttp2

B.4c entrega el servidor HTTP/2 nativo sobre nghttp2 1.71.0 y la negociación
ALPN `h2` sobre el TLS servidor de B.4b. No entrega el pool ni la
multiplexación de cliente HTTP/2, que quedan para B.4d, ni HTTP/3, WebSocket,
SSE o multipart.

- **API explícita:** `ServerTlsOptions.with_alpn("h2")` y
  `with_alpn("h2,http/1.1")` se aceptan porque el servidor HTTP/2 está
  compilado; el valor por defecto sigue siendo `http/1.1`.
  `ServerConfig.with_http2_prior_knowledge(true)` habilita h2c de conocimiento
  previo en un listener en claro. h2c no se combina con TLS y no existe
  `Upgrade` implícito. Una lista ALPN con otro protocolo, vacía o duplicada es
  `invalid_alpn`.
- **ALPN real:** el callback del `SSL_CTX` respeta el orden configurado y
  selecciona `h2` o `http/1.1` solo si el cliente los ofrece. Sin intersección,
  el handshake falla con `no_application_protocol`. Si el servidor solo ofrece
  `h2` y el cliente no ofrece ALPN, el worker cierra la conexión en vez de
  hablar un protocolo no negociado. `http/1.1` y `h2` conviven en el mismo
  listener cuando la lista lo permite.
- **Sesión:** `native/src/tinta_h2.c` crea una sesión
  `nghttp2_session_server_new2` por conexión con `ENABLE_PUSH` omitido (RFC
  9113 prohíbe que un servidor lo envíe) y sin PUSH_PROMISE. Anuncia
  `SETTINGS_MAX_CONCURRENT_STREAMS` (100), `SETTINGS_INITIAL_WINDOW_SIZE`
  (65535) y `SETTINGS_MAX_HEADER_LIST_SIZE` (`max_header`). El flow control es
  explícito: `nghttp2_option_set_no_auto_window_update` más
  `nghttp2_session_consume` actualiza ventanas de conexión y stream.
  `WINDOW_UPDATE`, RST_STREAM y GOAWAY se emiten por nghttp2.
- **Peticiones:** HEADERS, DATA y trailers de petición se acumulan por stream
  con `max_header` y `max_body`. Se validan `:method`, `:scheme` (`http` o
  `https`), `:authority` no vacío y `:path` en forma origen; los pseudo-campos
  deben preceder a las cabeceras, no se duplican y no se aceptan nombres en
  mayúsculas. `Connection`, `Proxy-Connection`, `Keep-Alive`, `Upgrade` y
  `Transfer-Encoding` se rechazan; `TE` solo admite `trailers`; un
  `Content-Length` inválido, duplicado o distinto del cuerpo cierra el stream.
  Los trailers de petición se validan y quedan en la sesión nativa, pero
  `Request` no gana un campo de trailers en este corte.
- **Respuestas:** el despachador construye `Response` con el modelo de F11.A y
  `umbral::Router::dispatch_wire`. Se conservan 404, 405 con `Allow`, HEAD
  sobre GET (cabeceras y `Content-Length` sin cuerpo), OPTIONS, middleware y
  error handler. `Response.trailers()` se envía después del DATA con
  `NGHTTP2_DATA_FLAG_NO_END_STREAM` y `nghttp2_submit_trailer`. El cuerpo se
  vacía hasta que el stream se cierra; si el cliente limita la ventana, el
  despachador lee `WINDOW_UPDATE` antes de volver a la cola.
- **Concurrencia:** varios streams de una conexión se aceptan y se responden,
  pero en secuencia. Un worker entrega una petición y vuelve a la cola; el
  despachador serializado ejecuta el handler y responde antes de devolver la
  conexión con `SERVER_FLAG_H2_RESUME`. No hay handler concurrente ni promesa
  de respuestas paralelas; el límite se declara igual que en HTTP/1.1.
- **Límites y errores:** `max_header`, `max_body`, `max_requests` por conexión,
  timeout de petición/idle y `max_connections` se aplican. Cabeceras o cuerpo
  fuera de límite producen RST_STREAM con `PROTOCOL_ERROR` o
  `ENHANCE_YOUR_CALM`; los errores de transporte reutilizan `timeout`,
  `closed`, `io_failure`, `invalid_request`, `body_too_large`,
  `header_too_large`, `http2_goaway` y `http2_stream_reset`. No se añaden
  códigos de diagnóstico del compilador.
- **Ciclo de vida:** el cierre de `tinta_server` marca la sesión nghttp2 como
  cerrada y la libera cuando no quedan llamadas en curso; no se filtran
  sesiones, SSL ni sockets. SIGTERM/SIGINT, `shutdown` y el final de
  `serve_until` piden GOAWAY, terminan los streams activos hasta
  `drain_timeout_ms` y cierran lo que siga. TLS, CA, hostname, mTLS y timeout
  de handshake de B.4b no cambian.
- **Fuera de B.4c:** pool/multiplexación de cliente HTTP/2 (B.4d), prioridades,
  push, HTTP/3, WebSocket, SSE, multipart, streaming incremental de
  petición/respuesta, compresión de servidor y handler concurrente.
- **Cierre:** `tests/packages/tinta_server_h2.test.ts` levanta h2c y TLS con
  `node:http2`, comprueba SETTINGS, ALPN/fallback, CA/hostname, mTLS,
  GET/POST, trailers, 404/405/HEAD/OPTIONS, middleware, ocho streams en una
  conexión, cuerpo de 300 KB con flow control, límites, RST_STREAM, GOAWAY,
  SIGTERM y los símbolos `nghttp2_session_server_new2`,
  `nghttp2_submit_response2` y `tinta_h2_server_*`. Compila los shims con
  `-Wall -Wextra -Werror`, ejecuta bindgen y `pengu audit`, y la API JS sigue
  respondiendo `E0812`. `pengu test .`, `pengu fmt --check` y la suite completa
  cierran la puerta.

#### 10.11.27 F11.B.4d — pool y multiplexación HTTP/2 en el cliente

B.4d cierra los huecos de cliente que B.4a dejó abiertos: sesión persistente
por origen, pool, multiplexación real de streams, `send_batch` y streaming de
respuesta con flow control. No añade HTTP/3, WebSocket, SSE, multipart,
prioridades, push, handlers concurrentes ni streaming de petición.

- **Sesión persistente:** `native/src/tinta_h2.c` expone
  `tinta_h2_client_*`. Una sesión nghttp2 vive sobre un único transporte TCP o
  TLS ya conectado, que **adopta** y cierra con ella. `ClientSession` la
  conserva en su `ClientPool` con la misma política `PoolOptions` que HTTP/1.1
  (`max_idle_per_origin`, `max_total`, `idle_timeout_ms`). La clave incluye
  origen, CA, ALPN, modo y SETTINGS (streams/ventana/`max_header`); cambiar
  cualquiera de ellos no reutiliza la sesión. `idle_connections()` cuenta
  sesiones HTTP/2 y conexiones HTTP/1.1; `idle_h2_connections()` e
  `idle_http1_connections()` dan el desglose. El pool HTTP/1.1 conserva su
  comportamiento.
- **Multiplexación real:** `ClientSession.send_batch(vector<Request>)` exige
  el mismo origen, HTTP/2 explícito y conexión directa (sin proxy). Envía todas
  las peticiones como streams de una sola sesión; nghttp2 respeta
  `SETTINGS_MAX_CONCURRENT_STREAMS` del par y encola el resto. El método es
  bloqueante: abre varios streams concurrentes, avanza la sesión hasta que
  todos terminan y devuelve `BatchResult` con las respuestas en el orden de
  entrada. No se promete un handler concurrente ni callbacks paralelos; el
  shim usa un mutex real alrededor de la sesión, así que dos hilos no avanzan
  la misma sesión a la vez. Las peticiones de más se abren en cuanto el
  servidor libera streams.
- **Flow control:** la sesión se crea con
  `nghttp2_option_set_no_auto_window_update(…, 1)`. Las respuestas
  bufferizadas consumen cada bloque al recibirlo; `open_stream` solo llama a
  `nghttp2_session_consume` con los bytes que entrega al llamador, de modo que
  un lector lento frena al servidor con `WINDOW_UPDATE`. El buffer de un
  stream está acotado por su ventana (`initial_window`, 1 MiB por defecto) y por
  `max_body`; la ventana de conexión se amplía a 16 MiB para que el umbral de
  actualización de una sola conexión no bloquee a los demás streams.
  `ResponseStream.read(max_bytes)` avanza la sesión y devuelve bytes, EOF o
  error. Si se cierra antes del EOF, se envía RST_STREAM y se descarta la
  sesión; al EOF vuelve al pool si sigue usable.
- **Trailers, GOAWAY y RST_STREAM:** los trailers se publican al terminar el
  stream y están disponibles en `Response.trailers()` y en
  `ResponseStream.trailers()`. Tras GOAWAY no se envían streams nuevos en esa
  sesión; los streams por encima de `last_stream_id` se marcan como no
  procesados y los demás como fallo de sesión. RST_STREAM conserva su código
  estable. Los errores reutilizan `http2_goaway`, `http2_stream_reset`,
  `http2_unsupported`, `timeout`, `closed`, `io_failure`, `body_too_large`,
  `header_too_large`, `invalid_response` y `alpn_mismatch`; no se añaden
  diagnósticos del compilador.
- **Reintento acotado:** solo se reintenta una vez y solo si el método es
  idempotente (`GET`, `HEAD`, `OPTIONS`, `PUT`, `DELETE`) y el protocolo
  garantiza que el stream no se procesó (`REFUSED_STREAM` o GOAWAY con
  `last_stream_id` anterior al stream). `POST` nunca se reintenta en silencio.
  El reintento abre una conexión nueva y estricta `h2`. Si el servidor envió
  GOAWAY con un `last_stream_id` que cubre el stream, no se reintenta porque el
  resultado es incierto.
- **API y compatibilidad:** HTTP/1.1 sigue siendo el valor por defecto; HTTP/2
  se activa con `Client.with_http2` (`Tls`, `TlsFallback`, `PriorKnowledge`).
  TLS, SNI, CA, ALPN, hostname, cookies, redirects, compresión, proxy/CONNECT
  y las APIs de servidor no cambian. `Client.open_stream` y
  `ClientSession.open_stream` usan HTTP/2 cuando está activo; `open_stream`
  HTTP/2 no sigue redirects, igual que HTTP/1.1. Un proxy sigue devolviendo
  `http2_unsupported`.
- **JavaScript:** el cliente y el servidor nativos siguen siendo solo C++.
  `send_batch`, el pool HTTP/2 y `open_stream` HTTP/2 responden `E0812` con
  `--target js`; el núcleo portable solo conserva tipos y nombres de error.
- **Upstream:** no hay upstream nuevo. Se conserva nghttp2 1.71.0 vendorizado,
  con el mismo checksum y licencia MIT, y OpenSSL 3 para TLS. El shim compila
  con `-Wall -Wextra -Werror`.
- **Cierre:** `tests/packages/tinta_http2.test.ts` levanta servidores h2 TLS y
  h2c con `node:http2`, y comprueba una sola sesión TLS/nghttp2 para
  peticiones secuenciales, lote y streaming; más de un stream activo antes de
  responder; `SETTINGS_MAX_CONCURRENT_STREAMS=2` respetado con seis peticiones;
  cuerpos de 300 KB con flow control; trailers; GOAWAY; RST_STREAM y
  `REFUSED_STREAM` con reintento solo idempotente y POST sin duplicar;
  `open_stream`; idle timeout y cierre del pool; h2c; fallback; CA/hostname;
  timeout y límites; símbolos nativos `tinta_h2_client_*`,
  `nghttp2_session_consume` y `nghttp2_option_set_no_auto_window_update`.
  `pengu audit`, `pengu bindgen --check`, `pengu test .`,
  `pengu fmt --check`, `-Wall -Wextra -Werror` y la suite completa cierran la
  puerta.

#### 10.11.28 F11.B.5a — WebSocket RFC 6455 cliente y servidor

B.5a añade WebSocket RFC 6455 a la capa C++ de `tinta`, sobre HTTP/1.1 y TLS
existentes. No añade SSE, multipart, WebSocket sobre HTTP/2 (extended CONNECT),
permessage-deflate, subprotocolos, proxy WebSocket, reconexión automática,
backpressure bidireccional completa, handlers concurrentes ni HTTP/3.

- **Handshake cliente:** `websocket_connect(url, WebSocketOptions)` acepta
  `ws://` y `wss://`, exige una URL absoluta sin fragmento y usa el parser de
  URL existente. `ws` abre TCP; `wss` usa el TLS cliente con verificación de
  cadena, nombre y SNI obligatorias, CA del sistema o archivo PEM y ALPN
  `http/1.1`. El cliente envía `Host`, `Upgrade: websocket`,
  `Connection: Upgrade`, una `Sec-WebSocket-Key` aleatoria de 16 bytes y
  `Sec-WebSocket-Version: 13`; `Origin` es opcional. Valida estado 101,
  `Upgrade`, `Connection`, `Sec-WebSocket-Accept` (SHA-1 + base64 de la clave y
  el GUID), `Sec-WebSocket-Version` si aparece, y rechaza extensiones,
  subprotocolos, redirects y respuestas incompletas. No sigue redirecciones ni
  usa proxy.
- **Handshake servidor:** `Server::accept_websocket(Request, WebSocketOptions)`
  parte de una petición HTTP/1.1 ya aceptada, en claro o sobre TLS servidor, y
  no necesita un callback C hacia closures. Exige `GET`, HTTP/1.1, `Host`
  válido, `Upgrade: websocket`, `Connection: Upgrade`, una
  `Sec-WebSocket-Version: 13` y exactamente una `Sec-WebSocket-Key` que
  decodifique a 16 bytes; rechaza cuerpo, extensiones y subprotocolos. Escribe
  `101 Switching Protocols` con `Sec-WebSocket-Accept` y transfiere la
  propiedad del socket al `WebSocket`, conservando los bytes ya bufferizados
  como primeros frames. Si el upgrade falla, la conexión sigue pendiente para
  que la aplicación envíe 400/426 o la cierre. `websocket_server_accept` expone
  el mismo camino para un servidor manual. Las conexiones se atienden en
  secuencia; no se finge concurrencia.
- **Frames:** `native/src/tinta_ws.c` implementa el códec. Valida FIN, RSV
  cero, opcodes text/binary/continuation/ping/pong/close, longitudes de 7, 16
  y 64 bits con codificación mínima, bit de máscara según el rol, control
  FIN=1 y payload <= 125, y rechaza frames reservados. El cliente enmascara
  cada frame saliente con una clave aleatoria; el servidor exige frames
  enmascarados y el cliente exige frames sin máscara. La fragmentación se une
  con `max_message`, los ping reciben pong automático, los pong se consumen de
  forma transparente y un close se responde con close antes de cerrar el
  transporte. Se validan códigos de cierre y UTF-8 estricto (sin overlongs,
  surrogates ni > U+10FFFF). Un frame truncado, un mensaje demasiado grande,
  una máscara incorrecta o un UTF-8 inválido devuelven un error estable; nunca
  se trunca en silencio.
- **API:** `WebSocket.send_text`, `send_binary`, `ping`, `receive`, `close`,
  `is_open`, `is_closed`, `close_code` y `close_reason`. `send_*` fragmenta en
  frames de `max_frame`; `receive` es bloqueante, atiende ping/pong/close y
  devuelve `WebSocketReceiveResult` con texto, binario, close o error.
  `WebSocketOptions` fija timeout (30 s), `max_frame` (1 MiB), `max_message`
  (16 MiB), `max_header` (64 KiB), CA y Origin. `close` envía un close válido y
  cierra el transporte; un close del par se responde automáticamente. No hay
  cola ilimitada: el buffer de entrada está acotado por `max_message` y
  `max_frame`.
- **TLS y servidor:** `wss` reutiliza OpenSSL 3, SNI, ALPN y la verificación
  obligatoria del cliente; el servidor reutiliza `ServerConfig.with_tls` y
  `ServerTlsOptions`. No hay un modo inseguro. El upgrade WebSocket no se ofrece
  sobre HTTP/2 ni h2c en este corte; `ServerConfig` con ALPN `h2` sigue
  hablando HTTP/2 y no WebSocket.
- **JavaScript:** el códec, el cliente nativo y el servidor son solo C++. Un
  programa que pida `invoke "tinta/cpp"` con `--target js` sigue respondiendo
  `E0812` antes del codegen; no hay WebSocket de navegador simulado ni
  `WebSocketServer` JavaScript. El núcleo portable no cambia.
- **Límites y cierre:** no se añaden diagnósticos del compilador; los errores
  reutilizan `invalid_request`, `invalid_response`, `unsupported_scheme`,
  `invalid_url`, `header_too_large`, `body_too_large`, `timeout`, `closed`,
  `io_failure` y `unsupported_encoding`. No hay upstream nuevo: se reutilizan
  OpenSSL 3 (SHA-1/base64/aleatoriedad), los shims TCP/TLS/servidor y llhttp.
  El shim `tinta_ws.c` compila con `-Wall -Wextra -Werror`.
- **Cierre de B.5a:** `tests/packages/tinta_websocket.test.ts` usa sockets
  crudos y TLS como fixture, sin dependencia npm de WebSocket, y cubre
  handshake, texto, binario, 16/64 bits, fragmentación, ping/pong, close,
  UTF-8 inválido, unmasked, max_frame/max_message, truncado, timeout, wss,
  extensiones/subprotocolos/redirects, servidor secuencial y símbolos
  `tinta_ws_*` enlazados. `tests/websocket_offline.test.pengu` cubre opciones y
  URL. `pengu audit`, `pengu bindgen --check`, `pengu test .`,
  `pengu fmt --check` y la suite completa cierran la puerta. SSE, multipart,
  reconexión y backpressure bidireccional completa quedan para B.5b/B.5c.

#### 10.11.29 F11.B.5b — Server-Sent Events

B.5b añade Server-Sent Events a `tinta`: un parser y un formateador portables y
un cliente nativo bloqueante sobre el transporte HTTP/1.1/TLS/HTTP/2 existente.
No añade multipart, WebSocket sobre HTTP/2, HTTP/3, backpressure bidireccional
ni streaming incremental de servidor.

- **Parser portable:** `SseParser` y `EventStream` cubren el `SseReader` que
  reservaba el contrato B.0. `SseParser` sigue el flujo `text/event-stream` del HTML
  Standard (WHATWG, consultado en diciembre de 2026): un BOM inicial se ignora;
  las líneas terminan en CRLF, LF o CR; una línea vacía despacha; una línea que
  empieza por `:` es un comentario; los campos se comparan literalmente y solo
  `data`, `event`, `id` y `retry` tienen efecto. Varias líneas `data` se unen
  con LF y se elimina el LF final; un evento sin datos no se despacha; un `id`
  con U+0000 se ignora; un `id` vacío resetea el `Last-Event-ID`; `retry` solo
  acepta dígitos ASCII. Al llegar al EOF el evento incompleto se descarta, como
  exige la especificación. El parser valida UTF-8 y es incremental: acepta el
  flujo byte a byte y conserva el estado entre llamadas.
- **Límites:** `max_line` (64 KiB), `max_field` (64 KiB), `max_event` (1 MiB) y
  `max_buffer` (2 MiB) son explícitos y se miden en bytes UTF-8. Superarlos
  devuelve `body_too_large`; un UTF-8 inválido devuelve `invalid_response`. El
  parser no trunca en silencio.
- **Formateador:** `sse_format_event`, `sse_format_events` y
  `sse_format_comment` serializan `data` (una línea `data:` por línea), `event`,
  `id`, `retry` y la línea en blanco final. `event` e `id` con CR, LF o NUL
  devuelven `none`: no se permite inyectar líneas de campo.
- **Cliente nativo:** `EventStream.connect(url, SseOptions)` acepta `http://` y
  `https://`, usa `Client.open_stream` (HTTP/1.1 o HTTP/2 explícito) y exige
  estado `200` y `Content-Type: text/event-stream` con parámetros permitidos.
  Un 3xx no se sigue: `open_stream` no sigue redirects y el cliente devuelve
  `invalid_response`; no hay un redirect inseguro silencioso. `next_event()` y
  `receive()` son bloqueantes; `close()` es idempotente. `Client` no tiene pool
  para `EventStream`: cada conexión se cierra al terminar y una reconexión abre
  una nueva. `SseOptions.with_http2` reutiliza el cliente HTTP/2 existente; sobre
  HTTP/2 `max_total` se limita a 16 MiB porque es el máximo por submit del shim.
- **Last-Event-ID y retry:** el cliente guarda el `Last-Event-ID` vigente y lo
  envía al reconectar si no está vacío. Un `retry` del servidor actualiza el
  tiempo de reconexión; `retry_cap_ms` lo acota y el backoff se duplica en cada
  intento fallido.
- **Reconexión explícita:** por defecto `reconnect = false`; no hay reintentos
  silenciosos. Con `with_reconnect(true)`, `max_reconnects` (por defecto 3, como
  máximo 1000) limita los intentos de por vida del `EventStream`; al agotarlos,
  al llamar a `close()`, ante un timeout o un límite se devuelve EOF/error y el
  flujo queda cerrado. No hay bucle infinito.
- **Timeout y proxy:** el timeout es el del cliente de streaming; un timeout de
  lectura devuelve `timeout` y cierra el `EventStream`. El proxy usa la
  configuración existente (`Proxy::None` por defecto, sin variables de entorno);
  no hay un camino de proxy nuevo para SSE.
- **Servidor:** `sse_response_headers` devuelve `Content-Type:
  text/event-stream; charset=utf-8` y `Cache-Control: no-cache`, conservando
  cabeceras extra. El servidor de B.3/B.4 sigue siendo bufferizado: se puede
  construir un cuerpo finito con el formateador y enviarlo como respuesta, pero
  no se finge streaming incremental en vivo ni se añade un callback C hacia
  closures. El streaming de servidor con backpressure queda para B.5d.
- **JavaScript:** el parser y el formateador son portables y se ejecutan con
  `--target js`. `EventStream` y el transporte nativo son solo C++; un programa
  que pida `invoke "tinta/cpp"` con `--target js` responde `E0812`. No se simula
  `EventSource` con `fetch`.
- **Cierre de B.5b:** `tests/packages/tinta_sse.test.ts` usa sockets crudos y
  h2c como fixture y cubre fragmentación, multilínea, comentarios, CRLF,
  retry/id, `Last-Event-ID`, reconexión, EOF, UTF-8 inválido, límites,
  content-type, estado, redirect, timeout, close, wss, h2c y símbolos nativos.
  `tests/sse.test.pengu` prueba el parser/formateador portable en C++ y JS;
  `tests/sse_offline.test.pengu` cubre opciones y errores. `pengu audit`,
  `pengu bindgen --check`, `pengu test .`, `pengu fmt --check` y la suite
  completa cierran la puerta.

#### 10.11.30 F11.B.5c — `multipart/form-data`

B.5c añade `multipart/form-data` portable a `tinta`: parser, constructor y
helpers de servidor y cliente. No añade streaming de servidor, WebSocket sobre
HTTP/2, HTTP/3 ni backpressure bidireccional; eso queda en B.5d/B.6.

- **Referencias:** el framing se contrastó con RFC 2046 §5.1 (delimitador
  `--boundary`, CRLF, cierre `--boundary--`, preámbulo/epílogo) y RFC 7578
  (nombre obligatorio, `filename` opcional, `Content-Type` por defecto
  `text/plain`, transfer encoding deprecado y `filename*` prohibido). La
  documentación de MDN sobre `Content-Type: multipart/form-data` se usó solo
  para confirmar el uso del parámetro `boundary`; no se consultó Context7
  porque no hay una API de librería externa en este corte.
- **Parser:** `multipart_parse(content_type, cuerpo, MultipartOptions)` acepta
  `boundary` como token o valor entrecomillado con escapes, ignora preámbulo y
  epílogo, exige CRLF en las líneas de delimitador y admite el cierre final con
  o sin CRLF. Las cabeceras de parte se validan como tokens/valores HTTP sin
  CR, LF, NUL ni controles; el plegado se rechaza. `Content-Disposition` debe
  ser `form-data` y contener `name`; `filename` es opcional. `Content-Type`
  ausente equivale a `text/plain`. `Content-Transfer-Encoding` solo admite
  `7bit`, `8bit` y `binary`; `base64`, `quoted-printable` u otro valor devuelven
  `unsupported_encoding`. Los nombres duplicados se conservan en orden y no se
  coalescen. Las partes anidadas `multipart/mixed` (deprecadas por RFC 7578) se
  rechazan con `invalid_request` en lugar de tratarse como un cuerpo opaco.
- **Delimitadores:** solo se trata como frontera un `CRLF--boundary` cuya línea
  termine en CRLF, `--` o transport-padding y después el cierre; una secuencia
  más larga como `--boundaryX` permanece en el cuerpo. Un cuerpo con
  NUL/CRLF/binario se conserva byte a byte. Un cuerpo truncado, una frontera
  ausente o un bloque de cabeceras incompleto devuelven `invalid_request` con
  offset y parte.
- **Límites:** `MultipartOptions` expone `max_parts` (128), `max_header`
  (8 KiB), `max_name` (1 KiB), `max_filename` (1 KiB), `max_part` (16 MiB) y
  `max_total` (64 MiB). Un exceso devuelve `body_too_large` o
  `header_too_large`; un límite no positivo o fuera de rango devuelve
  `invalid_limit`. No hay búferes sin cota ni truncado silencioso.
- **Constructor:** `multipart_new()` usa 24 bytes de entropía del sistema y
  una frontera `pengu-<hex>`; `multipart_with_boundary` permite una frontera
  fija para tests e interoperabilidad. `add_field` y `add_file` preservan el
  orden; `finish()` produce `MultipartBody` con cuerpo `Bytes`,
  `Content-Type` y frontera. Nunca se inyecta CRLF desde un nombre o filename:
  se rechazan los controles y se escapan comillas y barras invertidas. La
  frontera se entrecomilla en `Content-Type` cuando no es un token HTTP.
- **Servidor:** `multipart_from_request(Request, MultipartOptions)` lee la
  cabecera `content-type` y el cuerpo del `Request` y devuelve
  `MultipartParseResult`. No comprueba el método ni escribe ficheros; la
  aplicación debe tratar `filename()` como dato no confiable y no usarlo como
  ruta. El servidor sigue siendo bufferizado; no se añade streaming de partes.
- **Cliente:** `multipart_request(metodo, url, MultipartBody)` y
  `multipart_attach(Request, MultipartBody)` fijan `Content-Type` y el cuerpo
  de la `Request`; el cliente existente añade `Content-Length` y envía los
  bytes sin cambios. No se modifica el transporte, el pool, los redirects, las
  cookies, la compresión, el proxy, HTTP/1.1 ni HTTP/2.
- **JavaScript:** parser, constructor y helpers de `Request` son portables y
  se prueban con `--target js`. No se añade una implementación de `FormData`
  del host ni transporte nativo; el servidor y el cliente nativo siguen
  respondiendo `E0812` donde ya aplicaba.
- **Cierre de B.5c:** `tests/multipart.test.pengu` cubre C++ y JS con
  roundtrip de texto/binario/vacío/duplicados, frontera entrecomillada,
  preámbulo/epílogo, cierre sin CRLF, truncados, cabeceras malformadas,
  inyección CRLF, transfer encoding no soportado y todos los límites.
  `tests/packages/tinta_multipart.test.ts` compila el servidor de fixture,
  envía un formulario real con el cliente nativo, parsea peticiones crudas de
  Node con binario/duplicados y comprueba errores 400 estables. `pengu audit`,
  `pengu bindgen --check`, `pengu test .`, `pengu fmt --check` y la suite
  completa cierran la puerta.

#### 10.11.31 F11.B.5d1 — respuesta de servidor en vivo y SSE real

B.5d1 añade escritura incremental de respuestas al servidor HTTP/1.1/TLS y un
camino SSE real. No añade streaming DATA sobre HTTP/2 ni streaming de petición:
el primero llega en B.5d2 (10.11.32) y el segundo se traslada a B.5d3. No hay
callback C hacia closures: el handler es una
`function<(Request, ResponseWriter) -> ResponseWriter>` que el despachador
serializado llama y cuyo resultado vuelve a usar para terminar la respuesta.

- **Referencias:** el framing se contrastó con RFC 9112 §6.1 (Transfer-Encoding
  y chunked final), §6.3 (HEAD/1xx/204/304 sin cuerpo) y §7.1 (chunked,
  terminador `0\r\n\r\n`). El flujo SSE se contrastó con el HTML Standard
  §9.2.5/§9.2.6 (líneas, comentarios y despacho en línea en blanco) y §9.2.7
  (comentarios de keep-alive); no se consultó Context7 porque este corte no
  añade una API de librería externa nueva.
- **API:** `Server::serve_stream_until(handler, max_requests)` y
  `Server::serve_stream(handler)`. El handler recibe `Request` y un
  `ResponseWriter` por valor; debe devolver el mismo escritor actualizado.
  `ResponseWriter` expone `status`, `headers`, `bytes_written`,
  `declared_length`, `is_started`, `is_finished`, `is_aborted`, `is_failed`,
  `keep_alive`, `last_error`, `set_status`, `set_header`, `add_header`,
  `remove_header`, `set_headers`, `declare_length`, `start`, `write`,
  `write_text`, `start_sse`, `write_sse_event`, `write_sse_comment`, `flush`,
  `finish` y `abort`. `serve`/`serve_until` conservan su comportamiento
  bufferizado.
- **HTTP/1.1:** sin longitud se emite `Transfer-Encoding: chunked`; cada
  `write` no vacío produce un chunk y `finish` emite `0\r\n\r\n`. Con
  `Content-Length` (declarado por cabecera o `declare_length`) se usa framing
  fijo; escribir de más o terminar con menos devuelve `invalid_response` y
  cierra la conexión. `HEAD` no envía cuerpo y conserva el `Content-Length`
  declarado; `1xx`, `204` y `304` no envían cuerpo ni `Transfer-Encoding`.
  `Connection` se decide con la misma regla de keep-alive que `serve_until`;
  HTTP/1.0 sin longitud usa cuerpo delimitado por cierre y fuerza
  `Connection: close`. Un stream completo puede reutilizar la conexión.
- **TLS:** el escritor usa el mismo handle de conexión que ya hizo el
  handshake; no hay un camino TLS distinto ni un búfer adicional. Chunked,
  longitud fija, HEAD/204/304, keep-alive, desconexión y timeout se prueban
  sobre TLS.
- **Backpressure:** no hay cola de aplicación ni agua alta/baja en este corte.
  Cada `write` llama a `tinta_server_write` con `ServerConfig.timeout_ms` y
  bloquea hasta que el socket acepta los bytes o vence el plazo. Un cliente
  lento frena al productor; el único búfer es el del núcleo, acotado por el SO.
  Un timeout devuelve `timeout`; una desconexión, `closed`; ambos cierran la
  conexión. `flush` no vacía ninguna cola propia. No se promete `WouldBlock`
  ni un reactor no bloqueante.
- **SSE en vivo:** `start_sse()` fija `Content-Type:
  text/event-stream; charset=utf-8` y `Cache-Control: no-cache`;
  `write_sse_event` y `write_sse_comment` formatean y escriben sin bufferizar
  el cuerpo. El servidor en vivo se valida con el `EventStream` de B.5b por
  HTTP/1.1 y TLS, además de sockets crudos para framing y desconexión.
- **HTTP/2 (histórico en B.5d1):** en B.5d1 no se fingía streaming: un stream
  h2 recibía 501 con un cuerpo estable `HTTP2_UNSUPPORTED` y la conexión se
  cerraba. B.5d2 sustituye ese 501 por HEADERS y DATA incrementales; el
  servidor h2 bufferizado de B.4c sigue intacto para `serve_until`.
- **JavaScript:** las APIs de servidor siguen siendo solo C++ y responden
  `E0812`; no se añade un `ResponseWriter` falso. El parser/formateador SSE y
  el núcleo portable conservan su paridad C++/JS.
- **Cierre de B.5d1:** `tests/packages/tinta_server_stream.test.ts` cubre
  chunked, longitud fija, HEAD, 204, 304, keep-alive tras el stream, TLS, SSE
  en vivo con `EventStream`, desconexión a mitad de flujo, timeout de escritura,
  lector lento que frena al productor, longitudes incorrectas sin truncación,
  501 explícito de h2 y compilación nativa `-Wall -Wextra -Werror`.
  `tests/packages/tinta_sse.test.ts`, `tinta_server*.test.ts`, `pengu audit`,
  `pengu bindgen --check`, `pengu test .`, `pengu fmt --check` y la suite
  completa cierran la puerta. `examples/server_stream.pengu` y
  `benchmarks/server_stream_bench.pengu` no publican cifras universales.

#### 10.11.32 F11.B.5d2 — respuesta de servidor en vivo sobre HTTP/2

B.5d2 completa la mitad de servidor del streaming pendiente: el mismo
`serve_stream_until`/`serve_stream` y el mismo `ResponseWriter` funcionan sobre
HTTP/2 (h2c de conocimiento previo y TLS con ALPN `h2`) además de HTTP/1.1/TLS.
El streaming de petición del cliente se traslada explícitamente a B.5d3; no se
publica un stub ni se finge una API.

- **Referencias:** se contrastó RFC 9113 (junio de 2022) §4.1/§4.2 (formato y
  `SETTINGS_MAX_FRAME_SIZE`, mínimo 16 384 octetos), §5.1 (estados de stream y
  END_STREAM), §5.2 (flow control), §6.1 (DATA y flags), §6.4 (RST_STREAM),
  §6.8 (GOAWAY) y §6.9 (WINDOW_UPDATE). El comportamiento del proveedor se
  verificó en la cabecera vendorizada de nghttp2 1.71.0:
  `NGHTTP2_ERR_DEFERRED` + `nghttp2_session_resume_data` para no acumular
  DATA, `NGHTTP2_DATA_FLAG_EOF`/`NO_END_STREAM` para trailers y
  `nghttp2_session_get_stream_local_close` para saber que END_STREAM salió. No
  se consultó Context7 para una API nueva: el shim ya fija nghttp2 1.71.0 y la
  verificación se hizo contra su cabecera vendorizada.
- **API:** `ResponseWriter` conserva su superficie. `serve_stream` detecta un
  stream h2 y entrega `response_writer_h2(sesión, stream_id, config, HEAD,
  keep_alive)`; el handler no ve handles nativos. El nativo añade
  `tinta_h2_server_begin`, `tinta_h2_server_write` y `tinta_h2_server_end`.
  `serve_until` (respuesta bufferizada) no cambia.
- **Framing h2:** `start`/la primera escritura envían HEADERS con `:status` y
  las cabeceras validadas; `Content-Length` se declara una sola vez y
  `finish` exige que el total coincida. Sin longitud, el cuerpo es DATA hasta
  END_STREAM. `HEAD`, `204` y `304` no abren DATA y mandan END_STREAM en
  HEADERS; `HEAD` conserva el `Content-Length` declarado. `Transfer-Encoding`
  y `Connection` se rechazan o eliminan: no existen en HTTP/2. Los trailers
  nativos están soportados por el shim (`NO_END_STREAM` + `nghttp2_submit_trailer`),
  pero la API de `ResponseWriter` de este corte no los expone.
- **Backpressure:** `tinta_h2_server_write` copia solo los bytes que caben en
  la llamada al proveedor y vacía la salida; si la ventana remota se agota,
  lee frames (WINDOW_UPDATE, PING, RST_STREAM, GOAWAY) hasta avanzar o vencer
  `ServerConfig.timeout_ms`. El proveedor devuelve `NGHTTP2_ERR_DEFERRED` cuando
  el productor no ha escrito nada, de modo que nghttp2 no guarda un cuerpo
  futuro. No hay cola de aplicación. Un RST_STREAM se reporta como
  `http2_stream_reset`; una desconexión, como `closed`; un plazo vencido, como
  `timeout`; el despachador cierra la conexión en los tres casos.
- **Ciclo de vida:** la sesión h2 vuelve al worker con `SERVER_FLAG_H2_RESUME`
  tras cada respuesta completa. Un stream cerrado por el par se descuenta de
  `context->delivered`; una operación de escritura en curso conserva su puntero
  y libera el stream al terminar, sin use-after-free. GOAWAY del cliente no
  interrumpe el stream ya abierto; GOAWAY del servidor se envía al agotar
  `max_requests`, al drenar o cuando `keep_alive` no aplica.
- **SSE en vivo:** `start_sse`, `write_sse_event` y `write_sse_comment` usan el
  mismo camino DATA; el evento y los comentarios salen sin bufferizar. Se
  prueba con un cliente `node:http2` real, no solo con sockets.
- **JavaScript:** el servidor y `ResponseWriter` siguen siendo solo C++ y
  responden `E0812`. No se añade paridad falsa; el parser/formateador SSE y el
  núcleo portable no cambian.
- **Cierre de B.5d2:** `tests/packages/tinta_server_stream.test.ts` cubre h2c y
  TLS ALPN `h2`, DATA incremental con marcas de tiempo, longitud fija,
  HEAD/204/304, reutilización de sesión, SSE, lector lento que frena al
  productor, desconexión, RST_STREAM, GOAWAY, timeout de escritura y
  longitudes incorrectas sin truncación silenciosa; `pengu test .`,
  `pengu audit`, `pengu bindgen --check`, `pengu fmt --check`, la compilación
  nativa `-Wall -Wextra -Werror` y la suite completa cierran la puerta.
  `examples/server_stream.pengu` y `benchmarks/server_stream_bench.pengu`
  admiten `h2c` sin publicar cifras universales.
- **Completado en B.5d3 (10.11.33):** streaming de cuerpo de petición HTTP/1.1
  chunked y de longitud fija con backpressure, timeout, abort, sin replay y
  proxy/CONNECT explícitos. El streaming de petición sobre HTTP/2 DATA queda
  para B.5d4.

#### 10.11.33 F11.B.5d3 — streaming de petición HTTP/1.1

B.5d3 añade el cuerpo de petición por bloques al cliente HTTP/1.1 nativo,
delante del mismo transporte TCP/TLS/proxy que ya usaba la petición
bufferizada. No entrega streaming de petición HTTP/2, WebSocket, HTTP/3,
compresión de petición ni un reactor no bloqueante; esos límites se declaran
abajo.

- **Referencias:** el framing se contrastó con RFC 9112 §6.1 (chunked y
  terminador `0\r\n\r\n`), §6.2 (Content-Length y cuerpos exactos), §6.3
  (métodos/estados sin cuerpo) y §7.1 (Transfer-Encoding). La semántica de
  `RequestWriter` es la misma que la de `ResponseWriter` de B.5d1 para el
  framing, pero invertida: el productor es el llamador. No se consultó
  Context7: el corte no usa una API de librería externa nueva; reutiliza
  sockets POSIX, OpenSSL 3, llhttp y nghttp2 ya fijados.
- **API:** `Client.open_request(metodo, target, BodyFraming)` y
  `ClientSession.open_request(...)` devuelven `RequestOpenResult` con
  `is_ok`/`is_err`, `value() -> RequestWriter` y `error()`. `BodyFraming` es
  `Chunked` o `Fixed(int)`; `body_framing_chunked`, `body_framing_fixed`,
  `framing_length`, `is_chunked_framing` y `validate_body_framing` son helpers.
  `RequestWriter` expone `url`, `framing`, `is_chunked`, `declared_length`,
  `bytes_written`, `is_open`, `is_finished`, `is_aborted`, `is_failed`,
  `last_error`, `jar`, `write`, `write_text`, `finish` y `abort`. `finish`
  devuelve el mismo `ClientResult` de una petición bufferizada y es idempotente.
  `ClientSession.finish_request(writer)` termina y guarda las `Set-Cookie` en el
  jar; `writer.finish()` por sí solo no muta la sesión.
- **HTTP/1.1 chunked:** con `Chunked` no se declara longitud; cada `write` no
  vacío emite `<hex>\r\n`, los bytes y `\r\n`; `finish` emite `0\r\n\r\n`. No
  hay trailers de petición. Un bloque vacío es una operación nula.
- **Longitud fija:** con `Fixed(n)` se envía `Content-Length: n`. Escribir más
  de `n` devuelve `invalid_request` antes de enviar el byte sobrante; terminar
  con menos devuelve `invalid_request` y cierra. Un `n` negativo es
  `invalid_limit`. Nunca se trunca en silencio.
- **Backpressure:** no hay cola de aplicación. Cada escritura entra en el shim
  TCP/TLS con el timeout del cliente y bloquea hasta que el socket acepta el
  bloque o vence el plazo; un servidor que no lee frena al productor. Un plazo
  vencido es `timeout`, una desconexión `closed` o `io_failure`, y el escritor
  queda fallido y cerrado. El único búfer es el del núcleo, acotado por el SO.
  No se promete `WouldBlock`.
- **Ciclo de vida y pool:** `finish` lee la respuesta completa con el parser
  existente y aplica `max_body`/`max_header`. `Client` no tiene pool: cierra al
  terminar o abortar. `ClientSession` devuelve la conexión al pool solo si el
  cuerpo de la respuesta se leyó completo y el framing es reutilizable; un
  error, un `abort` o un cuerpo incompleto cierran el socket. Un cierre
  anticipado no deja handles en el pool.
- **Redirects y reintentos:** una petición streamed **no sigue redirects** y no
  tiene reintentos automáticos. Un 3xx se entrega como respuesta normal y el
  cuerpo nunca se reproduce. Esto evita duplicar un POST no idempotente. El
  cliente HTTP/1.1 tampoco reintenta una conexión keep-alive cerrada por el
  servidor; el error se devuelve tal cual.
- **Proxy y CONNECT:** se reutiliza el transporte existente. Un proxy `Http`
  manda el request-target absoluto para `http://` y un túnel `CONNECT` con TLS
  de extremo a extremo para `https://`; `Host` sigue siendo el del destino.
  `Proxy::Https` devuelve `proxy_tls_unsupported` antes de abrir red y
  `Proxy-Authorization` sigue siendo `invalid_request`. `NoProxy` es modo
  directo. No se omite el proxy en silencio ni se conecta directo al destino
  cuando hay una configuración explícita.
- **Cookies:** `ClientSession.open_request` envía las cookies del jar que casan
  con la URL al abrir; `finish_request` guarda las `Set-Cookie` de la respuesta.
  `Client.open_request` no usa jar.
- **HTTP/2 (histórico en B.5d3):** B.5d3 devolvía `http2_unsupported` con
  `Client.with_http2(...)` activo y no degradaba a HTTP/1.1. B.5d4 sustituye ese
  rechazo por una sesión nghttp2 real con HEADERS y DATA incrementales; el
  contrato vigente está en 10.11.34.
- **JavaScript:** `RequestWriter`, `BodyFraming`, `open_request` y
  `finish_request` son solo C++; `--target js` responde `E0812` porque el
  programa pide `invoke "tinta/cpp"`. No se añade un writer falso ni streams
  simulados.
- **Cierre de B.5d3:** `tests/packages/tinta_client_request.test.ts` levanta
  servidores HTTP/1.1 reales con `node:http` y cubre chunked pequeño y de
  8 MiB, 32 MiB con lector lento, longitud exacta, exceso/defecto, desconexión,
  timeout, abort, redirect sin replay, cookies de sesión, pool, proxy absoluto,
  `Proxy::Https`, HTTP/2 explícito, ausencia de sockets vivos y compilación
  nativa `-Wall -Wextra -Werror`. `tests/client_request.test.pengu` cubre
  validación sin red. `examples/client_request_stream.pengu` y
  `benchmarks/client_request_stream_bench.pengu` no publican cifras
  universales. `pengu test .`, `pengu audit`, `pengu bindgen --check`,
  `pengu fmt --check`, `bun run typecheck`, `bun run test:docs` y la suite
  completa cierran la puerta.
- **Completado en B.5d4 (10.11.34):** HEADERS y DATA de petición sobre HTTP/2,
  flow control de envío, WINDOW_UPDATE, `SETTINGS_MAX_FRAME_SIZE`, END_STREAM,
  RST_STREAM/GOAWAY, timeout, abort y la misma política sin replay con tests h2
  reales.

#### 10.11.34 F11.B.5d4 — streaming de petición HTTP/2

B.5d4 completa la mitad h2 que B.5d3 dejó explícitamente pendiente. El mismo
`RequestWriter`, `BodyFraming`, `open_request` y `finish_request` funcionan
sobre una sesión nghttp2 persistente; no se añade una API paralela ni se
degrada a HTTP/1.1.

- **Referencias:** se contrastó RFC 9113 (junio de 2022) §4.1/§4.2 (formato de
  DATA y `SETTINGS_MAX_FRAME_SIZE`), §5.1 (estados de stream y END_STREAM),
  §5.2 (flow control), §6.1 (DATA y flags), §6.4 (RST_STREAM), §6.8 (GOAWAY),
  §6.9 (WINDOW_UPDATE) y §8.1 (peticiones y campos prohibidos). El
  comportamiento del proveedor se verificó en la cabecera vendorizada de
  nghttp2 1.71.0: `nghttp2_submit_request2` con un proveedor DATA, retorno
  `NGHTTP2_ERR_DEFERRED` entre bloques, `nghttp2_session_resume_data`,
  `nghttp2_session_consume`, `nghttp2_session_mem_send2` y
  `nghttp2_session_mem_recv2`. Context7 (`/nghttp2/nghttp2`) confirmó el
  patrón de proveedor DATA diferido (`NGHTTP2_ERR_DEFERRED` +
  `nghttp2_session_resume_data`) y `NGHTTP2_DATA_FLAG_EOF` para END_STREAM; la
  cabecera fijada 1.71.0 se usó como fuente final de firmas. OpenSSL 3 y los
  shims ya estaban fijados.
- **API:** `RequestWriter.is_http2()` distingue el camino h2. `Chunked`
  significa longitud desconocida y no emite `content-length`; `Fixed(n)` envía
  `content-length: n`. El resto de métodos y `BodyFraming` conservan la
  semántica de B.5d3. `Client.open_request` no usa pool y cierra la sesión;
  `ClientSession.open_request` la toma del pool h2 y `finish_request` guarda
  las cookies.
- **Envío incremental:** el shim envía HEADERS sin END_STREAM y deja un único
  proveedor DATA diferido por stream. Cada `write` apunta al bloque del
  llamador solo durante la llamada síncrona; el proveedor copia hasta la
  ventana disponible y queda diferido al agotar el bloque. No hay cola de
  aplicación ni se bufferiza el cuerpo completo. `finish` marca EOF, envía
  END_STREAM y vacía la salida. nghttp2 trocea los DATA según
  `SETTINGS_MAX_FRAME_SIZE` y el flow control, y procesa WINDOW_UPDATE mientras
  el productor espera.
- **Longitudes:** `Chunked` no inventa `Content-Length`; `Fixed(n)` exige
  exactamente `n` bytes y rechaza el exceso antes de enviarlo. Un
  `Content-Length` manual contradictorio devuelve `invalid_request` antes de
  abrir red. No se trunca ni se añaden bytes en silencio.
- **Ciclo de vida y pool:** tras END_STREAM se esperan las cabeceras y se lee el
  cuerpo completo con `nghttp2_session_consume`, aplicando `max_body` y
  `max_header`. Solo entonces se libera el stream y la sesión vuelve al pool si
  sigue usable. `abort`, error, timeout, RST_STREAM o GOAWAY reinician el
  stream y descartan la sesión; no se devuelve al pool una sesión con un stream
  a medias.
- **Errores:** RST_STREAM y REFUSED_STREAM se devuelven como
  `http2_stream_reset`; GOAWAY, como `http2_goaway`; un plazo vencido, como
  `timeout`; una desconexión, como `closed`/`io_failure`. `abort` es
  idempotente y `finish` devuelve `invalid_request` si ya se abortó.
- **Sin replay:** una petición streamed no sigue redirects ni se reintenta,
  tampoco ante REFUSED_STREAM o GOAWAY. Un 3xx se entrega como respuesta normal
  y el cuerpo no se reproduce. La política es la misma que en HTTP/1.1.
- **Alcance y límites:** cada `write` admite como máximo el límite del shim
  (16 MiB); un bloque mayor devuelve `invalid_request` sin truncarlo. La
  respuesta se lee después de END_STREAM, no en paralelo con la escritura; un
  servidor que responda con un cuerpo grande mientras el cliente aún sube el
  cuerpo puede llenar la ventana de respuesta hasta el timeout. No hay
  `WouldBlock` ni lectura concurrente en este corte.
- **Proxy y fallback:** HTTP/2 sobre proxy devuelve `http2_unsupported`; no se
  conecta directo al destino ni se degrada a HTTP/1.1. `TlsFallback` anuncia
  `h2,http/1.1`, pero `open_request` exige `h2` y devuelve `alpn_mismatch` si el
  servidor elige HTTP/1.1: el cuerpo aún no se ha enviado y no se cambia de
  protocolo en silencio.
- **JavaScript:** `RequestWriter`, `BodyFraming`, `open_request` y
  `finish_request` siguen siendo solo C++; `--target js` responde `E0812`. No
  se añade paridad falsa ni un writer simulado.
- **Cierre de B.5d4:** `tests/packages/tinta_client_request_h2.test.ts` levanta
  servidores h2c y TLS/ALPN `h2` reales con `node:http2`, un servidor de
  reutilización y dos procesos Node para RST_STREAM y GOAWAY. Cubre longitud
  desconocida/fija, 8 MiB, lector lento con flow control, WINDOW_UPDATE,
  END_STREAM, 204, respuesta grande, timeout, abort, redirect sin replay,
  cookies, pool, ausencia de replay en RST/GOAWAY, ausencia de sesiones vivas y
  compilación nativa `-Wall -Wextra -Werror`; `nm` comprueba los símbolos
  `tinta_h2_client_submit_stream`, `tinta_h2_client_write_stream` y
  `tinta_h2_client_end_stream`. `examples/client_request_h2_stream.pengu` y
  `benchmarks/client_request_h2_stream_bench.pengu` no publican cifras
  universales. `pengu test .`, `pengu audit`, `pengu bindgen --check`,
  `pengu fmt --check`, `bun run typecheck`, `bun run test:docs` y la suite
  completa cierran la puerta.
- **Pendiente después de B.5d4:** HTTP/3, WebSocket sobre HTTP/2, backpressure
  bidireccional completa con `WouldBlock`, reactor no bloqueante y handlers
  concurrentes. No hay B.6 en este corte.

#### 10.11.35 F11.B.6a — Brotli y Zstandard en el cliente

B.6a añade las dos codificaciones opcionales del contrato al cliente nativo.
No inicia HTTP/3, no añade c-ares, hooks, WebSocket ni multipart, y no cambia
la semántica de gzip/deflate, TLS, proxy/CONNECT, HTTP/2, streaming ni pool.

- **Referencias y versiones:** Brotli 1.2.1 (MIT, RFC 7932) y Zstandard 1.6.0
  (BSD-3-Clause, RFC 8878) se contrastaron con Context7 (`/google/brotli` y
  `/meta/zstd`), las cabeceras instaladas y las fuentes vendorizadas. La API de
  decodificación usada es `BrotliDecoderDecompressStream` con
  `BROTLI_DECODER_RESULT_SUCCESS/NEEDS_MORE_INPUT/NEEDS_MORE_OUTPUT/ERROR`, y
  `ZSTD_decompressStream` con retorno 0 al cerrar el frame,
  `ZSTD_d_windowLogMax` y `ZSTD_isError`. Un `NEEDS_MORE_INPUT` sin entrada o
  un `ret > 0` sin progreso al agotar la entrada es truncación; un frame que
  termina con bytes restantes es concatenación/basura.
- **API portable:** se añade el `omen Compression` (`Identity`, `Gzip`,
  `Deflate`, `Brotli`, `Zstd`) con `name()`, `is_required()` e `is_optional()`,
  y el rune `CompressionOptions` con `compression_options()`,
  `compression_none()`, `with_coding`, `without_coding`, `with_gzip`,
  `with_deflate`, `with_brotli`, `with_zstd`, `has`, `allows`,
  `is_enabled()` y `accept_encoding()`. `Client.with_compression(bool)` sigue
  existiendo y significa exactamente gzip/deflate; `with_brotli(bool)` y
  `with_zstd(bool)` son aditivos y no cambian las otras codificaciones.
  `with_compression_options` sustituye el conjunto completo y
  `Client.compression_options()` lo expone. `Client.compression()` devuelve
  verdadero si hay alguna codificación habilitada.
- **Negociación:** por defecto se envía `Accept-Encoding: gzip, deflate`; con
  Brotli, `gzip, deflate, br`; con Zstd, `gzip, deflate, zstd`; con ambos,
  `gzip, deflate, br, zstd`; sin ninguna, `identity`. No se emiten q-values
  ficticios: el orden es el de soporte y una codificación deshabilitada no se
  anuncia. Una cabecera `Accept-Encoding` manual sigue conservándose, pero no
  habilita por sí sola una decodificación que la política no permite.
- **Decodificación:** se aceptan `Content-Encoding: gzip`, `deflate`, `br` y
  `zstd`; `identity` atraviesa. Una codificación desconocida, una cadena con
  más de una codificación no identidad o una codificación conocida pero
  deshabilitada devuelve `unsupported_encoding`. No hay doble decodificación
  ni se entrega el cuerpo comprimido como texto. Tras decodificar se eliminan
  `Content-Encoding` y `Content-Length`.
- **Límites y bombas:** `max_body` se aplica al cuerpo descomprimido en los
  cuatro decodificadores. Brotli comprueba el límite mientras produce y no
  habilita la ventana grande; Zstandard acota la ventana del frame a
  `max_body` (mínimo 1 MiB, techo 128 MiB) además del límite de salida. Superar
  el límite devuelve `body_too_large`; un flujo truncado, corrupto o con basura
  al final devuelve `invalid_response`. Brotli no tiene checksum de formato;
  Zstandard verifica el checksum si el frame lo declara.
- **Alcance de streaming:** `open_stream`/`EventStream` conservan la política
  de identidad de B.2e porque no hay decodificación incremental segura; la
  decodificación `br`/`zstd` es bufferizada, igual que gzip/deflate. Las
  peticiones streamed (`RequestWriter`) sí decodifican la respuesta final
  porque `finish` la lee completa.
- **Servidor:** B.6a no comprime respuestas de servidor. Aplicar `br`/`zstd`
  a respuestas bufferizadas y en vivo exige negociación, `Vary:
  Accept-Encoding`, exclusión de HEAD/204/304/SSE/WebSocket, límites de salida
  y una decisión sobre streaming; se pospone a B.6b/B.6c. No se simula.
- **Nativo y licencias:** Brotli 1.2.1 (MIT) y Zstandard 1.6.0 (BSD-3-Clause,
  nunca GPL-2.0) se vendorizan en `third_party/brotli` y `third_party/zstd`, compilando solo las
  fuentes de decodificación, con `LICENSE`, `TINTA-VENDOR.md`
  y checksum de árbol en `[binding.upstreams.brotli]` y
  `[binding.upstreams.zstd]`. Se enlazan las fuentes vendorizadas, no las
  bibliotecas del sistema, para que CI no dependa de headers de desarrollo
  externos. `tinta_zlib.h`/`tinta_zlib.c` amplían su enum con `brotli` y `zstd`
  sin exponer punteros, `raw<T>` ni `unsafe`. El parche de build mínimo de
  Zstandard desactiva la variante `.S` porque el plan nativo solo compila `.c`.
- **Errores:** no se añaden códigos. Se reutilizan `unsupported_encoding`,
  `invalid_response` y `body_too_large`.
- **Cierre:** `tests/packages/tinta_client.test.ts` sirve vectores conocidos y
  roundtrips Brotli/Zstd, chunked, redirect, cuerpos grandes, truncados,
  corruptos, bombas, codificación doble, HEAD/204 y negociación por HTTP/1.1 y
  TLS. `tinta_http2.test.ts` repite el camino sobre h2/h2c real. El test de
  `RequestWriter` cubre una respuesta Brotli tras un cuerpo streamed. Los
  shims compilan con `-Wall -Wextra -Werror`, `pengu audit`, `pengu bindgen
  --check`, `pengu fmt --check`, `pengu test .`, `bun run typecheck`,
  `bun run test:docs` y la suite completa cierran la puerta.
- **Pendiente después de B.6a:** compresión de servidor (después de B.6c);
  B.6b entrega el servidor HTTP/3 y B.6c el cliente. No se añaden stubs ni una
  API de servidor falsa.

#### 10.11.36 F11.B.6b — servidor HTTP/3 sobre QUIC

B.6b añade un servidor HTTP/3 real, explícito y probado contra
`curl --http3-only`. No añade cliente HTTP/3, c-ares, hooks, WebSocket sobre
HTTP/3, compresión de servidor ni cambia el servidor HTTP/1.1/HTTP/2.

- **Referencias y versiones:** ngtcp2 1.26.0 (MIT) y nghttp3 1.19.0 (MIT) se
  fijaron con Context7 (`/ngtcp2/ngtcp2`, `/ngtcp2/nghttp3`) y se contrastaron
  con las cabeceras y fuentes vendorizadas. El framing HTTP/3, pseudo-cabeceras
  y errores se revisaron contra RFC 9114; el transporte QUIC, Retry, connection
  IDs y cierre, contra RFC 9000; TLS 1.3 y ALPN, contra RFC 9001. El backend TLS
  es OpenSSL con la API QUIC TLS (`SSL_set_quic_tls_cbs`), disponible desde
  OpenSSL 3.5; el entorno de referencia usó OpenSSL 4.0.3. En toolchains
  anteriores la unidad del backend queda vacía y `bind` devuelve
  `http3_unsupported`, sin romper HTTP/1.1/HTTP/2.
- **Vendorización, no enlace al sistema:** se copian `ngtcp2/lib/`,
  `ngtcp2/crypto/{shared.c,shared.h,ossl/ossl.c}`, sus cabeceras y
  `nghttp3/lib/` en `third_party/ngtcp2` y `third_party/nghttp3`, con
  `COPYING`, `TINTA-VENDOR.md`, SHA-256 del tarball y checksum de árbol en
  `[binding.upstreams.ngtcp2]` y `[binding.upstreams.nghttp3]`. No se enlazan
  `libngtcp2`/`libnghttp3` del sistema ni se descargan fuentes en build. El
  único parche de nghttp3 es la inclusión de `<arpa/inet.h>`/`<netinet/in.h>`
  en Unix/macOS y `<winsock2.h>` en Windows porque el plan nativo no define
  `HAVE_*_IN_H`; `sfparse.c` se compila una sola vez (nghttp2 y nghttp3
  vendorizan la misma copia) para evitar símbolos duplicados.
- **API:** `H3ServerConfig` (host, puerto UDP, `ServerTlsOptions`, timeouts,
  `max_header`, `max_body`, `max_streams` y drenaje), `h3_tls(cert, key)`,
  `H3Server` (`bind`, `serve_until`, `serve`, `goaway`, `close`,
  `local_port`, `served_requests`) y `umbral::serve_router_h3`. El handler
  recibe un `Request` con `version() == "HTTP/3"`. Las respuestas se bufferizan
  y viajan como HEADERS+DATA; no se finge streaming incremental.
- **QUIC/TLS:** socket UDP, handshake TLS 1.3 con SNI, ALPN `h3` obligatorio,
  certificado/clave PEM validados antes de abrir red, Retry con token ligado a
  la dirección y al `DCID` original, connection IDs propios, expiración de
  timers, cierre por timeout y `CONNECTION_CLOSE`. No hay modo inseguro, 0-RTT
  ni fallback silencioso a otro protocolo en el mismo socket.
- **HTTP/3:** sesión nghttp3/QPACK por conexión, control y streams QPACK
  enlazados, decodificación de HEADERS, pseudo-cabeceras `:method`, `:scheme`,
  `:authority`, `:path`, rechazo de duplicados, `scheme != https`, `CONNECT`,
  cabeceras connection-specific y `te` distinto de `trailers`, cuerpo
  bufferizado hasta `max_body`, `content-length` verificado, 400/413/431
  automáticos, respuesta con estado, cabeceras y `content-length`, HEAD sin
  DATA y 204/304 sin cuerpo. Un cuerpo excesivo se drena y recibe 413; un
  bloque de cabeceras por encima de `max_header` recibe 431. Un error de
  framing/QPACK que nghttp3 considera fatal cierra esa conexión sin tumbar el
  servidor. No hay trailers de respuesta, push ni prioridades.
- **Selección de protocolo:** HTTP/3 solo existe en `H3Server`, un listener UDP
  explícito; `Server` sigue siendo TCP y su comportamiento en claro,
  HTTP/1.1 y HTTP/2 no cambia. No se negocia h3 sobre TCP ni se acepta
  HTTP/1.1/HTTP/2 en el socket UDP. `h3_tls` exige ALPN exactamente `h3`.
- **Cierre:** SIGTERM/SIGINT inician GOAWAY y drenaje acotado; `goaway`
  hace lo mismo de forma explícita y `close` es idempotente. Las conexiones y
  streams se liberan al cerrar; no se devuelve un handle inventado.
- **JavaScript:** `H3Server`, `H3ServerConfig`, `h3_tls`, `serve_router_h3` y
  todo HTTP/3 son solo C++; `--target js` responde `E0812` porque el programa
  pide `invoke "tinta/cpp"`. El núcleo portable conserva el nombre de error
  `http3_unsupported`; no se simula un servidor ni un cliente.
- **Límites honestos:** B.6b no incluye el cliente HTTP/3 (llega en B.6c). No hay streaming
  de respuesta HTTP/3, trailers, push, migración de conexión, 0-RTT,
  prioridades, compresión de servidor, c-ares ni hooks. Tampoco hay mTLS de
  servidor HTTP/3: `client_ca_pem` se rechaza en vez de ignorarse. El handler se ejecuta
  serializado en el hilo que sirve y las respuestas se bufferizan; no se
  promete concurrencia de handlers. B.6b limita el shim a 32 conexiones QUIC
  simultáneas y 8 connection IDs por conexión; `max_streams` acota los streams
  bidireccionales. macOS/Windows no se validaron para este listener UDP/QUIC;
  Linux es la plataforma probada.
- **Cierre de B.6b:** `tests/packages/tinta_server_h3.test.ts` levanta el
  fixture con el certificado de `tests/fixtures/tls` y `curl --http3-only`
  cubre GET, POST de 1 MiB, HEAD, OPTIONS, 404, 405, respuesta de 266 KiB,
  413, 431, mensaje malformado y SIGTERM con cierre sin procesos vivos.
  `tests/server_h3_offline.test.pengu` cubre configuración, TLS obligatorio,
  ALPN, errores y bind efímero. El binario se inspecciona con `nm` para
  demostrar `ngtcp2_conn_server_new`, `nghttp3_conn_server_new`,
  `tinta_h3_server_bind` y `SSL_set_quic_tls_cbs`; el shim compila con
  `-Wall -Wextra -Werror`. `pengu test .`, `pengu audit`, `pengu bindgen
  --check`, `pengu fmt --check`, `bun run typecheck`, `bun run test:docs` y la
  suite completa cierran la puerta.
- **Pendiente después de B.6b:** cliente HTTP/3 (B.6c), streaming de respuesta
  HTTP/3, compresión de servidor, c-ares, hooks y validación macOS/Windows del
  listener QUIC.

#### 10.11.37 F11.B.6c — cliente HTTP/3 sobre QUIC

B.6c añade un cliente HTTP/3 real, explícito y solo C++ sobre los mismos
ngtcp2 1.26.0 y nghttp3 1.19.0 de B.6b. No añade upstream, no cambia el
servidor salvo un bug fix probado y no introduce fallback silencioso a
HTTP/1.1/HTTP/2.

- **Referencias y versiones:** se reutilizan las cabeceras y fuentes
  vendorizadas de ngtcp2 1.26.0 y nghttp3 1.19.0, contrastadas con Context7
  (`/ngtcp2/ngtcp2`, `/ngtcp2/nghttp3`) y con el ejemplo de cliente HTTP/3
  del propio ngtcp2. El transporte se revisó contra RFC 9000 (Retry, connection
  IDs, idle timeout, `CONNECTION_CLOSE`), TLS/ALPN contra RFC 9001 y HTTP/3,
  pseudo-cabeceras, QPACK y trailers contra RFC 9114/9204. OpenSSL debe ser
  >= 3.5 por la API QUIC TLS; el entorno de referencia usó OpenSSL 4.0.3.
- **API:** `Http3Options` (`ca_file`, `timeout_ms`, `idle_timeout_ms`,
  `handshake_timeout_ms`, `max_header_bytes`, `max_body_bytes`, `max_streams`
  y sus `with_*`), `http3_options()`, `http3_available()`, `http3_client()` y
  `H3Client` (`request`, `send`, `get`, `post`, `put`, `patch`, `delete`,
  `head`, `options`, `close`, `is_closed`, `last_error`). No hay modo
  inseguro; un `ca_file` vacío usa las CAs del sistema.
- **TLS obligatorio:** TLS 1.3 exacto, verificación de cadena y nombre siempre
  activa, SNI para nombres DNS, verificación por IP para literales, ALPN `h3`
  obligatorio y comprobación explícita de `SSL_get0_alpn_selected`. Un
  certificado no confiable, un hostname incorrecto, una CA inválida o un ALPN
  distinto devuelven errores estables; no se abre red con verificación
  desactivada.
- **QUIC:** socket UDP conectado, una conexión por petición, `DCID`/`SCID`
  aleatorios, preferencia por IPv4 cuando el nombre resuelve a ambas familias
  (un literal o un nombre solo-IPv6 usa IPv6), connection IDs de reposición con token de reset, Retry gestionado
  por `ngtcp2_crypto_recv_retry_cb`, Version Negotiation rechazada, expiración
  de timers, idle timeout, handshake timeout, `CONNECTION_CLOSE` y cierre
  limpio del socket. No hay 0-RTT, migración de conexión ni multiplexación de
  peticiones.
- **HTTP/3:** sesión nghttp3/QPACK, control y streams QPACK, HEADERS/DATA,
  pseudo-cabeceras `:method`, `:scheme` (solo `https`), `:authority`, `:path`,
  `content-length` verificado, cabeceras connection-specific y `te` distinto de
  `trailers` rechazadas, trailers de respuesta, `max_header`/`max_body`,
  flow control, GOAWAY, RST_STREAM/STOP_SENDING y `content-length` final. El
  cuerpo se bufferiza; no se finge streaming incremental.
- **Selección y alcance:** solo `H3Client` activa HTTP/3. Solo `https://`
  directo; no hay proxy HTTP/3, redirects automáticos, reintentos de
  peticiones no idempotentes, push, prioridades, compresión de respuesta ni
  pool. Un 3xx se entrega como respuesta normal. `Client` y `ClientSession`
  conservan su comportamiento HTTP/1.1/HTTP/2 intacto.
- **Errores:** se añaden `Http3Goaway` y `Http3StreamReset` al catálogo
  portable. El cliente distingue `tls_certificate_invalid`,
  `hostname_mismatch`, `invalid_ca_file`, `alpn_mismatch`, `timeout`,
  `body_too_large`, `header_too_large`, `http3_goaway`, `http3_stream_reset`,
  `invalid_response`, `io_failure` y `http3_unsupported`. No se inventan
  códigos `E0xxx`.
- **Bug fix probado del servidor:** si el cliente cierra o resetea durante una
  respuesta HTTP/3 grande, `h3_respond_internal` ya no propaga `closed` a
  `H3Server.serve_until`; descarta esa conexión y el listener sigue vivo. Es
  el único cambio en el servidor B.6b.
- **Pruebas y límites:** `tests/packages/tinta_h3_client.test.ts` levanta el
  fixture B.6b y ejecuta `h3_client_probe.pengu` con QUIC/TLS real: GET, POST
  con eco de 1 MiB, cabeceras, 404/405, 266 KiB, límite de cuerpo con
  desconexión y servidor que sigue vivo, certificado/hostname/timeout,
  repetición secuencial, cierre, símbolos nativos, `-Wall -Wextra -Werror`,
  bindgen, auditoría y `E0812` en JS. Linux es la plataforma validada. El CI de
  Ubuntu puede carecer de OpenSSL >= 3.5; entonces `http3_available()` es falso
  y la suite declara `http3_unsupported` sin fingir interop. El servidor B.6b
  no emite trailers de respuesta ni tiene un peer independiente para GOAWAY/RST
  o ALPN distinto; el parser y las rutas de error del cliente están
  implementados, pero esa interop queda como trabajo de un peer de referencia.
- **Pendiente después de B.6c:** streaming de respuesta HTTP/3, pool o
  multiplexación de cliente, proxy HTTP/3, redirects, reintentos idempotentes,
  c-ares, hooks, 0-RTT, migración, push, prioridades y validación
  macOS/Windows. La compresión de respuestas bufferizadas del servidor se
  entrega en B.6d.

#### 10.11.38 F11.B.6d — compresión de respuestas del servidor

B.6d añade compresión opt-in para respuestas **bufferizadas** del servidor
`tinta` en HTTP/1.1, HTTP/2 y HTTP/3. Reutiliza zlib 1.4, Brotli 1.2.1 y
Zstandard 1.6.0 ya vendorizados; no añade upstream, no toca el cliente y no
presenta el streaming como comprimido.

- **Referencias:** la API de compresión se contrastó con Context7
  (`/madler/zlib`, `/google/brotli` v1.2.1, `/meta/zstd` v1.6.0) y con las
  cabeceras vendorizadas. La semántica de `Content-Encoding`,
  `Accept-Encoding`, qvalues, `identity`, `*` y `Vary` se revisó contra
  RFC 9110 §8.4/§12.5.3/§12.5.5; la prioridad de `Transfer-Encoding` frente a
  `Content-Length` y los cuerpos HEAD/1xx/204/304, contra RFC 9112 §6.3; y la
  ausencia de `Transfer-Encoding` y el uso de DATA/`Content-Length` en HTTP/3,
  contra RFC 9114.
- **API:** `ServerCompressionOptions` (`CompressionOptions`, `min_size`,
  `max_size`, `max_output`, `level` y sus `with_*`), `server_compression()`,
  `validate_server_compression()`, `ServerConfig.with_compression()` y
  `H3ServerConfig.with_compression()`. El valor por defecto de
  `ServerConfig`/`H3ServerConfig` es `none`: sin política explícita no se
  comprime ni se añade `Vary`.
- **Negociación:** qvalues en milésimas sin coma flotante; entrada explícita
  gana al comodín; `q=0` excluye; el desempate estable prefiere `br`, luego
  `zstd`, `gzip` y `deflate`; `identity` o una cabecera ausente/vacía dejan la
  respuesta sin comprimir. Una cabecera malformada no lanza: la entrada
  inválida se trata como no aceptada y se sirve `identity` si no queda otra.
- **Cuerpo y framing:** solo se comprime una respuesta `Response` completa,
  nunca `ResponseWriter`. Se excluyen HEAD, 1xx, 204, 304, 206, cuerpos vacíos,
  cuerpos por debajo de `min_size`, cuerpos por encima de `max_size` y
  respuestas que ya traen `Content-Encoding` distinto de `identity`. El
  resultado solo sustituye al original si reduce bytes; `Content-Length` pasa
  al tamaño comprimido, `Transfer-Encoding` se elimina y HTTP/1.1 no usa
  chunked para una respuesta comprimida. `Vary: Accept-Encoding` se añade a
  las respuestas elegibles y conserva otros valores.
- **Límites y fallos:** `max_output` acota el búfer comprimido en el shim y un
  fallo del codificador (incluido `output_too_large`) cae a `identity` sin
  cerrar la conexión ni entregar un cuerpo parcial. No hay búfer incremental
  para streaming: SSE, WebSocket y `ResponseWriter` siguen sin compresión.
- **Nativo:** `tinta_zlib.h`/`tinta_zlib.c` añaden `tinta_zlib_compress` con
  handles opacos reutilizando el registro y los límites del decodificador.
  gzip usa RFC 1952, deflate RFC 1950, Brotli RFC 7932 y Zstandard RFC 8878.
  Se compilan las fuentes de codificación de Brotli y Zstandard ya
  vendorizadas; no se enlazan bibliotecas del sistema ni se descargan fuentes.
  El binding `tinta_zlib.d.pengu` y su checksum se regeneran con bindgen.
- **Pruebas:** `tests/compression.test.pengu` cubre qvalues, comodín,
  desempate, `Vary`, límites y round-trip real de las cuatro codificaciones.
  `tests/packages/tinta_server_compression.test.ts` levanta HTTP/1.1, h2c y
  HTTP/3 y decodifica con zlib de Node: gzip/deflate/br/zstd, q=0, múltiples
  codings, comodín, cabeceras malformadas, HEAD/204/304, cuerpo pequeño,
  respuesta ya codificada, chunked, umbral, `max_output`, política desactivada,
  `Vary` existente, h2 y h3 reales, y `ResponseWriter` sin compresión.
- **Límites honestos:** solo respuestas bufferizadas; no hay compresión
  incremental, de peticiones, de SSE, de WebSocket ni de cuerpos que superen
  `max_size`. La compresión de servidor es C++; las APIs de servidor en
  JavaScript siguen devolviendo `E0812`. No se publican cifras de benchmark:
  el benchmark mide el entorno del usuario.

#### 10.11.39 F11.B.6e — hooks explícitos de observabilidad

B.6e añade observabilidad **explícita** a `tinta` sin Prometheus, OTLP, agente
remoto ni registro global. Los hooks son valores `function<(HookEvent) ->
HookOutcome>?` que el usuario conecta con `with_hooks`; el valor por defecto
`hooks_new()` no emite nada.

- **Tipos:** `HookKind` (`ConnectionAccepted`, `ConnectionOpened`,
  `ConnectionClosed`, `RequestStart`, `RequestEnd`, `ResponseStart`,
  `ResponseEnd`, `Error`), `HookDirection` (`ClientSide`/`ServerSide`),
  `HookOutcome` (`Delivered`/`Failed`), `HookEvent` y `Hooks`. `HookEvent`
  lleva `kind`, `direction`, `protocol` (`http/1.1`, `http/1.0`, `h2`, `h3` o
  vacío cuando el punto de emisión no lo conoce), `method`, `path` (sin query
  string ni fragmento), `status`, bytes de cuerpo de petición y respuesta,
  `duration_ms` y `error_kind`. No lleva cabeceras, cookies, `Authorization`,
  `Set-Cookie`, cuerpos ni mensajes de error. Un `HookEvent` no puede filtrar
  un secreto que no recibió.
- **Puntos de emisión:** el cliente `Client`/`ClientSession` emite
  petición/respuesta/error por salto de redirect y, cuando no hay pool, eventos
  de conexión abierta/cerrada; con `ClientSession` no inventa eventos de
  conexión porque el pool reutiliza conexiones. `H3Client` abre una conexión
  QUIC por petición y emite apertura/cierre reales. El servidor HTTP/1.1/h2
  emite petición, respuesta y error desde el despachador y aceptación/cierre
  desde una cola nativa alimentada por el acceptor y los workers. `H3Server`
  emite petición/respuesta/error y `ConnectionAccepted` al ver el primer
  stream de una conexión; la API HTTP/3 actual no expone un cierre por conexión
  y no se inventa.
- **Cola nativa acotada:** `tinta_server_queue_push_event` es un empuje no
  bloqueante a una cola de 1024 eventos. Si está llena incrementa
  `tinta_server_queue_dropped`; el despachador lo convierte en un evento
  `error` con `error_kind = event_overflow` una sola vez por aumento, sin
  bloquear workers ni inventar conexiones. La cola se cierra después de
  `server_close_connections` y antes de liberar las demás colas.
- **Sin callbacks C a closures:** los hooks no cruzan a C. El acceptor y los
  workers solo empujan eventos a la cola nativa; el despachador —el hilo que
  llama a `serve`— los drena y ejecuta los `function<...>` de PenguScript.
  `ServerTransport` copia los campos sin funciones para capturarlos en
  `thread`, porque `ServerConfig` contiene `function<...>` y no es
  `ThreadSafe` (`E0609`).
- **Fallos:** un hook devuelve `HookOutcome::Failed` y el transporte continúa;
  se ignora la entrega de ese evento, no se aborta ni se corrompe el framing.
  PenguScript no tiene excepciones: un `panic` dentro del hook (por ejemplo
  `.value()` sobre `none`) sigue siendo fatal para el proceso y no se captura.
  Un `Failed` en `request_start` no impide que el resto de eventos y la
  respuesta se entreguen.
- **Semántica de duración:** las APIs bufferizadas emiten los eventos al
  completar el intercambio; `duration_ms` mide desde que el despachador/cliente
  empieza el trabajo hasta que termina. Los eventos de streaming de
  `ResponseWriter` se emiten al completar `finish` (no por bloque). Un evento
  `ResponseStart` de un `Client` bufferizado comparte el instante de
  `ResponseEnd`; no se finge una llegada de cabeceras que la API bufferizada no
  expone.
- **Adapter:** `packages/tinta/examples/hooks.pengu` muestra logging estructurado
  y `packages/tinta/examples/hooks_faro.pengu` alimenta `faro` con un `Meter` y
  `Tracer`. El ejemplo importa `faro` desde el monorepo; `faro` sigue sin
  depender de `tinta` y `tinta` no declara `faro` como dependencia.
- **Pruebas:** `tests/hooks_unit.pengu` comprueba el valor desactivado, el
  payload y la cola nativa con descarte; `tests/packages/tinta_hooks.test.ts`
  levanta HTTP/1.1, h2c y HTTP/3 reales y cubre aceptación/cierre nativos,
  orden, bytes, duración, error de cabecera, fallo de hook, secretos ausentes,
  cinco conexiones concurrentes, parada ordenada y shim `-Werror`.
- **Límites honestos:** sin Prometheus/OTLP, sin sampling, sin exportador
  remoto, sin hooks de streaming por bloque, sin cierre por conexión en
  servidor HTTP/3, sin eventos de conexión en `ClientSession` (pool) y sin
  hooks nativos en JavaScript. Si el worker HTTP/2 falla al leer una petición
  antes de entregarla, el despachador puede observar solo el cierre de la
  conexión y no un evento `Error`; no se inventa el error que el worker no
  publicó. Los hooks no prometen aislamiento de un `panic` del usuario.

#### 10.11.40 F11.B.6f — puerta final y cierre de F11.B

B.6f no añade protocolos ni capacidad de red. Audita las afirmaciones de la
puerta B.6 contra código y tests, añade una integración local determinista, un
runner de benchmarks agregado y la decisión explícita sobre c-ares, y cierra
F11.B con los límites que quedan para F12.

##### Auditoría de la puerta B.6

| Afirmación | Dónde se verifica | Resultado |
| --- | --- | --- |
| Servidor HTTP/3 con `curl --http3-only` | `tests/packages/tinta_server_h3.test.ts` | Cubre GET, POST de 1 MiB, HEAD, OPTIONS, 404/405, 266 KiB, 413, 431, mensaje malformado y SIGTERM. Ejecutado en Linux con curl 8.21 y OpenSSL 4.0.3. Si curl no trae HTTP/3, el test declara el fallback y no finge interop |
| Cliente HTTP/3 contra el servidor B.6b con QUIC/TLS real, límites, timeouts, certificado/hostname y cierre | `tests/packages/tinta_h3_client.test.ts` | GET, POST/eco de 1 MiB, 404/405, 266 KiB, `max_body`, `tls_certificate_invalid`, `hostname_mismatch`, `timeout`, repetición secuencial y cierre. Si OpenSSL < 3.5, `http3_available()` es falso y el test declara `http3_unsupported` |
| Compresión de servidor gzip/deflate/br/zstd, qvalues, comodín, cabeceras malformadas, `Vary`, HEAD/204/304, umbrales, límites, h2 y h3 reales | `tests/packages/tinta_server_compression.test.ts` | HTTP/1.1, h2c y HTTP/3 reales; round-trip con zlib de Node; `q=0`, desempate, `max_output`, umbral, política desactivada, `ResponseWriter` sin compresión. La rama h3 requiere curl con HTTP/3 |
| Hooks desactivados por defecto, eventos de conexión nativos, orden, bytes, duración, errores, ausencia de secretos, fallo de hook, desbordamiento y servidor h1/h2/h3 real | `tests/packages/tinta_hooks.test.ts`, `tests/hooks_unit.pengu` | h1, h2c y h3 reales en Linux; cinco conexiones concurrentes; cola nativa y descarte; h3 no inventa cierre de conexión || Auditoría multi-upstream | `pengu audit` y tests de manifiesto | Ocho upstreams: `openssl` y `zlib` declarativos; `brotli`, `zstd`, `llhttp`, `nghttp2`, `ngtcp2` y `nghttp3` vendorizados íntegros; 8/8 `.d.pengu` íntegros |
| Benchmarks | `scripts/bench_f11b.sh` | Ejecuta núcleo portable, multipart, SSE, hooks, HTTP/1.1 cliente/servidor, compresión, HTTP/2, HTTP/3 y WebSocket. No publica cifras universales |
| Documentación y CI | este documento, `docs/bindings.md`, `docs/javascript.md`, README, CHANGELOG y `.github/workflows/ci.yml` | CI ejecuta la suite por shards. La interop H3 real solo se ejercita donde el runner tiene OpenSSL >= 3.5 y curl con HTTP/3; en el resto se declara el fallback |

La puerta no se considera verde por compilar: las filas anteriores son pruebas
de runtime reales ejecutadas en Linux. **El CI de Ubuntu no garantiza
OpenSSL >= 3.5 ni curl con HTTP/3**; por eso la suite declara
`http3_unsupported` en ese entorno en lugar de afirmar una interop que no
ocurrió. macOS y Windows no tienen validación nativa de HTTP/3 en F11.B.

##### Integración local multi-protocolo

`tests/packages/f11b_integration.test.ts` es la integración agregada de la
superficie cerrada. Compila fixtures locales y los arranca en
`127.0.0.1`/`localhost` con la PKI de `tests/fixtures/tls`; no usa red externa.
En una sola suite ejercita:

- HTTP/1.1 sobre TLS con `examples/client.pengu`;
- HTTP/2 h2c con `examples/client_http2.pengu` y routing de `umbral`;
- HTTP/3 real contra `serve_h3_router.pengu`, incluidos `max_body`,
  certificado incorrecto, hostname incorrecto, timeout y una petición posterior
  que demuestra que el servidor sigue vivo;
- WebSocket `ws` con eco de texto y binario;
- SSE en vivo y streaming de respuesta HTTP/1.1;
- `multipart/form-data` cliente-servidor;
- compresión negociada, streaming de petición y hooks en HTTP/1.1;
- un marcador final que exige cada superficie y distingue `h3` real de
  `h3_fallback`.

La suite no repite toda la matriz adversarial de cada corte —eso lo hacen los
tests específicos—; su función es demostrar que las piezas cerradas conviven en
un flujo local determinista. Si el toolchain no expone QUIC/TLS, el marcador de
H3 es `h3_fallback` y el test lo declara.

##### Decisión sobre c-ares

**c-ares se difiere a F12; no se implementa en F11.B.** La razón no es pereza:
el cliente C++ es bloqueante por contrato, `getaddrinfo` ya resuelve en el hilo
que llama y F11.B no tiene un reactor asíncrono completo. Integrar c-ares
exigiría un event loop de DNS compartido por HTTP/1.1, HTTP/2 y HTTP/3, un
upstream vendorizado nuevo, su auditoría y una semántica clara para timeouts y
cancelación. Un resolver a medias sería peor que el actual: añadiría una caja
negra sin mejorar la garantía. Por eso:

- no existe `DnsOptions` ni `with_dns` en la API implementada;
- el cliente sigue usando `getaddrinfo` bloqueante con los timeouts de conexión
  existentes;
- no se declara `[binding.upstreams.c-ares]` ni se vendoriza nada;
- F12 decidirá si un reactor asíncrono justifica c-ares o si el DNS bloqueante
  sigue siendo suficiente.

##### Cobertura final

| Capacidad | Implementación F11.B | Prueba de puerta | Límite que permanece |
| --- | --- | --- | --- |
| HTTP/1.1 cliente/servidor | Cliente bloqueante, servidor `poll` + workers, keep-alive, chunked, límites y parada ordenada | `tinta_client.test.ts`, `tinta_server*.test.ts`, `tinta_server_loop.test.ts` | Handler serializado; sin reactor no bloqueante |
| TLS y mTLS | OpenSSL 3 cliente y servidor, SNI, verificación obligatoria, ALPN, CA y certificado de cliente | `tinta_client.test.ts`, `tinta_server_tls.test.ts` | Sin OCSP/CRL; sin validación macOS/Windows de H3 |
| HTTP/2 | Cliente con pool/multiplexación; servidor h2/h2c con SETTINGS, flow control, trailers, GOAWAY y RST_STREAM | `tinta_http2.test.ts`, `tinta_server_h2.test.ts` | Sin push; streams de servidor secuenciales; sin WebSocket sobre h2 |
| HTTP/3 | Servidor y cliente QUIC/HTTP/3 con ngtcp2/nghttp3, TLS 1.3, QPACK, límites y GOAWAY/RST | `tinta_server_h3.test.ts`, `tinta_h3_client.test.ts` | Sin multiplexación, pool, 0-RTT, migración, push, prioridades, mTLS ni streaming |
| WebSocket | RFC 6455 cliente/servidor `ws`/`wss`, masking, fragmentación, ping/pong, close y UTF-8 | `tinta_websocket.test.ts` | Sin extensiones, subprotocolos ni permessage-deflate; sin h2/h3 |
| SSE | Parser/formateador portable, cliente nativo con `Last-Event-ID` y reconexión, SSE en vivo | `tinta_sse.test.ts` | Sin SSE sobre h3; el cliente nativo es C++ |
| Multipart | Parser, constructor y helpers de servidor/cliente | `tinta_multipart.test.ts` | Sin streaming de partes; cuerpo bufferizado |
| Compresión | Cliente gzip/deflate/br/zstd; servidor opt-in en respuestas bufferizadas h1/h2/h3 | `tinta_client.test.ts`, `tinta_server_compression.test.ts` | Sin compresión incremental, de peticiones, SSE ni WebSocket |
| Streaming y backpressure | Respuesta h1/TLS/h2 y petición h1/h2 con escritura bloqueante y flow control | `tinta_server_stream.test.ts`, `tinta_client_request*.test.ts` | Sin `WouldBlock`; sin streaming de petición/respuesta h3 |
| Cookies, redirects, proxy y pool | `CookieJar`, `ClientSession`, `RedirectPolicy`, proxy y `CONNECT`, pool h1/h2 | `tinta_client.test.ts`, `tinta_client_request.test.ts` | Sin PSL; sin proxy h3; sin redirects h3 |
| Observabilidad | Hooks explícitos, cola nativa acotada y adaptador a `faro` | `tinta_hooks.test.ts`, `hooks_unit.pengu` | Sin Prometheus/OTLP, sampling, exportador remoto ni hooks por bloque |
| DNS | `getaddrinfo` bloqueante | Pruebas de conexión locales | Sin c-ares ni IDNA/punycode |

##### Límites que F11.B deja explícitos

- No hay handler concurrente ni pool de handlers: el despachador es serializado
  en el hilo de `serve`. `ThreadSafe` sigue rechazando capturar
  `function<...>` (`E0609`), así que no se finge un pool de closures.
- No hay reactor no bloqueante completo ni libuv enlazado. El acceptor es
  `poll` y los workers de transporte están acotados.
- HTTP/3 no tiene multiplexación de peticiones, pool, 0-RTT, migración de
  conexión, push, prioridades, mTLS de servidor ni streaming de respuesta o de
  petición. Tampoco hay proxy, redirects ni reintentos automáticos.
- La compresión de servidor es bufferizada: no cubre `ResponseWriter`, SSE,
  WebSocket ni cuerpos por encima de `max_size`; un fallo del codificador cae a
  `identity`.
- Los hooks no capturan `panic`, no emiten eventos por bloque, no inventan un
  cierre de conexión HTTP/3 que la API no expone y no existen en JavaScript.
- `ClientSession` no emite eventos de conexión cuando el pool reutiliza; el
  cliente HTTP/3 solo abre una conexión por petición.
- El cliente y el servidor nativos son solo C++. En JavaScript no hay sockets,
  servidor, HTTP/2, HTTP/3, WebSocket nativo, SSE de red ni hooks de transporte;
  las APIs correspondientes responden `E0812`.
- No se promete seguridad sobre los upstreams nativos ni sobre `getaddrinfo`.
  La garantía alcanza al código PenguScript y a la frontera documentada.

##### Handoff a F12

F12 hereda, sin ambigüedad: decidir c-ares y el reactor no bloqueante; valorar
un pool/multiplexación HTTP/3, 0-RTT, migración y mTLS de servidor HTTP/3;
decidir si WebSocket sobre HTTP/2/HTTP/3 y compresión incremental entran en
1.0; resolver el handler concurrente; y completar la validación multiplataforma
de QUIC. Ninguna de esas piezas se anuncia como implementada en F11.B.

##### Verificación reproducible

```sh
bun run typecheck
bun run test:docs
bun test tests/packages/f11b_integration.test.ts tests/docs/f11b_gate.test.ts
bun test tests/packages/tinta_server_compression.test.ts \
  tests/packages/tinta_server_h3.test.ts \
  tests/packages/tinta_h3_client.test.ts \
  tests/packages/tinta_hooks.test.ts
(cd packages/tinta && pengu test . && pengu audit && pengu fmt --check .)
(cd packages/tinta && pengu bindgen native/include/tinta_h3.h --realm tinta_native \
  --out bindings/tinta/tinta_h3.d.pengu --check)
scripts/bench_f11b.sh
```

**Resultado:** F11.B queda cerrada con la puerta B.6f, la integración local
multi-protocolo y el benchmark agregado. Las afirmaciones de interop HTTP/3 se
limitan al entorno Linux donde OpenSSL >= 3.5 y curl con HTTP/3 están
disponibles; en CI se declara el fallback. No se afirma que c-ares, el handler
concurrente, la multiplexación HTTP/3 ni el resto de límites existan.

## 11. Roadmap

- **F8 — Constitución del ecosistema**: este documento, `AGENTS.md`, grimorio,
  plantilla de librería y guardarraíles de revisión.
- **F9 — Puentes confiables**: bindgen/ts-bindgen reproducibles, ABI,
  callbacks, buffers, versiones fijadas y pruebas de raylib/WebUI.
- **F10 — Familias oficiales**: contrato F10.0 y entregas F10.1–F10.7 de
  `bruma` (JSON/TOML/CSV + `bruma-yaml`), `sello` (núcleo puro + `sello-tls`,
  `sello-aes`, `sello-sign`), `eco` y `vela`, en ese orden.
- **F11 — Red y observabilidad**: F11.A entregó `tinta` (núcleo HTTP puro),
  `umbral` (routing y middleware puros) y `faro` (observabilidad pura) sin red;
  F11.B completó el transporte híbrido hasta HTTP/3, WebSocket, SSE, multipart,
  compresión, streaming y hooks, y cerró su puerta en B.6f.
- **F12 — Puerta 1.0**: test/doc/audit/semver/registro, CI multiplataforma,
  política de versiones y deprecación, FFI documentada, benchmarks
  reproducibles y decisión sobre c-ares, reactor no bloqueante y límites H3.

## 12. Decisiones abiertas

Resueltas por F10.0:

- Las familias oficiales se separan en núcleo estándar, paquetes puros y
  bindings opcionales.
- F10 = `bruma`, `sello`, `eco`, `vela`; `tinta`, `umbral` y `faro` pasan a F11.
- `bruma` cubre JSON/TOML/CSV en puro y YAML mediante `bruma-yaml`.
- `sello` separa el núcleo puro de `sello-tls`, `sello-aes` y `sello-sign`.
- Las licencias permitidas son MIT, BSD-2-Clause, BSD-3-Clause, Apache-2.0 e
  ISC.

Resueltas por F11.A.0:

- `tinta` es una sola librería; su F11.A es un núcleo puro sin red y F11.B
  añadirá el transporte.
- `umbral` es puro y depende de `tinta`; `faro` es puro y no depende de
  `tinta`.
- Prometheus/OTLP no forman parte de F11.A; los exportadores son JSON y
  memoria.
- La red, TLS, sockets y servidores no se implementan en F11.A.

Siguen abiertas:

- ¿El registro remoto y las firmas entran en 1.0 o después?
- ¿`std/json`, `std/crypto` y `std/log` migran a sus familias en F12 o se
  mantienen como capas compatibles?
- ¿c-ares y un reactor no bloqueante entran en F12 o se mantiene el DNS
  bloqueante? F11.B los difiere explícitamente.
- ¿La política de deprecación de paquetes oficiales se fija en F12?

## 13. Reglas duras

- No se porta solo porque la librería exista.
- No se presenta un binding como librería pura.
- No se usa el nombre de un upstream para una librería pura.
- No se publica un port sin tests, docs, benchmarks y mantenedor.
- No se publica un binding sin documentar memoria, hilos, callbacks y errores.
- No se promete seguridad sobre código nativo.
- No se ejecutan scripts de instalación.
- No se acepta squatting de nombres en el grimorio.
- No se mezcla código nativo en un paquete puro ni se hace que una familia
  pura dependa de un binding.
- No se acepta una licencia fuera de la lista de F10.0.
- No se anuncia una API de F10 como disponible antes de su corte y sus tests.
- No se promete inmunidad a canales laterales que no esté implementada y
  probada.
