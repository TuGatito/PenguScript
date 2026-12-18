// Lectura y validación de las opciones de plataforma del CLI.
//
// Centraliza las combinaciones para que `build`, `run` y `doctor` no acepten
// flags que luego se ignoran en silencio.

import type { ParsedArgs } from "./args.ts";
import { flag_bool, flag_string } from "./args.ts";
import type { AndroidAbi, BuildPlatform, TargetArch, TargetOs } from "../driver/platform.ts";
import { parse_android_abis, parse_android_api, parse_platform, parse_target_arch, parse_target_os } from "../driver/platform.ts";
import type { Target } from "../driver/target.ts";

export interface PlatformCliOptions {
  readonly platform: BuildPlatform;
  readonly target_os?: TargetOs;
  readonly target_arch?: TargetArch;
  readonly android_abi: AndroidAbi;
  readonly android_abis: readonly AndroidAbi[];
  readonly android_api: number;
  readonly ndk?: string;
  readonly emsdk?: string;
  readonly node?: string;
  readonly adb?: string;
  readonly device?: string;
  readonly threads: boolean;
}

export type PlatformCliResult =
  | { readonly ok: true; readonly value: PlatformCliOptions }
  | { readonly ok: false; readonly message: string };

function has(args: ParsedArgs, name: string): boolean {
  return args.flags[name] !== undefined;
}

export function read_platform_options(
  args: ParsedArgs,
  target: Target,
  command: "build" | "run",
): PlatformCliResult {
  const platform = parse_platform(flag_string(args, "platform"));
  if (!platform.ok) return { ok: false, message: platform.message };
  const target_os = parse_target_os(flag_string(args, "target-os"));
  if (!target_os.ok) return { ok: false, message: target_os.message };
  const target_arch = parse_target_arch(flag_string(args, "target-arch"));
  if (!target_arch.ok) return { ok: false, message: target_arch.message };
  if (platform.value !== "host" && (has(args, "target-os") || has(args, "target-arch"))) {
    return { ok: false, message: "--target-os y --target-arch solo se aplican a --platform host" };
  }
  if (target === "js" && platform.value !== "host") {
    return { ok: false, message: `--platform ${platform.value} no se aplica a --target js` };
  }
  const abi = parse_android_abis(flag_string(args, "android-abi"));
  if (!abi.ok) return { ok: false, message: abi.message };
  if (command === "run" && abi.value.length !== 1) {
    return {
      ok: false,
      message: "--android-abi all o una lista solo se aplica a `pengu build`; elige una ABI para `pengu run`",
    };
  }
  const first_abi = abi.value[0];
  if (first_abi === undefined) return { ok: false, message: "no se seleccionó ninguna ABI de Android" };
  const api = parse_android_api(flag_string(args, "android-api"));
  if (!api.ok) return { ok: false, message: api.message };

  const android_only = ["android-abi", "android-api", "ndk"] as const;
  for (const name of android_only) {
    if (platform.value !== "android" && has(args, name)) {
      return { ok: false, message: `--${name} solo se aplica a --platform android` };
    }
  }
  const emscripten_only = ["emsdk", "threads"] as const;
  for (const name of emscripten_only) {
    if (platform.value !== "emscripten" && has(args, name)) {
      return { ok: false, message: `--${name} solo se aplica a --platform emscripten` };
    }
  }
  if (command === "build" && has(args, "node")) {
    return { ok: false, message: "--node solo se aplica a `pengu run`" };
  }
  if (command === "build" && (has(args, "adb") || has(args, "device"))) {
    return { ok: false, message: "--adb y --device solo se aplican a `pengu run`" };
  }
  if (has(args, "node") && platform.value !== "emscripten") {
    return { ok: false, message: "--node solo se aplica a --platform emscripten" };
  }
  if ((has(args, "adb") || has(args, "device")) && platform.value !== "android") {
    return { ok: false, message: "--adb y --device solo se aplican a --platform android" };
  }

  return {
    ok: true,
    value: {
      platform: platform.value,
      target_os: target_os.value,
      target_arch: target_arch.value,
      android_abi: first_abi,
      android_abis: abi.value,
      android_api: api.value,
      ndk: flag_string(args, "ndk"),
      emsdk: flag_string(args, "emsdk"),
      node: flag_string(args, "node"),
      adb: flag_string(args, "adb"),
      device: flag_string(args, "device"),
      threads: flag_bool(args, "threads"),
    },
  };
}
