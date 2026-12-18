// Toolchain de Android: NDK, wrapper de Clang, adb y ejecución remota.
//
// No descarga nada. Si el NDK no está en el entorno ni en la ruta indicada,
// devuelve un fallo accionable para que el CLI lo convierta en diagnóstico.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { AndroidAbi, PlatformResult } from "./platform.ts";
import { find_executable, is_directory, is_file } from "./platform.ts";

export interface AndroidToolchain {
  readonly ndk_root: string;
  readonly version: string;
  readonly compiler: string;
  readonly abi: AndroidAbi;
  readonly api: number;
  readonly triple: string;
  readonly host_tag: string;
}

export interface AndroidResolveOptions {
  readonly ndk?: string;
  readonly abi: AndroidAbi;
  readonly api: number;
  readonly env?: NodeJS.ProcessEnv;
  readonly host_platform?: NodeJS.Platform;
  readonly host_arch?: string;
}

export interface CommandExecution {
  readonly exit_code: number;
  readonly output: string;
}

const ABI_TRIPLES: Readonly<Record<AndroidAbi, string>> = {
  "arm64-v8a": "aarch64-linux-android",
  "armeabi-v7a": "armv7a-linux-androideabi",
  x86_64: "x86_64-linux-android",
  x86: "i686-linux-android",
};

export function android_c_compiler(toolchain: AndroidToolchain): string {
  return toolchain.compiler.replace(/clang\+\+(\.cmd)?$/i, "clang$1");
}

const MIN_NDK_MAJOR = 29;

function version_major(version: string): number {
  const match = /^(\d+)/.exec(version.trim());
  return match === null ? 0 : Number(match[1]);
}

function read_ndk_version(root: string): string | undefined {
  const file = join(root, "source.properties");
  if (!is_file(file)) return undefined;
  try {
    const text = readFileSync(file, "utf8");
    const match = /^Pkg\.Revision\s*=\s*(.+)$/m.exec(text);
    return match?.[1]?.trim();
  } catch {
    return undefined;
  }
}

function compare_versions(a: string, b: string): number {
  return b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" });
}

function ndk_candidates(options: AndroidResolveOptions): string[] {
  const env = options.env ?? process.env;
  const candidates: string[] = [];
  if (options.ndk !== undefined && options.ndk.trim() !== "") candidates.push(options.ndk);
  for (const value of [env.ANDROID_NDK_HOME, env.ANDROID_NDK_ROOT]) {
    if (value !== undefined && value.trim() !== "") candidates.push(value);
  }
  for (const sdk of [env.ANDROID_HOME, env.ANDROID_SDK_ROOT]) {
    if (sdk === undefined || sdk.trim() === "") continue;
    const ndk_dir = join(sdk, "ndk");
    if (!is_directory(ndk_dir)) continue;
    try {
      const versions = readdirSync(ndk_dir)
        .filter((entry) => is_directory(join(ndk_dir, entry)))
        .sort(compare_versions);
      for (const version of versions) candidates.push(join(ndk_dir, version));
    } catch {
      // El SDK existe pero el directorio ndk no es legible.
    }
  }
  return [...new Set(candidates)];
}

function host_tags(platform: NodeJS.Platform, arch: string): string[] {
  if (platform === "win32") return ["windows-x86_64"];
  if (platform === "darwin") {
    return arch === "arm64" ? ["darwin-arm64", "darwin-x86_64"] : ["darwin-x86_64"];
  }
  return arch === "arm64" ? ["linux-aarch64", "linux-x86_64"] : ["linux-x86_64"];
}

function platform_bounds(root: string): { min: number; max: number } | undefined {
  const file = join(root, "meta", "platforms.json");
  if (!is_file(file)) return undefined;
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const record = parsed as Record<string, unknown>;
    const min = record["min"];
    const max = record["max"];
    if (typeof min !== "number" || typeof max !== "number") return undefined;
    return { min, max };
  } catch {
    return undefined;
  }
}

export function resolve_android(options: AndroidResolveOptions): PlatformResult<AndroidToolchain> {
  const candidates = ndk_candidates(options);
  if (candidates.length === 0) {
    return {
      ok: false,
      message: "no se encontró el NDK de Android",
    };
  }
  const platform = options.host_platform ?? process.platform;
  const arch = options.host_arch ?? String(process.arch);
  const tags = host_tags(platform, arch);
  let last_problem = "el NDK no contiene un toolchain LLVM válido";

  for (const root of candidates) {
    const version = read_ndk_version(root);
    if (version === undefined) {
      last_problem = `el NDK «${root}» no tiene source.properties con Pkg.Revision`;
      continue;
    }
    if (version_major(version) < MIN_NDK_MAJOR) {
      return {
        ok: false,
        kind: "invalid",
        message: `el NDK ${version} es demasiado antiguo para C++20 con libc++ moderno`,
      };
    }
    const bounds = platform_bounds(root);
    if (bounds !== undefined && (options.api < bounds.min || options.api > bounds.max)) {
      return {
        ok: false,
        kind: "invalid",
        message: `API de Android ${options.api} fuera del rango del NDK (${bounds.min}..${bounds.max})`,
      };
    }
    const triple = ABI_TRIPLES[options.abi];
    const extension = platform === "win32" ? ".cmd" : "";
    for (const tag of tags) {
      const bin = join(root, "toolchains", "llvm", "prebuilt", tag, "bin");
      const compiler = join(bin, `${triple}${options.api}-clang++${extension}`);
      if (is_file(compiler)) {
        return {
          ok: true,
          value: { ndk_root: root, version, compiler, abi: options.abi, api: options.api, triple, host_tag: tag },
        };
      }
      last_problem = `no existe el wrapper «${compiler}»`;
    }
  }
  return { ok: false, message: last_problem };
}

export function resolve_adb(
  explicit: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): PlatformResult<string> {
  if (explicit !== undefined && explicit.trim() !== "") {
    if (is_file(explicit)) return { ok: true, value: explicit };
    return { ok: false, message: `no existe el ejecutable de adb «${explicit}»` };
  }
  for (const sdk of [env.ANDROID_HOME, env.ANDROID_SDK_ROOT]) {
    if (sdk === undefined || sdk.trim() === "") continue;
    const candidate = join(sdk, "platform-tools", process.platform === "win32" ? "adb.exe" : "adb");
    if (is_file(candidate)) return { ok: true, value: candidate };
  }
  const found = find_executable("adb", env);
  if (found !== undefined) return { ok: true, value: found };
  return { ok: false, message: "no se encontró adb; instala platform-tools o pasa --adb" };
}

export function list_devices(adb: string): string[] {
  const result = spawnSync(adb, ["devices"], { encoding: "utf8" });
  if (result.status !== 0) return [];
  const lines = (result.stdout ?? "").split(/\r?\n/);
  const devices: string[] = [];
  for (const line of lines.slice(1)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length >= 2 && fields[0] !== "" && fields[1] === "device") devices.push(fields[0]!);
  }
  return devices;
}

export function select_device(
  adb: string,
  explicit: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): PlatformResult<string> {
  const devices = list_devices(adb);
  if (explicit !== undefined && explicit.trim() !== "") {
    if (devices.includes(explicit.trim())) return { ok: true, value: explicit.trim() };
    return { ok: false, message: `el dispositivo «${explicit}» no está conectado (adb devices)` };
  }
  if (env.ANDROID_SERIAL !== undefined && env.ANDROID_SERIAL.trim() !== "") {
    const serial = env.ANDROID_SERIAL.trim();
    if (devices.includes(serial)) return { ok: true, value: serial };
    return { ok: false, message: `ANDROID_SERIAL «${serial}» no aparece en adb devices` };
  }
  if (devices.length === 1) return { ok: true, value: devices[0]! };
  if (devices.length === 0) {
    return { ok: false, message: "no hay ningún dispositivo Android conectado; arranca un emulador o conecta uno por USB" };
  }
  return {
    ok: false,
    message: `hay ${devices.length} dispositivos conectados; elige uno con --device o ANDROID_SERIAL`,
  };
}

function shell_quote(value: string): string {
  if (/^[A-Za-z0-9_./:=@+-]+$/.test(value)) return value;
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

export interface AndroidRunOptions {
  readonly adb: string;
  readonly device: string;
  readonly args: readonly string[];
  readonly binary_path: string;
}

export function run_android(options: AndroidRunOptions): CommandExecution {
  const hash = createHash("sha1").update(options.binary_path).digest("hex").slice(0, 12);
  const remote_dir = `/data/local/tmp/pengu-${hash}`;
  const remote_binary = `${remote_dir}/program`;
  const adb_args = ["-s", options.device];

  const mkdir = spawnSync(options.adb, [...adb_args, "shell", `mkdir -p ${shell_quote(remote_dir)}`], {
    encoding: "utf8",
  });
  if (mkdir.status !== 0) {
    return { exit_code: 1, output: (mkdir.stderr ?? "").trim() || "adb no pudo crear el directorio remoto" };
  }
  const push = spawnSync(options.adb, [...adb_args, "push", options.binary_path, remote_binary], {
    encoding: "utf8",
  });
  if (push.status !== 0) {
    return { exit_code: 1, output: (push.stderr ?? "").trim() || "adb no pudo copiar el ejecutable" };
  }
  const chmod = spawnSync(options.adb, [...adb_args, "shell", `chmod 755 ${shell_quote(remote_binary)}`], {
    encoding: "utf8",
  });
  if (chmod.status !== 0) {
    return { exit_code: 1, output: (chmod.stderr ?? "").trim() || "adb no pudo marcar el ejecutable" };
  }

  const command = [remote_binary, ...options.args.map(shell_quote)].join(" ");
  const run = spawnSync(options.adb, [...adb_args, "shell", command], { stdio: "inherit" });
  return { exit_code: run.status ?? 1, output: "" };
}

export interface AndroidApkRunOptions {
  readonly adb: string;
  readonly device: string;
  readonly package_name: string;
  readonly apk_path: string;
  readonly args: readonly string[];
}

export function run_android_apk(options: AndroidApkRunOptions): CommandExecution {
  const adb_args = ["-s", options.device];
  const install = spawnSync(options.adb, [...adb_args, "install", "-r", options.apk_path], { encoding: "utf8" });
  if (install.status !== 0) {
    return { exit_code: 1, output: (install.stderr ?? "").trim() || "adb no pudo instalar el APK" };
  }
  const component = `${options.package_name}/android.app.NativeActivity`;
  const start = spawnSync(
    options.adb,
    [...adb_args, "shell", "am", "start", "-n", component, ...(options.args.length === 0 ? [] : ["--es", "args", options.args.join(" ")])],
    { encoding: "utf8" },
  );
  if (start.status !== 0) {
    return { exit_code: 1, output: (start.stderr ?? start.stdout ?? "").trim() || "adb no pudo lanzar la actividad" };
  }
  return { exit_code: 0, output: (start.stdout ?? "").trim() };
}
