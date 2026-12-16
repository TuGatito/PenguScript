// Fase 0 del cierre de seguridad: la arquitectura debe declarar una autoridad
// semántica, distinguir el flujo actual del objetivo y fijar los contratos que
// usarán las fases siguientes. Este test impide que el documento quede como
// una nota sin relación con el contrato de seguridad.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), "utf8");

describe("arquitectura de seguridad", () => {
  const architecture = read("docs/architecture.md");

  test("declara el flujo oficial y separa estado actual de objetivo", () => {
    expect(architecture).toContain("fuente\n  → parseo y AST");
    expect(architecture).toContain("verificador único de seguridad de la IR");
    expect(architecture).toContain("El flujo actual (0.4.0) es una transición:");
    expect(architecture).toContain("El codegen consume la IR verificada");
    expect(architecture).toContain("VerifiedModule.hir");
  });

  test("fija una sola autoridad y prohíbe UNKNOWN en código seguro", () => {
    expect(architecture).toContain("## 2. Decisión: una sola autoridad de seguridad");
    expect(architecture).toContain("No habrá dos comprobadores de préstamos, movimientos o regiones");
    expect(architecture).toContain("`UNKNOWN` está prohibido en código seguro");
    expect(architecture).toContain("error\ninterno del compilador");
  });

  test("define modelo de memoria, módulos, backends y plataformas", () => {
    for (const heading of [
      "## 3. Modelo de memoria y validez",
      "## 4. Contrato de módulos y compilación incremental",
      "## 5. Concurrencia, `unsafe` y FFI",
      "## 6. Contratos de backend",
      "## 7. Alcance de plataformas y TCB",
    ]) {
      expect(architecture).toContain(heading);
    }
    expect(architecture).toContain("Si un cambio de cuerpo\nmodifica el contrato exportado, es un cambio de interfaz");
    expect(architecture).toContain("Windows nativo hasta que exista CI y runtime verificado");
    expect(architecture.replace(/\s+/g, " ")).toContain("La stdlib es parte de la TCB");
  });

  test("está enlazada desde el contrato de seguridad y el changelog", () => {
    expect(read("docs/safety.md")).toContain("[docs/architecture.md](architecture.md)");
    expect(read("CHANGELOG.md")).toContain("docs/architecture.md");
  });
});
