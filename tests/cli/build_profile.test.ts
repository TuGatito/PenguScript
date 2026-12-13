// Perfiles de compilación: release, size, debug, LTO y PCH.
//
// Las combinaciones inválidas deben fallar antes de compilar, no producir un
// binario con flags contradictorias.

import { describe, expect, test } from "bun:test";
import { parse_args } from "../../src/cli/args.ts";
import { read_build_profile } from "../../src/cli/build_profile.ts";

describe("perfiles de compilación", () => {
  test("por defecto: optimización normal y PCH activo", () => {
    const result = read_build_profile(parse_args(["build", "main.pengu"]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({ release: false, size: false, debug: false, lto: false, pch: true });
  });

  test("release y size son excluyentes", () => {
    const result = read_build_profile(parse_args(["build", "main.pengu", "--release", "--size"]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("--release");
    expect(result.message).toContain("--size");
  });

  test("debug no se mezcla con optimización", () => {
    for (const flag of ["--release", "--size"]) {
      const result = read_build_profile(parse_args(["build", "main.pengu", "--debug", flag]));
      expect(result.ok).toBe(false);
    }
  });

  test("LTO exige release o size", () => {
    const result = read_build_profile(parse_args(["build", "main.pengu", "--lto"]));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("--lto");
    expect(result.message).toContain("--release");
  });

  test("--no-pch desactiva el PCH", () => {
    const result = read_build_profile(parse_args(["build", "main.pengu", "--no-pch"]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.pch).toBe(false);
  });

  test("release size debug lto pch se combinan cuando son válidos", () => {
    const result = read_build_profile(parse_args([
      "build", "main.pengu", "--size", "--lto", "--no-pch",
    ]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({ release: false, size: true, debug: false, lto: true, pch: false });
  });
});
