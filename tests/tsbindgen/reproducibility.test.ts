// F9: un `.d.pengu` de `ts-bindgen` es un artefacto comprometido. Dos
// ejecuciones con el mismo `.d.ts` deben producir bytes idénticos, sin rutas
// absolutas, fechas ni orden dependiente del proceso, y `--check` debe
// detectar la deriva sin reescribir el archivo.
//
// El fixture `browser_subset.d.ts` cubre la superficie del mapeo (herencia,
// índices, namespaces, globales, `declare`, alias, `omen` y tipos omitidos);
// el catálogo real del DOM cubre los 1 123 tipos que consume el navegador.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { format_text } from "../../src/formatter/format_tokens.ts";
import { parse_text } from "../../src/frontend/parser.ts";

const ROOT = join(import.meta.dir, "../..");
const FIXTURE = join(ROOT, "tests/fixtures/tsbindgen/browser_subset.d.ts");
const DOM = join(ROOT, "third_party/dts/lib.dom.d.ts");
const COMMITTED_DOM = join(ROOT, "std/js/dom_generated.d.pengu");

interface RunOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
}

function ts_bindgen(argv: readonly string[], options: RunOptions = {}): { status: number; output: string } {
  const result = spawnSync(process.execPath, [join(ROOT, "src", "main.ts"), "ts-bindgen", ...argv], {
    cwd: options.cwd ?? ROOT,
    encoding: "utf8",
    env: { ...process.env, ...options.env },
  });
  return {
    status: result.status ?? -1,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

function sin_marca_de_tiempo(text: string): boolean {
  return !/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(text);
}

describe("reproducibilidad de ts-bindgen", () => {
  test("dos procesos con distinto cwd, TZ y locale producen los mismos bytes", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu-tsb-repro-"));
    try {
      const first = join(dir, "uno", "browser.d.pengu");
      const second = join(dir, "dos", "browser.d.pengu");
      const a = ts_bindgen([FIXTURE, "--realm", "js_browser", "--out", first], {
        env: { TZ: "UTC", LANG: "C" },
      });
      expect(a.status).toBe(0);
      const b = ts_bindgen([FIXTURE, "--realm", "js_browser", "--out", second], {
        cwd: dir,
        env: { TZ: "Pacific/Kiritimati", LANG: "es_ES.UTF-8" },
      });
      expect(b.status).toBe(0);

      const text = readFileSync(first, "utf8");
      expect(readFileSync(second, "utf8")).toBe(text);

      // La cabecera nombra el `.d.ts`, no la ruta desde la que se invocó.
      expect(text.split("\n")[0]).toBe(
        "-- Enlaces generados por «pengu ts-bindgen» desde browser_subset.d.ts.",
      );
      expect(text).not.toContain(dir);
      expect(text).not.toContain(ROOT);
      expect(sin_marca_de_tiempo(text)).toBe(true);

      // Superficie representativa del catálogo y de los parches declarativos.
      for (const needle of [
        "host js::Node",
        "host js::Element heir js::Node",
        "host js::HTMLCanvasElement heir js::HTMLElement",
        "getContext: (contextId: string, options: js::Any?) -> js::CanvasRenderingContext2D?",
        "mut[indice: int]: string",
        "host js::Storage",
        "host namespace Math",
        "host global document: js::Document",
        "declare",
      ]) {
        expect(text).toContain(needle);
      }

      // Orden estable por categorías: tipos en el orden del `.d.ts`, después
      // namespaces, alias/`omen`, globales y, al final, los `declare`.
      const at = (needle: string): number => text.indexOf(needle);
      expect(at("host js::Node")).toBeLessThan(at("host js::Element"));
      expect(at("host js::Element")).toBeLessThan(at("host js::HTMLElement"));
      expect(at("host js::HTMLCanvasElement")).toBeLessThan(at("host js::Document"));
      expect(at("host namespace Math")).toBeGreaterThan(at("host js::Window"));
      expect(at("omen js::Readonly_")).toBeGreaterThan(at("host namespace JSON"));
      expect(at("host global document")).toBeGreaterThan(at("omen js::Readonly_"));
      expect(at("\ndeclare\n")).toBeGreaterThan(at("host global localStorage"));

      // El generador emite ya el formato canónico: `pengu fmt` no lo cambia.
      expect(format_text("browser_subset.d.pengu", text)).toBe(text);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  test("el catálogo real del DOM se regenera byte a byte y coincide con el comprometido", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu-tsb-dom-"));
    try {
      const first = join(dir, "dom-uno.d.pengu");
      const second = join(dir, "dom-dos.d.pengu");
      const a = ts_bindgen([DOM, "--realm", "js_dom_generated", "--out", first], {
        env: { TZ: "UTC", LANG: "C" },
      });
      expect(a.status).toBe(0);
      const b = ts_bindgen([DOM, "--realm", "js_dom_generated", "--out", second], {
        cwd: dir,
        env: { TZ: "Pacific/Kiritimati", LANG: "es_ES.UTF-8" },
      });
      expect(b.status).toBe(0);

      const text = readFileSync(first, "utf8");
      expect(readFileSync(second, "utf8")).toBe(text);
      expect(text).toBe(readFileSync(COMMITTED_DOM, "utf8"));
      expect(text).not.toContain(dir);
      expect(text).not.toContain(ROOT);
      expect(sin_marca_de_tiempo(text)).toBe(true);
      expect(format_text("dom_generated.d.pengu", text)).toBe(text);
      expect(parse_text("dom_generated.d.pengu", text).diagnostics).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test("--check acepta el archivo al día y detecta la deriva sin reescribirlo", () => {
    const dir = mkdtempSync(join(tmpdir(), "pengu-tsb-check-"));
    try {
      const out = join(dir, "browser.d.pengu");
      expect(ts_bindgen([FIXTURE, "--realm", "js_browser", "--out", out]).status).toBe(0);

      const al_dia = ts_bindgen([FIXTURE, "--realm", "js_browser", "--out", out, "--check"]);
      expect(al_dia.status).toBe(0);
      expect(al_dia.output).toContain("al día");

      const original = readFileSync(out, "utf8");
      const tampered = original.replace("mut width: int", "mut width: double");
      // Si el fixture cambia y el reemplazo no encuentra la firma, el test
      // falla aquí en vez de dar una falsa sensación de cobertura.
      expect(tampered).not.toBe(original);
      writeFileSync(out, tampered, "utf8");

      const stale = ts_bindgen([FIXTURE, "--realm", "js_browser", "--out", out, "--check"]);
      expect(stale.status).toBe(1);
      expect(stale.output).toContain("E0906");
      expect(stale.output).toContain("desactualizado");
      expect(readFileSync(out, "utf8")).toBe(tampered);

      const missing = join(dir, "no-generado.d.pengu");
      const absent = ts_bindgen([FIXTURE, "--realm", "js_browser", "--out", missing, "--check"]);
      expect(absent.status).toBe(1);
      expect(absent.output).toContain("E0905");
      expect(existsSync(missing)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
