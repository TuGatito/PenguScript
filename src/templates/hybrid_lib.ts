// Librería "3 en 1": núcleo portable + capa C++ + capa navegador.

import type { TemplateContext, TemplateFile } from "./types.ts";

export function render(ctx: TemplateContext): readonly TemplateFile[] {
  return [
    {
      path: "pengu.toml",
      text: `[package]
name = "${ctx.name}"
version = "${ctx.version}"
type = "lib"
kind = "hybrid"
entry = "src/core.pengu"

[targets.cpp]
entry = "src/cpp.pengu"

[targets.js]
entry = "src/js.pengu"

[native]
include_dirs = ["native/include"]
c_sources = ["native/src/demo.c"]
`,
    },
    {
      path: "src/core.pengu",
      text: `realm ${ctx.realm}

sumar = (a: int, b: int) -> int
  a + b

saludar = (nombre: string) -> string
  "hola, #{nombre}"
`,
    },
    {
      path: "src/cpp.pengu",
      text: `realm ${ctx.realm}_cpp

invoke "./core"
invoke "native/demo"

triple = (valor: int) -> int
  unsafe
    demo_native::demo_triple(valor)
`,
    },
    {
      path: "src/js.pengu",
      text: `realm ${ctx.realm}_js

invoke "./core"
invoke "std/js/console"

anunciar = (texto: string) -> void
  console.log(texto)
`,
    },
    {
      path: "native/include/demo.h",
      text: `#ifndef PENGU_DEMO_H
#define PENGU_DEMO_H

int demo_triple(int value);

#endif
`,
    },
    {
      path: "native/src/demo.c",
      text: `#include "demo.h"

int demo_triple(int value) {
  return 3 * value;
}
`,
    },
    {
      path: "native/demo.d.pengu",
      text: `realm demo_native

extern "C"
  demo_triple = (value: int) -> int
`,
    },
    {
      path: "examples/app_cpp.pengu",
      text: `invoke "std/io"
invoke "../src/core"
invoke "../src/cpp"

main = ->
  io::println("sumar(2, 3) = #{${ctx.realm}::sumar(2, 3)}")
  io::println("triple(7) = #{${ctx.realm}_cpp::triple(7)}")
`,
    },
    {
      path: "examples/app_js.pengu",
      text: `invoke "std/js/console"
invoke "../src/core"
invoke "../src/js"

main = ->
  ${ctx.realm}_js::anunciar("sumar(2, 3) = #{${ctx.realm}::sumar(2, 3)}")
`,
    },
    {
      path: ".gitignore",
      text: `.pengu-cache/
`,
    },
    {
      path: "README.md",
      text: `# ${ctx.name}

Librería híbrida con tres piezas:

- **src/core.pengu**: núcleo portable, sin **std/js/*** ni **extern "C"**.
- **src/cpp.pengu**: capa nativa sobre **native/demo.d.pengu**.
- **src/js.pengu**: capa navegador sobre **std/js/***.

El manifiesto declara las dos capas en **[targets.cpp]** y **[targets.js]**.

~~~sh
pengu check --target cpp examples/app_cpp.pengu
pengu check --target js examples/app_js.pengu
pengu run --target js examples/app_js.pengu
~~~

Los consumidores importan el núcleo con **invoke "${ctx.name}"** y una capa
concreta con **invoke "${ctx.name}/cpp"** o **invoke "${ctx.name}/js"**.
`,
    },
  ];
}
