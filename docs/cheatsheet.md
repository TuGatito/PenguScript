# PenguScript 0.4.0 - Language Guide

> **Implementation status (toolchain 0.1.0).** This document specifies language
> 0.4.0. The current toolchain does not implement every rule yet. Sections
> titled **Estado en 0.1.0** describe what actually works; any other capability
> is a target, not a guarantee. Safety rules that are not enforced are marked
> **not enforced in 0.1.0**.
>
> Only blocks preceded by `<!-- compile -->` are compiled in CI. All other
> blocks are illustrative fragments; they are **not** standalone programs.

## Proyectos y paquetes

```sh
pengu new mi-app
cd mi-app
pengu add usuario/mi-lib#v1.2.0
pengu install --frozen
pengu run
pengu test
```

`pengu new` acepta `--template bin|pengu-lib|cpp-lib|js-lib|hybrid-lib`.
Las dependencias viven en `pengu.toml` y se fijan en `pengu.lock`; una
dependencia puede pedir un `ref` exacto o un `version` semver (`^1.2.0`, `~1.2.0`,
`>=1.2.0` o `*`), nunca ambos. Con `[registry] url = "file://..."` una
dependencia puede declarar solo `version` y resolverse desde un índice local.
Consulta [packages.md](packages.md) y [templates.md](templates.md).

`pengu test` ejecuta los archivos `*.test.pengu` del proyecto; la convención,
las aserciones de `std/test` y los códigos de salida están en
[testing.md](testing.md).

## Plataformas de compilación

`--target` elige el backend (`cpp` o `js`). `--platform` elige la plataforma
del backend C++ y por defecto es `host`:

```sh
pengu build app.pengu --platform android --android-abi arm64-v8a --out build/app
pengu run   app.pengu --platform android --device <serial>
pengu build app.pengu --platform emscripten --out build/app.cjs
pengu run   app.pengu --platform emscripten
```

`pengu build` usa `-O1` por defecto; `--release` (`-O2`, `NDEBUG`, strip),
`--size` (`-Os`/`-Oz`), `--debug` (`-O0 -g`) y `--lto` eligen otro perfil.
`pengu run` compila con `-O0` salvo que se pida un perfil. El runtime se
precompila en una PCH cacheada; `--no-pch` la desactiva.

**Estado en 0.1.0.** Android produce un ELF con el NDK (r29+) y puede
ejecutarse por `adb`; Emscripten produce `.cjs` + `.wasm` para Node y, con
`--out app.html`, un shell HTML. En cross, `[native]` raíz se ignora; solo
aplican `[native.android]` y `[native.emscripten]`, con `c_sources` compiladas
por el toolchain del destino. Emscripten solo enlaza `.a`. No hay APK/AAR, JNI
automático, `.mjs` ni `.wasm` standalone, y los bindings existentes no se
presentan como cross-compilados. Requisitos, detección, semántica de la stdlib
y límites: [platforms.md](platforms.md).

## Arca: recursos embebidos

`[arca]` embebe una carpeta de recursos en el ejecutable. El catálogo se
ordena de forma determinista, se hashea y entra en la caché de compilación:

```toml
[arca]
dir = "resources"
exclude = ["**/*.psd", "**/.DS_Store"]
compress = "auto"
```

```pengu
invoke "std/arca"

main = -> void
  const indice = arca::find("ui/index.html")
  if indice.is_some()
    const asset = indice.value()
    io::println(asset.text().value_or("no es UTF-8"))
  0
```

`Asset` ofrece `name`, `size`, `text`, `view`, `bytes` y `valid`. `text` solo
devuelve contenido para UTF-8 válido; `view` es un `string_view` de solo
lectura y `bytes` una copia propietaria. Para pasar bytes a una API C
(Raylib/WebUI), usa `ffi::bytes_ptr(asset.view().value())` dentro de `unsafe`.

Arca también puede ejecutar un recurso (script o ELF) en runtime. `arca::run`
extrae a un temporal privado `0700`, lo marca ejecutable, lo lanza con `argv`
explícito sin shell y lo borra siempre. Devuelve `process::CommandResult`
(`started`, `code`, `stdout`, `stderr`, `error`, `is_ok()`); hay que invocar
`std/process` para usar el tipo:

```pengu
invoke "std/arca"
invoke "std/io"
invoke "std/process"
invoke "std/vector"

main = -> void
  const r = arca::run(arca::find("tools/cli").value(), vector<string>["--version"])
  io::println("#{r.code} #{r.stdout.trim()}")
  0
```

`std/process::run_argv(programa, args)` expone la misma ejecución directa sin
shell para programas del sistema. `[native] linkage = "system" |
"static-runtime" | "static"` elige el enlace del ejecutable final: `system`
(defecto), runtime C++ estático o binario totalmente estático; `pengu build`
muestra las dependencias dinámicas restantes en Linux.

```sh
pengu arca list
pengu arca list --json
pengu arca check
```

**Estado en 0.1.0.** Solo proyecto raíz, sin modo disco y sin backend
JavaScript (`E0817`). `compress = "none" | "auto" | "max"`: `auto` usa LZ4 y
`max` DEFLATE, ambos solo si ahorran bytes. `view()` es zero-copy sin compresión
y usa una caché lazy con compresión; `bytes()` no retiene memoria.
`pengu build`, `pengu run` y `pengu emit-cpp` integran los recursos. En
`emit-cpp` se copian `arca_assets.cpp`, `arca_codec.cpp`, `arca_assets.s` y
`arca/`. Detalles y límites: [arca.md](arca.md).

## Whitespace
---

PenguScript is a whitespace sensitive language. This means that instead of using blocks and end (or { and }) to delimit sections of code we use line-breaks and indentation.

This means that how you indent your code is important. Luckily PenguScript doesn’t care how you do it but only requires that you be consistent.

An indent must be at least 1 space or 1 tab, but you can use as many as you like. All the code snippets on this page will use two spaces.

**Estado en 0.1.0.** `pengu fmt` reescribe el archivo con dos espacios por
nivel y conserva como máximo una línea en blanco consecutiva. Normaliza CRLF,
espacios finales y el salto final; no reinterpreta cadenas ni interpolaciones.
Cada comentario conserva su texto, ocupa su propia línea y se coloca en el nivel
del bloque que marca su columna. `pengu fmt --check` no escribe y sale con 1 si
el archivo cambiaría.

## Language decisions (v0.4.0)
---

This guide is the source of truth for the language. These are the decisions the implementation must satisfy; later sections describe them in detail.

| Area | Decision |
|---|---|
| Blocks | Indentation-based; no braces or `end`. |
| Control as expression | `if`, `unless`, `switch`, `match`, `do`, both `for` forms, `while`, `until`, `repeat`, comprehensions, and function literals are expressions. In statement position their value is discarded. |
| `return` | `return expr` exits the enclosing function immediately. The last expression of a body is still an implicit return. Both forms coexist. |
| Optionals | `T?` ≡ `optional<T>`. Use `.value()`, `.value_or(default)`, `.is_some()`, `.is_none()`. There is no implicit unwrap and no `??`. |
| Generics | Sigils on functions, runes, omens, echoes, and seals. Inference from arguments; explicit instantiation when a sigil appears only in the return type. |
| Generic types | Generic `omen`, `echo`, and `seal` are supported alongside generic `rune` and functions. |
| Memory | `ref<T>` borrows; `unique<T>` moves; `shared<T>` counts; `weak<T>` observes and must be promoted with `.lock()`; `raw<T>` is `unsafe` only. Law of Exclusivity prevents aliasing mutation and iterator invalidation at compile time. |
| Concurrency | `thread` verifica las capturas con los auto traits `Send`/`Sync` (`E0609`) y permite mover `unique<T>` a un hilo (`E0601` si se reutiliza). `shared<T>`/`weak<T>` son `Send`/`Sync` si `T` es una primitiva de sincronización o `Mutex`/`RwLock` con interior `Send`. `join`/`detach` exigen `mut`; `static mut` requiere `unsafe`. Un rune con interior no estructural puede declarar `unsafe inscribe Send for Rune` o `unsafe inscribe Sync for Rune` (auditado por `pengu audit --unsafe`). Sin análisis global. |
| Unsafe casts | There is no `unsafe as` keyword. The same `as` operator is checked in safe code and unchecked inside an `unsafe` block or function. |
| Module state | `const` is immutable and const-evaluable (or a non-reassignable synchronization primitive). `static mut` is `unsafe`-only mutable module-level state. There are no implicit globals. |
| Characters | `char` has character literals (`'a'`, escapes). `string[i]` and `string_view[i]` return `char`. |
| Functions as values | Function literals are first-class values of type `function<Sig>`. Closures capture safe values by copy, so they can escape safely; `ref<T>`, `@` and non-copyable captures are rejected (`E0607`), and mutating a capture is `E0608`. A captured `raw<T>` is still unsafe to dereference. |
| Comprehensions | List → `vector<T>`, map → `map<K,V>`, set → `set<T>` / `unordered_set<T>`. |
| `do` / `switch` / `match` | All are expressions and statements. `switch` has constant patterns, no fallthrough, and optional `else`. `match` destructures algebraic omens with optional `if` guards and mandatory compile-time exhaustiveness. `do` creates a lexical scope and yields its last expression. |
| Display | Interpolation `"#{expr}"` requires `Display`; runes opt in with a const `to_string = -> string`. |
| Inheritance | Single inheritance; slicing is forbidden; a child field may not shadow an inherited field (method shadowing is allowed). |
| Platform | Primitive widths are portable by default (intersection of LP64 and LLP64); the project may pin `lp64` or `llp64`. |
| Not in v0.4.0 | No exceptions, no virtual dispatch (inheritance is static), no operator overloading on omens, no borrow-checker lifetime annotations (`'a`). |

## Types
---

Table convention:
- **PenguScript**: what you write in the language.
- **C++20**: what the codegen outputs.
- **Header**: the `#include` that is added automatically.
- **Notes**: differences or pending decisions.

### Primitives (without includes)

| PenguScript | C++20 | Notes |
|---|---|---|
| `void` | `void` | keyword |
| `bool` | `bool` | |
| `char` | `char` | |
| `signed char` | `signed char` | |
| `unsigned char` | `unsigned char` | |
| `short` | `short` | |
| `unsigned short` | `unsigned short` | |
| `int` | `int` | |
| `unsigned int` | `unsigned int` | |
| `long` | `long` | |
| `unsigned long` | `unsigned long` | |
| `long long` | `long long` | |
| `unsigned long long` | `unsigned long long` | |
| `float` | `float` | |
| `double` | `double` | |
| `long double` | `long double` | |
| `wchar_t` | `wchar_t` | |
| `char8_t` | `char8_t` | C++20 |
| `char16_t` | `char16_t` | |
| `char32_t` | `char32_t` | |
| `nullptr_t` | `std::nullptr_t` | `<cstddef>` |

### Fixed-size integers

| PenguScript | C++20 | Header |
|---|---|---|
| `int8_t` / `int16_t` / `int32_t` / `int64_t` | `std::int8_t` … `std::int64_t` | `<cstdint>` |
| `uint8_t` / `uint16_t` / `uint32_t` / `uint64_t` | `std::uint8_t` … `std::uint64_t` | `<cstdint>` |
| `size_t` | `std::size_t` | `<cstddef>` |
| `ptrdiff_t` | `std::ptrdiff_t` | `<cstddef>` |
| `intptr_t` / `uintptr_t` | `std::intptr_t` / `std::uintptr_t` | `<cstdint>` |
| `byte` | `std::byte` | `<cstddef>` |

Multi-word primitive names are **one type token** in the source: `unsigned int`, `long long`, `signed char`, `unsigned char`, and `long double` are written exactly as shown, not as two identifiers.

### Platform model

`int`, `long`, pointers, and `size_t` are not assumed to have one fixed width across operating systems. By default PenguScript uses the **portable intersection** of LP64 (Linux/macOS) and LLP64 (Windows):

| Type | Portable guarantee |
|---|---|
| `int` | 32 bits |
| `long` | at least 32 bits; 32 on LLP64, 64 on LP64 |
| `long long` | 64 bits |
| pointer / `size_t` | 64 bits on 64-bit targets |
| `int8_t` … `uint64_t` | exact width, always |

A conversion such as `int as long` is **not** lossless under the portable model, and is therefore not a safe `as`. The project may pin a concrete model with `platform = "lp64"` or `platform = "llp64"` in `pengu.toml`; a cast that is lossless only in the active model is a warning (`W3316`), or an error in strict mode. Use the fixed-size types when the width is part of the contract.

### Floating-point methods

`float`, `double`, and `long double` expose three methods:

| Method | Signature | Notes |
|---|---|---|
| `.sqrt()` | `() -> Self` | square root |
| `.abs()` | `() -> Self` | absolute value |
| `.is_nan()` | `() -> bool` | NaN test |

These are methods, not free functions: `x.sqrt()`, not `sqrt(x)`. They are what the `Floating` constraint checks in addition to `Numeric`.

### Strings

| PenguScript | C++20 | Header | Notes |
|---|---|---|---|
| `string` | `std::string` | `<string>` | lenient UTF-8 (not validated) |
| `wstring` | `std::wstring` | `<string>` | |
| `u8string` | `std::u8string` | `<string>` | C++20, UTF-8 estricto |
| `u16string` / `u32string` | `std::u16string` / `std::u32string` | `<string>` | |
| `string_view` | `std::string_view` | `<string_view>` | |
| `wstring_view` | `std::wstring_view` | `<string_view>` | |
| `u8string_view` | `std::u8string_view` | `<string_view>` | C++20 |
| `u16string_view` / `u32string_view` | `std::u16string_view` / `std::u32string_view` | `<string_view>` | |

### Containers

| PenguScript | C++20 | Header |
|---|---|---|
| `vector<T>` | `std::vector<T>` | `<vector>` |
| `array<T, N>` | `std::array<T, N>` | `<array>` |
| `deque<T>` | `std::deque<T>` | `<deque>` |
| `list<T>` | `std::list<T>` | `<list>` |
| `forward_list<T>` | `std::forward_list<T>` | `<forward_list>` |
| `set<T>` | `std::set<T>` | `<set>` |
| `multiset<T>` | `std::multiset<T>` | `<set>` |
| `unordered_set<T>` | `std::unordered_set<T>` | `<unordered_set>` |
| `unordered_multiset<T>` | `std::unordered_multiset<T>` | `<unordered_set>` |
| `map<K,V>` | `std::map<K,V>` | `<map>` |
| `multimap<K,V>` | `std::multimap<K,V>` | `<map>` |
| `unordered_map<K,V>` | `std::unordered_map<K,V>` | `<unordered_map>` |
| `unordered_multimap<K,V>` | `std::unordered_multimap<K,V>` | `<unordered_map>` |
| `stack<T>` | `std::stack<T>` | `<stack>` |
| `queue<T>` | `std::queue<T>` | `<queue>` |
| `priority_queue<T>` | `std::priority_queue<T>` | `<queue>` |
| `span<T>` | `std::span<T>` | `<span>` |
| `pair<A,B>` | `std::pair<A,B>` | `<utility>` |
| `tuple<...>` | `std::tuple<...>` | `<tuple>` |
| `bitset<N>` | `std::bitset<N>` | `<bitset>` |

### Smart pointers

| PenguScript | C++20 | Header |
|---|---|---|
| `unique<T>` | `std::unique_ptr<T>` | `<memory>` |
| `shared<T>` | `std::shared_ptr<T>` | `<memory>` |
| `weak<T>` | `std::weak_ptr<T>` | `<memory>` |
| `ref<T>` | `T&` | Safe |
| `raw<T>` | `T*` | — (`unsafe` only) |

### Utilities and compound types

| PenguScript | C++20 | Header | Notes |
|---|---|---|---|
| `T?` | `std::optional<T>` | `<optional>` | **azúcar**; `T?` ≡ `optional<T>` |
| `optional<T>` | `std::optional<T>` | `<optional>` | forma larga |
| `variant<...>` | `std::variant<...>` | `<variant>` | |
| `any` | `std::any` | `<any>` | |
| `function<Sig>` | `std::function<Sig>` | `<functional>` | first-class function value; closures capture by copy |
| `init_list<T>` | `std::initializer_list<T>` | `<initializer_list>` | |
| `complex<T>` | `std::complex<T>` | `<complex>` | |
| `atomic<T>` | `std::atomic<T>` | `<atomic>` | thread-safe atomic value |
| `mutex` | `std::mutex` | `<mutex>` | mutual exclusion lock |
| `shared_mutex` | `std::shared_mutex` | `<shared_mutex>` | reader-writer lock |
| `condition_variable` | `std::condition_variable` | `<condition_variable>` | |
| `thread` | `std::thread` | `<thread>` | capturas verificadas con `Send`/`Sync` (`E0609`); solo C++ |

State in 0.1.0: `any` is implemented as `::pengu::Value`, a heterogeneous
`Display` box (it can be printed and passed to variadics, but not extracted
with `as`; that is E0514). `init_list<T>` is accepted only as a parameter
type — there is no syntax to build one. `atomic<T>`, `mutex`,
`shared_mutex`, `condition_variable` and `thread` are mapped to their C++
counterparts; their full API is not wrapped yet, so use `enchanting` or
`unsafe` for the missing operations.

### Construir contenedores y tipos compuestos

Los contenedores se construyen vacíos con su tipo entre `<>` y, si hace
falta, argumentos de constructor entre `()`:

```pengu
mut pila = stack<int>()          -- vacía
mut bits = bitset<8>(0)          -- tamaño en bits + valor inicial
cuenta: atomic<int> = atomic<int>(0)
c = complex<double>(1.0, 2.0)
mut m = mutex()
mut hilo = thread(() -> void
  io::println("hola"))
```

Los literales pueden llevar el tipo delante, que es obligatorio cuando
no se puede inferir del contenido (por ejemplo un `set` que empieza
vacío o un `map` con claves de omen):

```pengu
xs = vector<int>[1, 2, 3]
ds = deque<int>[7, 8]
ss = set<string>{"a", "b"}
ms = map<string, int>{"uno": 1}
arr = array<int, 4>[1, 2, 3, 4]
```

`array<T, N>` comprueba en compilación que el literal tenga exactamente
`N` elementos. `pair<A, B>` y `tuple<...>` se leen con `.first`/`.second`
y `.0`/`.1`/…, y se pueden desempaquetar con `mut a, b = par`.

Una `variant<A, B>` guarda una de sus alternativas; se construye con
`variant<A, B>(valor)` y se extrae con `as`, que comprueba en
compilación que la alternativa exista:

```pengu
v: variant<int, string> = variant<int, string>(42)
n = v as int
```

`string_view` acepta un `string` sin copiar; lo contrario no está
permitido. `any` es una caja heterogénea pensada para `Display` y las
variádicas: se puede imprimir, pero no extraer con `as` (es E0514).

### Optional values — `T?`

`T?` is sugar for `optional<T>`, and `optional<T>` is the long form. A value of type `T` is assignable to `T?`; `none` is the empty value (`nullopt` is accepted as an alternative spelling). There is no `some(...)` wrapper in the surface language — just use the value.

```coffee
maybe: int? = 42
empty: int? = none

if maybe.is_some()
  io::println("value:", maybe.value())

name = lookup("alice").value_or("anonymous")
```

| Member | Signature | Behavior |
|---|---|---|
| `.value()` | `() -> T` | Returns the value; **panics** if empty. |
| `.value_or(default)` | `(T) -> T` | Returns the value, or `default` if empty. |
| `.is_some()` | `() -> bool` | True when a value is present. |
| `.is_none()` | `() -> bool` | True when empty. |

Rules:

- `T?` never implicitly converts to `T`. Calling `.value()` is the explicit assertion that a value is present.
- `none` is assignable to any `T?`; `nullptr` is the empty raw pointer, not an optional.
- `T??` is not valid syntax; nested optionals collapse to one `T?` (and produce a warning).
- `void` has no optional form: `void?` is an error.
- `if`, `switch`, and `match` without `else` (when permitted) produce `T?` when their value-producing branches have type `T`; that is the usual way to build an optional.

## Imports
---

Every `.pengu` and `.d.pengu` file is a **module**. A module's declarations live in a **realm** — a named namespace, explained in the next section. To use another module, `invoke` it by path.

Imports are **top-level only**: they appear at the top of a file, before any declaration, and apply to the whole file. There is no `invoke` inside a function.

### Basic import

```coffee
invoke "math"

x = math::sqrt(2.0)
```

`invoke "math"` finds the module at `<project_root>/math` (resolved as `math.pengu` or `math/index.pengu`), reads its realm name, and binds that realm locally under its own name.

### Selective import

```coffee
invoke {sqrt, pow} from "math"

x = sqrt(2.0)
y = pow(2.0, 8)
```

Brings specific symbols directly into scope — no realm prefix. For when you use only a few names from a module and don't want the prefix noise.

### Aliases

Namespaces and individual symbols can both be renamed at import time:

```coffee
invoke "utils/strings" as str
s = str::upper("hello")

invoke {format as fmt_std} from "std/format"
invoke {format as fmt_json} from "json/fmt"
```

The alias is **local to the importing file**. Other files that import `"utils/strings"` still see it as `strings::` (its declared realm name).

### Path resolution

Import paths are **absolute from the project root** by default. The project root is the directory containing `pengu.toml`; the manifest is optional — a lone file runs without one, and then the root is the file's own directory.

For a path `"foo"`, the compiler tries, in order:

1. `foo.pengu` (a file)
2. `foo.d.pengu` (intrinsic declarations only)
3. `foo/index.pengu` (a directory's entry point)

If more than one exists, the first one wins.

Imports under `std/` are special: if the project has its own `std/` (for example, the PenguScript repository), that copy wins over the one bundled in the compiler. That is why a project with its own `std/` needs a `pengu.toml` at its root — without it the compiler cannot tell that `std/` belongs to the project.

`std/` is reserved for the standard library and workspace packages in
`packages/`. After the real stdlib, the compiler looks for a local package in
`packages/<name>/pengu.toml`. Packages are never moved into `std/` or embedded
in the compiler. External dependencies installed by `pengu add` are imported by
their dependency alias, without `std/`:

```coffee
invoke "std/bruma"       -- packages/bruma/src/bruma.pengu
invoke "std/tinta/cpp"   -- C++ layer of the hybrid package
invoke "raylib"          -- external dependency alias
```

The real standard library always wins a name collision inside `std/`. A local
package only participates when it has a valid `pengu.toml` with `type = "lib"`;
duplicate package names are an error (E0315/E0313), not an arbitrary choice.
`std/<alias>` does not resolve external dependencies; import them directly by
alias.

**Relative imports** are available for local siblings. They start with `./` or `../` and resolve from the current file's directory:

```coffee
invoke "./sibling"
invoke "../shared/utils"
```

`../` is allowed but **discouraged**. Long chains like `../../../shared/utils` are a maintenance hazard — if the file moves, every relative import breaks. Prefer absolute paths unless the import is genuinely local.

### Cycles

Import cycles (`A` imports `B`, `B` imports `A`) are **compile errors**. The dependency graph must be a DAG. This makes load order deterministic and lets the compiler emit includes in the right order.

Diamond imports are fine: if `A` imports `B` and `C`, and both import `D`, then `D` is compiled once.

### Evaluation order

Imports run in the order they appear, top to bottom. A module's top-level `const` declarations are evaluated when the module is first imported, before any of its functions run.

```coffee
invoke "config"                -- config::DEFAULTS is computed here
invoke "logger"                -- logger uses config::DEFAULTS
```

### What gets imported

Top-level declarations are public by default: functions, `const`s, `static mut`s, runes, omens, echoes, seals, and free operators. Prefix a declaration with `private` to hide it from other realms; the declaration remains visible to every file of its own realm, including reopened files. `invoke "math"` binds the realm name (`math::sqrt`); selective imports bind the names directly (`sqrt`); `as` renames either form locally. A realm's symbols are visible only in files that import it (or reopen it). Accessing a private symbol from another realm is `E0405`.

## Realms
---

A **realm** is PenguScript's namespace. It groups top-level declarations under a name, so two modules can each define `format` without colliding, and so related symbols share a single access prefix.

It plays the role of `namespace` in C++, `package` in Go and Java, and `mod` in Rust — but with a shorter, more evocative keyword. `realm` is five letters, English-friendly for non-native speakers, and carries a connotation of *owned territory* that maps well to how namespaces actually behave: they own their symbols, they're defended by visibility rules, and they can be claimed by any module that declares them.

### Declaration

A realm is declared at the top of a file, before imports and declarations:

```coffee
realm geometry

invoke "math"

area = (r: double) -> double
  math::pi * r * r

_helper = (r: double) -> double
  r * 2.0
```

The realm must be declared **before** any top-level statement. A file may declare **at most one** realm, and only one.

If a file declares no realm, its realm name defaults to the **file name** (without extension):

- `utils/strings.pengu` → implicit realm `strings`
- `utils/strings/index.pengu` → implicit realm `strings`

Every module has a realm — declared or not — and importers always bind that realm's name.

### Reopening

Multiple files may declare the same realm. Their symbols **merge** into a single namespace, like C++ `namespace` blocks or Go packages spread across files:

```coffee
-- geometry/circles.pengu
realm geometry
circle_area = (r: double) -> double
  pi * r * r

-- geometry/squares.pengu
realm geometry
square_area = (s: double) -> double
  s * s
```

Any file that imports either one sees `geometry::circle_area` (or `geometry::square_area`). To see both, import both files — the realm does not auto-import its siblings.

### Access — `::`

Symbols in a realm are accessed with `::`:

```coffee
invoke "geometry"

r = 2.0
a = geometry::circle_area(r)
```

The operator **`::`** is reserved for static, compile-time-resolved access — realms, modules, and their contents. The operator **`.`** is reserved for dynamic, runtime field access on values:

- `geometry::area` — the symbol `area` in realm `geometry` (resolved at compile time)
- `point.x` — the field `x` of the value `point` (resolved at runtime)

The two never mix. `geometry.x` is a type error (`geometry` is a realm, not a value); `point::x` is a type error (`point` is a value, not a realm). The distinction makes code readable at a glance: `::` always means "something named in a namespace", `.` always means "something stored in a value".

#### Estado en 0.1.0 (módulos, realms y constantes)

- **Nombre al importar**: sin `as`, el módulo se importa con el nombre de su **realm** (`invoke "./geo"` → `geo::suma`), no con el nombre del archivo.
- **Reapertura**: varios archivos pueden declarar el mismo realm; sus tipos, funciones y constantes se **fusionan**, así que un archivo ve lo que declara otro del mismo realm. Un tipo declarado dos veces en el mismo realm es `E0304`.
- **`const`**: se evalúa si puede hacerse en compilación y se emite como `constexpr` cuando es evaluable (literales, aritmética pura y `const` previas, en cualquier orden del archivo). Si envuelve `atomic`/`mutex`/`shared_mutex`, se emite como `inline` no constante para permitir la mutación interior. Los contenedores se construyen en ejecución (`const` normal).
- **`static mut`**: se emite como variable `static` de módulo. Su inicializador puede evaluarse en ejecución (mapas, vectores, llamadas), así que sirve para registros; `define` y `const` siguen exigiendo un valor const-evaluable. Leerla o escribirla exige `unsafe`.
- **`private`**: oculta la declaración a otros realms (`E0405`); dentro del mismo realm, incluso reabierto en varios archivos, sigue siendo accesible. Sin `private`, todo es público. El prefijo `_` sigue siendo solo una convención de estilo.

### Names on both sides

Declarations are public by default. Add `private` before a top-level declaration (function, `const`, `static mut`, rune, omen, echo or seal), field, constructor or `enchanting` method to restrict it to its realm: other realms get `E0405`, including through `alias::simbolo` and selective imports. The check is by realm, so all files of a reopened realm share their private symbols. The `_` prefix remains a style convention and does not change visibility.

```coffee
realm strings

private _helper = (s: ref<string>) -> string
  ...

upper = (s: ref<string>) -> string
  strings::_helper(s)                  -- OK: same realm
  ...
```

### Comparison

| Concept | C++ | Go | Rust | PenguScript |
|---------|-----|----|------|-------------|
| Declaration | `namespace` | `package` | `mod` | `realm` |
| Access operator | `::` | `.` | `::` | `::` |
| Reopening across files | yes | yes (per package) | yes (per module tree) | yes |
| Visibility modifier | `public`/`private` in class| capitalized-first-letter | `pub` | `private` opt-in, realm scope (default public) |
| Mutable realm member | yes | yes | yes | only explicit `static mut`; no implicit globals |

## Assignment
---

Variables must be declared and initialized.  This means that variables always have an initial value.

Variables infer the type from the value, but you can assign a specific type to them if needed.

Variables are local to functions and blocks. Module-level mutable state has two forms:

- **Safe synchronized state:** `const` wrapping an `atomic<T>`, `mutex`, or `shared_mutex` (see **Concurrency Safety**). The binding itself is immutable, while interior mutation is thread-safe.
- **Unsynchronized global state (`static mut`):** declared explicitly at top level, with an initializer evaluated at run time when needed (maps, vectors, function calls). Reading or writing a `static mut` in safe code is a **compile error**; any access must be inside an `unsafe` block or `unsafe` function (same model as Rust).

```coffee
const GLOBAL_CONSTANT = 100
const REQUEST_COUNT = atomic<int>(0)
static mut speed = 200

get_speed = -> int
  unsafe
    -- safe: single-threaded initialization phase
    speed
```

`static mut` is initialized when the module loads; the initializer may allocate (a `map`, a `vector`, a call) and is shared by the whole module. Initialization order across modules is not specified: register handlers before starting the window. Like any top-level symbol it is public: a module that imports it can access it through the realm, provided the access is wrapped in `unsafe`. For safe concurrent state, prefer `const` with `atomic<T>`, `mutex`, or `shared_mutex`. `const` is the preferred way to define module-level values. There are no implicit global variables.

For consistency across different code bases, all variable and function names must use the snake_case style, as opposed to type names, which must use PascalCase.

```coffee
hello = "world"
mut a, b, c = 1, 2, 3
my_double: double = 12.11231
```

```c++
#include <atomic>
#include <string>

const std::string hello = "world";
int a = 1, b = 2, c = 3;
double my_double = 12.11231;

// module scope
constexpr int GLOBAL_CONSTANT = 100;
inline std::atomic<int> REQUEST_COUNT{0}; // non-const in C++ for atomic ops; binding is immutable in PenguScript
static int speed = 200;

int get_speed() {
  return speed;
}
```

Bindings are immutable unless declared `mut`. Multiple targets are allowed: `a, b = 1, 2` assigns a tuple literal, and `a, b = f()` destructures a tuple returned by `f()`. The number of targets must match the tuple arity; `mut` applies to every target in the list.

## Constants
---

`const` declares an immutable, compile-time-evaluable value. It may appear at module level or inside a function:

```coffee
const MAX_USERS: int = 100
const DEFAULT_NAME = "anonymous"

f = -> int
  const OFFSET = 10
  OFFSET + 1
```

Rules:

- A `const` initializer must be const-evaluable: literals, other `const`s, and pure operations on them. It cannot read a `static mut`, call an arbitrary function, or allocate.
- `const` is immutable; there is no `mut const`. Assigning to a `const` (including `+=`) or passing it where the value would be moved is a compile error.
- A `const` may have an explicit type annotation; otherwise its type is inferred from the initializer.
- Module-level `const` values are inlined at use sites. They are not addressable objects and cannot be passed by `mut` reference.
- `const` is not a runtime global. The only mutable module-level state is `static mut` (see **Assignment**).

## Update Assignment

| Operator | Example | Same AS |
|---|---|---|
| = 	   | x = 5 	 | x = 5 	|
| += 	   | x += 3  | x = x + 3 |
| -= 	   | x -= 3  | x = x - 3 |
| *= 	   | x *= 3  | x = x * 3 |
| /= 	   | x /= 3  | x = x / 3 |
| %= 	   | x %= 3  | x = x % 3 |
| &= 	   | x &= 3  | x = x & 3 |
| \|= 	   | x \|= 3  | x = x \| 3 |
| ^= 	   | x ^= 3  | x = x ^ 3 |
| >>= 	   | x >>= 3 | x = x >> 3 |
| <<= 	   | x <<= 3 | x = x << 3 |

## Comments
---

Like Lua, comments start with -- and continue to the end of the line.

```lua
-- I am a comment.
```

## Literals & Operators
---

Unlike C++, Line breaks are allowed inside of single and double quote strings without an escape sequence:

```coffee
some_string = "Here is a string
  that has a line break in it."

age = 42
user = "Alex"
result = "Name: #{user}, Age: #{age}"
```

```c++
#include <string>
#include <format>

const std::string some_string = "Here is a string\n  that has a line break in it.";
const int age = 42;
const std::string user = "Alex";
const std::string result = std::format("Name: {}, Age: {}", user, age);
```

### Checked integer arithmetic

Integer arithmetic is checked at runtime for the built-in integer types:

- signed and unsigned `+`, `-`, `*` and unary `-` panic on overflow;
- explicit wrap is available as `T::wrapping_add`, `T::wrapping_sub`,
  `T::wrapping_mul`, `T::wrapping_neg`, `T::wrapping_shl` and
  `T::wrapping_shr` (for example `uint32_t::wrapping_add(a, b)`); shifts in
  the wrapping operations mask the count to the type width;
- `/` and `%` panic on a zero divisor; signed minimum `/ -1` and `% -1` panic;
- `<<` and `>>` panic if the shift count is greater than or equal to the bit
  width; a left shift that overflows panics for signed and unsigned types;
- signed right shift is arithmetic (rounds toward negative infinity);
- floating-point arithmetic, string concatenation and operators overloaded on
  user runes keep their C++ semantics and are not checked.

A panic is reported as `panic: ...`, flushes buffered standard output, and exits
with code 1.

### Chained comparisons

Ordering comparisons can be chained:

```coffee
en_rango = 0 <= i < #items
ordenado = a < b <= c
```

`a < b < c` means the same as `a < b and b < c`, except the middle operand is
evaluated once. Operands are evaluated left to right and the chain stops as
soon as a pair is false, so later operands are not evaluated. Only `<`, `<=`,
`>` and `>=` chain; `==`, `!=`, `in` and `<=>` do not (`a < b == true` is
`(a < b) == true`). Parentheses control grouping: `(a < b) < c` compares the
boolean result of `a < b` with `c`.

### Character literals

`char` has its own literal syntax, using single quotes and the usual C++ escapes:

```coffee
letter  = 'a'
newline = '\n'
tab     = '\t'
quote   = '\''
slash   = '\\'
```

`char` is a character type, not an integer: arithmetic and comparison with integers require an explicit conversion (see **Type Conversions**).

### String indexing

`string` and `string_view` are indexable and countable:

```coffee
s = "hello"
c = s[0]          -- char, checked
n = #s            -- size_t
for ch in s
  io::println(ch)
```

`s[i]` is bounds-checked and panics on an out-of-range index, like `vector<T>[i]`. `string_view` uses the same rules. The core language has no `s.get(i)`/`s.pop()`; importing `std/string` enchants `string` with `get(i) -> char?` and `mut pop() -> char?` (see Enchanting built-in types).

`sub in s` tests whether `s` contains the substring `sub`; both sides are `string` (or `string_view`). `s + t` concatenates strings and returns `string`; `s += t` appends.

### Display and interpolation

Interpolation uses `"#{expr}"` and requires the expression's type to implement `Display`:

```coffee
name = "Alex"
age = 42
io::println("Name: #{name}, Age: #{age}")
```

| Type | Display form |
|---|---|
| `bool`, integers, `char`, floats | the usual textual form |
| `string`, `string_view` | the text |
| omen | `Color::Red`; flags as `Read \| Write` |
| seal | the underlying value's form |
| `T?` | the value, or `none` |
| `vector<T>`, `array<T,N>`, `set<T>` | `[a, b, c]` if `T` is Display |
| `map<K,V>` | `{k: v}` if `K` and `V` are Display |
| `tuple`, `pair` | `(a, b)` if every component is Display |
| rune | only if it declares `to_string = -> string` |

A rune opts in with a const method:

```coffee
rune User
  name: string

enchanting User
  to_string = -> string
    @name
```

`to_string` must be a const method with no parameters and return `string`; any other signature is an error. A rune without `to_string` is not Display, and interpolating it is a compile error. `function`, `unique`, `shared`, `weak`, `raw`, `ref`, and `void` are never Display.

## Function Literals
---

All functions are created using a function expression. A simple function is denoted using the arrow: ->

```coffee
my_function = -> void -- Declared

empty_function = -> void
  pass
empty_function!
```

```c++
void my_function();

void empty_function() {}
empty_function();
```

The body of the function can either be one statement placed directly after the arrow (The return type will be inferred), or it can be a series of statements indented on the following lines:

```coffee
func_a = -> io::println("hello world")

func_b = -> void
  value = 100
  io::println("The value:", value)
```

```c++
void func_a(void) {
  io::println("hello world");
}

void func_b(void) {
  const int value = 100;
  io::println("The value:", value);
}
```

Functions will coerce the last statement in their body into a return statement, this is called implicit return:

```coffee
sum = (x: int, y: int) -> int
  x + y
```

```c++
int sum(int x, int y) {
  return x + y;
}
```

### Early return

The implicit return still applies when execution reaches the end of the body. `return` exits the function immediately, which is useful for guard clauses:

```coffee
absolute = (x: int) -> int
  if x < 0
    return -x
  x
```

```c++
int absolute(int x) {
  if (x < 0) return -x;
  return x;
}
```

Rules:

- `return expr` exits the enclosing function and must be assignable to its return type.
- `return` without a value is only valid in a `void` function (including constructors and destructors).
- If the function reaches its last expression, that expression is still the implicit return.
- A non-`void` function must return on every path: either an explicit `return` or a final expression.
- `return` inside a function literal returns from that literal, not from the outer function.
- `return` at top level is an error.

```coffee
safe_div = (a: int, b: int) -> int?
  if b == 0
    return none
  a / b
```

### Functions as values

A function literal is an ordinary value. Its type is written `function<(P1, P2) -> R>`:

```coffee
twice = (x: int) -> int
  x * 2

apply = (f: function<(int) -> int>, x: int) -> int
  f(x)

result = apply(twice, 21)      -- 42
```

Function values may be stored in locals, fields, and containers, passed as arguments, and returned:

```coffee
rune Handler
  callback: function<(int) -> void>
```

Rules:

- `function<Sig>` is a first-class type; there is no separate `fn` declaration syntax. A named function is just a local holding a function literal.
- **Captured by copy.** A closure captures the variables it reads from the enclosing scope by copying them when the closure is created. The closure owns that state, so returning it or storing it in a field does not by itself leave a dangling reference. A captured `raw<T>` remains unsafe to dereference. For `thread`, copied captures must be `Send`; a captured `shared<T>` is accepted only when `T` is a synchronization primitive. A directly captured `unique<T>` is moved into the lambda and must be `Send` (the original binding becomes moved); see **Concurrency, `Send` and `Sync`**.
- **Non-capturing literals emit `[]`.** A closure that captures nothing has no environment; C++ receives a stateless lambda.
- **No reference capture in 0.1.0.** Capturing a `ref<T>`, `@`, non-copyable values such as `unique<T>`, a rune with a custom destructor, or containers holding them is **E0607**. Copy the value first, pass it as a parameter, or use `shared<T>` for shared ownership. Capture by reference and move-only function values are future work.
- **Captured variables are read-only inside the closure.** Assigning to a captured variable, taking a reference to it, passing it as a `mut` argument, iterating it with `mut`, or mutating its copied value through a mutating method is **E0608**: the copy cannot mutate the original. Handles such as `shared<T>` and `raw<T>` can still update their target; `ref<T>` and `unique<T>` are already **E0607** when captured. Return a value, or share state explicitly with `shared<T>` and synchronization.
- **C callbacks still require no capture.** A closure with captured state cannot cross an ABI boundary; that is **E0519**.
- Function types may contain `ref<T>` and `function<...>` parameters. A `mut` parameter is a calling contract, not part of the type, so function values with `mut` parameters are not first-class in v0.4.0. `unsafe` functions are not first-class values either.

```coffee
-- `name` is copied into the closure, which can escape safely.
make_greeter = (name: string) -> function<() -> void>
  () -> void
    io::println("hello #{name}")

-- The closure keeps the value of `x` at creation time: prints `10 20`.
main = ->
  mut x = 10
  f = () -> int
    x
  x = 20
  io::println("#{f()} #{x}")

-- E0607: a reference cannot be captured by value.
bad_ref = -> function<() -> int>
  x = 42
  r = ref(x)
  () -> int
    r

-- E0608: mutating the captured copy would not touch the original.
bad_mut = ->
  mut total = 0
  f = () -> void
    total += 1
  f()
```

```c++
// The closure owns a copy of `name`.
std::function<void()> make_greeter(std::string name) {
  return [name]() -> void {
    io::println(std::format("hello {}", name));
  };
}

// A non-capturing closure has an empty capture list.
auto twice = [](int x) -> int {
  return x * 2;
};
```

The JavaScript backend creates the same snapshot with an immediately invoked
wrapper: `((x) => (() => { ... }))(x)`. For primitives the behavior matches
C++. JavaScript has no value objects, so a captured object keeps its identity;
that divergence is documented in `docs/javascript.md`.

## Argument Defaults
---

Arguments may declare a default value. The default is applied when the argument is **omitted at the call site** — not when it is `null`. This is Kotlin-style semantics, and it separates two concerns that the previous design conflated:

- **Optionality** (`T?`) — the value may genuinely be absent.
- **Defaults** (`= expr`) — the caller may skip the argument.

A defaulted parameter has type `T` (not `T?`) inside the function body. An explicitly annotated optional parameter can also have a default (`int? = none`); the default value is then the optional itself.

Once an argument declares a default, every following fixed argument must also declare one. The final variadic parameter is exempt: it cannot have a default, but it may follow defaulted fixed parameters. `mut` and `ref<T>` parameters cannot have defaults, and `extern "C"` declarations and C callbacks reject them.

When a parameter with a default has no type annotation, the compiler infers its type from the default expression, using the types of earlier parameters. Explicit annotations win (for example, to distinguish `float` from `double`). An ambiguous default such as `[]`, `{}`, `set{}` or `none` requires an annotation and reports `E0508`. A parameter without a default and without a type remains `any`.

Defaults are evaluated **inside the function body**, in declaration order, so a default may reference earlier arguments.

```coffee
sum = (x: int = 100, y = x + 1000) -> int
  x + y

sum()          -- 100 + 1100
sum(50)        -- 50 + 1050
sum(50, 60)    -- 50 + 60
```

```c++
int sum(std::optional<int> x_opt, std::optional<int> y_opt) {
  int x = x_opt ? *x_opt : 100;
  int y = y_opt ? *y_opt : (x + 1000);
  return x + y;
}
// `sum()` en PenguScript se baja a `sum(std::nullopt, std::nullopt)`.
```

Codegen rules:

- Every defaulted parameter is emitted as `std::optional<T> name_opt` (constructors may declare `= std::nullopt`; free functions and methods receive the slot explicitly). A PenguScript call that omits trailing defaults is lowered to `std::nullopt` for the missing slots.
- At the top of the function body, in declaration order, the compiler emits `T name = name_opt ? *name_opt : default_expr;`. The ternary is **lazy** — the default expression is not evaluated when the argument is provided.
- The rest of the body sees `name` as type `T`. The `_opt` names are not visible to the programmer.
- Calls in PenguScript never pass `nullopt` explicitly. Omission is the only way to use a default. Passing a `T?` value to a `T` parameter is a type error.
- Move-only types (e.g. `unique<T>`) are handled by moving out of `name_opt`: `T name = name_opt ? std::move(*name_opt) : default_expr;`.
- Defaults apply to functions, lambdas, `enchanting` methods and rune constructors. When a function with defaults is used as a value with a `function<...>` type, the value has the full fixed arity; only a direct call may omit trailing defaults.

## Variadic Functions
---

A function may accept a variable number of arguments. The variadic parameter is written with `...` before the name, must be the **last** parameter, and must declare a type:

```coffee
sumar = (...numeros: int) -> int
  mut total = 0
  for n in numeros
    total += n
  total

sumar(1, 2, 3)   -- 6
sumar()          -- 0
sumar(4, 5)      -- 9
```

Rules:

- Inside the body the parameter is a `vector<T>`. `#xs`, `xs[i]` and `for x in xs` work as on any vector.
- A variadic parameter cannot have a default value, cannot be `mut`, and cannot appear before a fixed parameter.
- The type is required: there is no untyped variadic.
- `...` is also the spread operator at the call site. It expands a vector into the variadic arguments:

```coffee
numeros = [1, 2, 3]
sumar(...numeros)     -- 6
sumar(0, ...numeros)  -- 6
```

Spread only works on `vector<T>` and only for variadic calls; expanding anything else is a compile error.

### `any` — heterogeneous variadics

The special type `any` accepts a value of any type that implements `Display`. It is the type used by `io::println` and friends:

```coffee
invoke "std/io"

main = ->
  io::println("vidas:", 3, "activo:", true)   -- vidas:3activo:true
```

Interpolation and variadics print values **back to back**; there is no implicit separator. `println` adds the trailing newline, `print` does not.

Each `any` argument is boxed at runtime (`pengu::Value`), which keeps a renderer for it. A rune participates by declaring a `to_string` method:

```coffee
rune Punto
  x: int
  y: int

enchanting Punto
  to_string = -> string
    "(#{@x}, #{@y})"

main = ->
  io::println(Punto(3, 4))   -- (3, 4)
```

A rune without `to_string` cannot be passed to an `any` parameter (compile error E0512).

### Function types

A variadic function type carries the `...` on its last parameter:

```coffee
fn: function<(...int) -> int> = sumar
```

### Intrinsics and FFI

`declare` and `extern` blocks accept variadic signatures. For `declare`, the C++ runtime receives a `std::vector<T>` (or `std::vector<::pengu::Value>` for `any`). For `extern "C"`, the generated prototype ends in `...` and the call is emitted as a plain C varargs call, so only primitive types and `string` may be used:

```coffee
extern "C"
  printf = (formato: string, ...extras: any) -> int

main = ->
  printf("hola %d\n", 7)
```

Generated C++:

```c++
extern "C" int printf(const char* formato, ...);

template <class T>
int sumar(const std::vector<T>& numeros) { ... }

int suma_heterogenea(const std::vector<::pengu::Value>& partes) { ... }
```

### Interoperabilidad con C

A declaration module (`.d.pengu`) mirrors a C header with six constructs. Each one exists because a C declaration cannot be written with `rune`/`extern` alone:

| Keyword | Usage | Generated C++ |
|---------|-------|---------------|
| `link` | `link "m"` | adds `-lm` when the module is linked (bare names get `-l`) |
| `define` | `define MAX_JUGADORES = 8` | `inline constexpr auto MAX_JUGADORES = 8;` |
| `opaque` | `opaque Textura` | `struct Textura;` (only usable behind `raw<T>`) |
| `callback` | `callback Doble = (x: int) -> int` | `using Doble = int (*)(int);` |
| `meld` | `meld Valor` + fields | `union Valor { ... };` |
| `bits` | `bits 3 modo: uint32_t` inside a `rune` | `std::uint32_t modo : 3;` |

```coffee
link "m"
define PI_APROX = 3.14159
opaque Textura
callback Filtro = (valor: int) -> int

meld Valor
  entero: int
  real: double

rune Opciones
  bits 2 calidad: uint32_t
  bits 1 sombras: uint32_t
```

```c++
struct Textura;
using Filtro = int (*)(int);
union Valor { int entero; double real; };
struct Opciones { std::uint32_t calidad : 2; std::uint32_t sombras : 1; };
inline constexpr auto PI_APROX = 3.14159;
```

Rules:

- An `opaque` name has no size: use it only inside `raw<T>` (or `ref<T>`); by value it is `E0715`.
- A `meld` is created empty (`Valor()`) and then you assign the active field. **Reading** a `meld` field requires `unsafe`, because the value depends on the last write (`E0714`). Only trivial types fit in a `union` (`E0713`), and a `meld` field cannot have a default value or `bits`.
- `bits N campo: T` needs an integer type and `1 <= N <= width of T` (`E0712`). In C++ it is a bitfield, so `pengu size --fields` reports `bits N` instead of an offset.
- `callback` types cross the ABI as C function pointers; `string` parameters are `const char*`. A top-level function (or a captureless literal) is assignable to a matching callback; `nullptr` is valid and a literal that captures surrounding state is `E0519`.
- `link` is transitive: any module in the project may declare the libraries it needs.
- `pengu bindgen` translates the header's object-like macros too: an integer or decimal constant becomes `define`, a compound literal such as `CLITERAL(Color){255, 0, 0, 255}` becomes a `const Color`, and a macro that aliases an enum variant becomes a `define` with the variant's value. Function-like macros, platform macros and non-constant expressions are reported as omitted.
- `pengu bindgen --check` regenerates in memory and fails when the committed file is stale; `--base header.h --base-realm raylib` reuses another binding, qualifying its types (`raylib::Rectangle`) instead of duplicating them. `--include header.h` pre-includes a header with clang for files such as `rcamera.h` or `raygui.h` that assume `raylib.h`; a base alias (`Camera` → `Camera3D`) is emitted as its target (`raylib::Camera3D`).
- A writable `char*` parameter of an extern function becomes `mut buffer: ref<ffi::CString>`; the generated file imports `std/ffi` and the call site passes `mut ref(buffer)` without `unsafe`. Build it with `ffi::cstring(texto, capacidad)`, read it with `buffer.text()`. Inside callbacks and record fields `char*` stays `raw<char>`, and a returned `char*` stays `raw<char>` (the library owns it). `ffi::read`/`ffi::write` work on loose pointers.

Flujo con `pengu bindgen`:

```bash
# 1. Genera el módulo de declaraciones desde la cabecera.
pengu bindgen /usr/include/raylib.h --realm raylib --link raylib \
  --out raylib.d.pengu

# 2. Importa el módulo y usa la API con nombres de C.
#    invoke "raylib.d"
#    raylib::InitWindow(800, 450, "hola")

# 3. Comprueba que el archivo generado sigue al día.
pengu bindgen /usr/include/raylib.h --realm raylib --link raylib \
  --out raylib.d.pengu --check
```

`bindgen` traduce funciones, records, enums, alias, callbacks y macros
constantes; el informe lista lo que omite y por qué. Con `--base cabecera.h
--base-realm raylib` reutiliza otro módulo sin duplicar tipos (raygui sobre
raylib). La referencia completa —ABI de uniones y bitfields, buffers, límites
y ejemplos— está en [docs/ffi.md](ffi.md).

## Memory

PenguScript has no garbage collector. Every allocation is freed at a well-defined point: by scope (values), by ownership (smart pointers), or explicitly through unsafe code. That determinism is the point — but it means the programmer has to decide *how* each piece of data is owned and accessed.

To keep that decision tractable, PenguScript follows one rule, borrowed from safe C++ practice:

> **References → Smart pointers → Pointers.**
> Only step up a level when it is absolutely necessary, and verify that it is truly safe to do so.

Each level adds power and removes safety. Most code lives at level 0 or 1. Level 2 is for dynamic lifetimes. Level 3 is a controlled escape hatch.

### The ladder

| Level | Type | Ownership | Nullable | Heap | Checked | C++20 |
|-------|------|-----------|----------|------|---------|-------|
| 0 | `T` | value (stack or in-place) | no | no | **yes** | `T` |
| 1 | `ref<T>` | borrowed, non-owning | no | no | **yes** | `const T&` |
| 2 | `unique<T>` | sole owner | no | yes | **yes** | `std::unique_ptr<T>` |
| 2 | `shared<T>` | shared owner | no | yes | **yes** | `std::shared_ptr<T>` |
| 2 | `weak<T>` | observer of `shared` | yes | no | **yes** | `std::weak_ptr<T>` |
| 3 | `raw<T>` | non-owning pointer | yes | no | **no** | `T*` |

Absence is orthogonal to ownership: use `T?` (≡ `optional<T>` ≡ `std::optional<T>`) to express "may not exist". `unique<T>?` is a nullable unique pointer; `int?` is a nullable int.

### Level 0 — Values (`T`)

The default. Stored on the stack (locals) or inline (fields), copied on assignment, moved when possible.

```coffee
greeting = "hello"
numbers = vector<int>[1, 2, 3]
origin = Point(0, 0)
```

```c++
const std::string greeting = "hello";
const std::vector<int> numbers = {1, 2, 3};
const Point origin = Point(0, 0);
```

Use values whenever the data does not need to outlive its scope. Passing a value copies it; use `ref<T>` to avoid the copy.

### Level 1 — References (`ref<T>`)

A reference is a **non-owning, non-nullable view** of an existing value. Zero overhead: it compiles to a C++ reference.

```coffee
print_name = (name: ref<string>) -> void
  io::println(name)

increment = (mut count: int) -> void
  count += 1

count = 0
increment(mut count)
print_name(greeting)
```

```c++
void print_name(const std::string& name) {
  io::println(name);
}

void increment(int& count) {
  count += 1;
}

int count = 0;
increment(count);
print_name(greeting);
```

`mut` on a parameter is a **calling contract**, not a type: the parameter is declared `mut count: int` (type `int`, mutated through a hidden `int&`), and every call site must mark the argument: `increment(mut count)`. The caller's `mut` is required — a mutable parameter cannot silently mutate the caller's variable. Marking an argument `mut` when the parameter is not mutable is also an error.

Rules:

- `ref<T>` is always initialized — as a parameter, or with `ref(x)` for a local alias.
- A `ref<T>` auto-dereferences for `.` member access, `[]`, `#`, iteration, and method calls. Reading it where a value is expected copies the referent when `T` is copyable. It does **not** auto-dereference for assignment to the binding, moving, or `raw<T>` operations.
- `ref<T>` cannot be null. If absence is meaningful, use `T?`.
- `mut x: T` already compiles to `T&`. Do not write `mut ref<T>` for a parameter or local binding — it is redundant.
- Assignment through a `mut` binding writes to the **referent**. Rebinding is not possible; use `raw<T>` under `unsafe` if you need that.
- As a **return type**, `ref<T>` means `const T&` and `mut ref<T>` means `T&`. This is the only place where `mut ref<T>` is meaningful; it is how a const/mut `operator []` returns a writable element.
- `ref<T>` can be stored in rune fields, omen payloads and containers (`vector<ref<T>>`, `optional<ref<T>>`) under the inferred lexical region rules: a reference cannot point to a variable of a more inner scope (`E0605`) and keeps its borrow alive while stored (`E0602`). C++ uses a copyable/reassignable `::pengu::Ref<T>` wrapper. Use `raw<T>` under `unsafe` if a borrow must outlive its region.
- `ref<shared<T>>` is redundant: declare `mut x: shared<T>` instead.
- `ref<unique<T>>` is redundant: use `mut box: unique<T>` to mutate the pointer in place, or `raw<T>` under `unsafe` to observe it without owning.
- Passing a temporary to `ref<T>` extends its lifetime for the call (same as C++).
- **Law of Exclusivity (compile-time borrow safety):** While an active `ref(x)` alias (or a reference returned by indexing or a `ref<T>` / `mut ref<T>` method) to a variable `x` exists in the same lexical scope, it is a **compile error** to mutate `x` (e.g., `x = ...`, `x.push(...)`, or calling any `mut` method on `x`) or to pass `mut x` to any function or method. Multiple concurrent immutable `ref(x)` aliases are allowed, but any mutation of `x` requires all active aliases to go out of scope first (use a `do` block to end a borrow early). This is a purely static AST/lexical-scope check with **zero runtime overhead**, emitting standard `const T&` / `T&` in C++20.

```coffee
mut vec = [1, 2, 3]
first = ref(vec[0])          -- active borrow of `vec` in this scope
-- vec.push(4)               -- ✗ compile error: `vec` is borrowed by `first`
io::println(first)

do
  scoped = ref(vec[0])
  io::println(scoped)        -- `scoped` ends at the end of `do`
vec.push(4)                  -- ✓ safe: no active alias to `vec`
```

```c++
std::vector<int> vec = {1, 2, 3};
const int& first = vec.at(0);
io::println(first);

{
  const int& scoped = vec.at(0);
  io::println(scoped);
}
vec.push_back(4);
```

### Level 2 — Smart pointers (`unique<T>`, `shared<T>`, `weak<T>`)

When data must outlive the current scope, it lives on the heap. The pointer carries ownership, so it is freed automatically — manual lifetime control **without** manual `delete`.

- **`unique<T>`** — single owner, move-only. No runtime overhead. **Default for heap allocation.**
- **`shared<T>`** — multiple owners, reference-counted. Use only when ownership is genuinely shared.
- **`weak<T>`** — an observer of a `shared<T>`. Does not keep the value alive. Use it to break reference cycles.

```coffee
box = unique<Node>(42)
process(box)                  -- moves box; box is invalid afterwards

config = shared<Config>(Config())
worker = (c: shared<Config>) -> void
  io::println(c.get().name)

-- shared es inmutable: para mutar, usa Mutex/RwLock dentro del shared
estado = shared<Mutex<int>>(Mutex<int>(0))
observador = weak(config)      -- shared → weak (rompe ciclos)
vivo = observador.lock()
if vivo.is_some()
  io::println(vivo.value().get().name)
```

```c++
auto box = std::make_unique<Node>(42);
process(std::move(box));

auto config = std::make_shared<Config>(Config{});
void worker(std::shared_ptr<Config> c) {
  io::println(c->name);
}

auto estado = std::make_shared<::pengu::Mutex<int>>(0);
std::weak_ptr<Config> observador = config;
if (auto vivo = observador.lock()) {
  io::println(vivo->name);
}
```

> **Estado en 0.1.0.** `shared<T>` expone sus campos solo con `.get()` y es
> inmutable: no tiene `.set(...)` ni `.get_mut()`. Para mutabilidad compartida
> usa `shared<Mutex<T>>` o `shared<RwLock<T>>` con sus guardas; `root.child = child`
> no compila (E0506). Los ciclos se rompen guardando un `weak<T>`, como en el
> ejemplo anterior.

Style rules:

- **Prefer `unique<T>` over `shared<T>`.** Reach for `shared<T>` only when you can point at the exact places that need to co-own the value.
- **`shared<T>` must not form cycles** without a matching `weak<T>`. The language does not detect this — it is a documented contract, the same as in C++ and Rust.
- Construction goes through `unique<T>(args...)` / `shared<T>(args...)`; the compiler emits `std::make_unique` / `std::make_shared`, so allocation and construction stay fused.
- Passing a `unique<T>` **by value moves it.** To keep ownership, pass `mut box: unique<T>` to mutate in place, or `raw<T>` under `unsafe` to observe without owning.
- After a move, the source is **invalid**: reading it, passing it again, or using it as a receiver is a compile error (`use after move`). Assigning a fresh `unique<T>` reinitializes it.
- `weak<T>` may be null and does **not** keep its referent alive. There is no automatic promotion: call `.lock()` explicitly to get a `shared<T>?`, then check it with `.is_some()` / `.value()`.

```coffee
parent = child.parent.lock()     -- shared<Node>?
if parent.is_some()
  io::println(parent.value().name)
```

### Level 3 — Raw pointers (`raw<T>`)

A raw pointer is an address. It owns nothing, it may be null, and nothing guarantees it points to live memory. It exists for three reasons:

1. Interop with C APIs (`fopen`, `read`, `mmap`, …).
2. Systems-level layouts (device registers, packed structs, custom allocators).
3. Pointer arithmetic and reinterpretation.

`raw<T>` may appear in a signature (a safe function can receive one from C), but **constructing, dereferencing, or doing arithmetic on it requires `unsafe`**.

### `unsafe` — the escape hatch

`unsafe` marks code the compiler cannot verify. It does not change the generated code; it only opens the door to operations that are otherwise rejected. There are two forms.

**Unsafe function** — the body runs in an unsafe context, and **the caller must also be in an unsafe context**:

```coffee
unsafe write_u8 = (p: raw<uint8_t>, v: uint8_t) -> void
  *p = v

set_flag = (p: raw<uint8_t>) -> void
  unsafe
    write_u8(p, 1)
```

```c++
void write_u8(std::uint8_t* p, std::uint8_t v) {
  *p = v;
}

void set_flag(std::uint8_t* p) {
  write_u8(p, 1);
}
```

**Unsafe block** — a scoped region inside otherwise safe code:

```coffee
read_bytes = (buf: raw<uint8_t>, n: size_t) -> uint8_t
  total: uint8_t = 0
  unsafe
    for i in 0..<n
      total += buf[i]
  total
```

```c++
std::uint8_t read_bytes(std::uint8_t* buf, std::size_t n) {
  std::uint8_t total = 0;
  for (std::size_t i = 0; i < n; ++i) {
    total += buf[i];
  }
  return total;
}
```

Rules:

- **`raw<T>` operations require `unsafe`.** The type may appear in a signature, but creating, reading, writing, or doing arithmetic on a raw pointer outside `unsafe` is a compile error.
- **`static mut` access requires `unsafe`.** Reading or writing a `static mut` variable in safe code is a compile error.
- **A `Send` transfer is required for `thread` captures.** A direct lambda or top-level function may be passed to `thread`; every copied capture must be copiable and `Send`. Unsafe captures such as `raw<T>`, `function<...>`, `any`, string views or `shared<vector<T>>` produce `E0609`, even inside `unsafe`. `ref<T>` and `@` remain `E0607`. A directly captured `unique<T>` is moved into the lambda (it must be `Send`, and reusing the original binding is `E0601`). See **Concurrency, `Send` and `Sync`**.
- **An unsafe function and any `extern "C"` function are unsafe to call.** Calling either from safe code requires wrapping the call in `unsafe` (or being inside another unsafe function). This includes calls to bindings imported from another module.
- **Keep `unsafe` blocks as small as possible.** The larger the block, the more code loses compiler guarantees.
- **Justify every `unsafe` with a comment.** Inside an unsafe block, the compiler trusts the programmer — say why that trust is warranted.
- **A safe function may return `ref<T>` only if the referent comes from its receiver or from a `ref<T>` or `mut` parameter.** In 0.1.0 the checker follows the origin: a local variable, a value parameter, or a local container gives `E0605`. The receiver counts for a `rune`, `unique<T>` and `shared<T>`; a value receiver such as `int` is a copy and does not count. This is a local origin check, not a lifetime proof: `unsafe` functions and `extern` declarations remain explicit escape hatches. If a borrow must outlive the arguments, return `raw<T>` under `unsafe` or return a value.

#### Estado en 0.1.0 (memoria, `mut` y `unsafe`)

- **Ley de Exclusividad**: `r = ref(x)` registra un préstamo de `x` en el ámbito actual; mutar `x` (`x = …`, `x += …`, `x.campo = …`, un método `mut` o `f(mut x)`) mientras el préstamo viva da `E0602`. El préstamo termina al cerrar el ámbito: un bloque `do` lo libera (`do { r = ref(n) }; n = 2` compila).
- **Origen de referencias**: un `ref<T>` devuelto solo puede venir de un parámetro `ref`/`mut` o del receptor de una `rune`, `unique<T>` o `shared<T>`. Un origen local o un parámetro por valor da `E0605`. Las refs almacenadas en campos, contenedores y omens se permiten si su región no escapa a un ámbito más interno; es un análisis conservador de regiones, no lifetimes completos.
- **Recorrer y mutar**: `for x in xs` bloquea la mutación estructural de `xs` durante el bucle (`E0604`).
- **Contrato `mut`**: si la función declara `mut n`, la llamada debe escribir `incrementar(mut n)`; pasa una variable `mut`, no una expresión. Escribir `mut` sobre un parámetro que no lo declara también es error (`E0406`).
- **Campos y métodos**: `p.x = …` y `p.metodo_mut()` exigen que `p` se declare `mut` (o que sea `ref`/`shared`/`unique`/`raw`). Se exime a `atomic`, `mutex`, `shared_mutex` y `condition_variable`, que tienen mutabilidad interior.
- **Movimiento**: pasar un `unique<T>` a un parámetro por valor lo mueve, también a través de `campo` e `índice`; usar la raíz después da `E0601`.
- **`unsafe`**: obligatorio para `*p` sobre `raw<T>`, para crear `raw<T>(ref(x))`, para leer o escribir `static mut`, para `get_unchecked`, para llamar a una función `unsafe` y para llamar a cualquier función `extern "C"` (incluidas las importadas de bindings). Las conversiones estrechas dentro de `unsafe` siguen el mismo camino que `as`.
- **Auditoría `unsafe`**: `pengu audit --unsafe` enumera cada uso de `unsafe`, `extern`, `raw<T>` y `get_unchecked` con archivo y línea; `--json` emite el inventario estructurado. Un paquete `kind = "pengu"` no puede contener ninguno en sus fuentes; los bindings/híbridos pueden usar `unsafe` interno para sus shims sin exponerlo como API pública.

### Concurrency, `Send` and `Sync`

`thread` maps to `std::thread` in C++ and is not available in the JS backend.
The checker has two built-in auto traits, usable in `needs` as well as in
`thread` capture checking:

- **`Send`**: ownership of the value can be moved to another thread.
- **`Sync`**: the value can be shared by reference between threads.

They are structural and conservative; they do not prove anything about
native library internals or module globals.

**What is verified in 0.1.0:**

- `thread` takes exactly one zero-parameter function: a direct lambda or a
  top-level function. A local variable of function type is rejected because its
  captures cannot be inspected.
- Lambda captures are by copy and must be `Send`. Non-copiable captures such as
  `ref<T>` or `@` are `E0607`; copied captures that are not `Send` are `E0609`.
- A `unique<T>` captured directly by the thread lambda is **moved** into the
  lambda. `T` must be `Send`; afterwards the original binding is moved
  (`E0601` if used again). The lambda owns the moved value and may mutate it.
  Nested lambdas still capture by copy and cannot capture `unique<T>`.
- `Send` and `Sync` by value: primitives except `*_view` views, owned strings,
  `optional<T>`, arrays, tuples, ranges, and pure containers of `Send` values
  (`vector`, `map`, `set`, `unordered_map`, `unordered_set`, `deque`, `list`,
  `pair`, `bitset`). A rune is derived from its own and inherited fields
  (rejecting `meld` and custom destructors); omens and seals follow their
  payload/target. `File` and `MappedFile` are neither `Send` nor `Sync`.
- `unique<T>` is `Send` when `T` is `Send`, and never `Sync`.
- `atomic<T>` is `Send`/`Sync` when `T` is `Send`; `mutex`, `shared_mutex`
  and `condition_variable` handles are `Send`/`Sync`.
- `shared<T>` and `weak<T>` are `Send`/`Sync` only when `T` is one of those
  synchronization primitives or `Mutex<T>`/`RwLock<T>` with a `Send` value.
  `shared<vector<int>>` and `shared<rune>` are `E0609`.
- `shared<T>` is immutable: it exposes `get()`, not `set()` or `get_mut()`.
  Wrap mutable state in `shared<Mutex<T>>` or `shared<RwLock<T>>` and hold a
  guard while mutating: `mut g = estado.get().lock(); g.set(...)`.
  Single-value atomics remain interior-mutable: `contador.get().fetch_add(1)`.
- Rejected with `E0609`: `raw<T>`, `function<...>`, `any`, string views,
  unknown/opaque named types, and unsynchronized `shared<T>`/`weak<T>`.
  `ref<T>`, `@` and other non-copiable values are `E0607`.
- Generic captures are allowed only when the active `needs` include `Send`
  (directly or through a glyph). `needs Sync` is checked on concrete
  instantiation.
- `join()` and `detach()` mutate the `std::thread`, so the binding must be
  `mut`: `mut t = thread(...); t.join()`.

<!-- compile -->
```pengu
invoke "std/io"
invoke "std/memory"

rune Tarea
  id: int
  constructor(id: int)
    @id = id

enchanting Tarea
  to_string = -> string
    "tarea #{@id}"

main = -> void
  const contador = shared<atomic<int>>(atomic<int>(0))
  mut hilo = thread(() -> int
    contador.get().fetch_add(1)
  )
  hilo.join()
  io::println("contador: #{contador.get().load()}")

  const tarea = unique<Tarea>(7)
  mut hilo_tarea = thread(() -> void
    io::println("en hilo: #{tarea.get()}")
  )
  hilo_tarea.join()
```

```c++
#include <atomic>
#include <iostream>
#include <memory>
#include <thread>

struct Tarea {
  int id;
  explicit Tarea(int id_) : id(id_) {}
  std::string to_string() const { return "tarea " + std::to_string(id); }
};

int main() {
  auto contador = std::make_shared<std::atomic<int>>(0);
  std::thread hilo([contador]() -> int {
    return contador->fetch_add(1);
  });
  hilo.join();
  std::cout << "contador: " << contador->load() << '\n';

  auto tarea = std::make_unique<Tarea>(7);
  std::thread hilo_tarea([tarea = std::move(tarea)]() mutable -> void {
    std::cout << "en hilo: " << tarea->to_string() << '\n';
  });
  hilo_tarea.join();
}
```

A complete runnable example lives in `examples/189_threads`.

**Implementado desde 0.4.0 (Fase D):** `Channel<T>`, `ThreadPool(n)`,
`condition_variable.wait(MutexGuard)`, `unsafe inscribe Send/Sync` auditado y
`async`/`await` en C++ con `Task<T>`. La ejecución `async` en C++ es eager
(la tarea se completa al crearse y `await` extrae el resultado), a diferencia
de las promesas de JavaScript. Sigue sin implementarse: captura por
referencia en closures, `inscribe Send/Sync` sin `unsafe` y análisis de globals o
callbacks nativos.

### Choosing a type — quick reference

| Situation | Use |
|-----------|-----|
| Local data, not shared | `T` |
| Argument, avoid copy | `ref<T>` |
| Argument, mutate caller's value | `mut x: T` |
| Heap allocation, single owner | `unique<T>` |
| Heap allocation, shared owner | `shared<T>` |
| Back-reference inside a `shared` graph | `weak<T>` |
| Value may be absent | `T?` |
| C interop, pointer arithmetic | `raw<T>` + `unsafe` |

## Arrays
---

PenguScript has two ordered sequence types. They share **literal syntax, indexing, length, and iteration** — only the type annotation decides which one you get:

- `vector<T>` — dynamic, heap-allocated, growable. **Default for `[...]` literals.**
- `array<T, N>` — fixed size, stack-allocated. `N` is part of the type and must be an integer literal.

Both map to `<vector>` / `<array>` respectively. `array<T, N>` has no `push`/`pop`; everything else is identical.

### Literals

An array literal is written with `[...]`, comma-separated. Types are inferred from the first element, or forced with a type prefix. All elements must have the same type.

```coffee
empty: vector<int> = []       -- empty needs a type annotation
primes = [2, 3, 5, 7, 11]     -- vector<int>
matrix = [[1, 2], [3, 4]]     -- vector<vector<int>>
fixed: array<int, 4> = [1, 2, 3, 4]

explicit = vector<int>[1, 2, 3]   -- same as [1, 2, 3], but typed
```

```c++
const std::vector<int> primes = {2, 3, 5, 7, 11};
const std::vector<std::vector<int>> matrix = {{1, 2}, {3, 4}};
const std::array<int, 4> fixed = {1, 2, 3, 4};

const std::vector<int> explicit_ = std::vector<int>{1, 2, 3};
```

An empty literal `[]` without a type annotation is a compile error — the element type cannot be inferred.

`vector<T>(count)` creates `count` default values; `vector<T>(count, value)` fills with `value`. `array<T,N>` is normally initialized from a list literal; `array<T,N>()` zero-initializes it. Maps and sets are initialized from their literals, or with an empty literal plus an annotation.

### Access

Indexing is **0-based**. There are three accessors, depending on what should happen out of bounds.

```coffee
first = primes[0]           -- checked
last  = primes[#primes - 1] -- checked

maybe = primes.get(0)       -- T?, none if out of bounds

unsafe
  fast = primes.get_unchecked(0)   -- no bounds check
```

```c++
int first = primes.at(0);
int last  = primes.at(primes.size() - 1);

std::optional<int> maybe = get_at(primes, 0);

// inside unsafe
int fast = primes[0];
```

| Form | Bounds | Returns | Requires `unsafe` |
|------|--------|---------|-------------------|
| `arr[i]` | checked | `T` (throws on OOB) | no |
| `arr.get(i)` | checked | `T?` (`none` on OOB) | no |
| `arr.get_unchecked(i)` | **unchecked** | `T` (UB on OOB) | **yes** |

Use `arr[i]` when you have already proven `i` is valid. Use `arr.get(i)` when absence is a legitimate outcome. Use `arr.get_unchecked(i)` only in hot loops where the bound has been hoisted into an `unsafe` block with an explicit invariant comment.

`arr.get(i)` requires `T: copyable`. For move-only element types (e.g. `vector<unique<Node>>`), use `#arr > i` followed by `arr[i]` — `get` would otherwise have to move out of the container.

### Length

`#` returns the number of elements. It works on any sequence-like type (`vector<T>`, `array<T,N>`, `string`, `string_view`, `span<T>`).

```coffee
n = #primes
```

```c++
std::size_t n = primes.size();
```

### Editing

Writing through an index uses the same `[]` syntax and is bounds-checked:

```coffee
primes[0] = 1                 -- checked write

primes.push(13)               -- append
removed = primes.pop()        -- remove last, returns T (panics if empty)
maybe   = primes.pop_opt()    -- returns T?

primes.insert(2, 99)          -- insert at index 2, shifts right
gone    = primes.remove_at(2) -- remove by index, returns removed T
primes.clear()                -- empty

b = 7 in primes               -- membership
```

```c++
primes.at(0) = 1;

primes.push_back(13);
int removed = pop_back_checked(primes);          // helper, panics if empty
std::optional<int> maybe = pop_back_optional(primes);

primes.insert(primes.begin() + 2, 99);
int gone = erase_at(primes, 2);

primes.clear();

bool b = std::find(primes.begin(), primes.end(), 7) != primes.end();
```

`array<T, N>` does **not** have `push`, `pop`, `insert`, `remove_at`, or `clear` — its length is fixed at compile time. Calling any of them on a fixed-size array is a compile error.

### Iteration

`for ... in arr` iterates values. `for i, x in arr` iterates both index and value. Iteration binds **references by default** — no copies.

```coffee
for x in primes               -- const T& per element
  io::println(x)

for mut x in primes           -- T& per element; writes persist
  x *= 2

for i, x in primes            -- i: size_t, x: const T&
  io::println(i, x)

for i, mut x in primes        -- both index and mutable element
  x += i
```

```c++
for (const auto& x : primes) {
  io::println(x);
}

for (auto& x : primes) {
  x *= 2;
}

for (std::size_t i = 0; i < primes.size(); ++i) {
  const auto& x = primes.at(i);
  io::println(i, x);
}

for (std::size_t i = 0; i < primes.size(); ++i) {
  auto& x = primes.at(i);
  x += i;
}
```

Same `mut` rules as function parameters: without `mut`, iteration binds a `const T&` and you cannot reassign the loop variable. `mut` on `x` gives you `T&` and mutations persist in the container. `mut` on `i` is not allowed — the index is a fresh value each iteration.

**Iteration exclusivity (preventing iterator invalidation):** Inside `for x in arr` or `for mut x in arr` (including indexed forms `for i, x in arr`), **structural mutation of `arr` is a compile error**. Calling `.push()`, `.pop()`, `.pop_opt()`, `.insert()`, `.remove_at()`, `.clear()`, or reassigning `arr` inside the loop body is rejected statically with zero runtime overhead. Mutating an element *in place* through `for mut x in arr` is allowed because it does not reallocate or invalidate the iteration.

```coffee
for x in primes
  -- primes.push(17)          -- ✗ compile error: cannot structurally mutate `primes` during iteration
  io::println(x)
```

### Bounds and safety summary

The safe operations have **deterministic** out-of-bounds behavior:

- `arr[i]` — panics: el runtime informa del panic y termina; no se propaga como excepción de C++ al código de usuario.
- `arr.get(i)` — returns `none`.
- `arr.get_unchecked(i)` — undefined behavior, `unsafe` only.

If you want the panic to become a value, use `arr.get(i)`:

```coffee
maybe = primes.get(idx)
if maybe.is_some()
  io::println("found", maybe.value())
else
  io::println("no such index")
```

For `T?`, use `if`/`switch` plus the optional members (`.is_some()`, `.value()`, `.value_or()`), or an explicit `!= none` check when only presence matters; `match` is used for algebraic omens.

### Fixed-size vs dynamic

Choose `array<T, N>` when the size is known at compile time — it is stack-allocated, has no heap overhead, and its length is a type-level constant.

Choose `vector<T>` for everything else. It is the idiomatic default; the extra heap allocation is almost never the bottleneck.

```coffee
rgb: array<uint8_t, 3> = [255, 128, 0]    -- stack, no alloc
pixels: vector<uint8_t> = []              -- heap, growable
```

Both satisfy `#`, `[]`, `get`, iteration, and `in`.

## Maps
---

PenguScript has four mapping types. All share the same **literal syntax, accessors, iteration, and editing API**; only ordering and multiplicity differ.

| Type | Order | Values per key | Lookup | C++20 |
|------|-------|----------------|--------|-------|
| `map<K,V>` | sorted by `K` | exactly 1 | `O(log n)` | `std::map<K,V>` |
| `unordered_map<K,V>` | unspecified | exactly 1 | `O(1)` avg | `std::unordered_map<K,V>` |
| `multimap<K,V>` | sorted by `K` | 0 or more | `O(log n)` | `std::multimap<K,V>` |
| `unordered_multimap<K,V>` | unspecified | 0 or more | `O(1)` avg | `std::unordered_multimap<K,V>` |

`map<K,V>` is the default for `{...}` literals — deterministic iteration is worth `O(log n)` for the vast majority of code. Reach for `unordered_map` only when profiling says you need it; reach for `multimap` when a key can legitimately repeat.

Sets (`set<T>`, `unordered_set<T>`, etc.) are key-only maps and share the same literal syntax — see the end of this section.

### Literals

A map literal is written `{key: value, ...}`. Types are inferred from the entries, or forced with a type prefix.

```coffee
empty: map<string, int> = {}

ages = {"alice": 30, "bob": 25}              -- map<string, int>
scores: map<string, double> = {"alice": 9.5}  -- forced value type
```

**Bare identifiers as keys** are sugar for string literals:

```coffee
config = {host: "localhost"}   -- key is the string "host"
```

The same applies to keywords used as keys (`port`, `host`, …). **Shorthand** uses the variable name as both string key and value; it can be combined with explicit entries:

```coffee
nombre = "Ada"
usuario = {nombre, nivel: "alto"}   -- {"nombre": nombre, "nivel": "alto"}
```

If the same key appears more than once, the **last value wins** (the same rule as map comprehensions). A map has **one value type**. Mixing values is a type error:

```coffee
bad = {host: "localhost", port: 8080}   -- ✗ string vs int
```

For heterogeneous values, use `variant`:

```coffee
config: map<string, variant<string, int>> = {
  host: "localhost",
  port: 8080,
}
```

**Computed keys** use brackets:

```coffee
{[1]: "one", [2]: "two"}      -- map<int, string>
k = "alice"
{[k]: 30}                      -- map<string, int>, key is the value of `k`
```

The bare-identifier rule is deliberate: `{alice: 30}` always means the string key `"alice"`, never the variable `alice`. Wrap the variable in brackets to use its value as the key.

**Multiline literals** may omit trailing commas when each entry is on its own line:

```coffee
routes = {
  "/": "home"
  "/about": "about"
  "/contact": "contact"
}
```

An empty literal `{}` without a type annotation is a compile error.

### Access

Maps have the same three accessors as arrays. **`m[k]` never accidentally inserts** — unlike C++'s `map::operator[]`, which default-constructs on missing keys.

```coffee
v = m["alice"]                    -- V (panics if missing)
maybe = m.get("alice")            -- V? (none if missing)
fallback = m.get_or("alice", 0)   -- V (default if missing)
```

```c++
int v = m.at("alice");                             // throws → panic
std::optional<int> maybe = map_get(m, "alice");    // helper
int fallback = map_get_or(m, "alice", 0);          // helper
```

| Form | Bounds | Returns | Requires `unsafe` |
|------|--------|---------|-------------------|
| `m[k]` | checked | `V` (panics if missing) | no |
| `m.get(k)` | checked | `V?` | no |
| `m.get_or(k, default)` | checked | `V` | no |

`.get(k)` requires `V: copyable`. For move-only values (e.g. `map<string, unique<Node>>`), use `.extract(k) -> V?`, which moves the value out and removes the entry. `.remove(k)` (below) also requires `V: moveable`, which is satisfied by all types.

`multimap` does **not** support `m[k]` — a key may map to multiple values, so the result would be ambiguous. Use `.get(k)` for the first value or `.get_all(k)` for all of them:

```coffee
first = tags.get("color")       -- V? (first value with key "color")
all   = tags.get_all("color")   -- vector<V> (every value with key "color")
```

### Length and membership

```coffee
n = #m               -- size_t: number of entries
has = "alice" in m   -- bool: does the key exist?
```

`#m` on a `multimap` counts **total pairs**, not unique keys. Use `.key_count()` for distinct keys:

```coffee
pairs = #tags             -- total entries
keys  = tags.key_count()  -- size_t: distinct keys
```

### Editing

```coffee
m["alice"] = 31                  -- insert or update
inserted = m.insert("bob", 25)   -- bool (false if "bob" already existed)
removed  = m.remove("alice")     -- V? (removed value, or none)
m.clear()
```

```c++
m.insert_or_assign("alice", 31);
bool inserted = m.insert({"bob", 25}).second;
std::optional<int> removed = map_remove(m, "alice");
m.clear();
```

`m.insert(k, v)` on `multimap` always succeeds (adds another entry) and returns `void`:

```coffee
tags.insert("color", "red")
tags.insert("color", "blue")          -- both retained
tags.insert_all("color", ["green", "yellow"])
```

Multimap removal has two forms:

```coffee
one  = tags.remove("color")       -- V? (first value removed)
many = tags.remove_all("color")   -- size_t (count removed)
```

### Iteration

```coffee
for k, v in m                -- pairs (zero-copy)
  io::println(k, v)

for k, mut v in m            -- pairs, values mutable
  v += 1

for k in m.keys              -- keys only
  io::println(k)

for v in m.values            -- values only
  io::println(v)
```

```c++
for (const auto& [k, v] : m)  { io::println(k, v); }
for (auto& [k, v] : m)        { v += 1; }
for (const auto& [k, _] : m)  { io::println(k); }
for (const auto& [_, v] : m)  { io::println(v); }
```

Keys are always `const` — you cannot mutate a map key during iteration. Values can be mutated with `mut v`.

**Iteration exclusivity:** Inside `for k, v in m`, `for k, mut v in m`, `for k in m.keys`, or `for v in m.values`, **structural mutation of `m` is a compile error**. Calling `m[k] = v`, `.insert()`, `.insert_all()`, `.remove()`, `.remove_all()`, `.extract()`, `.clear()`, or reassigning `m` inside the loop body is rejected at compile time to prevent iterator invalidation. In-place mutation of values via `for k, mut v in m` is allowed.

`m.keys` and `m.values` are **iteration targets only** — they do not exist as standalone values. To materialize them:

```coffee
ks = [k for k, _ in m]     -- vector<K>
vs = [v for _, v in m]     -- vector<V>
```

### Order and hashing

`map` and `multimap` iterate in **ascending key order** — deterministic, stable across runs.

`unordered_map` and `unordered_multimap` iterate in **unspecified order**. Never depend on insertion order or hash order for correctness.

Key requirements:

| Type | `K` must implement |
|------|--------------------|
| `map<K,V>` | `<` (strict weak order) |
| `unordered_map<K,V>` | `==` and a hash function |

Primitives, `string`, and `pair<A,B>` satisfy both. A rune used as a key must declare `operator ==` for the unordered forms; its hash is synthesized field-by-field in declaration order. A seal hashes its underlying value. There is no user-defined hash function in v0.4.0 — if the synthesized hash is unsuitable, use an ordered container.

The compiler checks these requirements when the container type appears: a rune key for `map` needs `operator <=>` (the compiler derives `<`, `>`, `<=` and `>=` from it, since `<=>` returns `Ordering`) or a plain `operator <`; a key for `unordered_*` needs `operator ==` and every field hashable (primitives, text, omens, `pair`/`tuple` of hashable items, `optional` of a hashable item). Unmet requirements are reported as `E0501`.

### Sets (brief)

Sets share the map literal syntax with one difference: **no values**. Prefix with `set` to disambiguate:

```coffee
empty: set<int> = set{}
colors = set{"red", "green", "blue"}
nums: unordered_set<int> = unordered_set{1, 2, 3}
```

`{}` always means an empty **map**, never an empty set. Sets require the `set{}` or `unordered_set{}` prefix.

```coffee
colors.contains("red")    -- bool
colors.insert("yellow")   -- bool (false if already present)
colors.remove("red")      -- bool (false if absent)
#colors                   -- size_t
for c in colors           -- elements
  io::println(c)
```

Sets iterate in sorted order (for `set<T>`) or unspecified order (for `unordered_set<T>`). Set operations (`union`, `intersection`, `difference`) are not defined in v0.4.0 — use `for` + `insert` explicitly.

### Quick reference

| Operation | `map` | `multimap` | `unordered_map` | `unordered_multimap` |
|-----------|:-----:|:----------:|:---------------:|:--------------------:|
| `m[k]` | ✅ | ❌ | ✅ | ❌ |
| `m[k] = v` | ✅ | ❌ | ✅ | ❌ |
| `m.get(k) -> V?` | ✅ | ✅ (first) | ✅ | ✅ (first) |
| `m.get_or(k, d) -> V` | ✅ | ❌ | ✅ | ❌ |
| `m.extract(k) -> V?` | ✅ | ❌ | ✅ | ❌ |
| `m.get_all(k) -> vector<V>` | ❌ | ✅ | ❌ | ✅ |
| `m.insert(k, v)` | `-> bool` | `-> void` | `-> bool` | `-> void` |
| `m.insert_all(k, vs)` | ❌ | `-> void` | ❌ | `-> void` |
| `m.remove(k) -> V?` | ✅ | ✅ (first) | ✅ | ✅ (first) |
| `m.remove_all(k) -> size_t` | ❌ | ✅ | ❌ | ✅ |
| `m.key_count() -> size_t` | ❌ | ✅ | ❌ | ✅ |
| `#m` | ✅ | ✅ | ✅ | ✅ |
| `k in m` | ✅ | ✅ | ✅ | ✅ |
| `for k, v in m` | ✅ | ✅ | ✅ | ✅ |
| `for k in m.keys` | ✅ | ✅ | ✅ | ✅ |
| `for v in m.values` | ✅ | ✅ | ✅ | ✅ |

## Control Flow
---

### Boolean operators

PenguScript uses words for boolean operators, not symbols:

| Operator | C++20 | Meaning |
|----------|-------|---------|
| `not x` | `!x` | logical negation |
| `a and b` | `a && b` | logical AND (short-circuit) |
| `a or b` | `a \|\| b` | logical OR (short-circuit) |

Precedence, loosest to tightest: `or` → `and` → `not` → comparison → arithmetic. This means `not a == b` parses as `not (a == b)`, matching Python. Parenthesize when in doubt.

All three operators require `bool` operands. PenguScript has **no truthiness** — `if 0` and `if x` (where `x : T?`) are type errors. Write the comparison explicitly:

```coffee
if x != none            -- not `if x`
if #arr > 0             -- not `if arr`
if not done             -- ok, `done : bool`
```

Composition:

```coffee
if x > 0 and x < 100
  io::println("in range")

if name == "alex" or name == "pengu"
  io::println("known user")

if not (done or failed)
  io::println("running")
```

`not in` is available as sugar for `not (x in seq)`:

```coffee
if x not in blocked
  io::println("allowed")
```

### `if` / `else if` / `else` / `unless`

Statements use indentation. The `else` must be at the same indent as the `if`.

```coffee
if x > 0
  io::println("positive")
else if x < 0
  io::println("negative")
else
  io::println("zero")
```

```c++
if (x > 0) {
  io::println("positive");
} else if (x < 0) {
  io::println("negative");
} else {
  io::println("zero");
}
```

`unless cond` is sugar for `if not cond`, and it works as an expression too:

```coffee
unless done
  io::println("still running")

status = unless ready then "waiting" else "ready"
```

```c++
if (!(done)) {
  io::println("still running");
}
```

`if` is also an **expression** when used in value position. With an `else` it produces a value of the common branch type; without an `else` it produces `T?`:

```coffee
-- inline (requires `then`; `else` is optional)
sign = if x > 0 then "positive" else if x < 0 then "negative" else "zero"

-- multi-line
status = if count > 0
  "ok"
else if count == 0
  "empty"
else
  "invalid"
```

```c++
std::string sign = [&]() -> std::string {
  if (x > 0) return "positive";
  if (x < 0) return "negative";
  return "zero";
}();

std::string status = [&]() -> std::string {
  if (count > 0) return "ok";
  if (count == 0) return "empty";
  return "invalid";
}();
```

The compiler emits a ternary when the expression is a single two-branch `if`, and an IIFE otherwise.

If the `if` has no `else`, its value is optional: the missing branch produces `none`, so the expression has type `T?`. If the `then` branch is `void`, the whole `if` is `void` and can only be used as a statement. With an `else`, both branches must produce the same type; a `void` branch cannot be combined with a value branch.

```coffee
maybe_name = if ready then name
-- maybe_name : string?
```

### `switch`

`switch` compares one value against several constant patterns. It is an expression, and it does **not** fall through: the first matching `when` wins, and `break` is neither needed nor used to leave it.

```coffee
label = switch code
  when 200 then "ok"
  when 404 then "missing"
  when 500, 502, 503
    "server error"
  else
    "other"
```

```coffee
switch command
  when "start"
    start()
  when "stop"
    stop()
  else
    unknown(command)
```

Syntax:

- `switch expr` is followed by an indented block of `when` clauses.
- A `when` clause lists one or more patterns separated by commas: `when 1, 2, 3`.
- A clause body is either inline (`when 1 then "one"`) or an indented block.
- `else` is optional and goes last.
- At least one `when` is required.

Rules:

- The subject is evaluated once.
- Patterns must be constant expressions: literals, `const` values, omen variants, `none`, or `nullptr`. A non-constant pattern is an error.
- Patterns must have the subject's type, or be a literal assignable to it.
- The subject must support `==`: built-in equality, an `operator ==`, or an `operator <=>` (which derives the six comparisons).
- For a `T?` subject, `when none` matches the empty value and a pattern of type `T` matches `some(value)`; `switch` does not unwrap automatically.
- There is no fallthrough and no pattern binding. `when x` does not capture; use `match` for destructuring algebraic omens or `if` for general conditions.
- `break` and `continue` inside a branch still target the enclosing loop, not the `switch`. A `switch` is not a loop.
- `return` inside a branch exits the function.

Value:

- With `else`, the type is the common type of all branches; each branch must produce a value.
- Without `else`, the type is `T?`; a value that matches no branch produces `none`. If every branch is `void`, the `switch` is `void` and can only be used as a statement.
- A branch that produces `void` cannot be combined with a branch that produces `T`.
- As a statement, the value is discarded.
- On a unit omen, a `switch` that omits variants and has no `else` produces a warning (non-exhaustive); use `match` for mandatory compile-time exhaustiveness and for all algebraic omens with payloads.

### `match`

`match` is PenguScript's exhaustive pattern-matching expression for `omen`s (both unit and algebraic/generic omens). Unlike `switch`, `match` destructures variant payloads, supports optional `if` guards, and **enforces exhaustiveness at compile time** — omitting a variant without an `else` branch is a **compile error**.

```coffee
res: Result<int, string> = Result::Ok(42)

msg = match res
  when Ok(val) if val > 0 then "positive: #{val}"
  when Ok(val)            then "non-positive: #{val}"
  when Err(e)
    "error: #{e}"
```

```coffee
area = match shape
  when Point       then 0.0
  when Circle(r)   then 3.14159 * r * r
  when Rect(w, h)  then w * h
```

```c++
// Compiled with std::holds_alternative + std::get_if (or std::visit when unguarded)
std::string msg = [&]() -> std::string {
  if (const auto* _v = std::get_if<Result<int, std::string>::Ok>(&res._data)) {
    const auto& val = _v->_0;
    if (val > 0) return std::format("positive: {}", val);
  }
  if (const auto* _v = std::get_if<Result<int, std::string>::Ok>(&res._data)) {
    const auto& val = _v->_0;
    return std::format("non-positive: {}", val);
  }
  if (const auto* _v = std::get_if<Result<int, std::string>::Err>(&res._data)) {
    const auto& e = _v->_0;
    return std::format("error: {}", e);
  }
  std::abort(); // unreachable: exhaustiveness verified at compile time
}();
```

Syntax & Rules:

- `match expr` is followed by an indented block of `when` clauses (and an optional `else` at the end).
- **Variant patterns:**
  - Unit variant: `when Point` (or `when Shape::Point`).
  - Payload destructuring: `when Circle(r)` or `when Rect(w, h)` binds the payload fields as immutable `const` references (`const T&`) in the branch body (use `_` to ignore a field, e.g. `when Rect(w, _)`).
- **Optional guards:** `when Pattern if cond` matches only when both the variant matches and `cond` (`bool`) evaluates to `true`.
- **Mandatory exhaustiveness (compile error):** Every variant of the matched `omen` must be covered by an unguarded `when` clause, or the `match` must end with an `else` branch. Guarded `when` clauses (`if cond`) do not count toward unconditional coverage.
- **No fallthrough:** The first matching `when` clause executes and produces the `match` value.
- **Value & `void`:** All branches must share a common type `T` (or all be `void` in statement position). Because `match` is always exhaustive, it produces `T` directly (never `T?`).
- **C++20 Codegen:** Unit-only omens compile to `switch`; algebraic omens compile to `std::visit` (for unguarded matches) or `std::holds_alternative` / `std::get_if` chains (supporting guards) with zero dynamic dispatch overhead.

### `do`

`do` runs a block in a new lexical scope and produces the value of its last expression. It does not create a function or a loop, and it does not create a closure.

```coffee
result = do
  base = 10
  extra = 5
  base + extra
-- result : int
```

```coffee
do
  temp = load()
  process(temp)
-- statement: the value is discarded
```

Rules:

- `do` is an expression; as a statement its value is discarded.
- Variables declared inside `do` do not escape the block. Outer variables can still be read and assigned.
- `break` and `continue` inside `do` target the enclosing loop; `do` itself is not a loop.
- `return` inside `do` exits the enclosing function.
- A `do` block with no value (for example, ending in an assignment) has type `void`; using it as a value is an error.
- At top level, `do` is a statement; `return` inside it is an error.

### `defer` — cleanup on scope exit

`defer` registers an action that runs when the current lexical scope exits.
The action can be a single expression or an indented block:

```coffee
f = -> int
  recurso = open()
  defer recurso.close()
  defer
    log("guardando")
    guardar()
  procesar(recurso)
```

Rules:

- Deferred actions run in reverse registration order (LIFO).
- Destructors of locals declared in the same scope share the same stack and
  run in source order relative to `defer`: a defer registered after a local
  runs before that local's destructor; a defer registered before it runs after.
- A `defer` runs on normal exit, implicit/explicit `return`, and when an
  exception/panic unwinds the scope. It is not a cancellation mechanism.
- The body is checked in a child scope. It may read and mutate variables
  already visible where the defer is registered, and can declare its own
  locals.
- `return` inside `defer` is `E0209`. `break` and `continue` may only target a
  loop declared inside the defer; targeting an outer loop is `E0209`.
- Nested `defer` is `E0209`.
- Inside `defer` you cannot move a value declared outside it (`E0209`).
  Moving a value that an active defer still uses before the defer runs is
  `E0601`.
- In the JavaScript backend, a deferred action may use `await` if the
  enclosing function is `async`; cleanup awaits it before finishing.
- C++ emits a scoped RAII guard with explicit captures; JavaScript uses a
  per-scope cleanup stack in `try/finally`.

### Propagación con `?`

El postfijo `?` desempaqueta un `Result` o un opcional y sale de la función
inmediatamente si el valor es un error o `none`:

```coffee
dividir = (a: int, b: int) -> Result<int, string>
  if b == 0
    return err<int, string>("división por cero")
  ok<int, string>(a / b)

doble = (a: int, b: int) -> Result<int, string>
  const valor = dividir(a, b)?
  ok<int, string>(valor * 2)

buscar = (xs: ref<vector<int>>, i: int) -> int?
  if i < 0 or i >= #xs
    return none
  xs[i]
```

Reglas:

- `expr?` evalúa `expr` una sola vez. Si es `Result<T, E>` y la función
  devuelve `Result<U, E>`, propaga el mismo tipo de error `E` y produce `T`.
  Si es un opcional y la función devuelve un opcional, propaga `none` y produce
  el valor interior.
- El tipo de error debe coincidir; no hay conversión implícita entre errores.
- `?` necesita un retorno declarado `Result` u opcional en la función o lambda
  que lo contiene. Un lambda con `?` debe anotar su tipo de retorno.
- `?` dentro de un `defer` es `E0209`; la propagación anticipada ya ejecuta los
  `defer` y destructores del ámbito automáticamente.
- En C++ se implementa con señales internas (`TryNone`/`TryErr`) capturadas en
  la frontera de la función; en JavaScript con `TrySignal` y `try/catch`. No
  hay excepciones de usuario.
- `?` sobre otro tipo, o en una función con retorno incompatible, es `E0520`.

### `while` and `until`

```coffee
while count < 10
  count += 1
```

```c++
while (count < 10) {
  count += 1;
}
```

`until cond` is sugar for `while not cond`:

```coffee
until count >= 10
  count += 1
```

```c++
while (!(count >= 10)) {
  count += 1;
}
```

### `repeat ... until`

A post-condition loop. The body runs at least once; the condition is checked after each iteration.

```coffee
repeat
  line = read_line()
  process(line)
until line == "quit"
```

```c++
std::string line;
do {
  line = read_line();
  process(line);
} while (!(line == "quit"));
```

`repeat` has no pre-condition — it always runs at least once. For the common case (read-until-EOF), `repeat ... until` avoids the "prime the first read" pattern that `while` forces.

### `for` — numeric form

The MoonScript-style numeric loop. Bounds are **inclusive** on both ends.

```coffee
for i = 1, 10
  io::println(i)

for i = 10, 1
  io::println(i)       -- direction inferred from bounds

for i = 1, 10, 2
  io::println(i)       -- explicit step

for i = 10, 1, -2
  io::println(i)       -- explicit negative step
```

```c++
for (int i = 1; i <= 10; ++i)       { io::println(i); }
for (int i = 10; i >= 1; --i)       { io::println(i); }
for (int i = 1; i <= 10; i += 2)    { io::println(i); }
for (int i = 10; i >= 1; i -= 2)    { io::println(i); }
```

The direction is inferred when the step is omitted. If the step is provided, its sign must match `b - a` — `for i = 1, 10, -1` is a compile error — and it must not be zero. When `a == b`, the loop runs once. Bounds and step are integers; floating-point loops are not supported.

The loop variable's type is the common type of the endpoints. Integer literals coerce to it, so `for i = 1, #arr` gives `i : size_t` because `#arr` is `size_t`. To be explicit:

```coffee
for i: size_t = 0, n - 1
  ...
```

### `for` — iterable form

`for x in seq` iterates any sequence-like value: `vector<T>`, `array<T,N>`, `string`, `string_view`, `span<T>`, and ranges, or a user-defined iterable (see below). Bindings are references by default (same rules as in **Arrays**); `string` is the exception — it yields `char` values, so `mut` on the element is not allowed.

### Custom iterables (`iter` + `next`)

A rune becomes iterable by implementing two methods:

- `iter = -> Iterador` on the iterable: zero parameters, non-`mut`, returns a rune iterator.
- `next = -> T?` on the iterator: zero parameters, returns the next element as `T?` and `none` when exhausted. `next` may be `mut` (`mut next`) so the cursor advances its own state.

```coffee
rune Rango
  inicio: int
  fin: int

rune RangoCursor
  actual: int
  fin: int

enchanting Rango
  iter = -> RangoCursor
    RangoCursor(@.inicio, @.fin)

enchanting RangoCursor
  mut next = -> int?
    if @.actual > @.fin
      none
    else
      const valor = @.actual
      @.actual += 1
      valor

for n in Rango(1, 4)
  io::println(n)                 -- 1, 2, 3, 4

const dobles = [n * 2 for n in Rango(1, 3)]   -- [2, 4, 6]
```

Rules and boundaries (0.1.0):

- The protocol works in `for x in valor` and in comprehensions (`[x for x in valor]`, map/set comprehensions). A custom iterable always uses **one** loop variable; `for i, x in valor` is `E0522`.
- `for` creates the iterator as a mutable local, so `next` can be a normal or `mut` method. `iter` itself cannot be `mut` (`E0522`).
- `for x` binds a const reference to the optional value returned by `next`; `for mut x` binds a mutable copy. Mutating the iterable itself does not invalidate the cursor because the cursor is an independent rune.
- `break`, `break valor` and loop `else` work as in native loops. `iter` and `next` follow visibility rules: a `private` protocol method in another realm is `E0405`.
- Missing or malformed `iter`/`next` is `E0522` with a note pointing to the required signature. A type with the protocol can receive it through `enchanting` or `inscribe`.
- C++ emits `auto it = valor.iter(); while (true) { auto item = it.next(); if (!item.has_value()) break; ... }`; JavaScript does the same through the prototype method dispatcher. Both backends implement the protocol per type with no dynamic dispatch requirement in user code.

```coffee
for x in items                -- x: const T&
  io::println(x)

for mut x in items            -- x: T&; writes persist
  x *= 2

for i, x in items             -- i: size_t, x: const T&
  io::println(i, x)
```

```c++
for (const auto& x : items) { io::println(x); }
for (auto& x : items)       { x *= 2; }
for (std::size_t i = 0; i < items.size(); ++i) {
  const auto& x = items.at(i);
  io::println(i, x);
}
```

### Ranges

`a..b` is inclusive; `a..<b` is exclusive. Both endpoints must have the same type; integer literals coerce to the other endpoint's type.

```coffee
for i in 0..<#items
  io::println(items[i])

for i in 1..100
  total += i
```

```c++
for (std::size_t i = 0; i < items.size(); ++i) {
  io::println(items.at(i));
}

for (int i = 1; i <= 100; ++i) {
  total += i;
}
```

Ranges **are first-class values**: you can bind them (`r = 1..10`), annotate them (`r: range<int>`), pass them to functions, return them, measure them with `#r`, test membership with `x in r`, and iterate them with `for`. `#(1..10)` is 10, `#(1..<10)` is 9, and a reversed range such as `5..1` is empty. Ranges are values, not containers: they cannot be mutated or used as map keys. Annotated ranges require an integer element type (`range<int>`).

### Loop control — `break`, `continue`, `break value`

`break` exits the innermost loop. `continue` skips to the next iteration.

```coffee
for i = 1, 10
  if i == 5
    break
  if i % 2 == 0
    continue
  io::println(i)      -- prints 1, 3
```

```c++
for (int i = 1; i <= 10; ++i) {
  if (i == 5) break;
  if (i % 2 == 0) continue;
  io::println(i);
}
```

`break value` exits the loop **with a value**. This is how loops become expressions that produce a `T?`:

```coffee
found = for x in items
  if x > 100
    break x
-- found : int? — none if no element exceeds 100
```

```c++
std::optional<int> found = [&]() -> std::optional<int> {
  for (const auto& x : items) {
    if (x > 100) return x;
  }
  return std::nullopt;
}();
```

Rules:

- If **any** `break` in a loop carries a value, **all** `break`s in that loop must carry values of the **same type `T`**.
- A loop with typed `break`s has type `T?` when there is no `else`. `none` means "the loop ran to completion without breaking".
- A loop with no `break value` and no `else` has no value. Using it in value position is a type error.
- A loop with an `else` block has the common type of its `break` values and its `else` value. If the `else` produces `T`, every `break` must carry a `T`; a bare `break` is an error. If the `else` is `void`, every `break value` is a type error and every `break` must be bare.
- A loop can be used as a statement even if it has `break value`; the value is then discarded.
- `continue` never carries a value.

### Loop `else`

`for ... else` runs the `else` block when the loop completed **without `break`**. This is the idiomatic "no element matched" pattern, borrowed from Python and V.

```coffee
for x in items
  if x == target
    io::println("found")
    break
else
  io::println("not in list")
```

```c++
bool _broke = false;
for (const auto& x : items) {
  if (x == target) {
    io::println("found");
    _broke = true;
    break;
  }
}
if (!_broke) {
  io::println("not in list");
}
```

`else` runs when the loop **never broke**, not when the loop body was never executed. An empty loop still runs `else`.

> **Estado en 0.1.0.** Solo `for ... else` está implementado. `while`, `until`
> y `repeat` todavía no aceptan un bloque `else`; el parser los rechaza. No
> uses esta forma hasta que la sección de estado indique lo contrario.

In value position, the `else` block supplies the value produced when the loop completes without a `break`:

```coffee
first_negative = for x in items
  if x < 0
    break x
else
  none
-- first_negative : int?
```

With an `else`, the type is the common type of the `break` values and the `else` value; without an `else`, a loop with `break value` is `T?`.

### Control structures as expressions

`if`, `unless`, `switch`, `match`, `do`, `while`, `until`, `repeat`, both forms of `for`, comprehensions, and function literals are expressions. In statement position their value is discarded.

| Construct | Value |
|---|---|
| `if` with `else` | common type of both branches |
| `if` without `else` | `T?` (`none` when the condition is false); `void` if the branch is `void` |
| `switch` with `else` | common type of all branches |
| `switch` without `else` | `T?` (`none` when nothing matches); `void` if every branch is `void` |
| `match` | common type of all branches (always exhaustive; `void` if all branches are `void`) |
| `do` | type of its last expression, or `void` |
| loop without `break value` and without `else` | `void` |
| loop with `break value` and without `else` | `T?` |
| loop with `else` | common type of `break` values and the `else` value |
| comprehension | `vector<T>`, `map<K,V>`, or `set<T>` |

```coffee
x = if ready then 1 else 0          -- int
y = if ready then 1                 -- int?
z = for item in items
  if item > 10
    break item
-- z : int?
```

### Comprehensions

A comprehension collects the value of an expression into a `vector<T>`, a `map<K,V>`, or a `set<T>`. It is the primary way to build a collection from a loop.

```coffee
squares = [x * x for x in items]
evens   = [x for x in items if x % 2 == 0]
both    = [x * x for x in items if x % 2 == 0]
nums    = [i for i in 0..<10]

-- range form (the numeric `for i = 1, 10` form is not implemented in 0.1.0)
cubes   = [i * i * i for i in 1..10]

-- multiple `for` clauses = nested loops (last clause varies fastest)
pairs   = [[x, y] for x in xs for y in ys]

-- index binding
tagged  = ["#{i}:#{x}" for i, x in items]

-- map comprehension: key-value pairs (no brackets around the key expression)
by_name = {user.name: user for user in users}

-- set comprehension: unique values
unique_tags = set{tag for user in users for tag in user.tags}
```

```c++
auto squares = [&]() {
  std::vector<int> _out;
  for (const auto& x : items) _out.push_back(x * x);
  return _out;
}();

auto evens = [&]() {
  std::vector<int> _out;
  for (const auto& x : items) {
    if (!(x % 2 == 0)) continue;
    _out.push_back(x);
  }
  return _out;
}();

auto nums = [&]() {
  std::vector<std::size_t> _out;
  for (std::size_t i = 0; i < 10; ++i) _out.push_back(i);
  return _out;
}();

auto pairs = [&]() {
  std::vector<std::vector<int>> _out;
  for (const auto& x : xs) {
    for (const auto& y : ys) {
      _out.push_back({x, y});
    }
  }
  return _out;
}();
```

Rules:

- A list comprehension produces `vector<T>`, where `T` is the type of the value expression.
- **Estado en 0.1.0.** Las cláusulas son `for ident[, ident] in expr [if cond]`. La forma numérica `for i = 1, 10` todavía no está implementada; usa un rango (`for i in 1..10`).
- A map comprehension produces `map<K,V>`; `K` must support ordering (`Ord`), or hashing and equality for `unordered_map`.
- A set comprehension produces `set<T>` (or `unordered_set<T>`); `T` must support ordering, or hashing and equality for the unordered form.
- A map comprehension uses `{key: value for ...}`; a set comprehension uses `set{value for ...}` or `unordered_set{value for ...}`. A bare `{...}` is always a map.
- If a map comprehension produces the same key more than once, the last value wins. A set comprehension collapses duplicates.
- The `if` clause is optional; it acts as a filter (`continue` when false).
- Multiple `for` clauses nest left-to-right; the **last** clause is the innermost loop.
- Same `mut`/binding rules as regular `for` apply.
- `break` and `continue` cannot escape a comprehension; the comprehension owns its internal loops (use `if` to filter).
- Comprehensions are expressions — they can be assigned, returned, or passed as arguments.

### Summary

| Construct | Form | Value | C++20 |
|-----------|------|-------|-------|
| `if` / `else` | statement or expression | `void` as statement; `T` with `else`; `T?` without `else` (or `void` if the branch is `void`) | `if` / ternary / IIFE |
| `unless cond` | statement or expression | like `if not cond` | `if (!(cond))` |
| `switch expr` | statement or expression | `T` with `else`; `T?` without `else` (or `void` if all branches are `void`) | `if` chain / `switch` |
| `match expr` | statement or expression | `T` (always exhaustive; `void` if all branches are `void`) | `std::visit` / `std::get_if` |
| `do` | statement or expression | `T` (last expression) or `void` | block / IIFE |
| `while cond` | statement or expression | `T?` with `break value`; `void` otherwise | `while` / IIFE |
| `until cond` | statement or expression | like `while not cond` | `while (!(cond))` |
| `repeat ... until` | statement or expression | `T?` with `break value`; `void` otherwise | `do { } while (!(cond))` |
| `for i = a, b[, step]` | statement or expression | `T?` / `T` / `void` as above | numeric `for` / IIFE |
| `for x in seq` | statement or expression | `T?` / `T` / `void` as above | range-`for` / IIFE |
| `for ... else` | statement or expression | common type of `break` values and `else` | `for` + broke flag |
| `break` | statement | — | `break;` |
| `continue` | statement | — | `continue;` |
| `break value` | statement | `Never` (sets the loop result) | `return value;` in IIFE |
| `return expr` | statement | `Never` | `return expr;` |
| `defer` | statement | — | RAII guard / cleanup stack |
| `expr?` | expression | `T` | IIFE + señal `TryNone`/`TryErr`; JS `TrySignal` |
| `return` | statement | `Never` | `return;` |
| `[expr for ...]` | expression | `vector<T>` | IIFE + `push_back` |
| `{k: v for ...}` | expression | `map<K,V>` | IIFE + `insert` |
| `set{expr for ...}` | expression | `set<T>` | IIFE + `insert` |


### Safe system I/O (`std/file`)

`std/file` exposes a safe, explicit API over file descriptors. Positions and
sizes are byte counts (`int64_t`); every operation returns `bool` or `T?`, and
out-of-range positions/counts fail without undefined behavior or process
aborts.

```coffee
invoke "std/file"
invoke "std/vector"

main = -> void
  archivo = file::open("/tmp/datos.bin", "w+").value()
  mut datos: vector<uint8_t> = vector<uint8_t>[1, 2, 3, 4]
  archivo.write_at(0, ref(datos))
  archivo.sync()
  const leidos = archivo.read_at(1, 2)
  archivo.truncate(3)
  archivo.close()
```

- **Portable in C++ and JavaScript (Node):** `size`, `read_at`, `write_at`,
  `truncate`, `sync`, `sync_data`. `write_at`/`read_at` use positional I/O and
  do not depend on the stream cursor. `sync` flushes with `fsync`; `sync_data`
  uses `fdatasync` where available (`fsync` fallback).
- **C++ only:** `lock_exclusive`, `try_lock_exclusive`, `lock_shared`,
  `unlock` are advisory locks (`flock` on POSIX, `LockFileEx` on Windows).
  `map` returns a `MappedFile?` token over `mmap`/`MapViewOfFile`; `MappedFile`
  offers checked `read_at`/`write_at`, `flush` (`msync`/`FlushViewOfFile`) and
  `close` (`munmap`/`UnmapViewOfFile`). In JavaScript these calls fail cleanly:
  locks return `false`, `map` returns `none`. No raw pointer or `unsafe` is
  exposed by the public API.
- `MappedFile` requires `0 < tamano` and `posicion + tamano` within the current
  file size; grow the file with `truncate` first. A mapped region writes
  through to the file; `flush` asks the OS to persist it. Close mappings and
  files explicitly (or with `defer`); mappings do not outlive the runtime.
- Maps are shared (`MAP_SHARED`): changes may be visible through other handles
  before `flush`, and `flush` synchronizes them with the underlying file.

### Field descriptors (`mirror<Rune>`)

`mirror<Rune>` is a compile-time reflection expression that produces a
typed tuple with one `FieldDescriptor<Rune, V>` per visible field, in
declaration order (inherited fields first, then own fields):

```coffee
invoke "std/io"

rune Usuario
  id: int
  nombre: string
  activo: bool = true

main = ->
  id_campo, nombre_campo, activo_campo = mirror<Usuario>
  mut u = Usuario(1, "Ada")
  io::println("#{id_campo.name} (#{id_campo.type_name}) = #{id_campo.get(u)}")
  id_campo.set(mut u, 42)
```

- `campo.name` is the field name and `campo.type_name` its static type name
  (for example `"int"` or `"vector<string>"`).
- `campo.get(objeto)` returns the field value. In C++ it reads by copy, so
  the field type must be copyable. In JS value-like fields are cloned.
- `campo.set(mut objeto, valor)` writes the field. The argument must be a
  mutable binding (`mut` at the call and mutable variable), just like any
  other `mut` parameter. The mirror itself is immutable.
- Generic runes substitute their sigils: `mirror<Caja<int>>` produces
  `FieldDescriptor<Caja<int>, int>` for a field declared as `valor: T`.
- Fields hidden by `private` in another realm are omitted. The rune must be
  visible from the current realm. The target must be a declared rune (not a
  meld or a builtin); otherwise `E0523 invalid_descriptor` is reported.
- Descriptors are not dynamic reflection: there is no runtime lookup by
  name and no erased `any`. The tuple is statically typed and works in both
  C++ and JavaScript backends. It is intended for mapping models to columns,
  hydrating rows, and building serializers without member pointers.

## Runes
---

A **rune** is PenguScript's product type. It groups named fields into a single value, and optionally declares lifecycle methods (constructor, destructor). Behavior is added separately in `enchanting` blocks.

Runes are **not classes**. There is no virtual dispatch, no interfaces, no objects, no `this` pointer passed around. A rune is a `struct` — a named layout of fields — with a few conveniences layered on top. This is a deliberate choice: PenguScript has no OOP.

Runes support **C-style single inheritance**: a rune may inherit from exactly one other rune. There is no multiple inheritance, no mixins, and **no implicit upcasting** (see *Slicing* below).

### Declaration

A rune is declared in a realm (or in the module's implicit realm) with fields and optional lifecycle methods:

```coffee
realm shapes

rune Point
  x: double
  y: double

  constructor(x: double, y: double)
    @x = x
    @y = y

  destructor
    io::println("Point gone")
```

`constructor` and `destructor` are **keywords**. They appear at field indentation inside the rune body, in any order relative to fields, but at most one of each per rune.

Lifecycle methods live **inside** the rune. All other methods live in `enchanting` blocks (below).

### Constructor and destructor

```coffee
rune Dog
  name: string
  age: int

  constructor(name: string, age: int = 0)
    @name = name
    @age = age

  destructor
    io::println("goodbye #{@name}")
```

```c++
struct Dog {
  std::string name;
  int age;

  Dog(std::string name, std::optional<int> age_opt = std::nullopt) {
    this->name = name;
    this->age = age_opt ? *age_opt : 0;
  }

  ~Dog() {
    io::println(std::format("goodbye {}", this->name));
  }
};
```

Rules:

- **All fields must be initialized** — either at the declaration (`x: double = 0.0`) or in the constructor body.
- The **constructor's signature** is what call sites use: `Dog("rex", 3)` in expressions. There is no `new`; the constructor call **is** the value.
- The **destructor takes no arguments** and cannot be called directly. It runs at the end of the value's scope, in reverse declaration order.
- Both are **implicitly `mut`**. Do not write `mut constructor`; the keyword already implies mutation of the object being built/destroyed.
- **If a rune declares no constructor**, an implicit one is generated taking all fields positionally, in declaration order, with defaults where fields declare them. `rune Point` with `x: double = 0.0, y: double = 0.0` gets `Point()` for free.
- **If a rune declares a constructor**, every field must still end up initialized — either in the body or via a field default. Uninitialized fields are a compile error.
- **If a rune declares no destructor**, an implicit one destroys all fields in reverse declaration order. Declaring `destructor` with an empty body is equivalent to omitting it (useful for documentation).
- **No copy or move constructors** in v0.4.0. A rune is copyable iff all its fields are copyable, moveable iff all its fields are moveable. This is the C++ default and needs no syntax.

### Access — `@`

Inside any method (constructor, destructor, or enchanting), fields are accessed with `@`. Bare identifiers resolve to parameters or locals, never to fields.

```coffee
rune Counter
  count: int

  constructor
    @count = 0

enchanting Counter
  mut increment = -> void
    @count += 1

  report = -> void
    io::println("count = #{@count}")
```

`@` alone (without a field name) is the instance itself, as a value:

```coffee
enchanting Counter
  compare = (other: Counter) -> bool
    @count == other.count

  pass_to = (f: function<(ref<Counter>) -> void>) -> void
    f(@)  -- pass this Counter by reference
```

The operator **`@`** always means "the current instance". The operator **`.`** on a value means "a field or method of that value" (from the outside). They never mix:

- `@count` — the field `count` of the current instance
- `c.count` — the field `count` of `c`
- `@increment()` — call `increment` on the current instance
- `c.increment()` — call `increment` on `c`

Inside a `constructor` or `destructor`, `@` is always available. Inside an `enchanting` block, `@` is available in every method.

### `enchanting` — behavior blocks

Methods that are not the constructor or destructor go in a separate `enchanting` block. This is PenguScript's equivalent of Rust's `inscribe` — the rune declares data and lifecycle, `enchanting` adds behavior.

```coffee
rune Point
  x: double
  y: double

enchanting Point
  len = -> double
    (@x*@x + @y*@y).sqrt()

  mut translate = (dx: double, dy: double) -> void
    @x += dx
    @y += dy
```

```c++
struct Point {
  double x;
  double y;
  double len() const;
  void translate(double dx, double dy);
};

double Point::len() const {
  return std::sqrt(this->x * this->x + this->y * this->y);
}

void Point::translate(double dx, double dy) {
  this->x += dx;
  this->y += dy;
}
```

Rules:

- **A rune may have multiple `enchanting` blocks.** They merge, in source order.
- **The `enchanting` block goes in the same file as the rune.** It is not a "reopening" — it's a within-file grouping.
- **`enchanting` methods are const by default.** They can read `@field` but not write.
- **`mut` before the method name** makes the method non-const: it can write `@field` and C++ emits a non-`const` method.
- **`mut` on a parameter** is independent: `(mut other: ref<Point>)` means the caller's argument can be mutated.
- Method names must not collide with field names, with `constructor`, or with `destructor`.

### Method calls

Methods are called with `.` on a value, and with `@` on the current instance:

```coffee
mut p = Point(3.0, 4.0)
d = p.len()              -- call const method
p.translate(1.0, 2.0)    -- call mut method (p is declared with `mut`)

enchanting Point
  normalize = -> Point
    l = @len()           -- call sibling method
    Point(@x / l, @y / l)
```

A `mut` method can only be called on a value declared `mut`:

```coffee
fixed = Point(1.0, 2.0)
fixed.translate(1.0, 1.0)   -- ✗ compile error: fixed is not mut

mut m = Point(1.0, 2.0)
m.translate(1.0, 1.0)       -- ✓
```

Same rule as `mut` on parameters. Constructors and destructors are the only methods implicitly `mut`; everything else follows the `mut` rules.

### Method chaining

A call can chain directly from the value returned by the previous method. The next method is resolved against that return type; if it does not have the member, the chain fails like any other member access.

```coffee
enchanting Point
  shifted = (dx: double, dy: double) -> Point
    Point(@x + dx, @y + dy)

mut p = Point(3.0, 4.0)
d = p.shifted(1.0, 0.0).shifted(0.0, 1.0).len()
```

The same chain may be split over indented lines. Every continuation line must start with `.`; the indentation belongs to the chain, not to a new block:

```coffee
resultado = p
  .shifted(1.0, 0.0)
  .shifted(0.0, 1.0)
  .len()
```

Rules:

- A continuation is recognized only as `newline + indent + "."`.
- Do not mix `.method()` lines with `pipe` lines in the same continuation block.
- The chain works in assignments, `return`, arguments and other expressions because it is part of the postfix expression.
- The formatter preserves the chain and keeps it idempotent.

### Reference returns and `return @`

Inside a method, `@` is the receiver. The declared return type decides whether `return @` copies it or returns a reference:

```coffee
rune Counter
  value: int

enchanting Counter
  mut add = (n: int) -> mut ref<Counter>
    @value += n
    return @

  get = -> int
    @value

  peek = -> ref<Counter>
    return @
```

| Return type | `return @` | Effect |
|---|---|---|
| `Counter` | copies/moves the receiver | Normal value chain |
| `ref<Counter>` | `const Counter&` | Read-only, no copy |
| `mut ref<Counter>` | `Counter&` | Mutable, no copy |

`return @` is contextual sugar only for `ref`/`mut ref`; with a value return type it keeps its ordinary meaning. `mut ref<T>` is only valid in a `mut` method. A read-only `ref<T>` cannot call a `mut` method of the rune: use `mut ref<T>` or a mutable binding.

```coffee
mut c = Counter(0)
c.add(1).add(2)  -- in-place; both calls operate on c
```

The reference returned by a rune method must come from the receiver or from a `ref`/`mut` parameter. Returning a reference to a local, or from a seal/echo receiver, is still `E0605`.

### Pipes

A pipe feeds the previous expression as the first argument of a free function. The rest of the arguments keep their order:

```coffee
double = (x: int) -> int
  x * 2

add = (x: int, y: int) -> int
  x + y

main = ->
  result = 1
    pipe double()
    pipe add(3)
  io::println("#{result}") -- 5
```

`x pipe f(a, b)` is exactly `f(x, a, b)`. Pipes can also target realm functions:

```coffee
value = "{\"a\": 1}"
  pipe json::parse()
```

Rules:

- `pipe` is contextual: it is only a continuation keyword at the start of an indented line.
- Only free functions and realm functions are valid; `pipe obj.method()` is an error.
- Do not mix `pipe` and `.method()` in the same continuation block.
- The inserted value is not `mut` and is not wrapped in `ref`. If the first parameter is `mut`, use the explicit call; if it is `ref<T>`, write `ref(value) pipe f()` or call `f` directly.
- Type and arity errors are the normal `E0501`/`E0504` diagnostics.

### Inheritance — `heir`

A rune may inherit from **one** other rune. This is C-style inheritance: the derived rune has all the parent's fields (and the parent's methods via enchanting), plus its own. It compiles to a C++ `struct Derived : Parent`.

```coffee
realm animals

rune Animal
  name: string
  legs: int

  constructor(name: string, legs: int)
    @name = name
    @legs = legs

enchanting Animal
  describe = -> string
    "#{@name} with #{@legs} legs"

rune Dog heir Animal
  breed: string

  constructor(name: string, breed: string, legs: int = 4)
    parent(name, legs)          -- call Animal's constructor
    @breed = breed

enchanting Dog
  bark = -> string
    "#{@name} says woof"
```

```c++
struct Animal {
  std::string name;
  int legs;
  Animal(std::string name, int legs);
  std::string describe() const;
};

struct Dog : public Animal {
  std::string breed;
  Dog(std::string name, std::string breed,
      std::optional<int> legs_opt = std::nullopt);
  std::string bark() const;
};

Dog::Dog(std::string name, std::string breed,
         std::optional<int> legs_opt)
  : Animal(name, legs_opt ? *legs_opt : 4) {
  this->breed = breed;
}
```

Rules:

- **`parent(...)`** calls the parent's constructor. It must appear as the **first statement** of the child's constructor. If the parent has no constructor (all fields defaultable), `parent()` may be omitted — the compiler calls the default constructor.
- **If the child declares no constructor**, an implicit one is generated from the child's fields (positionally), and the parent is default-constructed. This is only valid if the parent is default-constructible; otherwise, the compiler errors and asks for an explicit constructor.
- **Inherited fields are visible with `@`** in the child's methods (`@name` in `Dog` accesses `Animal::name`).
- **Inherited methods are callable with `.`** (`dog.describe()` works).
- **A child's method may shadow a parent's method with the same name.** No `override` keyword; no virtual dispatch; the shadow is resolved statically by the **compile-time type** of the receiver.
- **A child's field may not shadow an inherited field**, even with the same type. The parent's storage is already part of the child, so two fields with one name would be ambiguous; rename the child field. Methods may shadow (previous rule).
- **Multiple `enchanting` blocks on a child may call parent methods** with `.` on `@`: `@describe()`.

### Slicing — explicitly forbidden

Passing a derived rune where a parent is expected is a **compile error** in PenguScript:

```coffee
f = (a: Animal) -> void
  io::println(a.name)

d = Dog("rex", "lab")
f(d)                    -- ✗ compile error: expected Animal, got Dog
```

```c++
void f(Animal a);       // taking Animal by value
f(d);                   // would slice
```

To pass a derived value where a parent is expected, use **`ref<Parent>`** (no copy, no slicing):

```coffee
f = (a: ref<Animal>) -> void
  io::println(a.name)

f(ref<Animal>(ref(d)))  -- ✓ explicit upcast; no slicing
```

But note: **`ref<Dog>` is not implicitly `ref<Animal>`**. `ref<Animal>(ref(d))` is the explicit upcast: it creates a `ref<Animal>` view of the `Animal` subobject of `d`. It works because references are non-owning views and the lifetime of `d` outlives the call. If `f` stored the reference somewhere, the compiler would reject it (references cannot be stored in fields). So `ref<Parent>` is safe by construction.

This is stricter than C++, where slicing is silently allowed. It is the price of "safe as V" — and it eliminates the largest class of inheritance bugs.

### Visibility

Everything is public by default. `private` is an opt-in modifier with **realm scope**: it can precede top-level functions, `const`, `static mut`, runes, omens, echoes, seals and free operators, and inside a `rune` or `enchanting` block it can hide a field, constructor or method. Every file belonging to the same realm (including a reopened realm) can use the private symbol; other realms get `E0405`.

```coffee
realm caja

private LIMITE = 100

private normalizar = (x: int) -> int
  ...

rune Cuenta
  private saldo: int

  private constructor(inicial: int)
    @saldo = inicial

enchanting Cuenta
  private mut sumar = (x: int) -> void
    @saldo = @saldo + x

  mostrar = -> int
    @saldo

  mut ingresar = (x: int) -> void
    @.sumar(x)

crear = (inicial: int) -> Cuenta
  Cuenta(normalizar(inicial))
```

From another realm only `caja::crear`, `mostrar` and `ingresar` are usable; `caja::LIMITE`, `normalizar`, the private field, constructor and `sumar` are rejected. `private` is not allowed on `realm` or `destructor` (`E0208`). The `_` prefix remains a style convention and is not required.

### Summary

| Feature | PenguScript | C++20 |
|---------|-------------|-------|
| Struct | `rune` | `struct` |
| Behavior block | `enchanting` | method definitions |
| Inheritance | `rune Dog heir Animal` | `struct Dog : Animal` |
| Instance access | `@field`, `@method()`, `@` alone | `this->field`, `this->method()`, `*this` |
| Constructor | `constructor` | `Dog(...)` |
| Destructor | `destructor` | `~Dog()` |
| Parent constructor call | `parent(...)` (first statement) | initializer list |
| Const method | default | `const` |
| Mut method | `mut name = ...` | non-`const` |
| Field visibility | public by default, `private` within the realm | all public |
| Implicit upcast | **forbidden** | allowed (slicing) |
| Safe upcast | `ref<Parent>(ref(child))` | `static_cast<Parent&>(child)` |

## Omens
---

An **omen** is PenguScript's enumerated and algebraic sum type (ADT). It declares a fixed, named set of variants:

- **Unit-only omens** (no payload data) share a single underlying integer type and compile directly to C++20 `enum class`.
- **Algebraic omens** (where one or more variants carry associated payload data) compile to `std::variant<...>` with internal per-variant structs, zero dynamic allocation, and exhaustive `match` destructuring.

Omens are **scoped**: variants are accessed through the omen name with `::`, and the omen is a distinct type — no implicit conversion to `int`. Unscoped C-style enums are not supported.

### Declaration

```coffee
omen Color
  Red, Green, Blue
```

```c++
enum class Color : int {
  Red, Green, Blue
};
```

Variants may be on one line (comma-separated) or one per line. The two forms are equivalent:

```coffee
omen Color
  Red, Green, Blue

omen Color
  Red
  Green
  Blue
```

The underlying type is `int` by default and can be annotated:

```coffee
omen Color: uint8_t
  Red, Green, Blue
```

```c++
enum class Color : std::uint8_t {
  Red, Green, Blue
};
```

### Values

Variants auto-number from `0`, following C++ rules:

```coffee
omen Color
  Red        -- 0
  Green      -- 1
  Blue       -- 2
```

Explicit values are allowed, and auto-incrementing continues from the last explicit value:

```coffee
omen HttpStatus
  Ok          = 200
  Created                -- 201
  Accepted               -- 202
  NotFound    = 404
  ServerError            -- 405: continues from the previous value
```

If you want a gap, write the value explicitly:

```coffee
omen HttpStatus
  Ok          = 200
  Created     = 201
  Accepted    = 202
  NotFound    = 404
  ServerError = 500
```

Explicit is preferred when values are non-sequential. Auto-increment is fine when values are contiguous. Two variants may share a value (an alias):

```coffee
omen Signal
  Term    = 15
  Sigterm = 15     -- alias, same value
```

### Access

Variants are accessed with `::`. Omens are a **type**, not a value, so `.` is never valid:

```coffee
c = Color::Red
if c == Color::Green
  io::println("green!")
```

The distinction matches realms: `::` is compile-time named access, `.` is runtime value access.

### Casting

An omen value converts to its underlying type with `as`:

```coffee
c = Color::Red
n = c as int              -- 0, safe: int is the underlying type
```

```c++
int n = static_cast<int>(c);
```

Going **from** an integer to an omen is where the danger lives: an arbitrary integer may not correspond to any variant. PenguScript provides two paths:

**Safe conversion** via `Omen::try_from`, which checks against the known variants and returns `Omen?`:

```coffee
c = Color::try_from(1)          -- a Color? holding Color::Green
bad = Color::try_from(99)       -- none
```

```c++
std::optional<Color> Color_try_from(int n) {
  switch (n) {
    case 0: return Color::Red;
    case 1: return Color::Green;
    case 2: return Color::Blue;
    default: return std::nullopt;
  }
}
```

The compiler generates this switch from the variant list — it knows every valid value, including aliases (aliases resolve to the first variant with that value). Use `try_from` whenever the integer comes from outside the program (file, network, user input).

`Omen::from` is the panicking form: it returns `Omen` directly and aborts the process if the integer matches no variant.

```coffee
c = Color::from(1)        -- Color::Green
bad = Color::from(99)     -- panics
```

**Unsafe conversion** via `as` inside `unsafe`, which does an unchecked `static_cast`:

```coffee
unsafe
  c = 1 as Color         -- unchecked; 99 as Color produces a value with no matching variant
```

```c++
Color c = static_cast<Color>(1);
```

Use `as` only when you've already validated the value elsewhere. In safe code, `as Color` is a compile error.

### Flags

A **flags omen** is an omen whose variants are bit positions, intended to be combined with `|`. The `flags` modifier auto-numbers variants as `1 << 0`, `1 << 1`, `1 << 2`, … and generates the bitwise operators.

```coffee
flags omen Permission
  Read, Write, Execute
```

```c++
enum class Permission : int {
  Read    = 1 << 0,
  Write   = 1 << 1,
  Execute = 1 << 2
};

constexpr Permission operator|(Permission a, Permission b) {
  return static_cast<Permission>(std::to_underlying(a) | std::to_underlying(b));
}
constexpr Permission operator&(Permission a, Permission b) {
  return static_cast<Permission>(std::to_underlying(a) & std::to_underlying(b));
}
constexpr Permission operator^(Permission a, Permission b) {
  return static_cast<Permission>(std::to_underlying(a) ^ std::to_underlying(b));
}
constexpr Permission operator~(Permission a) {
  constexpr int all = std::to_underlying(Permission::Read)
                    | std::to_underlying(Permission::Write)
                    | std::to_underlying(Permission::Execute);
  return static_cast<Permission>(all & ~std::to_underlying(a));
}
constexpr Permission& operator|=(Permission& a, Permission b) { return a = a | b; }
constexpr Permission& operator&=(Permission& a, Permission b) { return a = a & b; }

constexpr bool has(Permission self, Permission mask) {
  return (self & mask) == mask;
}
```

Usage:

```coffee
mut perms = Permission::Read | Permission::Write
perms |= Permission::Execute
perms &= ~Permission::Write

if perms.has(Permission::Read)
  io::println("can read")

if perms.has(Permission::Read | Permission::Write)
  io::println("can read and write")
```

Explicit values are allowed in flags too, and follow the same rules as a regular omen:

```coffee
flags omen Permission
  None    = 0
  Read    = 1 << 0
  Write   = 1 << 1
  Execute = 1 << 2
```

The `None = 0` convention is common; it gives you a zero value and lets `~` produce a meaningful complement within the known universe. It is not auto-generated — declare it if you want it. (`None` here is an ordinary variant name; the optional literal is lowercase `none`.)

`flags` combines with the underlying-type annotation:

```coffee
flags omen Permission: uint8_t
  Read, Write, Execute
```

```c++
enum class Permission : std::uint8_t {
  Read    = 1 << 0,
  Write   = 1 << 1,
  Execute = 1 << 2
};
```

The `~` operator's "universe" is computed from the declared variants — bits not declared are never set. This means `~Read` on `Permission` yields `Write | Execute`, not `0xFF..F ~ Read`. That's the safe behavior for flags.

### Algebraic omens (payload variants)

An `omen` may declare variants that carry associated payload types alongside unit variants:

```coffee
omen Shape
  Point
  Circle(double)
  Rect(double, double)

s = Shape::Circle(2.5)
r = Shape::Rect(3.0, 4.0)
p = Shape::Point
```

```c++
#include <variant>

struct Shape {
  struct Point {};
  struct Circle { double _0; };
  struct Rect { double _0; double _1; };
  std::variant<Point, Circle, Rect> _data;
};

const Shape s = Shape{Shape::Circle{2.5}};
const Shape r = Shape{Shape::Rect{3.0, 4.0}};
const Shape p = Shape{Shape::Point{}};
```

Rules for algebraic omens:

- **Zero dynamic overhead:** Variants with payloads compile to `std::variant<...>` with internal structs per variant — no heap allocation, no vtables.
- **No integer underlying type:** Algebraic omens cannot have `: uint8_t`, `flags`, explicit `= 200` values, `as int`, or `try_from(int)` — those apply only to unit-only omens.
- **Destructuring via `match`:** Use `match` to inspect and destructure algebraic omens; the compiler enforces exhaustiveness at compile time (see **Control Flow — `match`**).
- **Copy/Move/Equality:** An algebraic omen is copyable, moveable, and `==`-comparable iff all of its variant payload types are.

### Generic omens

Omens may declare sigil parameters, enabling standard generic sum types such as `Result<T, E>`:

```coffee
omen Result<T, E>
  Ok(T)
  Err(E)

divide = (a: double, b: double) -> Result<double, string>
  if b == 0.0
    Result::Err("division by zero")
  else
    Result::Ok(a / b)
```

```c++
template<typename T, typename E>
struct Result {
  struct Ok { T _0; };
  struct Err { E _0; };
  std::variant<Ok, Err> _data;
};
```

See **Sigils** for generic instantiation and `enchanting Result<T, E>` rules.

### Enchanting

Omens share the `enchanting` mechanism with runes. Methods inside `enchanting OmenName` receive `@` as the current omen value (and can `match @` on algebraic omens):

```coffee
omen Color
  Red, Green, Blue

enchanting Color
  is_warm = -> bool
    @ == Color::Red

  name = -> string
    match @
      when Red   then "red"
      when Green then "green"
      when Blue  then "blue"
```

```c++
enum class Color : int { Red, Green, Blue };

bool Color::is_warm() const {
  return *this == Color::Red;
}

std::string Color::name() const {
  if (*this == Color::Red) return "red";
  if (*this == Color::Green) return "green";
  return "blue";
}
```

Rules:

- **Methods are `const` by default.** Omens are value types; a "mut method" makes no sense (there's nothing to mutate). `mut` before a method name is a compile error inside an omen's `enchanting` block.
- **`@` alone** is the current value. `@ == Color::Red` is idiomatic.
- **No fields.** An omen has no instance state beyond its variant.
- **Associated functions** are methods that do not use `@`; call them on the type: `Color::parse("red")`. They are implicitly const and are declared inside `enchanting` just like other methods. They do not take a receiver value.

### Summary

| Feature | PenguScript | C++20 |
|---------|-------------|-------|
| Declaration | `omen Color` | `enum class Color : int` |
| Algebraic declaration | `omen Shape` with `Circle(double)` | `struct` + `std::variant<...>` |
| Generic declaration | `omen Result<T, E>` | `template<typename T, typename E> struct Result` |
| Underlying type | `omen Color: uint8_t` | `enum class Color : std::uint8_t` |
| Variants | `Red, Green, Blue` | `Red, Green, Blue` |
| Access | `Color::Red` | `Color::Red` |
| Cast to int | `c as int` | `static_cast<int>(c)` |
| Safe cast from int | `Color::try_from(n) -> Color?` | generated `switch` helper |
| Unsafe cast from int | `n as Color` in `unsafe` | `static_cast<Color>(n)` |
| Flags declaration | `flags omen Permission` | `enum class` + operators |
| Bitwise ops | `\|`, `&`, `^`, `~`, `\|=`, `&=` | generated free functions |
| Membership test | `perms.has(Permission::Read)` | generated `has()` |
| Methods | `enchanting Color` | free functions / member definitions |

## Echoes and Seals
---

Two mechanisms define custom types without adding behavior or runtime cost. Together with `rune` and `omen`, they cover every "type definition" the language allows:

| Keyword | What it defines | Runtime cost | Underlying C++ |
|---------|-----------------|--------------|----------------|
| `rune` | struct with fields | layout | `struct` |
| `omen` | enum or algebraic sum type | `int` or `variant` | `enum class` / `std::variant` |
| `echo` | **transparent alias** | **zero** | `using` |
| `seal` | **opaque newtype** | **zero** (wraps a single value) | `struct { T value; }` |

Use `echo` when you want a shorter name for a long type. Use `seal` when you want the compiler to stop you from mixing values that happen to share a representation (meters vs. Celsius, user IDs vs. session tokens, raw strings vs. validated emails).

### Echo — transparent aliases

An echo declares an **alternative name** for an existing type:

```coffee
echo Entity = int
echo Callback = function<(int) -> void>
echo Matrix = vector<vector<double>>

f = (e: Entity) -> Entity
  e * 2

n: int = f(10)      -- OK: Entity and int are the same type
```

```c++
using Entity = int;
using Callback = std::function<void(int)>;
using Matrix = std::vector<std::vector<double>>;
```

Aliases are **fully transparent**. They introduce no new type, no conversion, no safety. They exist only to shorten names and document intent. Two aliases of the same underlying type are interchangeable, and an alias is interchangeable with its target:

```coffee
echo Meters = double
echo Seconds = double

m: Meters = 5.0
s: Seconds = m          -- ✓ compiles: both are double
```

```c++
using Meters = double;
using Seconds = double;

Meters m = 5.0;
Seconds s = m;         // fine, both are double
```

If you want the compiler to prevent `Meters` and `Seconds` from mixing, use `seal`, not `echo`.

Aliases may reference other aliases, runes, omens, or any type expression:

```coffee
echo Handler = function<(ref<string>) -> void>
echo ColorMap = map<string, Color>
echo Points = vector<Point>
```

Recursive or cyclic aliases (`echo A = A`, `echo A = B` with `echo B = A`) are compile errors.

Echoes may be declared inside a realm and imported like any other symbol:

```coffee
realm identifiers
echo Entity = int
echo EntityList = vector<Entity>

-- elsewhere
invoke {Entity, EntityList} from "identifiers"
e: Entity = 42
```

`echo` works inside any file, including the implicit realm of a module. It has no `enchanting` block — an alias has no separate identity to enchant, and adding methods to the underlying type would defeat the point.

### Seal — newtypes

A seal declares a **new type** with a fixed underlying representation:

```coffee
seal UserId = int
seal SessionToken = string
seal Meters = double
seal Celsius = double
```

```c++
struct UserId       { int          value; };
struct SessionToken { std::string  value; };
struct Meters       { double       value; };
struct Celsius      { double       value; };
```

Sealed types are **opaque**: `UserId` and `int` are not interchangeable, and `Meters` and `Celsius` are not interchangeable — even though both wrap a `double`. This is the safety win that `echo` cannot provide:

```coffee
seal Meters = double
seal Celsius = double

m = Meters(100.0)
c: Celsius = m            -- ✗ compile error
c2 = Celsius(m as double) -- ✓ explicit: unwrap then wrap
```

**Construction** wraps the underlying value. The constructor is generated automatically from the seal declaration — no need to write it:

```coffee
id    = UserId(42)
token = SessionToken("abc123")
d     = Meters(100.0)
```

```c++
UserId       id    = UserId{42};
SessionToken token = SessionToken{"abc123"};
Meters       d     = Meters{100.0};
```

There is no `try_from` for construction. A seal wraps *any* value of its underlying type with no check — there is nothing that could fail.

**Unwrapping** uses `as`, and is always safe (no `unsafe` needed):

```coffee
n: int    = id as int
s: string = token as string
x: double = d as double
```

```c++
int         n = id.value;
std::string s = token.value;
double      x = d.value;
```

Unwrapping always succeeds because seals have no invariants — they wrap exactly one value, and the underlying type holds every possible value the seal could hold.

**Default operators are not inherited.** `Meters + Meters` is a compile error; you have to unwrap and rewrap explicitly, or add methods via `enchanting`:

```coffee
a = Meters(100.0)
b = Meters(50.0)
c = a + b                   -- ✗ compile error
c = Meters((a as double) + (b as double))   -- ✓
```

This is deliberate: meters and Celsius both wrap `double`, but `Meters(30.0) + Meters(50.0)` should produce `Meters(80.0)`, not `80.0`. Operators are opt-in through `enchanting`.

Seals may be declared inside a realm and imported like any other symbol.

### Enchanting seals

A seal may have one or more `enchanting` blocks that add methods. Inside any method, `@` is the **underlying value**, not "the wrapper":

```coffee
seal Meters = double

enchanting Meters
  add = (other: Meters) -> Meters
    Meters(@ + (other as double))

  to_feet = -> double
    @ * 3.28084

  describe = -> string
    "#{@} m"
```

```c++
struct Meters { double value; };

Meters Meters::add(Meters other) const {
  return Meters{this->value + other.value};
}

double Meters::to_feet() const {
  return this->value * 3.28084;
}

std::string Meters::describe() const {
  return std::format("{} m", this->value);
}
```

Rules:

- **`@` is the underlying value.** `@ * 3.28084` is `double * double`. `Meters(@ + ...)` wraps the result back.
- **Methods are `const` by default.** `mut` before a method name makes it non-`const` (rare for seals, but possible if the underlying type is a mutable container).
- **No fields.** Seals wrap exactly one value.
- **Copy and Move follow the underlying type.** A seal over a copyable type is copyable; a seal over a move-only type is move-only.
- **No inheritance.** `rune X heir Y` cannot target a seal, and a seal cannot inherit from anything.
- **No `try_from` is generated.** Seals never fail to construct. If you need invariants (a "positive int", a "validated email"), use a `rune` with a constructor that panics on invalid input.

### Generic echoes and seals

Echoes and seals may take sigils, just like runes:

```coffee
echo Stack<T> = vector<T>
seal Id<T> = int

enchanting Id<T>
  doble = -> int
    (@ as int) * 2

id = Id<int>(7)               -- explicit instantiation
n: int = id as int
```

```c++
template<typename T> using Stack = std::vector<T>;
template<typename T> struct Id { int value; };

auto id = Id<int>{7};
int n = id.value;
```

- The sigil parameters are declared after the name: `echo Stack<T> = ...`, `seal Id<T> = ...`.
- The target may use the sigils: `echo Pair<T> = tuple<T, T>`.
- `enchanting Id<T>` must repeat the same sigils as the seal declaration.
- A seal target may be a concrete type (`seal Id<T> = int`) or another generic type. **Estado en 0.1.0:** un objetivo que sea exactamente el sigil (`seal Wrapper<T> = T`) todavía no está implementado; usa un objetivo concreto e instanciación explícita.
- A generic seal follows the same rules as a non-generic one: no fields, no inheritance, no generated `try_from`, and no implicit operator inheritance.

### Limitations (v0.4.0)

- **No transitive seal unwrapping.** `A as C` where `A` wraps `B` and `B` wraps `C` requires `A as B as C` (or, more likely, is a design smell).
- **No seal-to-seal casting with `as`.** `m as Celsius` is a compile error; you must go through the underlying type (`Celsius(m as double)`). This is intentional: it forces the conversion to be visible.

## Enchanting built-in types

The `enchanting` block also accepts a **type pattern** instead of a rune name.
This is how `std` modules add methods to built-in types without the compiler
knowing anything about them:

```pengu
-- std/string.pengu
realm string

enchanting string
  starts_with = (prefijo: string) -> bool
    prefijo in @

  compare = (otro: string) -> int
    if @ < otro then -1 else if @ > otro then 1 else 0
```

Then a program that imports the module gets those methods on any `string`:

```pengu
invoke "std/string"

main = ->
  saludo = "hola mundo"
  if saludo.starts_with("hola")
    io::println("empieza bien")
```

Rules:

- **Explicit imports.** A type only gains methods from the modules the file
  imports. There is no global table of hidden methods: if `std/string` is not
  imported, `"x".compare("y")` is an error (`E0506`).
- **The pattern is the key.** Methods are registered by base type and arity:
  `string/0`, `vector/1`, `map/2`, `array/1`, `pair/2`, `tuple/2`, `tuple/3`.
  `enchanting array<T>` omits the size; the receiver is `std::array<T, N>`.
- **`@` is the receiver**, exactly like in a rune. `mut` methods take the
  receiver by reference and require a `mut` binding at the call site (`E0406`).
  `mut` is only allowed on reference-like targets (containers), not on
  primitives by value (`E0710`).
- **Overloads are allowed** when they differ in arity or parameter types
  (`compare = (otro: string) -> int` and `compare = (otro: string, ignorar: bool)
  -> int`). Two methods with the same signature are rejected (`E0707`).
- **Precedence:** a method on an imported enchanted type wins over the
  compiler's built-in member table, and a module's own methods win over
  imported ones. Two imports offering the same method for the same arguments is
  an ambiguity error (`E0708`).
- **No operators.** Built-in types cannot add operators through `enchanting`
  (`E0706`); operators stay on runes, omens and seals.
- The target must be a known type pattern. `enchanting strin` is an error with
  a suggestion (`E0709`), and a wrong arity is `E0711`.

### The collection modules

| Module | Adds to |
|--------|---------|
| `std/string` | `compare`, `is_empty`, `starts_with`, `ends_with`, `contains`, `find`, `trim`, `to_upper`, `to_lower`, `split`, `repeat`, `get`, `mut pop`. |
| `std/vector` | `is_empty`, `first`, `last`, `index_of`, `contains`, `join`, `mut reverse`, `mut sort`. |
| `std/array` | `is_empty`, `first`, `last`, `index_of`, `contains`. |
| `std/map` | `is_empty`, `contains_key`, `keys_list`, `values_list`. |
| `std/set` | `is_empty`, `contains`, `to_vector`, `union`, `intersection`, `difference`, `symmetric_difference`, `is_subset`. |
| `std/optional` | `is_empty`, `or_else`, `filter`, `to_vector`. |
| `std/pair` | `swap`, `to_tuple`. |
| `std/tuple` | `len`, `swap`, `to_pair`, `third` (for 3-tuples). |
| `std/int` | `abs`, `min`, `max`, `clamp`, `is_even`, `is_odd`, `sign`, `to_double`. |
| `std/double` | `abs`, `min`, `max`, `clamp`, `to_int`. |
| `std/ordering` | `then`. |
| `std/memory` | `unique<T>`/`shared<T>`: `get`, `mut set`; `weak<T>`: `is_alive`. `raw<T>` no se puede enhechizar. |
| `std/int`, `std/double` | `abs`, `min`, `max`, `clamp`; en `int`, además `is_even`, `is_odd`, `sign`, `to_double`; en `double`, `to_int`. |

Note: `to_upper` and `to_lower` from `std/string` are ASCII-only; they do not
change `ü`, `ñ` or any other non-ASCII letter.

### Limitations (v0.4.0)

- `raw<T>` cannot be enchanted: its uses belong to `unsafe` code. `unique<T>` and
  `shared<T>` can be enchanted and `@` is the pointee; `weak<T>` exposes the
  pointer itself (`@.lock()`), so `mut` methods are rejected (E0710).
- An enchanted method cannot be used as a value (`x.compare` without a call)
  unless it has a single overload.
- Methods added by `enchanting` are visible only to code that imports the
  module that declares them.

## Asynchronous functions

`async` marks a function, method or lambda whose result is a `future<T>`;
`await` unwraps it back to `T`. There is no implicit awaiting: the keyword is
part of the language, not an inference rule.

```pengu
invoke "std/io"

async fetch = (name: string) -> string
  await pause(2)
  "valor de #{name}"

async pause = (ticks: int) -> void
  io::println("esperando #{ticks}")

async main = -> int
  primero = await fetch("uno")
  io::println(primero)
  0
```

### Rules

| Rule | What happens |
|------|--------------|
| `async f = (…) -> T` | `f` has type `(…) -> future<T>`; the body still yields `T` |
| `await e` | `e` must be a `future<T>`; the expression has type `T` |
| `await` outside `async` | E0516 `await_outside_async` |
| `async` where it cannot apply | E0517 `async_not_allowed` (operators, fields, non-functions) |
| `ref<T>` alive across `await` | E0606 `borrow_across_await`: a borrow cannot cross a suspension point |
| `await` of a non-future | E0501 type mismatch naming `future<T>` |
| `--target cpp` | `async` devuelve `Task<T>`; `await` llama a `.get()` y la ejecución es eager |

`future<T>` can be named in annotations, so a future can be stored and awaited
later:

```pengu
pendiente: future<int> = compute(21)
resultado: int = await pendiente
```

`await` binds like a strong prefix followed by a postfix chain: `await f(x).total`
awaits the member access, and `await a + b` is `(await a) + b`. Inside a
comprehension, a `match`, an `if` used as a value or a `do` block, the
intermediate block becomes an async IIFE, so an `await` in any branch keeps
working:

```pengu
valor = match modo
  when Modo::Rapido then await work(1)
  else
    await work(2)
```

An `async main` is allowed: the JavaScript launcher awaits it with top-level
`await`, so the process exits with its return value as usual.

## Host objects (browser APIs)

`std/js/*` describes objects that only exist in a JavaScript host. The `host`
declaration is the only new construct, and it compiles in `--target js` only:
using any `std/js/*` module with `--target cpp` reports **E0518**.

```pengu
invoke "std/js/types"
invoke "std/js/dom"

main = ->
  document.title = "Hola"            -- `mut` in the host block: writable
  mut lienzo = document.createElement("canvas") as js::HTMLCanvasElement
  lienzo.width = 320
```

| Piece | Shape | Notes |
| --- | --- | --- |
| `host js::Thing` | members + `constructor(...)` | The `js::` prefix is mandatory (E0208). |
| `mut name: T` | writable property | Without `mut` it is read-only (E0406). |
| `name: (params) -> T` | method | Also `name: (params) -> T` inside a block. |
| `static name: ...` | static member | `js::URL::createObjectURL(x)`. |
| `heir js::Base` | host inheritance | Members are visible through the chain. |
| `host global document: js::Document` | global object | Used unqualified. |
| `host namespace Math` | global namespace | `Math::max(1.0, 2.0)`. |
| `echo js::String = string` | alias | Native literals pass without conversion. |

Host values are references: they are never cloned, never boxed in `any`, and
`new`/method calls are emitted as written. Casting between host types is
always allowed (`as js::HTMLCanvasElement`) because the browser owns the real
type; the compiler trusts the programmer, like it does with `unsafe`.

## Type Conversions
---

PenguScript has one cast operator with two checking modes, plus two checked conversion helpers:

| Form | Verification | Requires `unsafe` | Returns |
|------|--------------|:-----------------:|---------|
| `x as T` | **compile-time** (lossless only) | no | `T` |
| `x as T` inside `unsafe` | none (C-style) | **yes** | `T` |
| `T::try_from(x)` | runtime | no | `T?` |
| `T::from(x)` | runtime (panics on failure) | no | `T` |

The rule is simple: **safe casts are `as`; dangerous casts are the same `as` inside `unsafe`; anything that may fail at runtime uses `try_from` or `from`.** There is no `unsafe as` keyword.

### Literals take the expected type

A literal is not a value of one fixed type: it adapts to where it is used, as
long as its value fits. That keeps C bindings readable.

```coffee
color = Color(255, 0, 0, 255)     -- fields are uint8_t: no ::from needed
half  = Fade(color, 0.5)          -- 0.5 is a double literal, the parameter is float
estado = SetWindowState(FLAG)     -- const FLAG: int = 0x40, parameter uint32_t
```

```c++
Color color = Color{255, 0, 0, 255};
Color half  = Fade(color, 0.5);
SetWindowState(FLAG);
```

The rule covers **integer literals** (they fit any integer type whose range
contains the value), **decimal literals** (they fit `float`, `double` and
`long double`) and **`const` values whose value is known at compile time**.

A `mut` variable, a parameter or any value computed at run time is **not** a
literal: `pinta(n)` with `n: int` still needs `uint32_t::from(n)`. Out-of-range
literals (`Color(256, …)`) and negative literals passed to an unsigned type
are errors.

### Safe casts — `as`

`as` is accepted by the compiler only when the conversion is **guaranteed lossless and defined** — no data loss, no UB. Anything else requires an `unsafe` block or function (or a checked helper).

```coffee
i8:  int8_t  = 42
i16: int16_t = i8 as int16_t          -- ✓ widening signed
u8:  uint8_t = 200
u16: uint16_t = u8 as uint16_t        -- ✓ widening unsigned
s16: int16_t = u8 as int16_t          -- ✓ uint8_t fits in int16_t

f:   float   = i16 as float           -- ✓ int -> float (may lose precision)
d:   double  = f as double            -- ✓ float -> double (lossless)
```

```c++
std::int8_t  i8  = 42;
std::int16_t i16 = static_cast<std::int16_t>(i8);
std::uint8_t u8  = 200;
std::uint16_t u16 = static_cast<std::uint16_t>(u8);
std::int16_t s16 = static_cast<std::int16_t>(u8);
float  f = static_cast<float>(i16);
double d = static_cast<double>(f);
```

The safe `as` accepts:

- **Same type** → trivial.
- **Widening integers**: `int8_t → int16_t → int32_t → int64_t`, and similarly for unsigned.
- **Unsigned to wider signed**: `uint8_t → int16_t`, `uint16_t → int32_t`, `uint32_t → int64_t`.
- **`float` to `double`**.
- **Any integer to `float` or `double`**. This is the one lossy-but-safe direction: no UB, no out-of-range wrap, but precision may be lost for large values (above 2²⁴ for `float`, above 2⁵³ for `double`). Documented, not prevented — the same policy Rust uses.
- **Seal unwrap**: `UserId → int`, `Meters → double`.
- **Omen to its exact underlying**: `Color → int` only when `int` is the declared underlying type.
- `char` and `bool` are **not** integers; conversions to/from integer types require `unsafe`.

That is the full whitelist. Narrowing, sign changes, float-to-int, `char ↔ int`, and `bool ↔ int` are **not** safe `as`.

### Unsafe casts — `as` inside `unsafe`

The dangerous conversions require an `unsafe` block or function. The same `as` operator is used; the compiler switches to an unchecked `static_cast` and performs no range check. The programmer asserts the value is representable:

```coffee
unsafe
  n:  int32_t  = big_int64 as int32_t          -- truncates; wrap-around if out of range
  f:  float    = d as float                    -- loses precision
  i:  int      = d as int                      -- truncates toward zero; UB if out of range
  u:  uint32_t = neg as uint32_t               -- negative wraps to a huge positive
  c:  Color    = 1 as Color                    -- unchecked: 1 may not be a declared variant
```

```c++
std::int32_t  n = static_cast<std::int32_t>(big_int64);
float         f = static_cast<float>(d);
int           i = static_cast<int>(d);
std::uint32_t u = static_cast<std::uint32_t>(neg);
Color         c = static_cast<Color>(1);
```

Always comment why the cast is safe:

```coffee
unsafe
  -- safe: idx is bounds-checked above; #arr < 2^31
  i: int32_t = idx as int32_t
```

### Checked casts — `T::try_from(x)` and `T::from(x)`

When the conversion may fail at runtime, use the checked helpers. `try_from` returns `T?`; `from` panics on failure.

**Numeric narrowing** — the canonical case:

```coffee
big: int64_t = 5000000000

maybe = int32_t::try_from(big)     -- none (too big)
small: int32_t = 42
ok    = int32_t::try_from(small)   -- int32_t? holding 42
```

```c++
std::optional<std::int32_t> maybe = int32_t_try_from(big);
std::optional<std::int32_t> ok    = int32_t_try_from(small);
```

**Float to int** — checked for range, truncates toward zero:

```coffee
d = 3.7
n = int::try_from(d)               -- int? holding 3: truncated, in range
bad = int::try_from(1e20)          -- none (out of range for int)
```

**String parsing** — the other checked direction:

```coffee
maybe = int::try_from("42")        -- int? holding 42
bad   = int::try_from("hello")     -- none

n = int::from("42")                -- 42
bad = int::from("hello")           -- panics
```

**Enum from int** — checked against the declared variant list:

```coffee
c = Color::try_from(1)             -- Color? holding Color::Green
bad = Color::try_from(99)          -- none
```

`T::try_from` and `T::from` are generated only for conversions that can actually fail: narrowing, sign change of the same width, `double → float`, float → int, string → number, and int → omen. A `try_from` for a conversion that can never fail is not generated; use `as` instead. They never require `unsafe` — that is their purpose.

`T::from(x)` panics on failure. The generated `main` catches the panic, flushes output, prints `panic: ...`, and exits with code 1; it is not propagated to user code. Same behavior as `arr[i]` on out-of-bounds.

### Conversion matrix — what to use when

| From → To | `as` | `as` in `unsafe` | `try_from` / `from` |
|-----------|:----:|:----------------:|:-------------------:|
| Widening int | ✅ | — | — |
| Narrowing int | ✗ | ✅ | ✅ |
| Signed ↔ unsigned (same width) | ✗ | ✅ | ✅ |
| Unsigned → wider signed | ✅ | — | — |
| Int → float / double | ✅ | — | — |
| float → double | ✅ | — | — |
| double → float | ✗ | ✅ | ✅ |
| Float / double → int | ✗ | ✅ | ✅ |
| `char ↔ int` | ✗ | ✅ | — |
| `bool ↔ int` | ✗ | ✅ | — |
| `nullptr` → `raw<T>` | ✅ | — | — |
| Seal construct | — | — | `SealName(x)` |
| Seal unwrap | ✅ | — | — |
| Seal → seal | ✗ | ✗ | ✗ (go through underlying) |
| Omen → its exact underlying | ✅ | — | — |
| Omen → other integer | ✗ | ✅ | — |
| Int → omen | ✗ | ✅ | ✅ |
| String → number | ✗ | ✗ | ✅ |
| Number → string | — | — | — (use `"#{x}"`) |

### Summary

| Operation | Syntax | Requires `unsafe` | Returns |
|-----------|--------|:-----------------:|---------|
| Safe cast | `x as T` | no | `T` |
| Dangerous cast | `x as T` inside `unsafe` | **yes** | `T` |
| Checked cast | `T::try_from(x)` | no | `T?` |
| Checked cast (panics) | `T::from(x)` | no | `T` |
| Seal construct | `SealName(x)` | no | `SealName` |
| Seal unwrap | `s as T` | no | `T` |
| Enum → int | `e as int` | no | `int` |
| Int → enum (checked) | `Omen::try_from(n)` | no | `Omen?` |

## Sigils
---

A **sigil** is a generic type parameter. Sigils are **static**: they monomorphize at compile time, exactly like C++ templates. There is no runtime dispatch, no boxing, and no type erasure — each instantiation produces a distinct C++ type.

Sigils may appear on functions, runes, omens, echoes, and seals. They are declared between `<` and `>` directly after the name:

```coffee
identity = <T>(x: T) -> T
  x
```

### Generic functions

```coffee
identity = <T>(x: T) -> T
  x

pair = <A, B>(a: A, b: B) -> tuple<A, B>
  (a, b)

swap = <T>(mut a: T, mut b: T) -> void
  temp = a
  a = b
  b = temp
```

```c++
template<typename T>
T identity(T x) {
  return x;
}

template<typename A, typename B>
std::tuple<A, B> pair(A a, B b) {
  return {a, b};
}

template<typename T>
void swap(T& a, T& b) {
  T temp = a;
  a = b;
  b = temp;
}
```

### Generic runes

A generic rune declares its sigils on the same line as the rune name. Every `enchanting` block targeting a generic rune must **repeat the sigil list**:

```coffee
rune Box<T>
  value: T

  constructor(v: T)
    @value = v

enchanting Box<T>
  get = -> ref<T>
    ref(@value)

  mut set = (v: T) -> void
    @value = v
```

```c++
template<typename T>
struct Box {
  T value;
  Box(T v) : value(v) {}
  const T& get() const;
  void set(T v);
};

template<typename T>
const T& Box<T>::get() const {
  return value;
}

template<typename T>
void Box<T>::set(T v) {
  value = v;
}
```

Construction infers the sigil from the argument, or accepts an explicit one:

```coffee
b = Box(42)           -- infers Box<int>
c = Box("hello")      -- infers Box<string>
d = Box<int>(42)      -- explicit
```

```c++
auto b = Box{42};
auto c = Box{std::string{"hello"}};
auto d = Box<int>{42};
```

### Generic echoes and seals

Sigils may also appear on `echo` and `seal`. They are transparent in use — inference works exactly like runes:

```coffee
echo Pair<T> = tuple<T, T>
echo Map<T> = map<string, T>

seal Id<T> = int

id = Id<int>(7)       -- instanciación explícita
n: int = id as int
```

```c++
template<typename T>
using Pair = std::tuple<T, T>;

template<typename T>
using Map = std::map<std::string, T>;

template<typename T>
struct Id { int value; };

auto id = Id<int>{7};
int n = id.value;
```

### Generic omens

Omens may declare sigil parameters to define generic algebraic sum types such as `Result<T, E>`. Just like generic runes, every `enchanting` block on a generic omen must repeat the sigil list:

```coffee
omen Result<T, E>
  Ok(T)
  Err(E)

enchanting Result<T, E>
  is_ok = -> bool
    match @
      when Ok(_)  then true
      when Err(_) then false
```

```c++
template<typename T, typename E>
struct Result {
  struct Ok  { T _0; };
  struct Err { E _0; };
  std::variant<Ok, Err> _data;

  bool is_ok() const;
};

template<typename T, typename E>
bool Result<T, E>::is_ok() const {
  return std::holds_alternative<Ok>(_data);
}
```

When a variant constructor only determines a subset of the omen's sigils (e.g. `Result::Ok(42)` does not determine `E`), provide the target type via annotation or explicit instantiation: `res: Result<int, string> = Result::Ok(42)` or `Result<int, string>::Ok(42)`.

### Sigil inference

Sigils are inferred from argument types using C++20 template argument deduction rules:

```coffee
x = identity(42)          -- T = int
y = pair(1, "hi")         -- A = int, B = string
b = Box(3.14)             -- T = double
```

When a sigil appears **only in the return type**, inference fails and the caller must pass it explicitly:

```coffee
make_vector = <T>() -> vector<T>
  []

nums = make_vector<int>()     -- ✓ explicit
bad  = make_vector()          -- ✗ cannot infer T
```

Explicit instantiation is always allowed, even when inference would succeed:

```coffee
nums = make_vector<int>()
s    = identity<string>("hi")
```

### Constraints — `needs`

Without a constraint, the compiler only reports an error if an operation used in the body is unavailable **in some instantiation**. That's duck typing — flexible, but errors point at the operator, not at the sigil.

A `needs` clause makes the requirement explicit. It does **not** add dispatch or vtables — it only documents what the body already assumes, and produces a targeted error when an instantiation doesn't satisfy it:

```coffee
find_min = <T needs Ord, Copy>(items: ref<vector<T>>) -> T?
  if #items == 0
    none
  else
    mut min = items[0]
    for x in items
      if x < min
        min = x
    min
```

Built-in constraints (structural, not nominal):

| Constraint | What `T` must support |
|------------|-----------------------|
| `Eq` | `==`, `!=` |
| `Ord` | `<`, `<=`, `>`, `>=` (implies `Eq`) |
| `Hash` | a compiler-synthesized hash: primitives, `string`, omens, tuples, runes whose fields are Hash, and seals over a Hash underlying |
| `Copy` | copy construction and assignment |
| `Move` | move construction and assignment |
| `Default` | zero-argument construction |
| `Numeric` | `+`, `-`, `*`, `/`, `%`, unary `-` |
| `Floating` | `Numeric` plus `sqrt()`, `abs()`, `is_nan()`, … |
| `Display` | string formatting via interpolation `#{}` |
| `Into<U>` | convertible to `U` via `as` |
| `From<U>` | constructible from `U` via `T::from` |

Multiple constraints are comma-separated:

```coffee
describe = <T needs Ord, Display>(x: T) -> string
  "#{x} is comparable and printable"
```

The built-in constraints are checked **at instantiation**, not at declaration. A rune satisfies a built-in constraint structurally — if it has the required operations via `enchanting`, it satisfies the constraint. There is no `inscribe Copy for Foo` declaration for built-ins. If the operations exist, the constraint is satisfied; if not, the compiler reports which operation is missing:

```
error: `Point` does not satisfy `Ord` required by `find_min`
  → `Point` has no `<` operator
  → add `<` via `enchanting Point` or use a different type
```

### Generic inheritance

A rune may inherit from a generic rune, passing its own sigils along or instantiating with concrete types:

```coffee
rune Animal<T>
  name: T

rune Dog heir Animal<string>
  breed: string

rune Container<T> heir Animal<T>
  payload: T
```

```c++
template<typename T>
struct Animal { T name; };

struct Dog : Animal<std::string> { std::string breed; };

template<typename T>
struct Container : Animal<T> { T payload; };
```

A child may **not** inherit from an uninstantiated generic: `rune Dog heir Animal` is a compile error. The parent must be fully instantiated, same rule as C++.

### Limitations (v0.4.0)

- **Conceptos de usuario.** `needs` acepta también conceptos declarados con `glyph Nombre<T>` y satisfechos mediante `inscribe Concepto for Rune`. En esta versión `inscribe` solo admite runes, los requisitos son métodos sin `mut` ni operadores, los conceptos tienen un único sigilo objetivo y no se admiten implementaciones genéricas que no sean las del propio rune genérico.
- **No default sigils.** `<T = int>` is not supported.
- **No variadic sigils.** `<...Ts>` is not supported.
- **No higher-kinded sigils.** `<F<T>>` is not supported.
- **No specialization.** Every instantiation uses the same template body.

#### User-defined concepts (`glyph` / `inscribe`)

A glyph names the methods a type must provide. `inscribe` implements those methods on a rune; `needs` then accepts the glyph as a constraint. Concept methods are callable inside generic bodies whose signature requires the glyph. A glyph may compose other built-in capabilities or concepts with `needs`:

```coffee
glyph Mostrable<T>
  mostrar = -> string

glyph Ficha<T> needs Mostrable
  etiqueta = -> string

rune Punto
  x: int
  y: int

inscribe Mostrable for Punto
  mostrar = -> string
    "(#{@.x}, #{@.y})"

inscribe Ficha for Punto
  etiqueta = -> string
    "Punto " + @.mostrar()

presentar = <T needs Mostrable>(x: T) -> string
  "Mostrable: " + x.mostrar()
```

Rules:

- `glyph Nombre<T>` has one target sigil `T`; its indented body declares method signatures `nombre = (params) -> result`. Requirements are checked against the `inscribe` method names, `mut` receiver flag and parameter/result types.
- `inscribe Concepto for Rune` adds the required methods to the rune. Missing or mismatched requirements, extra methods or an unknown glyph are `E0521`.
- An instantiation with a type that has no `inscribe` for the glyph is `E0513` (with a note showing the `inscribe` to add). Imported concepts qualify with `alias::Concepto` in `needs` and `inscribe`.
- Concept requirements cannot be `mut` or operators in this version (`E0208`); `inscribe` supports runes, not seals, omens or built-ins. A generic rune's `inscribe` uses the rune's sigils.
- The backend emits the `inscribe` methods like `enchanting` methods; generic calls resolve to the concrete rune method in C++ and through the runtime method table in JavaScript.

### Summary

| Feature | PenguScript | C++20 |
|---------|-------------|-------|
| Function sigil | `f = <T>(x: T) -> T` | `template<typename T> T f(T x)` |
| Rune sigil | `rune Box<T>` | `template<typename T> struct Box` |
| Omen sigil | `omen Result<T, E>` | `template<typename T, typename E> struct Result` |
| Enchanting sigil | `enchanting Box<T>` / `enchanting Result<T, E>` | `template<typename T>` on each member |
| Echo sigil | `echo Pair<T> = tuple<T, T>` | `template<typename T> using Pair = …` |
| Seal sigil | `seal Id<T> = int` | `template<typename T> struct Id` |
| Explicit instantiation | `make_vector<int>()` | `make_vector<int>()` |
| Inference | `identity(42)` | `identity(42)` |
| Constraint | `<T needs Ord>` | `template<std::totally_ordered T>` |
| Multiple constraints | `<T needs Ord, Display>` | `template<...> requires ...` |

### Estado en 0.1.0

El compilador ya implementa sigilos en funciones, runes, omens, echoes y
seals, con instanciación explícita (`identity<int>(42)`,
`Resultado<int>::Ok(5)`, `Caja<int>(7)`) e inferencia desde los
argumentos (`identity(42)`). Dentro del cuerpo de una declaración
genérica, `T` es un tipo opaco: la operación concreta la valida C++ al
instanciar.

Las restricciones `needs` se comprueban al instanciar contra los tipos
primitivos y contenedores conocidos (`Numeric`, `Floating`, `Ord`, `Eq`,
`Hash`, `Copy`, `Move`, `Default`, `Display`); para runes y omens
definidos por el usuario se confía en el compilador de C++.

## Operators
---

Operators are declared inside `enchanting` blocks with the `operator` keyword. They are **methods** — same `@` access, same `mut`/`const` rules — but bound to a symbol instead of a name. Every operator has a well-known arity and return type; the compiler checks both.

Operator overloading exists so that user-defined types can behave like the built-in ones. `Meters + Meters` should produce `Meters`, not `double`. `Point == Point` should compare coordinates, not addresses.

### Declaration

An operator is declared with `operator` and the symbol, followed by `= (params) -> ret`. The arity determines whether it is unary or binary.

```coffee
rune Point
  x: double
  y: double

enchanting Point
  operator + = (other: Point) -> Point
    Point(@x + other.x, @y + other.y)

  operator - = (other: Point) -> Point
    Point(@x - other.x, @y - other.y)

  operator - = -> Point                    -- unary minus (0 args)
    Point(-@x, -@y)

  mut operator += = (other: Point) -> void
    @x += other.x
    @y += other.y
```

```c++
struct Point {
  double x;
  double y;
  Point operator+(Point other) const;
  Point operator-(Point other) const;
  Point operator-() const;
  void operator+=(Point other);
};

Point Point::operator+(Point other) const {
  return Point{this->x + other.x, this->y + other.y};
}

Point Point::operator-(Point other) const {
  return Point{this->x - other.x, this->y - other.y};
}

Point Point::operator-() const {
  return Point{-this->x, -this->y};
}

void Point::operator+=(Point other) {
  this->x += other.x;
  this->y += other.y;
}
```

Rules:

- **Binary operators take exactly one parameter.** `enchanting T { operator OP = (other: U) }` defines `T OP U`.
- **Unary operators take no parameters.** `operator - = -> T` defines `-t`.
- **Operators are `const` by default.** They cannot write `@field`.
- **`mut operator` makes the method non-`const`.** Required for `+=`, `-=`, `[] =`, etc.
- **Return types are fixed by the operator**, not inferred (see the table below). The compiler rejects mismatched returns.
- **No `@` in free operators.** Free operators (below) use their parameter names explicitly.

### Supported operators

| Category | Operator | Arity | Return type | Codegen |
|----------|----------|:-----:|-------------|---------|
| Arithmetic | `+` `-` `*` `/` `%` | binary | `T` (same as receiver) | `operator+` etc. |
| Arithmetic | `-` `+` | unary | `T` | `operator-`, `operator+` |
| Bitwise | `&` `\|` `^` `<<` `>>` | binary | `T` | `operator&` etc. |
| Bitwise | `~` | unary | `T` | `operator~` |
| Comparison | `==` `!=` | binary | `bool` | `operator==`, `operator!=` |
| Comparison | `<` `<=` `>` `>=` | binary | `bool` | `operator<` etc. |
| Spaceship | `<=>` | binary | `Ordering` | `operator<=>` |
| Compound | `+=` `-=` `*=` `/=` `%=` | binary | `void` | `operator+=` etc. |
| Compound | `&=` `\|=` `^=` `<<=` `>>=` | binary | `void` | `operator&=` etc. |
| Index | `[]` | 1+ args | `ref<V>` (const form) / `mut ref<V>` (mut form) | `operator[]` |
| Call | `()` | 0+ args | user-defined | `operator()` |

The return type is **not inferred**. `operator + = (other: Point) -> int` is a compile error; the compiler requires the return type to be the receiver type. Same for comparison (`bool`), compound (`void`), and spaceship (`Ordering`).

**Not overloadable** (deliberately):

- `=` — copy assignment is C++ default; overloading it silently breaks move semantics. Use `constructor(mut other: ref<T>)` for explicit copy if needed (future feature).
- `&&`, `||`, `!` — reserved for `bool`. The keywords `and`, `or`, `not` are not user-extensible.
- `++`, `--` — no such operators in PenguScript.
- `as` — conversion is handled by `## Type Conversions`; use `T::from` / `try_from` where they exist.
- `&` (address-of), `*` (deref) — reserved for `raw<T>` / pointers.
- `->` — no arrow operator.
- `new`, `delete` — no such operators.

### Symmetric operators — free form

The `enchanting` form defines `T OP U` where `T` is the receiver. For the reverse (`U OP T`), declare a **free operator** at file scope:

```coffee
-- in the same file as Point

operator + = (a: int, b: Point) -> Point
  Point(a + b.x, a + b.y)

operator * = (a: double, b: Point) -> Point
  Point(a * b.x, a * b.y)
```

```c++
Point operator+(int a, Point b) {
  return Point{a + b.x, a + b.y};
}

Point operator*(double a, Point b) {
  return Point{a * b.x, a * b.y};
}
```

Free operators follow the same rules as `enchanting` operators (return types fixed, no `@`), but they are **not methods** — they are top-level functions and can have any parameter types, as long as one is a user-defined rune or seal.

If both `enchanting T { operator OP }` and a free `operator OP` with the same first parameter `T` exist, that's a **redefinition error**.

### Comparison operators and `<=>`

Comparison needs special care. In C++20, `a != b` can be rewritten as `!(a == b)`, and `operator<=>` provides `<`, `<=`, `>`, `>=`. It does **not** synthesize `operator==` from `<=>`, so the compiler emits one when the user declares `<=>`.

**Define `==` only** — the compiler emits `operator==`, and `!=` works through the C++20 rewrite:

```coffee
enchanting Point
  operator == = (other: Point) -> bool
    @x == other.x and @y == other.y
```

```c++
struct Point {
  double x;
  double y;
  bool operator==(Point other) const;
  // p != q is rewritten as !(p == q)
};
```

**Define `<=>`** — the compiler emits `operator<=>` plus a synthesized `operator==`; all six comparisons work:

```coffee
enchanting Point
  operator <=> = (other: Point) -> Ordering
    if @x != other.x
      @x <=> other.x
    else
      @y <=> other.y
```

```c++
struct Point {
  double x;
  double y;
  std::partial_ordering operator<=>(Point other) const;
  bool operator==(Point other) const;   // synthesized from <=> by the compiler
};
```

`Ordering` is PenguScript's name for `std::strong_ordering` / `std::weak_ordering` / `std::partial_ordering` (the compiler picks the strictest one that matches the fields). See *Ordering* below.

**Define all four explicitly** — allowed but discouraged. If you define `==`, `!=`, `<`, `<=`, `>`, `>=` manually, `<=>` is not required. This is for cases where the comparison order differs from the equality order.

If both `==` and `<=>` are declared, both are used — `<=>` generates the ordered comparisons, `==` generates equality. This is the C++20 default and needs no special syntax.

If only `==` is declared and `<=>` is missing, `<` and friends are unavailable on the type. Comparison with `<` is then a compile error.

### Compound operators

A compound operator (`+=`, `-=`, etc.) must be declared explicitly. The compiler does **not** auto-derive `+=` from `+`:

```coffee
enchanting Point
  mut operator += = (other: Point) -> void
    @x += other.x
    @y += other.y
```

If `+=` is missing, `p += q` is a compile error. This is deliberate: `@ = @ + other` requires `T` to be copyable or moveable, and the compiler should not silently pay for a copy that the user did not ask for.

The common pattern is to define both — `+` (returning a new value) and `+=` (mutating in place). Types that are expensive to copy (large vectors, buffers) should prefer the `+=` form and skip `+`.

### Index — `[]`

The index operator takes any number of parameters and returns a **reference** to the element: `ref<V>` for the const form, `mut ref<V>` for the writable form. It may be `const` (read-only) or `mut` (writable):

```coffee
rune Matrix
  _data: vector<double>
  _rows: size_t
  _cols: size_t

  constructor(rows: size_t, cols: size_t)
    @_rows = rows
    @_cols = cols
    @_data = vector<double>(rows * cols, 0.0)

enchanting Matrix
  operator [] = (r: size_t, c: size_t) -> ref<double>
    ref(@_data[r * @_cols + c])

  mut operator [] = (r: size_t, c: size_t) -> mut ref<double>
    ref(@_data[r * @_cols + c])
```

```c++
struct Matrix {
  std::vector<double> _data;
  std::size_t _rows;
  std::size_t _cols;

  const double& operator[](std::size_t r, std::size_t c) const;
  double& operator[](std::size_t r, std::size_t c);
};
```

Usage:

```coffee
mut m = Matrix(3, 3)
m[0, 0] = 1.0
v = m[1, 1]
```

The const version returns `ref<double>`; the mut version returns `mut ref<double>`. The compiler picks based on whether the receiver is `mut`.

For a single-index container, declare `operator [] = (i: size_t) -> ref<V>` (or `mut ref<V>`). Multi-index is a PenguScript extension over C++ — the compiler lowers `m[i, j]` to `m.operator[](i, j)`.

### Call — `()`

The call operator makes a rune callable like a function:

```coffee
rune Adder
  base: int

  constructor(b: int)
    @base = b

enchanting Adder
  operator () = (x: int) -> int
    @base + x

add_five = Adder(5)
result = add_five(10)        -- 15
```

```c++
struct Adder {
  int base;
  Adder(int b);
  int operator()(int x) const;
};

Adder add_five = Adder(5);
int result = add_five(10);
```

The return type is user-defined. `()` is the only operator whose return type is not fixed by the compiler.

### `Ordering`

`<=>` returns `Ordering`, which maps to one of the three C++20 ordering types:

| PenguScript | C++20 | When chosen |
|-------------|-------|-------------|
| `Ordering::Strong` | `std::strong_ordering` | All fields are totally ordered (`int`, `string`, etc.) |
| `Ordering::Weak` | `std::weak_ordering` | Fields are weakly ordered (some values are equivalent) |
| `Ordering::Partial` | `std::partial_ordering` | Fields include `double` / `float` (NaN is unordered) |

The compiler picks the strictest that matches the field types. If a rune has any `double` field, `<=>` returns `Ordering::Partial`, because `NaN` makes the comparison incomplete.

The `<=>` body uses the `<=>` operator on the fields:

```coffee
enchanting Point
  operator <=> = (other: Point) -> Ordering
    if @x != other.x
      @x <=> other.x
    else
      @y <=> other.y
```

If the user's `<=>` body only uses `if/else` and returns `Ordering::Strong` values, the compiler accepts it as `Ordering::Weak` or `Ordering::Partial` — the return type is widened, not narrowed.

### Seals

Seals support operator overloading with the same syntax. `@` is the underlying value:

```coffee
seal Meters = double

enchanting Meters
  operator + = (other: Meters) -> Meters
    Meters(@ + (other as double))

  operator == = (other: Meters) -> bool
    @ == (other as double)

  operator < = (other: Meters) -> bool
    @ < (other as double)

  operator <=> = (other: Meters) -> Ordering
    @ <=> (other as double)
```

```c++
struct Meters { double value; };

Meters Meters::operator+(Meters other) const {
  return Meters{value + other.value};
}

bool Meters::operator==(Meters other) const {
  return value == other.value;
}

bool Meters::operator<(Meters other) const {
  return value < other.value;
}

std::partial_ordering Meters::operator<=>(Meters other) const {
  return value <=> other.value;
}
```

Free operators on seals work the same way:

```coffee
operator * = (a: double, b: Meters) -> Meters
  Meters(a * (b as double))
```

```c++
Meters operator*(double a, Meters b) {
  return Meters{a * b.value};
}
```

### Omens and echoes

**Echoes do not need operator overloading.** An `echo X = Y` is transparent — `X` has exactly the operators of `Y`, no more and no less. Declaring `enchanting X { operator + }` where `X` is an alias is a compile error.

**Omens do not support operator overloading** in v0.4.0. Unit-only omens are `enum class` and already have `==` and `!=` for free (and algebraic omens derive `==`/`!=` when all variant payloads are equality-comparable). Adding `+` to an enum is almost always a sign that the type should be a rune or a seal.

#### Estado en 0.1.0 (operadores e herencia)

Lo que el compilador ya comprueba y traduce:

- **Herencia**: `heir` + `parent(...)` como primera sentencia del constructor. El despacho es **estático** (no se emite `virtual`): `perro.describir()` usa `Perro::describir`, mientras que `animal: ref<Animal>` solo ve la interfaz de `Animal`. Para comportamiento por subtipo, declara el método en cada rune o usa un `omen` con `match`.
- **Upcast explícito**: `ref<Animal>(ref(d))` es seguro; `ref<Animal>(x)` sobre algo que no desciende de `Animal` da `E0501`. La asignación implícita `ref<Animal> = ref(d)` es un error: hay que escribir el `ref<T>` del destino.
- **Sin sombreado de campos**: una hija que repite un campo del padre da `E0704`. Los métodos sí se pueden redefinir.
- **Operadores**: binarios (1 parámetro), unarios (0), `[]` (`mut` para escribir), `()` (retorno libre), `<=>` y compuestos (`mut operator +=`). El operador libre `operator * = (a: int, b: Punto) -> Punto` funciona por ADL; si el primer parámetro es del mismo tipo que un método `enchanting` con el mismo símbolo, da `E0706`.
- **`enchanting` sobre omens y sellos**: los métodos se emiten como funciones libres (omens) o métodos del `struct` (sellos). En sellos `@` es el valor subyacente, así que `@ * 3.28084` es válido.
- **Un `echo` no admite operadores** (`E0706`): es un alias transparente y hereda los del tipo subyacente.
- **`Ordering`**: `o.is_lt()`, `o.is_eq()`, `o.is_gt()`, `o.reverse()` y comparación con `Ordering::Less`/`Equal`/`Greater`. El valor envuelve `std::partial_ordering`, de modo que un `<=>` sobre `double` (con `NaN`) también encaja.
- **`vector<ref<T>>` es válido**: almacena referencias con región comprobada; para polimorfismo heterogéneo también puedes pasar `ref<Animal>` como parámetro o usar `shared<T>`.

### Interaction with sigils and `needs`

Operator definitions are what makes a type satisfy a constraint. If `T needs Ord`, then `T` must have `operator <` (and the friends) — usually via `<=>` or via explicit `<`, `<=`, `>`, `>=`. The compiler checks this at instantiation:

```coffee
find_min = <T needs Ord, Copy>(items: ref<vector<T>>) -> T?
  ...

-- Point has operator <=>, so it satisfies Ord
p = find_min(ref(points))     -- ✓

-- Meters has operator <=>, so it satisfies Ord
m = find_min(ref(distances))  -- ✓
```

If a type is used where a constraint is required and lacks the corresponding operator, the compiler reports which operator is missing:

```
error: `Point` does not satisfy `Ord` required by `find_min`
  → `Point` has no `<`, `<=`, `>`, `>=` or `<=>`
  → add `operator <=>` via `enchanting Point`
```

The constraints (`Ord`, `Numeric`, etc.) are **structural**: any type that has the right operators satisfies them. There is no `inscribe Ord for Point` declaration. This is the "no OOP" guarantee extended to type classes.

### Limitations (v0.4.0)

- **No assignment operator overloading.** `=` is C++ default copy/move.
- **No `&&`, `||`, `!`.** Reserved for `bool`.
- **No `++`, `--`.** No such operators.
- **No custom `as`.** Conversion is `T::from` / `try_from`, not operator overloading.
- **No `&` (address-of) or `*` (deref).** Reserved for raw pointers.
- **No symmetric `<=>`.** Both sides must be the same type, or one side must be a free operator.
- **No user-defined default implementations.** The compiler derives `!=` from `==` and the six comparisons from `<=>`; everything else must be declared explicitly (compound operators are never derived).
- **No operators on omens.** An omen is an `enum class`; use `enchanting` methods for logic.

### Summary

| Feature | PenguScript | C++20 |
|---------|-------------|-------|
| Binary operator | `operator + = (other: T) -> T` | `T operator+(T other) const` |
| Unary operator | `operator - = -> T` | `T operator-() const` |
| Mut operator | `mut operator += = (other: T) -> void` | `void operator+=(T other)` |
| Free operator | `operator + = (a: int, b: T) -> T` | `T operator+(int a, T b)` |
| Comparison (shortcut) | `operator == = (other: T) -> bool` | `bool operator==(T other) const` + C++20 `!=` |
| Spaceship | `operator <=> = (other: T) -> Ordering` | `auto operator<=>(T other) const` + C++20 comparisons |
| Index | `operator [] = (i: size_t) -> ref<V>` | `V& operator[](std::size_t)` |
| Call | `operator () = (x: int) -> int` | `int operator()(int)` |
| Arity check | compiler | compiler |
| Return type check | compiler | compiler |
| `needs Ord` / `Numeric` satisfaction | structural | structural (C++20 concepts) |
| User-defined glyph | `glyph Name<T>` + `inscribe Name for T` | structural/glyph check |


<!-- Fase D -->
`Channel<T>`, `ThreadPool` y `condition_variable.wait(MutexGuard)` están disponibles en el backend C++.


`pengu build --lib`/`--staticlib` y `--cdylib` generan bibliotecas C++ sin `main`.
