<p align="center">
  <strong>PenguScript</strong><br />
  A small, statically typed language for serious software.<br />
  Indented syntax, C++20 performance, and a JavaScript backend for the web.
</p>

---

PenguScript is a language with magical, readable syntax and a boringly practical
implementation. It compiles ahead of time to C++20 or JavaScript ESM, has no
classes and no implicit globals, and keeps its safety rules explicit. The goal
is not to add every feature another language has; the goal is to write real
applications quickly without lying about memory safety.

Current toolchain version: **0.1.0**. The language specification is **0.4.0**.

```text
pengu 0.1.0 (PenguScript 0.4.0)
```

> **Pre-1.0 status.** The language and toolchain are usable, but APIs and
> diagnostics may still change. The documented limits are part of the contract:
> if a guarantee is not implemented, the documentation says so.

## Why PenguScript?

- **Magical where it helps.** `rune`, `omen`, `enchanting`, `seal`, `echo`,
  `realm`, and `sigil` are part of the language's identity, not decoration.
- **Static types without lifetime annotations.** References are checked at
  their origin, closures capture by copy, and safe code cannot produce
  undefined behavior.
- **Two real backends.** Native C++20 for performance and JavaScript ESM for the
  web, with documented parity and divergences.
- **No classes, no implicit globals.** State is explicit; shared mutable state
  requires `static mut` and `unsafe`.
- **No black boxes.** Every rule is documented, tested, and explainable.
- **Small standard library.** Pure PenguScript where possible, honest bindings
  where native code is the right tool.

## Install

### Requirements

- [Bun](https://bun.sh/) **1.4 or newer** for the toolchain.
- A C++20 compiler for native builds: `g++` or `clang++`.
- Optional: `clang` for C/C++ bindgen.
- Optional: Android NDK and `adb` for Android builds.
- Optional: Emscripten and Node.js for WebAssembly builds.

### From a release

Download the standalone binary for your platform from the releases page, put it
on your `PATH`, and verify it:

```sh
pengu --version
```

Release archives include the compiler, the standard library, and
`SHA256SUMS`. Packaging details and platform support are documented in
[docs/releases.md](docs/releases.md).

### From source

```sh
bun install
./scripts/install.sh
```

On Windows:

```powershell
bun install
.\scripts\install.ps1
```

The installer copies `pengu` into a directory on your `PATH`; it does not edit
your shell profile. Use `--prefix <dir>` to choose the destination or
`--skip-build` to reuse an existing build. The VS Code extension can be packaged
with `./scripts/vsix.sh` (or `scripts\vsix.ps1` on Windows).

## Hello, PenguScript

<!-- compile -->
```pengu
invoke "std/io"

main = -> void
  io::println("Hello, PenguScript!")
```

```sh
pengu run hello.pengu
```

## A taste of the language

```pengu
invoke "std/io"

rune Point
  x: double
  y: double

  constructor(x: double, y: double)
    @x = x
    @y = y

enchanting Point
  describe = -> string
    "(#{@x}, #{@y})"

omen Shape
  Circle(double)
  Rect(double, double)

area = (shape: Shape) -> double
  match shape
    when Circle(r) then 3.14159265 * r * r
    when Rect(w, h) then w * h

main = -> void
  const point = Point(3.0, 4.0)
  io::println(point.describe())
  io::println("area = #{area(Shape::Rect(2.0, 3.0))}")
```

The core ideas:

| Concept | What it means |
| --- | --- |
| `rune` | A value type with fields, constructors, and methods. |
| `omen` | A sum type with exhaustive `match`. |
| `enchanting` | Methods attached to a rune, omen, echo, or seal. |
| `seal` | An opaque type that controls its representation. |
| `echo` | A transparent alias for a type or declaration. |
| `realm` | A module boundary. |
| `sigil` | A generic type parameter, monomorphized at compile time. |

### Method chains, references, and pipes

Methods can chain on their return type, on one line or across indented lines:

```pengu
enchanting Counter
  mut add = (n: int) -> mut ref<Counter>
    @value += n
    return @

  snapshot = -> ref<Counter>
    return @
```

`return @` with `ref<T>` borrows the receiver without copying; with
`mut ref<T>` it returns a mutable reference and the chain edits the original
in place. A `ref<T>` only exposes read-only methods, and `mut ref<T>` is only
valid in a `mut` method.

Pipes feed an expression into the first argument of a free or realm function:

```pengu
result = 1
  pipe double()
  pipe add(3)
```

That is exactly `add(double(1), 3)`. Pipes are not methods, do not insert `mut`
or `ref()`, and cannot be mixed with `.method()` in the same indented block.
The complete runnable tour is
[`examples/110_pipes/main.pengu`](examples/110_pipes/main.pengu).

## Targets and platforms

`--target` chooses the code generator. `--platform` chooses the operating
environment and toolchain. They are separate on purpose: `cpp` is still the
backend when you build for Android or WebAssembly.

| Backend | Command | Output |
| --- | --- | --- |
| Native C++20 | `pengu build app.pengu` | Host executable |
| Native target | `pengu build app.pengu --target-os windows` | Target executable (`--target-os`/`--target-arch`, e.g. MinGW-w64) |
| JavaScript ESM | `pengu build app.pengu --target js` | ES modules plus runtime |
| Android | `pengu build app.pengu --platform android` | Android ELF executable or APK (`[android] package = "apk"`) |
| Emscripten | `pengu build app.pengu --platform emscripten` | `.cjs`/`.js` + `.wasm`, or `.html` + assets |

### Native, JavaScript, and custom C++

```sh
pengu build app.pengu
pengu run app.pengu
pengu build app.pengu --target js --out dist
pengu emit-cpp app.pengu --out build/generated
```

`--target js` emits ES2022 modules and the `pengu_rt.mjs` runtime. Known
differences from C++20 are documented in [docs/javascript.md](docs/javascript.md).

`pengu emit-cpp` writes `module.cpp` and `pengu_rt.hpp` without invoking a
compiler or validating `[native]`. It is the supported escape hatch for custom
CMake, NDK, Gradle, or JNI integration.

### Android

Requirements: NDK **r29 or newer** (r30 tested), Android platform-tools for
`adb`, and for APK builds the Android SDK `build-tools` + a platform
`android.jar` (`ANDROID_HOME`/`ANDROID_SDK_ROOT`), `zip`, and a JDK
(`keytool`/`apksigner`).

```sh
pengu build app.pengu --platform android --android-abi arm64-v8a --out build/app
pengu run app.pengu --platform android --device emulator-5554

# Every supported ABI; --out must be a directory
pengu build app.pengu --platform android --android-abi all --out build/android
```

By default Android produces a standalone ELF executable. To package a real
Android application (NativeActivity, no Java code), declare `[android]` in the
project manifest:

```toml
[android]
package = "apk"
application_id = "org.example.juego"
label = "Mi juego"
assets = "assets"          # opcional
orientation = "landscape"  # landscape | portrait | sensor | unspecified
```

With `package = "apk"`, `pengu build` links `libmain.so` with
`android_native_app_glue`, packages it under `lib/<abi>/`, compiles `assets/`,
and signs the APK with a generated debug keystore (`aapt2`, `zipalign`,
`apksigner`). `pengu run --platform android` installs the APK with `adb install
-r` and launches `android.app.NativeActivity`. The same commands apply to any
C++ package using `[native.android]` (for example raylib).

Supported ABIs: `arm64-v8a`, `armeabi-v7a`, `x86_64`, and `x86`. The default API
level is 24 (minimum 21). The toolchain is discovered from `--ndk`,
`ANDROID_NDK_HOME`, `ANDROID_NDK_ROOT`, or `ANDROID_HOME`/`ANDROID_SDK_ROOT`.

`pengu run` pushes the executable to `/data/local/tmp`, marks it executable, and
runs it through `adb`. Device selection uses `--device`, `ANDROID_SERIAL`, or the
single connected device. PenguScript does not create emulators.

PenguScript does not generate AARs, a JNI bridge, or a Gradle project. For
custom Java/Kotlin integration use `pengu emit-cpp` with your own NDK/Gradle
build.

### Emscripten / WebAssembly

Requirements: Emscripten **4.0 or newer** (7.0.5 tested) and Node.js for the
default command-line output.

```sh
pengu build app.pengu --platform emscripten --out build/app.cjs
pengu run app.pengu --platform emscripten
pengu build app.pengu --platform emscripten --out build/app.html
```

The default output is a CommonJS `.cjs` file plus `.wasm` for Node. A `.js`
output is allowed outside ESM packages. An `.html` output produces an HTML
shell, JavaScript glue, and WebAssembly; serve it over HTTP so the browser can
fetch the `.wasm` file. `.mjs` and standalone `.wasm` are deliberately not
supported yet.

The Emscripten filesystem is in-memory and non-persistent unless you mount or
preload data. Randomness, filesystem access, and process APIs need the
JavaScript glue; a standalone `.wasm` module is not enough. Browser threads
require `--threads` and cross-origin isolation (`COOP`/`COEP`). Native packages
can pass `-s` flags (for example GLFW or `-sASYNCIFY` for blocking raylib loops)
through `[native.emscripten] cflags`/`link_args`.

### Native packages and cross builds

`[native]` is host-only. Cross builds use only the matching platform and
architecture layers:

```toml
[native.android.arm64-v8a]
include_dirs = ["native/include"]
static_libs = ["native/libfoo.a"]

[native.emscripten.wasm32]
include_dirs = ["native/include"]
static_libs = ["native/libfoo.a"]
```

Per-platform layers accept `include_dirs`, `lib_dirs`, `static_libs`,
`shared_libs`, `links`, `c_sources`, `objc_sources`, `defines`, `cflags`,
`frameworks`, `link_args`, and `linkage`. `frameworks` emits `-framework`
pairs on macOS; `objc_sources` compiles `.c`/`.m`/`.mm` as Objective-C.
`c_sources` are compiled with the NDK or Emscripten C compiler. Object caches
include the platform, ABI, API level, and flags. Android accepts static and
shared libraries; Emscripten accepts static libraries only. For native PC
cross-builds use `--target-os`/`--target-arch` (for example MinGW-w64
`x86_64-w64-mingw32-g++`), optionally with `--cxx`/`--cc`. Bindings must publish
and verify their own per-platform layers; compiling a layer does not imply the
binding is runtime-tested on that platform.

See [docs/platforms.md](docs/platforms.md) for the full matrix and limits.

## Embedded assets with Arca

Arca packs files into the executable, so a desktop, Android, or WebAssembly
program does not need a loose `resources/` directory at runtime.

```toml
[arca]
dir = "resources"
exclude = ["**/*.psd", "**/.DS_Store"]
compress = "auto"   # none | auto | max
```

`compress = "auto"` uses LZ4 when it saves at least 16 bytes; `compress = "max"`
uses DEFLATE. Both leave already-compressed files (PNG, JPEG, MP3) untouched.
`none` keeps the raw bytes and guarantees zero-copy `view()`. The default is
`none` for backwards compatibility.

```pengu
invoke "std/arca"
invoke "std/io"

main = -> void
  const logo = arca::find("images/logo.png").value()
  io::println("#{logo.name().value_or("?")}: #{logo.size().value_or(0)} bytes")
  0
```

`Asset` is a bounds-checked handle. `text()` returns `none` for invalid UTF-8,
`view()` is a read-only `string_view`, and `bytes()` returns an owned copy.
For Raylib, WebUI, or another C API, pass `ffi::bytes_ptr(asset.view().value())`
inside `unsafe`; the pointer is read-only and lives for the whole process.

With compression, `view()` decompresses on first access and caches the result
for the rest of the process; `text()` and `bytes()` decompress locally without
retaining that cache. For strict zero-copy or tight embedded memory, use
`compress = "none"`, or use `bytes()` and let the vector die.

`arca::run(asset, args)` executes an embedded Linux script or ELF at runtime:
it extracts to a private `0700` temporary directory, marks it executable, runs
it with an explicit `argv` (no shell), captures stdout/stderr and always
removes the temporary files. `[native] linkage = "system" | "static-runtime" |
"static"` selects how much of the final Linux executable is linked statically,
and `pengu build` reports the remaining dynamic dependencies.

> **Decoder cost:** `max` generates a complete DEFLATE decoder in
> `arca_codec.cpp`. `auto` only adds the small LZ4 decoder. Neither links zlib
> or adds a runtime dependency. The DEFLATE decoder costs several kilobytes,
> so for small or medium resources `auto` can produce a smaller binary; `max`
> pays off with large, highly compressible files. See
> [docs/arca.md](docs/arca.md) for the exact trade-offs.

```sh
pengu arca list          # name, size, SHA-256, compression mode
pengu arca list --json   # machine-readable catalogue
pengu arca check         # validate configuration and assets
```

`pengu build`, `pengu run`, and `pengu emit-cpp` embed the catalogue
automatically. `--emit-cpp` also copies `arca_assets.cpp`, `arca_codec.cpp`,
`arca_assets.s`, and the `arca/` snapshot for a custom CMake/JNI/Gradle build.
JavaScript output is not supported yet (`E0817`).

See [docs/arca.md](docs/arca.md) for the API, assembly formats, and limits.

## CLI guide

### Everyday commands

| Command | Purpose |
| --- | --- |
| `pengu new <name>` | Create a project from a template. |
| `pengu init` | Add PenguScript metadata to the current directory. |
| `pengu build [file]` | Compile the project entry point. |
| `pengu run [file]` | Compile and run. Arguments after `--` go to the program. |
| `pengu test` | Run `*.test.pengu` files with the C++ backend. |
| `pengu check [file]` | Type-check without generating code. |
| `pengu fmt [file]` | Format tokens; `--check` verifies, `--stdout` prints. |
| `pengu doc` | Generate API documentation. |
| `pengu size` | Inspect native object sizes and layouts. |
| `pengu lsp` | Start the language server over stdio. |
| `pengu doctor` | Probe compilers, standard library, NDK, emsdk, and devices. |
| `pengu arca list\|check` | Inspect or validate embedded resources declared in `[arca]`. |
| `pengu clean` | Remove the project's `.pengu-cache` directory. |

### Build and run flags

| Flag | Meaning |
| --- | --- |
| `--target <cpp\|js>` | Code generator; default `cpp`. |
| `--platform <host\|android\|emscripten>` | Build platform; default `host`. |
| `--target-os <os>` | Native target OS for `--platform host` (`linux`, `windows`, `macos`, BSD). |
| `--target-arch <arch>` | Native target architecture (`x86_64`, `aarch64`, `armv7`, `x86`). |
| `--out`, `-o <path>` | Copy the artifact to a path. Multi-ABI Android requires a directory. |
| `--release` | `-O2`, `NDEBUG`, section GC, strip, and LLD when available. |
| `--size` | Optimize for size (`-Os`, or `-Oz` on Emscripten). |
| `--debug` | `-O0` with debug symbols. |
| `--lto` | Link-time optimization; requires `--release` or `--size`. |
| `--no-pch` | Do not use the cached runtime precompiled header. |
| `--emit-cpp` | Keep the generated C++ and runtime header next to the source. |
| `--cxx <path>` | C++ compiler for host builds. |
| `--cc <path>` | C compiler; also `PENGU_CC`. |
| `--link <libs>` | Extra linker arguments, comma-separated. |
| `--int64 <bigint\|number>` | JavaScript integer mode; default `bigint`. |
| `--jsdoc` | Emit JSDoc in JavaScript output. |
| `--android-abi <abi\|list\|all>` | Android ABI selection. |
| `--android-api <n>` | Android API level; default 24. |
| `--ndk <dir>`, `--adb <path>`, `--device <serial>` | Android toolchain and device. |
| `--emsdk <dir>`, `--node <path>` | Emscripten toolchain and Node. |
| `--threads` | Enable Emscripten pthreads. |

### Projects and packages

```sh
pengu new app
pengu add user/lib#v1.2.0
pengu install --frozen
pengu run
```

#### Adding dependencies with `pengu add`

`pengu add` resolves a Git dependency before touching the project. On success it
upserts `[dependencies.<alias>]` (or `[dev-dependencies.<alias>]`) in `pengu.toml`
and writes `pengu.lock`; on failure neither file changes. Re-running with the
same alias replaces that entry instead of duplicating it.

```sh
pengu add <spec> [--version <range>] [--subpath <path>] [--dev] [--name <alias>]
```

Accepted specs:

- `usuario/repo` (GitHub shorthand), optionally with `#ref` or `@ref` (tag,
  branch, or commit); without a ref it resolves the default branch;
- `github:usuario/repo#ref`;
- full `https://`, `ssh://`, or `git@host:path` Git URLs;
- `file:///path/to/repo` for local repositories and mirrors.

`http://`, `git://`, `ext::`, embedded credentials, and refs starting with `-`
are rejected with `E0311`.

| Option | Meaning |
| --- | --- |
| `--name <alias>` | Dependency alias used by `invoke "<alias>"` (external dependencies never use `std/`). The default is the repository name in lowercase with `-` replaced by `_`. |
| `--version <range>` | Declare a semver range (`^1.2.0`, `~1.2.0`, `>=1.0.0`, `*`) and resolve the highest stable `vX.Y.Z` or `X.Y.Z` tag. Cannot be combined with a ref in the spec. |
| `--subpath <path>` | Package directory inside a monorepo; relative only. |
| `--dev` | Add to `[dev-dependencies]` instead of `[dependencies]`. |

Example with the native bindings (using explicit aliases matching the import
paths):

```sh
pengu new app
cd app
pengu add TuGatito/raylib-penguscript --name raylib
pengu add TuGatito/webui-penguscript --name webui
pengu install --frozen
pengu audit
```

```pengu
invoke "raylib"
invoke "webui"
```

Without `--name`, the aliases would be `raylib_penguscript` and
`webui_penguscript`. Both repositories are native bindings, not pure PenguScript
libraries: `pengu add` only resolves Git metadata and locks a commit; it never
runs setup/build scripts and does not fetch missing native `.a`/`.so` artifacts.
Native libraries must be committed to the dependency or already available on the
system as declared by its `[native]` table. Adding files inside the cached
checkout changes its checksum and breaks `pengu audit`/`install --frozen`; a
missing library fails later with `E0318` during `pengu check`/`pengu build`. At
the time of writing, neither repository publishes `vX.Y.Z` tags (use a branch,
commit, or the default branch instead of `--version`), and
`webui-penguscript`'s wrapper still needs its `extern` calls wrapped in `unsafe`
before `pengu check` passes.

Other package commands:

| Command | Purpose |
| --- | --- |
| `pengu remove <name>` | Remove a dependency. |
| `pengu update [name] --precise` | Update dependencies or pin an exact version. |
| `pengu audit` | Verify manifests, lockfile, vendored trees, and checksums. |
| `pengu publish --registry <dir>` | Publish to a static local registry. |
| `pengu yank <name@version>` | Mark a published version as yanked. |

Templates: `bin`, `pengu-lib`, `cpp-lib`, `js-lib`, and `hybrid-lib`. The package
cache lives in `PENGU_CACHE_DIR` or
`${XDG_CACHE_HOME:-~/.cache}/pengu`; `pengu clean` only removes the project
cache.

Local packages are first-class. Any immediate `packages/<name>/` directory with
a valid `pengu.toml` and `type = "lib"` is importable under `std/`, alongside
the real standard library:

```pengu
invoke "std/bruma"
invoke "std/tinta/cpp"
```

External dependencies installed from Git or a registry are imported by their
dependency alias, without `std/`:

```pengu
invoke "raylib"
invoke "raylib_penguscript/native/raylib.d"
```

The real stdlib always wins a name collision under `std/`. Local packages keep
their own `[native]` identity; a hybrid only contributes native code when its
`cpp` layer is imported. The LSP completes `std/…` for the standard library and
workspace packages, and bare aliases for installed dependencies, inside
`invoke "..."`, and edits the full path for you. See
[docs/packages.md](docs/packages.md#paquetes-locales) for the resolution order.

### Tools for native and TypeScript interop

| Command | Purpose |
| --- | --- |
| `pengu bindgen <header>` | Generate C/C++ bindings from a header. |
| `pengu ts-bindgen` | Generate TypeScript declarations and bindings. |
| `pengu emit-cpp` | Emit C++ for an external build system. |
| `pengu doctor --json` | Machine-readable toolchain report. |

## Official packages

The official families live in [`packages/`](packages) and follow the ecosystem
rules in [docs/libraries.md](docs/libraries.md). Pure libraries use magical
single-word names; bindings keep the upstream name and are never presented as
pure.

| Package | Kind | What it provides |
| --- | --- | --- |
| `bruma` | Pure | JSON, TOML, and CSV. |
| `bruma-yaml` | Binding | Optional YAML over libyaml. |
| `sello` | Pure | Hashes, HMAC, KDFs, constant-time comparison, entropy, UUIDs. |
| `sello-aes` | Binding | AES-256-GCM over OpenSSL EVP. |
| `sello-sign` | Binding | Ed25519 over OpenSSL, RFC 8032. |
| `sello-tls` | Binding | TLS client with chain/name verification, SNI, TLS 1.2/1.3, ALPN. |
| `eco` | Pure | Structured logs, levels, fields, and sinks. |
| `vela` | Pure | Layered configuration with provenance and typed access. |
| `tinta` | Hybrid | HTTP core/client/server, TLS, HTTP/1.1, HTTP/2, HTTP/3, compression, cookies, pools, streaming, proxying, WebSocket, SSE. |
| `umbral` | Hybrid | Routing and middleware over `tinta`; no network or threads in the core. |
| `faro` | Pure | Metrics, spans, and deterministic exporters. |

`tinta` and `umbral` are hybrids: their public API is PenguScript, but the
transport and server layers are native C++. The JavaScript backend exposes the
portable core and client APIs; native server APIs answer `E0812`. C++ does not
support `async/await`. `tinta` HTTP/3 is available; `c-ares` support is not yet
integrated.

The ecosystem history is part of the contract. F10.7 closed integration and its
benchmark is [scripts/bench_f10.sh](scripts/bench_f10.sh). F11.A is complete:
`tinta`'s pure HTTP core, `umbral`'s pure router, and `faro`'s pure observability
shipped without sockets or TLS; their benchmark is
[scripts/bench_f11.sh](scripts/bench_f11.sh). F11.B.0 fixed the contract for the
full `tinta` library, and F11.B.6f closes the phase. The closing audit covers
eight upstreams, 8/8 `.d.pengu` files, and the local multi-protocol integration
in `tests/packages/f11b_integration.test.ts`; the aggregate benchmark is
[scripts/bench_f11b.sh](scripts/bench_f11b.sh). `c-ares is deferred to F12.`
HTTP/3 is supported.

See the [official families](docs/libraries.md) and the
[road and observability phase](docs/libraries.md#10-fase-11--red-y-observabilidad)
for the full policy.

## Third-party acknowledgements

PenguScript stands on excellent open-source software. Thank you to the
maintainers and contributors of:

| Project | Version | License | Used by |
| --- | --- | --- | --- |
| [libyaml](https://github.com/yaml/libyaml) | 0.2.5 | MIT | `bruma-yaml` (vendored) |
| [OpenSSL](https://www.openssl.org/) | 3.0.0 API | Apache-2.0 | `sello-aes`, `sello-sign`, `sello-tls`, `tinta` |
| [zlib](https://zlib.net/) | 1.4 | Zlib | `tinta` |
| [llhttp](https://github.com/nodejs/llhttp) | 9.5.0 | MIT | `tinta` (vendored) |
| [nghttp2](https://github.com/nghttp2/nghttp2) | 1.71.0 | MIT | `tinta` (vendored) |
| [ngtcp2](https://github.com/ngtcp2/ngtcp2) | 1.26.0 | MIT | `tinta` (vendored) |
| [nghttp3](https://github.com/nghttp3/nghttp3) | 1.19.0 | MIT | `tinta` (vendored) |
| [Brotli](https://github.com/google/brotli) | 1.2.1 | MIT | `tinta` (vendored decode subset) |
| [Zstandard](https://github.com/facebook/zstd) | 1.6.0 | BSD-3-Clause | `tinta` (vendored decode subset) |

Required notices:

> This product includes software developed by the OpenSSL Project for use in
> the OpenSSL Toolkit (https://www.openssl.org/).

> zlib: Copyright (C) 1995-2026 Jean-loup Gailly and Mark Adler.

The MIT-licensed components (libyaml, llhttp, nghttp2, ngtcp2, nghttp3, and
Brotli) are distributed under the MIT license. Zstandard is used exclusively
under its BSD-3-Clause terms, never under a GPL option. Full license texts and
per-package notices are in [`packages/*/NOTICE`](packages) and
[`third_party/`](third_party).

## Repository layout

| Path | Contents |
| --- | --- |
| `src/frontend/` | Lexer, parser, AST, and indentation syntax. |
| `src/semantic/` | Type checker, modules, realms, borrow origins, and diagnostics. |
| `src/codegen/` | C++20 and JavaScript backends, plus runtime sources. |
| `src/driver/` | Analysis, cache, toolchains, native plans, and build/run. |
| `src/cli/` | Commands, flags, help, and user-facing errors. |
| `src/lsp/` | Language server and navigation. |
| `src/formatter/` | Token-based formatter. |
| `src/project/`, `src/packages/` | Manifests, lockfile, semver, registry, audit. |
| `src/bindgen/`, `src/tsbindgen/` | C/C++ and TypeScript binding generators. |
| `std/`, `std/js/` | Native and JavaScript standard libraries. |
| `packages/` | Official pure libraries, hybrids, and bindings. |
| `tests/` | Unit, checker, conformance, e2e, safety, LSP, packages, release. |
| `examples/` | Ordered, runnable programs; see [`examples/README.md`](examples/README.md). |

## Development

```sh
bun install
bun run typecheck
bun run test:docs
bun run test
SHARD=0 SHARDS=4 bun run test:shard
```

Focused examples:

```sh
bun test tests/checker
bun run src/main.ts check examples/010_hello/main.pengu
bun run src/main.ts run examples/010_hello/main.pengu
bun run src/main.ts test
bun run src/main.ts doc
bun run src/main.ts audit
bun run bench:build
```

Cross-platform tests are skipped when the required SDK is unavailable, with an
explicit reason. To exercise the Android device path locally:

```sh
PENGU_ANDROID_RUN=1 bun test tests/e2e/cross_runtime.test.ts
```

CI runs the host suite in four shards on Linux, plus macOS and Windows checks
and an Android/Emscripten toolchain job. See [docs/testing.md](docs/testing.md).

## Documentation

- [Language cheat sheet](docs/cheatsheet.md)
- [Safety contract](docs/safety.md)
- [Error catalog](docs/errors.md)
- [Platform guide](docs/platforms.md)
- [Embedded assets](docs/arca.md)
- [JavaScript backend](docs/javascript.md)
- [FFI and bindings](docs/ffi.md), [binding contract](docs/bindings.md)
- [Package manager](docs/packages.md)
- [Library ecosystem](docs/libraries.md)
- [Testing](docs/testing.md), [releases](docs/releases.md)
- [API docs](docs/api_docs.md), [templates](docs/templates.md)
- [LSP](docs/lsp.md)

## Status and limits

PenguScript is pre-1.0. The safe subset is designed to avoid undefined behavior,
but the following limits are real and documented:

- `E0605` checks the origin of a reference; it does not prove that the borrow
  lives long enough.
- Closures capture by copy. Capturing a reference, `@`, a non-copyable value, or
  a rune with its own destructor is `E0607`; mutating a capture is `E0608`.
- `thread` uses conservative capture checks (`E0609`), not whole-program escape
  analysis.
- Float arithmetic, strings, and user-defined rune operators keep native
  semantics.
- Integer arithmetic in C++ is checked; JavaScript uses `BigInt` by default and
  `Number` only with `--int64 number`.
- Android supports standalone executables and NativeActivity APK packages.
  AAR, JNI, and Gradle integration are user-side.
- Emscripten output requires its JavaScript glue for filesystem, randomness, and
  process support. The filesystem is not persistent by default.
- Native bindings must provide their own per-platform `[native.*]` layers;
  compilation is not a runtime guarantee. Windows native host runtime remains
  unverified even though MinGW-w64 cross-compilation is supported.
- The remote registry and package signing are not part of 0.1.0.

When in doubt, the [cheat sheet](docs/cheatsheet.md) and the error catalog are
the source of truth. A guarantee that is not implemented is not promised here.
