// Detección de `?` en un bloque de usuario para envolver solo los cuerpos que
// lo usan. Las lambdas anidadas son fronteras propias: su `?` no debe hacer
// que el cuerpo exterior capture sus señales.

export function contains_try(node: unknown): boolean {
  if (node === null || typeof node !== "object") return false;
  if (Array.isArray(node)) return node.some(contains_try);
  const record = node as Record<string, unknown>;
  if (record.kind === "try") return true;
  if (record.kind === "lambda") return false;
  for (const [key, value] of Object.entries(record)) {
    if (key === "span" || key === "type") continue;
    if (contains_try(value)) return true;
  }
  return false;
}
