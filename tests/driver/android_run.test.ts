import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run_android, select_device } from "../../src/driver/android.ts";

function fake_adb(devices: readonly string[]): { adb: string; log: string } {
  const dir = mkdtempSync(join(tmpdir(), "pengu_adb_"));
  const log = join(dir, "calls.log");
  const adb = join(dir, "adb");
  const lines = devices.map((serial) => `${serial}\tdevice`).join("\\n");
  writeFileSync(
    adb,
    `#!/bin/sh
if [ "$1" = "devices" ]; then
  echo "List of devices attached"
  printf "${lines}\\n"
  exit 0
fi
echo "$@" >> "${log}"
exit 0
`,
  );
  chmodSync(adb, 0o755);
  return { adb, log };
}

const skip_windows = process.platform === "win32";

describe("adb y ejecución Android", () => {
  test.skipIf(skip_windows)("selecciona el único dispositivo conectado", () => {
    const { adb } = fake_adb(["SERIAL1"]);
    expect(select_device(adb, undefined, {})).toEqual({ ok: true, value: "SERIAL1" });
  });

  test.skipIf(skip_windows)("exige --device cuando hay varios", () => {
    const { adb } = fake_adb(["SERIAL1", "SERIAL2"]);
    const result = select_device(adb, undefined, {});
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("--device");
    expect(select_device(adb, "SERIAL2", {})).toEqual({ ok: true, value: "SERIAL2" });
  });

  test.skipIf(skip_windows)("falla si no hay dispositivos", () => {
    const { adb } = fake_adb([]);
    const result = select_device(adb, undefined, {});
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain("ningún dispositivo");
  });

  test.skipIf(skip_windows)("push, chmod y shell con argumentos citados", () => {
    const { adb, log } = fake_adb(["SERIAL1"]);
    const execution = run_android({
      adb,
      device: "SERIAL1",
      args: ["hola mundo", "comillas'raras"],
      binary_path: join(tmpdir(), "program"),
    });
    expect(execution.exit_code).toBe(0);
    const calls = readFileSync(log, "utf8");
    expect(calls).toContain("-s SERIAL1 push");
    expect(calls).toContain("chmod 755 /data/local/tmp/pengu-");
    expect(calls).toContain("'hola mundo'");
    expect(calls).toContain("'comillas'\\''raras'");
  });
});
