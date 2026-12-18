// Comando `pengu run`: compila y ejecuta el programa.
//
// Los argumentos posteriores a `--` se pasan al ejecutable generado (o al
// runtime de JavaScript cuando `--target js`).

import { spawnSync } from "node:child_process";
import { compile_file } from "../driver/compile.ts";
import { explain_failure } from "./build_command.ts";
import { flag_bool, flag_string, type ParsedArgs } from "./args.ts";
import { render_entry_failure, resolve_entry } from "./entry.ts";
import { parse_target } from "../driver/target.ts";
import { parse_int64_mode } from "../codegen/js_types.ts";
import { run_js_entry } from "../driver/js_runner.ts";
import { runtime_env } from "../driver/native.ts";
import { read_platform_options } from "./platform_options.ts";
import { read_build_profile } from "./build_profile.ts";
import { resolve_adb, run_android, run_android_apk, select_device } from "../driver/android.ts";
import { resolve_node, run_node } from "../driver/emscripten.ts";

export interface RunResult {
  readonly exit_code: number;
  readonly output: string;
}

export function run_run(args: ParsedArgs): RunResult {
  const resolution = resolve_entry(args.positionals);
  if (!resolution.ok) {
    return { exit_code: 1, output: render_entry_failure(resolution.failure, process.stderr.isTTY === true) };
  }
  const file = resolution.file;
  const link = flag_string(args, "link");
  const choice = parse_target(flag_string(args, "target"));
  if (!choice.ok) return { exit_code: 1, output: `error: ${choice.message}` };
  const int64 = parse_int64_mode(flag_string(args, "int64"));
  if (!int64.ok) return { exit_code: 1, output: `error: ${int64.message}` };
  const platform = read_platform_options(args, choice.target, "run");
  if (!platform.ok) return { exit_code: 1, output: `error: ${platform.message}` };
  const profile = read_build_profile(args);
  if (!profile.ok) return { exit_code: 1, output: `error: ${profile.message}` };
  if (flag_string(args, "out") !== undefined) {
    return { exit_code: 1, output: "error: --out solo se aplica a `pengu build`" };
  }

  const result = compile_file(file, {
    compiler: flag_string(args, "cxx") ?? flag_string(args, "compiler"),
    cc: flag_string(args, "cc"),
    link: link === undefined ? [] : link.split(",").map((item) => item.trim()).filter((item) => item.length > 0),
    target: choice.target,
    mode: "run",
    release: profile.value.release,
    size: profile.value.size,
    debug: profile.value.debug,
    lto: profile.value.lto,
    pch: profile.value.pch,
    int64: int64.mode,
    platform: platform.value.platform,
    target_os: platform.value.target_os,
    target_arch: platform.value.target_arch,
    android_abi: platform.value.android_abi,
    android_api: platform.value.android_api,
    ndk: platform.value.ndk,
    emsdk: platform.value.emsdk,
    threads: platform.value.threads,
  });
  if (!result.ok) {
    return { exit_code: 1, output: explain_failure(result, file) };
  }

  if (choice.target === "js") {
    if (result.js_entry_path === undefined) {
      return { exit_code: 1, output: "no se generó el punto de entrada de JavaScript" };
    }
    return run_js_entry(result.js_entry_path, args.passthrough);
  }

  if (result.binary_path === undefined) {
    return { exit_code: 1, output: explain_failure(result, file) };
  }
  if (platform.value.platform === "emscripten") {
    const node = resolve_node(platform.value.node);
    if (!node.ok) return { exit_code: 1, output: `error: ${node.message}` };
    return run_node(result.binary_path, args.passthrough, node.value);
  }
  if (platform.value.platform === "android") {
    const adb = resolve_adb(platform.value.adb);
    if (!adb.ok) return { exit_code: 1, output: `error: ${adb.message}` };
    const device = select_device(adb.value, platform.value.device);
    if (!device.ok) return { exit_code: 1, output: `error: ${device.message}` };
    if (/\.apk$/i.test(result.binary_path)) {
      return run_android_apk({
        adb: adb.value,
        device: device.value,
        package_name: result.android_application_id ?? "org.pengu.app",
        apk_path: result.binary_path,
        args: args.passthrough,
      });
    }
    return run_android({
      adb: adb.value,
      device: device.value,
      args: args.passthrough,
      binary_path: result.binary_path,
    });
  }
  const execution = spawnSync(result.binary_path, args.passthrough, {
    stdio: "inherit",
    env: result.native_plan === undefined ? process.env : runtime_env(result.native_plan, process.env),
  });
  return { exit_code: execution.status ?? 1, output: "" };
}
