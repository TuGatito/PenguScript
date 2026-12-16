// Arca en ejecución: incluir un ejecutable/script como recurso, extraerlo a un
// directorio temporal privado, ejecutarlo sin shell y limpiar siempre.

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile_file } from "../../src/driver/compile.ts";
import { find_cc } from "../../src/driver/toolchain.ts";

function project(name: string, manifest: string, files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), `pengu_arca_exec_${name}_`));
  writeFileSync(join(root, "pengu.toml"), manifest);
  for (const [path, content] of Object.entries(files)) {
    const absolute = join(root, path);
    mkdirSync(join(absolute, ".."), { recursive: true });
    writeFileSync(absolute, content, { mode: 0o644 });
  }
  return root;
}

function manifest(extra = ""): string {
  return [
    "[package]",
    'name = "arca-exec-demo"',
    'version = "0.1.0"',
    'type = "bin"',
    'kind = "cpp"',
    'entry = "src/main.pengu"',
    "",
    extra,
  ].join("\n");
}

function compile_ok(result: ReturnType<typeof compile_file>): string {
  if (!result.ok || result.binary_path === undefined) {
    throw new Error(result.diagnostics.map((item) => `${item.code}: ${item.message}`).join("\n") + "\n" + result.output);
  }
  return result.binary_path;
}

const SCRIPT_SOURCE = `invoke "std/io"
invoke "std/arca"
invoke "std/process"
invoke "std/string"
invoke "std/vector"

main = -> void
  const tool = arca::find("tool.sh").value()
  const r = arca::run(tool, vector<string>["uno", "dos; echo INYECTADO", "a b"])
  io::println("ok=#{r.is_ok()} code=#{r.code} out=#{r.stdout.trim()} err=#{r.stderr.trim()} herr=#{r.error == ""}")
  const bad = arca::Asset(999)
  const b = arca::run(bad, vector<string>[])
  io::println("bad=#{b.started} #{b.code} #{b.error}")
`;

describe("arca ejecuta recursos", () => {
  test.skipIf(process.platform === "win32")("ejecuta un script sin bit ejecutable, sin shell y limpia el temporal", () => {
    const root = project("script", manifest('[arca]\ndir = "resources"\n'), {
      "src/main.pengu": SCRIPT_SOURCE,
      "resources/tool.sh": `#!/bin/sh
printf 'args=%s' ""
for arg in "$@"; do printf ' [%s]' "$arg"; done
printf '\\n'
printf 'err=%s\\n' "$1" >&2
exit 5
`,
    });
    const binary = compile_ok(compile_file(join(root, "src/main.pengu")));
    const temp = join(root, "tmp");
    mkdirSync(temp);
    const run = spawnSync(binary, [], { encoding: "utf8", env: { ...process.env, TMPDIR: temp } });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe(
      "ok=false code=5 out=args= [uno] [dos; echo INYECTADO] [a b] err=err=uno herr=true\n" +
        "bad=false -1 recurso Arca inexistente\n",
    );
    expect(readdirSync(temp)).toEqual([]);
  });

  test.skipIf(find_cc() === undefined)("extrae y ejecuta un ELF embebido con argv literal", () => {
    const cc = find_cc();
    if (cc === undefined) return;
    const root = project("elf", manifest('[arca]\ndir = "resources"\ncompress = "auto"\n'), {
      "src/main.pengu": `invoke "std/io"
invoke "std/arca"
invoke "std/process"
invoke "std/string"
invoke "std/vector"

main = -> void
  const tool = arca::find("tool").value()
  const r = arca::run(tool, vector<string>["semi;colon", "espacios aqui"])
  io::println("ok=#{r.is_ok()} code=#{r.code} out=#{r.stdout.trim()} err=#{r.stderr.trim()} herr=#{r.error == ""}")
`,
    });
    const helper = join(root, "helper.c");
    writeFileSync(
      helper,
      '#include <stdio.h>\nint main(int argc, char **argv) {\n  printf("argc=%d", argc);\n  for (int i = 1; i < argc; ++i) printf(" [%s]", argv[i]);\n  printf("\\n");\n  fprintf(stderr, "err:%s\\n", argc > 1 ? argv[1] : "");\n  return 3;\n}\n',
    );
    mkdirSync(join(root, "resources"), { recursive: true });
    const built = spawnSync(cc, ["-o", join(root, "resources", "tool"), helper], { encoding: "utf8" });
    if (built.status !== 0) throw new Error(built.stderr);
    const binary = compile_ok(compile_file(join(root, "src/main.pengu")));
    const run = spawnSync(binary, [], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe(
      "ok=false code=3 out=argc=3 [semi;colon] [espacios aqui] err=err:semi;colon herr=true\n",
    );
  });
});
