export const VERSION = "0.1.0";
export const TOOL_NAME = "pengu";
export const LANGUAGE_NAME = "PenguScript";
export const LANGUAGE_VERSION = "0.2.0";

// Línea canónica de versión. `pengu --version` y `pengu doctor` la comparten
// para que nunca haya dos formatos que se desincronicen.
export function version_line(): string {
  return `${TOOL_NAME} ${VERSION} (${LANGUAGE_NAME} ${LANGUAGE_VERSION})`;
}
