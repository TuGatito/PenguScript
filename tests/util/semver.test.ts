// Parser semver y selección de tags: formas admitidas y rechazos explícitos.

import { describe, expect, test } from "bun:test";
import {
  compare_versions,
  format_version,
  matches,
  parse_requirement,
  parse_tag,
  parse_version,
  select_version,
} from "../../src/util/semver.ts";
import type { TagVersion } from "../../src/util/semver.ts";

function requirement(text: string) {
  const parsed = parse_requirement(text);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.requirement;
}

function rejects(text: string): { message: string; notes: readonly string[] } {
  const parsed = parse_requirement(text);
  if (parsed.ok) throw new Error("se esperaba un rechazo para «" + text + "»");
  return { message: parsed.message, notes: parsed.notes };
}

function v(text: string) {
  const parsed = parse_version(text);
  if (parsed === undefined) throw new Error("versión inválida: " + text);
  return parsed;
}

describe("semver", () => {
  test("parsea versiones y tags estables, con o sin prefijo v", () => {
    expect(parse_version("1.2.3")).toEqual({ major: 1, minor: 2, patch: 3 });
    expect(parse_version("01.2.3")).toBeUndefined();
    expect(parse_version("1.2")).toBeUndefined();
    expect(parse_version("1.2.3-beta.1")).toBeUndefined();
    expect(parse_tag("v1.2.3")).toEqual({ major: 1, minor: 2, patch: 3 });
    expect(parse_tag("1.2.3")).toEqual({ major: 1, minor: 2, patch: 3 });
    expect(parse_tag("release-1.2.3")).toBeUndefined();
    expect(parse_tag("v1.2.3+build.5")).toBeUndefined();
    expect(
      parse_tag("v" + "9".repeat(400) + ".0.0"),
    ).toBeUndefined();
    expect(format_version(v("1.2.3"))).toBe("1.2.3");
    expect(compare_versions(v("1.2.3"), v("1.10.0"))).toBeLessThan(0);
  });

  test("acepta exacto, caret, tilde, comparadores y *", () => {
    expect(matches(requirement("1.2.3"), v("1.2.3"))).toBe(true);
    expect(matches(requirement("1.2.3"), v("1.2.4"))).toBe(false);
    expect(matches(requirement("=1.2.3"), v("1.2.3"))).toBe(true);
    expect(matches(requirement("*"), v("0.0.1"))).toBe(true);
    expect(matches(requirement(">=1.2.3"), v("1.2.3"))).toBe(true);
    expect(matches(requirement(">1.2.3"), v("1.2.3"))).toBe(false);
    expect(matches(requirement("<=1.2.3"), v("1.2.4"))).toBe(false);
    expect(matches(requirement("<1.2.3"), v("1.2.2"))).toBe(true);
  });

  test("caret respeta la regla de 0.x", () => {
    expect(matches(requirement("^1.2.3"), v("1.9.9"))).toBe(true);
    expect(matches(requirement("^1.2.3"), v("2.0.0"))).toBe(false);
    expect(matches(requirement("^0.2.3"), v("0.2.9"))).toBe(true);
    expect(matches(requirement("^0.2.3"), v("0.3.0"))).toBe(false);
    expect(matches(requirement("^0.0.3"), v("0.0.3"))).toBe(true);
    expect(matches(requirement("^0.0.3"), v("0.0.4"))).toBe(false);
  });

  test("tilde permite parches dentro del minor", () => {
    expect(matches(requirement("~1.2.3"), v("1.2.9"))).toBe(true);
    expect(matches(requirement("~1.2.3"), v("1.3.0"))).toBe(false);
    expect(matches(requirement("~0.0.3"), v("0.0.9"))).toBe(true);
    expect(matches(requirement("~0.0.3"), v("0.1.0"))).toBe(false);
  });

  test("rechaza sintaxis no documentada con notas accionables", () => {
    for (const text of ["", "1.2", "1.x", "!=1.2.3", ">=1.2.3 <2.0.0", "^1.2.3 || ^2.0.0"]) {
      const rejected = rejects(text);
      expect(rejected.notes.join(" ")).toContain("formas admitidas");
    }
    expect(rejects("v1.2.3").message).toContain("prefijo");
    expect(rejects("1.2.3-beta.1").notes.join(" ")).toContain("pre-releases");
  });

  test("selecciona la versión más alta que cumple el rango", () => {
    const tags: readonly TagVersion[] = [
      { tag: "v1.0.0", version: v("1.0.0") },
      { tag: "v1.4.0", version: v("1.4.0") },
      { tag: "v1.2.0", version: v("1.2.0") },
    ];
    const selected = select_version(tags, requirement("^1.0.0"), "^1.0.0");
    expect(selected.ok).toBe(true);
    if (selected.ok) expect(selected.tag).toBe("v1.4.0");
  });

  test("detecta tags ambiguos para la misma versión", () => {
    const tags: readonly TagVersion[] = [
      { tag: "v1.2.0", version: v("1.2.0") },
      { tag: "1.2.0", version: v("1.2.0") },
    ];
    const selected = select_version(tags, requirement("*"), "*");
    expect(selected.ok).toBe(false);
    if (!selected.ok) {
      expect(selected.message).toContain("misma versión");
      expect(selected.notes.join(" ")).toContain("v1.2.0");
      expect(selected.notes.join(" ")).toContain("1.2.0");
    }
  });

  test("sin coincidencias lista los tags disponibles", () => {
    const tags: readonly TagVersion[] = [{ tag: "v1.0.0", version: v("1.0.0") }];
    const selected = select_version(tags, requirement("^2.0.0"), "^2.0.0");
    expect(selected.ok).toBe(false);
    if (!selected.ok) {
      expect(selected.message).toContain("ningún tag");
      expect(selected.notes.join(" ")).toContain("v1.0.0");
    }
    const empty = select_version([], requirement("*"), "*");
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.notes.join(" ")).toContain("no tiene tags");
  });
});
