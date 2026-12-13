import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolve_emscripten } from "../../src/driver/emscripten.ts";

function fake_emsdk(version = "7.0.5"): string {
  const root = mkdtempSync(join(tmpdir(), "pengu_emsdk_"));
  const dir = join(root, "upstream", "emscripten");
  mkdirSync(dir, { recursive: true });
  const compiler = join(dir, "em++");
  writeFileSync(compiler, `#!/bin/sh\necho "em++ (Emscripten) ${version}"\n`);
  chmodSync(compiler, 0o755);
  return root;
}

const skip_windows = process.platform === "win32";

describe("toolchain Emscripten", () => {
  test.skipIf(skip_windows)("resuelve em++ desde --emsdk y lee la versión", () => {
    const root = fake_emsdk();
    const result = resolve_emscripten({ emsdk: root, env: {}, platform: "linux" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.version).toBe("7.0.5");
    expect(result.value.compiler).toBe(join(root, "upstream", "emscripten", "em++"));
  });

  test.skipIf(skip_windows)("rechaza Emscripten anterior a 4.0", () => {
    const root = fake_emsdk("3.1.74");
    const result = resolve_emscripten({ emsdk: root, env: {}, platform: "linux" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("demasiado antiguo");
    expect(result.message).toContain("4.0");
  });

  test.skipIf(skip_windows)("usa EMSDK cuando no se pasa --emsdk", () => {
    const root = fake_emsdk();
    const result = resolve_emscripten({ env: { EMSDK: root }, platform: "linux" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.compiler.startsWith(root)).toBe(true);
  });

  test("falla de forma accionable si no existe em++", () => {
    const result = resolve_emscripten({ env: {}, platform: "linux" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("emsdk");
  });
});
