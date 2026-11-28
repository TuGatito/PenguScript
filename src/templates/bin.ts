// Plantilla mínima de aplicación: equivale al `pengu init` de siempre, ahora
// con `.gitignore` y README.

import type { TemplateContext, TemplateFile } from "./types.ts";

export function render(ctx: TemplateContext): readonly TemplateFile[] {
  return [
    {
      path: "pengu.toml",
      text: `[package]
name = "${ctx.name}"
version = "${ctx.version}"
type = "bin"
kind = "pengu"
entry = "src/main.pengu"
`,
    },
    {
      path: "src/main.pengu",
      text: `-- Punto de entrada del proyecto.
invoke "std/io"

main = ->
  io::println("¡Hola, PenguScript!")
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

Proyecto de PenguScript creado con la plantilla **bin**.

~~~sh
pengu run src/main.pengu
pengu build --release src/main.pengu
~~~
`,
    },
  ];
}
