// Librería para navegador: tipos std/js y binding opcional con ts-bindgen.

import type { TemplateContext, TemplateFile } from "./types.ts";

export function render(ctx: TemplateContext): readonly TemplateFile[] {
  return [
    {
      path: "pengu.toml",
      text: `[package]
name = "${ctx.name}"
version = "${ctx.version}"
type = "lib"
kind = "js"
entry = "src/lib.pengu"

[targets.js]
entry = "src/lib.pengu"
`,
    },
    {
      path: "src/lib.pengu",
      text: `realm ${ctx.realm}

invoke "std/js/dom"

saludar = (nombre: string) -> string
  "hola, #{nombre}"

resaltar = () -> void
  document.body.setAttribute("data-demo", "activo")

titulo = (texto: string) -> void
  document.title = texto
`,
    },
    {
      path: "examples/demo.pengu",
      text: `invoke "std/js/console"
invoke "../src/lib"

main = ->
  console.log(${ctx.realm}::saludar("mundo"))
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

Librería para el navegador. **src/lib.pengu** usa **std/js/dom** y se compila con
**--target js**; el backend C++ la rechaza con E0518 porque no tiene DOM.

~~~sh
pengu check --target js
pengu run --target js examples/demo.pengu
~~~

Para bindings de una API propia, genera las declaraciones desde sus tipos:

~~~sh
pengu ts-bindgen lib.min.d.ts --realm mi_api -o src/mi_api.d.pengu
~~~

Después importa **src/mi_api** como cualquier otro módulo.
`,
    },
  ];
}
