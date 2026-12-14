import { describe, expect, test } from "bun:test";
import { format_text } from "../../src/formatter/format_tokens.ts";

function formatted(text: string): string {
  return format_text("prueba.pengu", text);
}

describe("formateador", () => {
  test("normaliza espacios alrededor de operadores", () => {
    const text = "main = ->\n  const x=1+2*3\n  io::println(\"#{x}\")\n";
    expect(formatted(text)).toBe("main = ->\n  const x = 1 + 2 * 3\n  io::println(\"#{x}\")\n");
  });

  test("conserva comentarios y líneas en blanco", () => {
    const text = "-- uno\n-- dos\n\nmain=->\n  pass\n";
    expect(formatted(text)).toBe("-- uno\n-- dos\n\nmain = ->\n  pass\n");
  });

  test("no separa los genéricos ni las llamadas", () => {
    const text = "f = <T>(x: T) -> vector<T>\n  [x]\n";
    expect(formatted(text)).toBe("f = <T>(x: T) -> vector<T>\n  [x]\n");
  });

  test("es idempotente", () => {
    const text = "rune P\n  x: double\n\n  constructor(x: double)\n    @x=x\n";
    const once = formatted(text);
    expect(formatted(once)).toBe(once);
  });

  test("mantiene la indentación de bloques anidados", () => {
    const text = "main = ->\n  while true\n    break\n";
    expect(formatted(text)).toBe("main = ->\n  while true\n    break\n");
  });

  test("un nombre de tipo compuesto conserva su espacio", () => {
    const source = "enchanting long double\n  doble = -> long double\n    @\n";
    expect(formatted(source)).toBe(source);
  });

  test("resta suelta después del receptor y de la longitud", () => {
    const source =
      "enchanting double\n  fract = -> double\n    @ - math::floor(@)\n\n  ultimo = (xs: vector<int>) -> int\n    xs[#xs - 1]\n";
    const once = formatted(source);
    expect(once).toContain("@ - math::floor(@)");
    expect(once).toContain("xs[#xs - 1]");
    expect(formatted(once)).toBe(once);
  });

  test("no separa la puntuación de una llamada con receptor", () => {
    const source = "f = (a: int, b: int) -> int\n  math::pow(@, b)\n";
    const once = formatted(source);
    expect(once).toContain("math::pow(@, b)");
    expect(formatted(once)).toBe(once);
  });

  test("un prefijo no se pega al operador binario que le sigue", () => {
    const source = "enchanting string\n  compare = (otro: string) -> int\n    if @< otro then -1 else 1\n";
    const once = format_text("test.pengu", source);
    expect(once).toContain("if @ < otro then -1 else 1");
    expect(format_text("test.pengu", once)).toBe(once);
  });

  test("una llamada cualificada no se separa aunque el nombre sea reservado", () => {
    const source = "f = (n: int) -> size_t\n  size_t::from(n)\n";
    const once = formatted(source);
    expect(once).toContain("size_t::from(n)");
    expect(formatted(once)).toBe(once);
  });

  test("un retorno cualificado conserva el nombre completo", () => {
    const source = "f = (dato: int) -> result::Result<int, string>\n  result::ok<int, string>(dato)\n";
    const once = formatted(source);
    expect(once).toContain("-> result::Result<int, string>");
    expect(once).toContain("result::ok<int, string>(dato)");
    expect(formatted(once)).toBe(once);
  });

  test("un comentario conserva el nivel del bloque al que pertenece", () => {
    const source =
      "main = ->\n  -- nivel uno\n  if true\n    -- nivel dos\n    pass\n  -- cierre\n-- fuera\nx = 1\n";
    const once = formatted(source);
    expect(once).toBe(source);
    expect(formatted(once)).toBe(once);
  });

  test("un comentario al final de una línea no crea una línea en blanco", () => {
    const source = "main = ->\n  x = 1 -- inline\n  pass\n";
    expect(formatted(source)).toBe("main = ->\n  x = 1\n  -- inline\n  pass\n");
  });

  test("el último bloque mantiene su indentación aunque falte el salto final", () => {
    const source = "main = ->\n  if true\n    pass";
    expect(formatted(source)).toBe("main = ->\n  if true\n    pass\n");
    expect(formatted(formatted(source))).toBe(formatted(source));
  });

  test("no toca el contenido de cadenas ni de interpolaciones", () => {
    const source = 'main = ->\n  a = "  x  +  y  -- no es comentario"\n  b = "valor: #{ a+b }"\n';
    expect(formatted(source)).toBe(source);
  });

  test("normaliza espacios finales, CRLF y el salto final", () => {
    const source = "main = ->\r\n  pass   \r\n\r\n";
    expect(formatted(source)).toBe("main = ->\n  pass\n");
  });

  test("mantiene las cadenas de métodos multilínea y es idempotente", () => {
    const source = "main = ->\n  x = foo()\n    .bar()\n    .baz()\n";
    const once = formatted(source);
    expect(once).toContain("    .bar()");
    expect(once).toContain("    .baz()");
    expect(formatted(once)).toBe(once);
  });

  test("mantiene los pipes multilínea y es idempotente", () => {
    const source = "main = ->\n  x = 1\n    pipe double()\n    pipe add(3)\n";
    const once = formatted(source);
    expect(once).toContain("    pipe double()");
    expect(once).toContain("    pipe add(3)");
    expect(formatted(once)).toBe(once);
  });
});
