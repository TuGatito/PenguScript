// Tipos compartidos por el registro de plantillas y sus generadores.

export const TEMPLATE_KINDS = ["bin", "pengu-lib", "cpp-lib", "js-lib", "hybrid-lib"] as const;

export type TemplateKind = (typeof TEMPLATE_KINDS)[number];

export interface TemplateFile {
  readonly path: string;
  readonly text: string;
}

export interface TemplateContext {
  readonly name: string;
  readonly version: string;
  readonly realm: string;
}

export function is_template_kind(value: string): value is TemplateKind {
  return (TEMPLATE_KINDS as readonly string[]).includes(value);
}
