// Fase 15.0: el contrato de seguridad es normativo. Si falta o se contradice
// con el catálogo de errores, la documentación no puede pasar CI.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), "utf8");

describe("contrato de seguridad", () => {
  const safety = read("docs/safety.md");

  test("existe y está enlazado desde README", () => {
    expect(safety.length).toBeGreaterThan(2000);
    expect(read("README.md")).toContain("[Safety contract](docs/safety.md)");
  });

  test("cubre las secciones obligatorias del subconjunto seguro", () => {
    for (const heading of [
      "## 1. Principio",
      "## 2. Garantías del subconjunto seguro",
      "## 3. Modelo de memoria y regiones",
      "## 4. Concurrencia y mutabilidad interior",
      "## 5. Aritmética, conversiones e índices",
      "## 6. `unsafe`, FFI y runtime",
      "## 7. Diagnósticos",
      "## 8. Backend JavaScript",
      "## 9. Inventario de confianza",
      "## 10. Estado de implementación",
    ]) {
      expect(safety).toContain(heading);
    }
  });

  test("los códigos E060x citados existen en el catálogo", () => {
    const catalog = read("docs/errors.md");
    for (const code of ["E0601", "E0602", "E0603", "E0604", "E0605", "E0606", "E0607", "E0608", "E0609"]) {
      expect(safety).toContain(code);
      expect(catalog).toContain(code);
    }
  });

  test("no presenta como implementadas las fases pendientes", () => {
    expect(safety).toContain("Una fila \"Objetivo\" no es una garantía disponible");
    expect(safety).toContain("Hasta entonces `E0605` sigue rechazando refs almacenadas");
  });

  test("documenta evidencia y migración de las fases pendientes", () => {
    expect(safety).toContain("[docs/safety-migration.md](safety-migration.md)");
    expect(safety).toContain("| Área | Estado en 0.3.0 (objetivo) | Evidencia | Fase objetivo | Notas |");
    expect(read("docs/safety-migration.md")).toContain("## Política de versiones");
    expect(read("docs/safety-migration.md")).toContain("## Reglas futuras y programas afectados");
  });
});
