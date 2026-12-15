// Librería nativa: declaraciones .d.pengu, fuentes C de apoyo y envoltorio
// seguro en PenguScript.

import type { TemplateContext, TemplateFile } from "./types.ts";

export function render(ctx: TemplateContext): readonly TemplateFile[] {
  return [
    {
      path: "pengu.toml",
      text: `[package]
name = "${ctx.name}"
version = "${ctx.version}"
type = "lib"
kind = "cpp"
entry = "src/lib.pengu"

[native]
include_dirs = ["native/include"]
c_sources = ["native/src/demo.c"]
`,
    },
    {
      path: "src/lib.pengu",
      text: `realm ${ctx.realm}

invoke "native/demo"

triple = (valor: int) -> int
  unsafe
    demo_native::demo_triple(valor)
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
      path: "examples/demo.pengu",
      text: `invoke "std/io"
invoke "../src/lib"

main = ->
  io::println("triple(7) = #{${ctx.realm}::triple(7)}")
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

Librería nativa en C con envoltorio PenguScript. El manifiesto declara las
rutas de las cabeceras y las fuentes que el driver compila y cachea.

~~~sh
pengu check
pengu run examples/demo.pengu
~~~

Regenera las declaraciones cuando cambie la cabecera:

~~~sh
pengu bindgen native/include/demo.h -o native/demo.d.pengu --realm demo_native
~~~

Para una biblioteca precompilada, sustituye **c_sources** por **static_libs** o
**shared_libs** y añade los **lib_dirs** que necesites. Los overrides
**[native.linux]**, **[native.windows]** y **[native.macos]** permiten rutas por
sistema operativo y arquitectura.
`,
    },
  ];
}
