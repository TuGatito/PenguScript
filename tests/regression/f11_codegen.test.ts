// Regresión F11.A.4: un local homónimo del cuerpo que provoca una emisión
// perezosa no debe contaminar el tipo de la variable de un `for` en otro
// módulo. Antes, un `ruta: Url` en el programa de entrada hacía que
// `for ruta in vector<Route>` se emitiese como Url y `ruta.method()` fallara
// con E0809 en JavaScript.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cli = join(root, "src", "main.ts");

function run(source: string, target: "cpp" | "js"): { status: number | null; stdout: string; stderr: string } {
  const dir = mkdtempSync(join(tmpdir(), "pengu_f11_codegen_"));
  const file = join(dir, "main.pengu");
  writeFileSync(file, source);
  const args = ["run"];
  if (target === "js") args.push("--target", "js");
  args.push(file);
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: "utf8", timeout: 120000 });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

const SOURCE = `
invoke "std/io"
invoke "${join(root, "packages", "tinta", "src", "tinta")}"
invoke "${join(root, "packages", "umbral", "src", "umbral")}"

item = (c: ref<umbral::Context>) -> tinta::Response
  c.text("item:#{c.param("id").value_or("")}")

main = ->
  url = tinta::url_parse("https://example.com/items/7").value()
  ruta = tinta::url_join(url, "/salud").value()
  mut enrutador = umbral::router()
  enrutador.get("/items/:id", item)
  pedido = tinta::request_new(tinta::Method::Get, url)
  respuesta = enrutador.dispatch(pedido)
  io::println("ruta=#{ruta.path()} status=#{respuesta.status()} body=#{tinta::body_as_text(respuesta.body()).value_or("")}")
`;

const REDIRECT_OMEN_SOURCE = `
invoke "std/io"
invoke "${join(root, "packages", "tinta", "src", "tinta")}"

main = ->
  io::println("none=#{tinta::redirect_limit(tinta::RedirectPolicy::None)}")
  io::println("manual=#{tinta::redirect_limit(tinta::RedirectPolicy::Manual)}")
  io::println("follow=#{tinta::redirect_limit(tinta::follow(3))}")
`;

describe("F11.A.4 — codegen JavaScript y locales homónimos", () => {
  test("un local ruta: Url no contamina el for ruta in vector<Route>", () => {
    const cpp = run(SOURCE, "cpp");
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    expect(cpp.stdout).toContain("ruta=/salud status=200 body=item:7");

    const js = run(SOURCE, "js");
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
    expect(js.stdout).toBe(cpp.stdout);
  }, 180000);

  test("una variante sin payload de un omen cualificado con realm emite ()", () => {
    const cpp = run(REDIRECT_OMEN_SOURCE, "cpp");
    expect(cpp.stderr).toBe("");
    expect(cpp.status).toBe(0);
    expect(cpp.stdout).toContain("none=-1");
    expect(cpp.stdout).toContain("manual=-1");
    expect(cpp.stdout).toContain("follow=3");

    const js = run(REDIRECT_OMEN_SOURCE, "js");
    expect(js.stderr).toBe("");
    expect(js.status).toBe(0);
    expect(js.stdout).toBe(cpp.stdout);
  }, 180000);
});
