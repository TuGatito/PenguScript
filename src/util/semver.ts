// Rangos semver para dependencias Git, sin dependencias externas.
//
// El parser es puro y deliberadamente pequeño: acepta un único comparador o
// uno de los atajos `^` y `~`. No admite uniones, intersecciones ni rangos
// parciales; lo que no está aquí se rechaza con un mensaje accionable.

export interface SemVer {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

export type Comparator = ">" | ">=" | "<" | "<=";

export type VersionRequirement =
  | { readonly kind: "any" }
  | { readonly kind: "exact"; readonly version: SemVer }
  | { readonly kind: "comparator"; readonly operator: Comparator; readonly version: SemVer }
  | { readonly kind: "caret"; readonly version: SemVer }
  | { readonly kind: "tilde"; readonly version: SemVer };

export type RequirementParse =
  | { readonly ok: true; readonly requirement: VersionRequirement }
  | { readonly ok: false; readonly message: string; readonly notes: readonly string[] };

export interface TagVersion {
  readonly tag: string;
  readonly version: SemVer;
}

export type VersionSelection =
  | { readonly ok: true; readonly tag: string; readonly version: SemVer }
  | { readonly ok: false; readonly message: string; readonly notes: readonly string[] };

const STABLE = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const TAG = /^v?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const REQUIREMENT = /^(\^|~|>=|<=|>|<|=)?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

const FORMS = [
  "«*»",
  "«1.2.3» o «=1.2.3»",
  "«^1.2.3»",
  "«~1.2.3»",
  "«>1.2.3»",
  "«>=1.2.3»",
  "«<1.2.3»",
  "«<=1.2.3»",
].join(", ");

function to_version(major_text: string, minor_text: string, patch_text: string): SemVer | undefined {
  const major = Number(major_text);
  const minor = Number(minor_text);
  const patch = Number(patch_text);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return undefined;
  }
  return { major, minor, patch };
}

export function parse_version(text: string): SemVer | undefined {
  const match = STABLE.exec(text);
  return match === null ? undefined : to_version(match[1] ?? "", match[2] ?? "", match[3] ?? "");
}

export function parse_tag(text: string): SemVer | undefined {
  const match = TAG.exec(text);
  return match === null ? undefined : to_version(match[1] ?? "", match[2] ?? "", match[3] ?? "");
}

export function format_version(version: SemVer): string {
  return version.major + "." + version.minor + "." + version.patch;
}

export function compare_versions(left: SemVer, right: SemVer): number {
  if (left.major !== right.major) return left.major < right.major ? -1 : 1;
  if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1;
  if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1;
  return 0;
}

function compare_to(left: SemVer, right: SemVer, operator: Comparator): boolean {
  const order = compare_versions(left, right);
  switch (operator) {
    case ">":
      return order > 0;
    case ">=":
      return order >= 0;
    case "<":
      return order < 0;
    case "<=":
      return order <= 0;
  }
}

export function matches(requirement: VersionRequirement, version: SemVer): boolean {
  switch (requirement.kind) {
    case "any":
      return true;
    case "exact":
      return compare_versions(requirement.version, version) === 0;
    case "comparator":
      return compare_to(version, requirement.version, requirement.operator);
    case "caret": {
      const base = requirement.version;
      if (compare_versions(version, base) < 0) return false;
      if (base.major > 0) return version.major === base.major;
      if (base.minor > 0) return version.major === 0 && version.minor === base.minor;
      return version.major === 0 && version.minor === 0 && version.patch === base.patch;
    }
    case "tilde": {
      const base = requirement.version;
      return compare_versions(version, base) >= 0 && version.major === base.major && version.minor === base.minor;
    }
  }
}

export function parse_requirement(text: string): RequirementParse {
  const raw = text.trim();
  const notes = ["formas admitidas: " + FORMS, "las pre-releases no se resuelven: publica un tag estable"];
  if (raw === "") return { ok: false, message: "el rango de versión está vacío", notes };
  if (raw === "*") return { ok: true, requirement: { kind: "any" } };
  if (/^v[0-9]/.test(raw)) {
    return {
      ok: false,
      message: "el rango no lleva el prefijo «v»",
      notes: ["escribe «" + raw.slice(1) + "»; el tag del repositorio sí puede empezar por «v»"],
    };
  }
  const match = REQUIREMENT.exec(raw);
  if (match === null) {
    return { ok: false, message: "rango de versión no válido «" + raw + "»", notes };
  }
  const version = to_version(match[2] ?? "", match[3] ?? "", match[4] ?? "");
  if (version === undefined) {
    return { ok: false, message: "rango de versión fuera de rango «" + raw + "»", notes };
  }
  const operator = match[1] ?? "";
  switch (operator) {
    case "":
    case "=":
      return { ok: true, requirement: { kind: "exact", version } };
    case "^":
      return { ok: true, requirement: { kind: "caret", version } };
    case "~":
      return { ok: true, requirement: { kind: "tilde", version } };
    default:
      return { ok: true, requirement: { kind: "comparator", operator: operator as Comparator, version } };
  }
}

function describe_available(candidates: readonly TagVersion[]): string {
  const stable = [...candidates].sort((a, b) => compare_versions(b.version, a.version));
  const shown = stable.slice(0, 5).map((item) => item.tag).join(", ");
  return stable.length > 5 ? shown + ", …" : shown;
}

export function select_version(
  candidates: readonly TagVersion[],
  requirement: VersionRequirement,
  raw: string,
): VersionSelection {
  const matching = candidates.filter((candidate) => matches(requirement, candidate.version));
  if (matching.length === 0) {
    return {
      ok: false,
      message: "ningún tag cumple el rango «" + raw + "»",
      notes:
        candidates.length === 0
          ? ["el repositorio no tiene tags estables con formato «vX.Y.Z» o «X.Y.Z»"]
          : ["tags estables disponibles: " + describe_available(candidates)],
    };
  }

  const sorted = [...matching].sort(
    (a, b) => compare_versions(b.version, a.version) || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0),
  );
  const highest = sorted[0]!;
  const duplicates = sorted.filter((candidate) => compare_versions(candidate.version, highest.version) === 0);
  if (duplicates.length > 1) {
    return {
      ok: false,
      message: "dos tags representan la misma versión «" + format_version(highest.version) + "»",
      notes: [
        "tags ambiguos: " + duplicates.map((candidate) => "«" + candidate.tag + "»").join(" y "),
        "deja un solo tag por versión para que la resolución sea determinista",
      ],
    };
  }
  return { ok: true, tag: highest.tag, version: highest.version };
}
