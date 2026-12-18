// Plataforma de destino del backend C++.
//
// `--target` elige el backend de generación (`cpp` o `js`); `--platform`
// elige la plataforma para la que se compila ese backend. Host es el valor
// por defecto y conserva exactamente el camino histórico.

import { statSync } from "node:fs";
import { delimiter, join } from "node:path";

export const BUILD_PLATFORMS = ["host", "android", "emscripten"] as const;
export const TARGET_OSES = ["linux", "windows", "macos", "freebsd", "openbsd", "netbsd", "dragonfly"] as const;
export type TargetOs = (typeof TARGET_OSES)[number];
export const TARGET_ARCHES = ["x86_64", "aarch64", "armv7", "x86", "wasm32"] as const;
export type TargetArch = (typeof TARGET_ARCHES)[number];
export type BuildPlatform = (typeof BUILD_PLATFORMS)[number];
export const DEFAULT_PLATFORM: BuildPlatform = "host";

export const ANDROID_ABIS = ["arm64-v8a", "armeabi-v7a", "x86_64", "x86"] as const;
export type AndroidAbi = (typeof ANDROID_ABIS)[number];
export const DEFAULT_ANDROID_ABI: AndroidAbi = "arm64-v8a";
export const DEFAULT_ANDROID_API = 24;
export const MIN_ANDROID_API = 21;

export interface PlatformParse<T> {
  readonly ok: true;
  readonly value: T;
}
export interface PlatformFailure {
  readonly ok: false;
  readonly message: string;
  readonly kind?: "missing" | "invalid";
}
export type PlatformResult<T> = PlatformParse<T> | PlatformFailure;

export function is_build_platform(value: string): value is BuildPlatform {
  return (BUILD_PLATFORMS as readonly string[]).includes(value);
}

export function parse_platform(value: string | undefined): PlatformResult<BuildPlatform> {
  if (value === undefined || value.trim() === "") return { ok: true, value: DEFAULT_PLATFORM };
  const normalized = value.trim().toLowerCase();
  if (!is_build_platform(normalized)) {
    return {
      ok: false,
      kind: "invalid",
      message: `plataforma desconocida «${value}»; usa ${BUILD_PLATFORMS.map((item) => `«${item}»`).join(", ")}`,
    };
  }
  return { ok: true, value: normalized };
}

export function parse_target_os(value: string | undefined): PlatformResult<TargetOs | undefined> {
  if (value === undefined || value.trim() === "") return { ok: true, value: undefined };
  const normalized = value.trim().toLowerCase();
  if (!(TARGET_OSES as readonly string[]).includes(normalized)) {
    return {
      ok: false,
      kind: "invalid",
      message: `SO de destino desconocido «${value}»; usa ${TARGET_OSES.map((item) => `«${item}»`).join(", ")}`,
    };
  }
  return { ok: true, value: normalized as TargetOs };
}

export function parse_target_arch(value: string | undefined): PlatformResult<TargetArch | undefined> {
  if (value === undefined || value.trim() === "") return { ok: true, value: undefined };
  const normalized = value.trim().toLowerCase();
  const alias = normalized === "x64" || normalized === "amd64"
    ? "x86_64"
    : normalized === "arm64" || normalized === "arm64-v8a"
      ? "aarch64"
      : normalized === "armeabi-v7a" || normalized === "arm"
        ? "armv7"
        : normalized === "i686" || normalized === "i386"
          ? "x86"
          : normalized === "wasm"
            ? "wasm32"
            : normalized;
  if (!(TARGET_ARCHES as readonly string[]).includes(alias)) {
    return {
      ok: false,
      kind: "invalid",
      message: `arquitectura de destino desconocida «${value}»; usa ${TARGET_ARCHES.map((item) => `«${item}»`).join(", ")}`,
    };
  }
  return { ok: true, value: alias as TargetArch };
}

export function is_android_abi(value: string): value is AndroidAbi {
  return (ANDROID_ABIS as readonly string[]).includes(value);
}

export function parse_android_abi(value: string | undefined): PlatformResult<AndroidAbi> {
  if (value === undefined || value.trim() === "") return { ok: true, value: DEFAULT_ANDROID_ABI };
  const normalized = value.trim().toLowerCase();
  if (!is_android_abi(normalized)) {
    return {
      ok: false,
      kind: "invalid",
      message: `ABI de Android desconocida «${value}»; usa ${ANDROID_ABIS.map((item) => `«${item}»`).join(", ")} o «all»`,
    };
  }
  return { ok: true, value: normalized };
}

export function parse_android_abis(value: string | undefined): PlatformResult<readonly AndroidAbi[]> {
  if (value === undefined || value.trim() === "") return { ok: true, value: [DEFAULT_ANDROID_ABI] };
  const normalized = value.trim().toLowerCase();
  if (normalized === "all") return { ok: true, value: [...ANDROID_ABIS] };
  const parts = normalized
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (parts.length === 0) {
    return {
      ok: false,
      kind: "invalid",
      message: `ABI de Android inválida «${value}»; usa ${ANDROID_ABIS.map((item) => `«${item}»`).join(", ")}, una lista separada por comas o «all»`,
    };
  }
  const selected: AndroidAbi[] = [];
  for (const part of parts) {
    if (!is_android_abi(part)) {
      return {
        ok: false,
        kind: "invalid",
        message: `ABI de Android desconocida «${part}»; usa ${ANDROID_ABIS.map((item) => `«${item}»`).join(", ")} o «all»`,
      };
    }
    if (!selected.includes(part)) selected.push(part);
  }
  return { ok: true, value: selected };
}

export function parse_android_api(value: string | number | undefined): PlatformResult<number> {
  if (value === undefined || (typeof value === "string" && value.trim() === "")) {
    return { ok: true, value: DEFAULT_ANDROID_API };
  }
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < MIN_ANDROID_API) {
    return {
      ok: false,
      kind: "invalid",
      message: `API de Android inválida «${String(value)}»; usa un entero mayor o igual que ${MIN_ANDROID_API}`,
    };
  }
  return { ok: true, value: parsed };
}

export function platform_label(platform: BuildPlatform): string {
  if (platform === "android") return "Android";
  if (platform === "emscripten") return "Emscripten";
  return "host";
}

// Busca un ejecutable en PATH sin depender de `which`, para que la detección
// funcione igual en Linux, macOS y Windows.
export function find_executable(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const path = env.PATH ?? env.Path ?? "";
  const extensions =
    process.platform === "win32" && !/\.[a-z0-9]+$/i.test(name)
      ? (env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";").filter((item) => item.length > 0)
      : [""];
  for (const directory of path.split(delimiter)) {
    if (directory.length === 0) continue;
    for (const extension of extensions) {
      const candidate = join(directory, name + extension);
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // Sigue buscando.
      }
    }
  }
  return undefined;
}

export function is_file(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function is_directory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

