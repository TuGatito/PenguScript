// Fronteras de propagación con `?` en C++.
//
// `?` lanza una señal interna (`TryNone`/`TryErr<E>`) que solo captura la
// función del usuario que declara el retorno correspondiente. Los IIFEs que
// genera el emisor (control, comprensiones) no capturan: la señal atraviesa
// sus lambdas hasta la función real.

import type { Block } from "../frontend/ast_stmt.ts";
import type { PenguType } from "../semantic/types.ts";
import { line } from "./cpp_context.ts";
import { cpp_type } from "./cpp_types.ts";
import type { GenContext } from "./cpp_context.ts";
import { contains_try } from "./try_support.ts";

export function emit_cpp_try_boundary(
  g: GenContext,
  block: Block,
  result_type: PenguType | undefined,
  result_cpp: string,
  emit_body: () => void,
): void {
  if (!contains_try(block) || result_type === undefined) {
    emit_body();
    return;
  }
  line(g, "try {");
  g.indent += 1;
  emit_body();
  g.indent -= 1;
  line(g, "} catch (const ::pengu::TryNone&) {");
  g.indent += 1;
  if (result_type.kind === "optional") {
    line(g, "return std::nullopt;");
  } else {
    line(g, "throw;");
  }
  g.indent -= 1;
  line(g, "}");
  if (
    result_type.kind === "named" &&
    result_type.name === "Result" &&
    result_type.args.length === 2 &&
    result_cpp !== "auto"
  ) {
    const error_type = cpp_type(result_type.args[1]!, g.type_realms);
    line(g, `catch (const ::pengu::TryErr<${error_type}>& _pengu_try_err) {`);
    g.indent += 1;
    line(g, `return ${result_cpp}{std::nullopt, _pengu_try_err.value};`);
    g.indent -= 1;
    line(g, "}");
  }
}
