// Toolchain de Emscripten: emsdk, em++, versión y ejecución con Node.
//
// Emscripten no es un sistema operativo: es el compilador que produce el
// wasm32. `--platform emscripten` selecciona su toolchain y el artefacto
// `.js` + `.wasm` que conserva el glue necesario para filesystem, random y
// procesos en Node.

import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import type { PlatformResult } from "./platform.ts";
import { find_executable, is_file } from "./platform.ts";
import type { CommandExecution } from "./android.ts";

export interface EmscriptenToolchain {
  readonly root: string;
  readonly compiler: string;
  readonly command: string;
  readonly shell: boolean;
  readonly version: string;
}

export interface EmscriptenResolveOptions {
  readonly emsdk?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
}

const MIN_EMSCRIPTEN_MAJOR = 4;

function is_batch(path: string): boolean {
  return /\.(bat|cmd)$/i.test(path);
}

function quote_for_shell(path: string): string {
  return `"${path.replace(/"/g, '\\"')}"`;
}

function emscripten_candidates(options: EmscriptenResolveOptions): string[] {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const extension = platform === "win32" ? ".bat" : "";
  const candidates: string[] = [];
  const add_root = (root: string): void => {
    candidates.push(join(root, "upstream", "emscripten", "em++" + extension));
    candidates.push(join(root, "emscripten", "em++" + extension));
    candidates.push(join(root, "em++" + extension));
  };
  if (options.emsdk !== undefined && options.emsdk.trim() !== "") {
    const explicit = options.emsdk.trim();
    if (is_file(explicit)) candidates.push(explicit);
    else add_root(explicit);
  }
  if (env.EMSDK !== undefined && env.EMSDK.trim() !== "") add_root(env.EMSDK.trim());
  if (env.EMSCRIPTEN_ROOT !== undefined && env.EMSCRIPTEN_ROOT.trim() !== "") {
    candidates.push(join(env.EMSCRIPTEN_ROOT.trim(), "em++" + extension));
  }
  if (env.HOME !== undefined && env.HOME.trim() !== "") {
    add_root(join(env.HOME.trim(), "emsdk"));
  }
  const from_path = find_executable("em++", env) ?? find_executable("em++" + extension, env);
  if (from_path !== undefined) candidates.push(from_path);
  return [...new Set(candidates)];
}

function read_version(command: string, shell: boolean): string | undefined {
  const result = spawnSync(command, ["--version"], { encoding: "utf8", shell });
  if (result.status !== 0) return undefined;
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(result.stdout ?? "");
  return match === null ? undefined : `${match[1]}.${match[2]}.${match[3]}`;
}

export function resolve_emscripten(
  options: EmscriptenResolveOptions = {},
): PlatformResult<EmscriptenToolchain> {
  const candidates = emscripten_candidates(options);
  if (candidates.length === 0) {
    return { ok: false, message: "no se encontró em++; instala emsdk o pasa --emsdk <dir>" };
  }
  for (const compiler of candidates) {
    if (!is_file(compiler)) continue;
    const shell = is_batch(compiler);
    const command = shell ? quote_for_shell(compiler) : compiler;
    const version = read_version(command, shell);
    if (version === undefined) continue;
    const major = Number(version.split(".")[0]);
    if (major < MIN_EMSCRIPTEN_MAJOR) {
      return {
        ok: false,
        kind: "invalid",
        message: `Emscripten ${version} es demasiado antiguo; se necesita ${MIN_EMSCRIPTEN_MAJOR}.0 o superior`,
      };
    }
    const root = dirname(dirname(compiler));
    return { ok: true, value: { root, compiler, command, shell, version } };
  }
  return { ok: false, message: "no se pudo ejecutar em++ --version; revisa la instalación de emsdk" };
}

export function emscripten_c_compiler(toolchain: EmscriptenToolchain): string {
  const name = /\.bat$/i.test(toolchain.compiler) ? "emcc.bat" : "emcc";
  return join(dirname(toolchain.compiler), name);
}

export function resolve_node(
  explicit: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): PlatformResult<string> {
  if (explicit !== undefined && explicit.trim() !== "") {
    if (is_file(explicit)) return { ok: true, value: explicit };
    return { ok: false, message: `no existe el ejecutable de Node «${explicit}»` };
  }
  const found = find_executable("node", env);
  if (found !== undefined) return { ok: true, value: found };
  return { ok: false, message: "no se encontró node; instálalo o pasa --node" };
}

export function run_node(js_path: string, args: readonly string[], node: string): CommandExecution {
  const result = spawnSync(node, [js_path, ...args], { stdio: "inherit" });
  return { exit_code: result.status ?? 1, output: "" };
}


