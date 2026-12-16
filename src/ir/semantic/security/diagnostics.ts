// Publicación de diagnósticos del verificador único.
//
// Los diagnósticos de seguridad E0601–E0609 se producen durante el recorrido
// del módulo sobre el estado del verificador y se registran en el sink; los
// de inicialización/drop E0610/E0611 se producen al verificar la IR semántica.
// `VerifiedModule.diagnostics` reúne ambos sin duplicar los ya emitidos.

import type { DiagnosticSink } from "../../../diagnostics/sink.ts";
import type { Diagnostic } from "../../../diagnostics/diagnostic.ts";
import { error as make_error } from "../../../diagnostics/diagnostic.ts";
import { CODES } from "../../../diagnostics/codes.ts";
import type { SemanticDiagnostic, VerifiedModule } from "../ir.ts";

const SECURITY_CODES = new Set([
  "E0601",
  "E0602",
  "E0603",
  "E0604",
  "E0605",
  "E0606",
  "E0607",
  "E0608",
  "E0609",
]);

export function is_security_code(code: string): boolean {
  return SECURITY_CODES.has(code);
}

export function collect_security_diagnostics(
  sink: DiagnosticSink,
  file: string,
): readonly SemanticDiagnostic[] {
  const result: SemanticDiagnostic[] = [];
  for (const diagnostic of sink.diagnostics) {
    if (!is_security_code(diagnostic.code)) continue;
    result.push({
      code: diagnostic.code as SemanticDiagnostic["code"],
      message: diagnostic.message,
      span: diagnostic.span,
      function_id: `${file}#security`,
    });
  }
  return result;
}

function code_for(diagnostic: SemanticDiagnostic): string {
  switch (diagnostic.code) {
    case "E0601": return CODES.use_after_move;
    case "E0602": return CODES.exclusive_borrow;
    case "E0603": return CODES.unsafe_required;
    case "E0604": return CODES.mutation_during_iteration;
    case "E0605": return CODES.dangling_reference;
    case "E0606": return CODES.borrow_across_await;
    case "E0607": return CODES.invalid_closure_capture;
    case "E0608": return CODES.captured_mutation;
    case "E0609": return CODES.thread_unsafe;
    case "E0610": return CODES.uninitialized_use;
    case "E0611": return CODES.invalid_drop;
  }
}

function already_reported(sink: DiagnosticSink, item: Diagnostic): boolean {
  return sink.diagnostics.some(
    (existing) =>
      existing.code === item.code &&
      existing.message === item.message &&
      existing.span.file === item.span.file &&
      existing.span.start.offset === item.span.start.offset,
  );
}

export function publish_verified_diagnostics(
  sink: DiagnosticSink,
  verified: VerifiedModule,
): void {
  for (const diagnostic of verified.diagnostics) {
    const item = make_error(
      code_for(diagnostic),
      diagnostic.message,
      diagnostic.span,
      diagnostic.note ?? "el verificador único de seguridad de la IR detectó este error",
    );
    if (already_reported(sink, item)) continue;
    sink.add(item);
  }
}
