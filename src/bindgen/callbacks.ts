// Parsing and emission of C function-pointer types (`callback` in
// PenguScript). clang prints them as `int (*)(int, int)`; the parameter list
// may nest other function pointers, so commas are split at depth zero.

export interface CallbackSignature {
  readonly result: string;
  readonly params: readonly string[];
  readonly variadic: boolean;
}

export function parse_function_pointer(qual_type: string): CallbackSignature | undefined {
  const marker = qual_type.indexOf("(*");
  if (marker < 0) return undefined;

  const result = qual_type.slice(0, marker).trim();
  const close = qual_type.indexOf(")", marker + 2);
  if (close < 0 || result.length === 0) return undefined;

  const rest = qual_type.slice(close + 1).trim();
  if (!rest.startsWith("(")) return undefined;

  let depth = 0;
  let end = -1;
  for (let index = 0; index < rest.length; index += 1) {
    const char = rest[index];
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) {
        end = index;
        break;
      }
    }
  }
  if (end < 0) return undefined;

  const inside = rest.slice(1, end).trim();
  const parts = split_top_level(inside);
  const variadic = parts.some((part) => part === "...");
  const params = parts.filter((part) => part.length > 0 && part !== "..." && part !== "void");
  return { result, params, variadic };
}

// Split a parameter list on commas that are not inside parentheses.
function split_top_level(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim().length > 0) parts.push(current.trim());
  return parts;
}

// Stable key used to share one callback type between identical signatures.
export function callback_key(signature: CallbackSignature): string {
  return `${signature.params.join(",")}->${signature.result}`;
}
