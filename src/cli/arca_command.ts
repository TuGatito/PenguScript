// Comando `pengu arca`: inspecciona los recursos embebidos declarados en
// `[arca]`. La compilación los integra automáticamente; aquí solo se listan
// o se validan antes de compilar.

import { flag_bool, type ParsedArgs } from "./args.ts";
import { load_project } from "./package_context.ts";
import { scan_arca } from "../project/arca.ts";
import { render_diagnostics } from "../diagnostics/render.ts";
import { make_source } from "../util/span.ts";

export interface ArcaCommandResult {
  readonly exit_code: number;
  readonly output: string;
}

const USAGE = "Uso: pengu arca [list|check] [--json]";

export function run_arca(args: ParsedArgs, cwd: string): ArcaCommandResult {
  const action = args.positionals[0] ?? "list";
  if (action !== "list" && action !== "check") {
    return { exit_code: 1, output: `${USAGE}\n  acción desconocida: ${action}` };
  }
  if (action === "check" && args.flags.json === true) {
    return { exit_code: 1, output: "error: --json solo se admite con «pengu arca list»" };
  }

  const loaded = load_project(cwd);
  if (!loaded.ok) return { exit_code: 1, output: loaded.output };
  const project = loaded.project;
  if (project.manifest.arca === undefined) {
    return {
      exit_code: 1,
      output: "error: el proyecto no declara [arca]; añade una tabla [arca] con dir = \"resources\"",
    };
  }

  const scanned = scan_arca(project.root, project.manifest.arca);
  if (!scanned.ok) {
    const sources = new Map([[project.file, make_source(project.file, project.text)]]);
    return {
      exit_code: 1,
      output: render_diagnostics(scanned.diagnostics, sources, { color: false }),
    };
  }

  const catalog = scanned.catalog;
  const compress = project.manifest.arca.compress;
  if (action === "check") {
    return {
      exit_code: 0,
      output: `✓ ${catalog.entries.length} recurso(s), digest ${catalog.digest}, compresión ${compress}`,
    };
  }
  if (flag_bool(args, "json")) {
    return {
      exit_code: 0,
      output: JSON.stringify({
        ok: true,
        dir: catalog.dir,
        compress,
        count: catalog.entries.length,
        digest: catalog.digest,
        assets: catalog.entries.map((entry) => ({
          name: entry.name,
          size: entry.size,
          sha256: entry.sha256,
        })),
      }),
    };
  }

  const lines = [
    `arca: ${catalog.entries.length} recurso(s) en ${catalog.dir}`,
    `compresión: ${compress}`,
    `digest: ${catalog.digest}`,
    ...catalog.entries.map((entry) => `${entry.name}\t${entry.size}\t${entry.sha256}`),
  ];
  return { exit_code: 0, output: lines.join("\n") };
}
