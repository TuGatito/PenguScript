// Matriz de specs Git: canonicalización, refs, subpaths y rechazos.

import { describe, expect, test } from "bun:test";
import { canonical_id, normalize_subpath, parse_git_spec } from "../../src/packages/spec.ts";

function ok(raw: string, options?: { subpath?: string; name?: string }) {
  const result = parse_git_spec(raw, options);
  if (!result.ok) throw new Error(result.message);
  return result.spec;
}

function bad(raw: string, options?: { subpath?: string; name?: string }): string {
  const result = parse_git_spec(raw, options);
  if (result.ok) throw new Error("se esperaba un error para " + raw);
  return result.message;
}

describe("specs Git", () => {
  test("usuario/repo usa GitHub y deriva el alias", () => {
    const spec = ok("usuario/mi-repo");
    expect(spec.source).toBe("https://github.com/usuario/mi-repo");
    expect(spec.ref).toBe("");
    expect(spec.subpath).toBe(".");
    expect(spec.alias).toBe("mi_repo");
  });

  test("@ref y #ref son equivalentes", () => {
    expect(ok("usuario/repo@v1.2.0").ref).toBe("v1.2.0");
    expect(ok("usuario/repo#v1.2.0").ref).toBe("v1.2.0");
    expect(ok("github:usuario/repo@main").ref).toBe("main");
    expect(ok("github:usuario/repo#main").ref).toBe("main");
  });

  test("https elimina .git y normaliza el host", () => {
    const spec = ok("https://GitHub.com/usuario/repo.git#v1");
    expect(spec.source).toBe("https://github.com/usuario/repo");
    expect(spec.ref).toBe("v1");
  });

  test("ssh y scp-like comparten source canónico", () => {
    expect(ok("ssh://git@github.com/usuario/repo.git").source).toBe("ssh://git@github.com/usuario/repo");
    expect(ok("git@github.com:usuario/repo.git").source).toBe("ssh://git@github.com/usuario/repo");
  });

  test("file:// sirve para repositorios locales", () => {
    const spec = ok("file:///tmp/mi-repo");
    expect(spec.source).toBe("file:///tmp/mi-repo");
    expect(spec.alias).toBe("mi_repo");
  });

  test("subpath se normaliza y --name manda", () => {
    expect(normalize_subpath("./packages/core/")).toBe("packages/core");
    expect(normalize_subpath(".")).toBe(".");
    expect(ok("usuario/repo", { subpath: "paquetes/core/", name: "otro" }).subpath).toBe("paquetes/core");
    expect(ok("usuario/repo", { name: "otro" }).alias).toBe("otro");
  });

  test("canonical_id usa source#commit:subpath", () => {
    expect(canonical_id("https://github.com/u/r", "a".repeat(40), ".")).toBe(
      "https://github.com/u/r#" + "a".repeat(40) + ":.",
    );
  });

  test("rechaza esquemas y credenciales inseguras", () => {
    expect(bad("")).toContain("vacío");
    expect(bad("http://github.com/u/r")).toContain("https://");
    expect(bad("git://github.com/u/r")).toContain("https://");
    expect(bad("ext::sh -c whoami")).toContain("ext::");
    expect(bad("https://user:pass@github.com/u/r")).toContain("usuario");
    expect(bad("ssh://root@github.com/u/r")).toContain("git");
    expect(bad("usuario")).toContain("spec no reconocido");
    expect(bad("github:usuario")).toContain("usuario/repo");
  });

  test("rechaza refs y subpaths peligrosos", () => {
    expect(bad("usuario/repo@-x")).toContain("ref inválida");
    expect(bad("usuario/repo@bad..ref")).toContain("ref inválida");
    expect(bad("usuario/repo", { subpath: "../fuera" })).toContain("subpath inválido");
    expect(bad("usuario/repo", { subpath: "/abs" })).toContain("subpath inválido");
    expect(bad("usuario/repo", { subpath: "a\\\\b" })).toContain("subpath inválido");
  });
});
