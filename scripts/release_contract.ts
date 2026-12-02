// Contrato de releases: tags, matriz de targets y nombres de artefacto.
//
// Vive fuera de los workflows para que los tests puedan comprobarlo sin un
// parser YAML y para que el validador de CI use exactamente la misma regla que
// la suite. No compila nada: solo describe y valida.

import { VERSION } from "../src/version.ts";

export const RELEASE_TAG_PREFIX = "v";

export const RELEASE_TARGETS = [
  "linux-x64",
  "linux-arm64",
  "darwin-x64",
  "darwin-arm64",
  "windows-x64",
] as const;

export type ReleaseTarget = (typeof RELEASE_TARGETS)[number];

export interface ReleaseTagValid {
  readonly ok: true;
  readonly tag: string;
  readonly version: string;
}

export interface ReleaseTagInvalid {
  readonly ok: false;
  readonly message: string;
}

export type ReleaseTagCheck = ReleaseTagValid | ReleaseTagInvalid;

// Un tag de release es exactamente `vX.Y.Z`, sin prefijos, sufijos ni
// prereleases: la versión publicada es la misma que `VERSION`.
export function validate_release_tag(tag: string, version: string = VERSION): ReleaseTagCheck {
  const match = /^v(\d+\.\d+\.\d+)$/.exec(tag);
  if (match === null) {
    return {
      ok: false,
      message: `el tag «${tag}» no tiene la forma vX.Y.Z`,
    };
  }
  const tag_version = match[1] ?? "";
  if (tag_version !== version) {
    return {
      ok: false,
      message: `el tag «${tag}» no coincide con VERSION ${version} de src/version.ts`,
    };
  }
  return { ok: true, tag, version };
}

export function is_release_target(value: string): value is ReleaseTarget {
  return (RELEASE_TARGETS as readonly string[]).includes(value);
}

// Los targets de `bun build --compile` son `bun-<os>-<arch>`.
export function bun_target(target: ReleaseTarget): string {
  return `bun-${target}`;
}

export function artifact_name(target: ReleaseTarget, version: string = VERSION): string {
  const extension = target === "windows-x64" ? ".exe" : "";
  return `pengu-${version}-${target}${extension}`;
}

function argument_value(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function main(): number {
  const tag = argument_value("--check-tag");
  if (tag === undefined) {
    console.error("uso: bun run scripts/release_contract.ts --check-tag vX.Y.Z");
    return 2;
  }
  const check = validate_release_tag(tag);
  if (!check.ok) {
    console.error(check.message);
    console.error("Actualiza src/version.ts (y los archivos sincronizados) o empuja el tag correcto.");
    return 1;
  }
  console.log(`tag ${check.tag} coincide con VERSION ${check.version}`);
  return 0;
}

if (import.meta.main) {
  process.exit(main());
}
