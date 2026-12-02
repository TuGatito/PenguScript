// F0: la versión del toolchain y la del lenguaje tienen una sola fuente
// (`src/version.ts`). Si README, manifiesto, paquete o cheatsheet se separan,
// este test falla antes de publicar.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { main_help } from "../../src/cli/help.ts";
import {
  LANGUAGE_NAME,
  LANGUAGE_VERSION,
  TOOL_NAME,
  VERSION,
  version_line,
} from "../../src/version.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (path: string): string => readFileSync(join(root, path), "utf8");

describe("versión única", () => {
  test("package.json y pengu.toml usan la versión del toolchain", () => {
    const package_json = JSON.parse(read("package.json")) as { version?: string };
    expect(package_json.version).toBe(VERSION);
    expect(read("pengu.toml")).toContain(`version = "${VERSION}"`);
  });

  test("README y cheatsheet muestran toolchain y lenguaje", () => {
    const readme = read("README.md");
    expect(readme).toContain(`Versión actual del *toolchain*: **${VERSION}**`);
    expect(readme).toContain(`**${LANGUAGE_VERSION}**`);
    expect(readme).toContain(`${TOOL_NAME} ${VERSION} (${LANGUAGE_NAME} ${LANGUAGE_VERSION})`);

    const cheatsheet = read("docs/cheatsheet.md");
    expect(cheatsheet.split(/\r?\n/)[0]).toBe(`# ${LANGUAGE_NAME} ${LANGUAGE_VERSION} - Language Guide`);
    expect(cheatsheet).toContain("toolchain 0.1.0");
  });

  test("`pengu --version` imprime la línea canónica", () => {
    const result = spawnSync(process.execPath, [join(root, "src/main.ts"), "--version"], {
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(version_line());
    expect(result.stdout).toContain(LANGUAGE_NAME);
    expect(result.stdout).toContain(LANGUAGE_VERSION);
    expect(main_help()).toContain(version_line());
  });
});
