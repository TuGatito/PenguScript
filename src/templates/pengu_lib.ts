// Librería portable: solo código PenguScript, sin host ni FFI.

import type { TemplateContext, TemplateFile } from "./types.ts";

export function render(ctx: TemplateContext): readonly TemplateFile[] {
  return [
    {
      path: "pengu.toml",
      text: `[package]
name = "${ctx.name}"
version = "${ctx.version}"
type = "lib"
kind = "pengu"
entry = "src/lib.pengu"
`,
    },
    {
      path: "src/lib.pengu",
      text: `realm ${ctx.realm}

saludar = (nombre: string) -> string
  "hola, #{nombre}"

sumar = (a: int, b: int) -> int
  a + b
`,
    },
    {
      path: "examples/demo.pengu",
      text: `invoke "std/io"
invoke "../src/lib"

main = ->
  io::println(${ctx.realm}::saludar("mundo"))
  io::println("2 + 3 = #{${ctx.realm}::sumar(2, 3)}")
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

Librería portable de PenguScript: funciona con **--target cpp** y **--target js**
sin cambios.

~~~pengu
realm ${ctx.realm}

saludar = (nombre: string) -> string
  "hola, #{nombre}"
~~~

Los consumidores la importan por su nombre de paquete:

~~~pengu
invoke "${ctx.name}"

main = ->
  io::println(${ctx.realm}::saludar("mundo"))
~~~

Verifica:

~~~sh
pengu check --target cpp
pengu check --target js
pengu run examples/demo.pengu
~~~
`,
    },
  ];
}
