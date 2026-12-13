// Arca: materializa el catálogo de recursos en C++ y assembly.
//
// El assembly usa `.incbin` para que un recurso grande no se convierta en un
// array de bytes gigante en el C++ generado. Los archivos se copian primero a
// una instantánea dentro de la caché: así el `.incbin` siempre referencia una
// ruta ASCII relativa y una compilación no puede leer un archivo que cambió
// entre el escaneo y el ensamblado.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { ArcaCatalog, ArcaEntry } from "../project/arca.ts";
import { compress_asset } from "../project/arca_compress.ts";
import type { ArcaCodec } from "../project/arca_compress.ts";
import type { ArcaCompression } from "../project/manifest.ts";
import { ARCA_DEFLATE_SOURCE, ARCA_DEFLATE_STUB } from "../codegen/arca_deflate_source.ts";
import { CODES } from "../diagnostics/codes.ts";

// Cambiar el formato del catálogo o de los símbolos invalida la caché.
export const ARCA_FORMAT_VERSION = 2;

export type ArcaFormat = "elf" | "macho" | "coff" | "wasm";

export interface ArcaEmbedded {
  readonly cpp_path: string;
  readonly asm_path: string | undefined;
  readonly codec_path: string;
  readonly assets_dir: string;
  readonly files: readonly string[];
  readonly compressed: number;
  readonly original_size: number;
  readonly stored_size: number;
}

export type ArcaEmbed =
  | { readonly ok: true; readonly embedded: ArcaEmbedded }
  | { readonly ok: false; readonly code: string; readonly message: string };

interface PreparedEntry {
  readonly entry: ArcaEntry;
  readonly stored_size: number;
  readonly codec: ArcaCodec;
}

function snapshot_name(index: number): string {
  return `${String(index).padStart(6, "0")}.bin`;
}

// Rutas que produce la integración, sin tocar disco. Permite comprobar la
// caché antes de volver a copiar recursos grandes.
export function arca_embed_paths(cache_dir: string, count: number): ArcaEmbedded {
  const cpp_path = join(cache_dir, "arca_assets.cpp");
  const asm_path = count === 0 ? undefined : join(cache_dir, "arca_assets.s");
  const codec_path = join(cache_dir, "arca_codec.cpp");
  const assets_dir = join(cache_dir, "arca");
  const files = [
    cpp_path,
    codec_path,
    ...(asm_path === undefined ? [] : [asm_path]),
    ...Array.from({ length: count }, (_, index) => join(assets_dir, snapshot_name(index))),
  ];
  return {
    cpp_path,
    asm_path,
    codec_path,
    assets_dir,
    files,
    compressed: 0,
    original_size: 0,
    stored_size: 0,
  };
}

function sha256_buffer(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function section(format: ArcaFormat): string {
  switch (format) {
    case "macho":
      return ".section __TEXT,__const";
    case "coff":
      return ".section .rdata,\"dr\"";
    case "wasm":
      return ".section .rodata,\"\",@";
    default:
      return ".section .rodata";
  }
}

function symbol(name: string, format: ArcaFormat): string {
  return format === "macho" ? `_${name}` : name;
}

function cpp_table(entries: readonly PreparedEntry[]): string {
  const lines = ["// Generado por PenguScript. No editar.", "#include \"pengu_rt.hpp\"", ""];
  for (let index = 0; index < entries.length; index += 1) {
    lines.push(`extern "C" const unsigned char arca_asset_${index}[];`);
  }
  lines.push("");
  lines.push("namespace pengu {");
  if (entries.length === 0) {
    lines.push("extern const arca_detail::ArcaEntry ARCA_ENTRIES[] = { {\"\", 0, 0, 0, nullptr} };");
  } else {
    lines.push("extern const arca_detail::ArcaEntry ARCA_ENTRIES[] = {");
    for (let index = 0; index < entries.length; index += 1) {
      const prepared = entries[index]!;
      const entry = prepared.entry;
      lines.push(
        `  {${JSON.stringify(entry.name)}, ${entry.size}, ${prepared.stored_size}, ${prepared.codec}, arca_asset_${index}},`,
      );
    }
    lines.push("};");
  }
  lines.push(`extern const std::size_t ARCA_COUNT = ${entries.length};`);
  lines.push("}");
  lines.push("");
  return lines.join("\n");
}

function asm_file(entries: readonly PreparedEntry[], format: ArcaFormat): string {
  const lines: string[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const prepared = entries[index]!;
    const start = symbol(`arca_asset_${index}`, format);
    const end = symbol(`arca_asset_${index}_end`, format);
    const path = `arca/${snapshot_name(index).replace(/\\/g, "/")}`;
    lines.push(section(format));
    lines.push(`.globl ${start}`);
    lines.push(`${start}:`);
    if (prepared.stored_size === 0) {
      // Un string_view(ptr, 0) necesita un puntero no nulo.
      lines.push(".byte 0");
    } else {
      lines.push(`.incbin "${path}"`);
    }
    lines.push(`.globl ${end}`);
    lines.push(`${end}:`);
    if (format === "elf" || format === "wasm") {
      lines.push(`.size ${start}, ${end} - ${start}`);
      lines.push(`.size ${end}, 0`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function embed_arca(
  cache_dir: string,
  catalog: ArcaCatalog,
  format: ArcaFormat,
  compress: ArcaCompression,
): ArcaEmbed {
  const assets_dir = join(cache_dir, "arca");
  mkdirSync(assets_dir, { recursive: true });

  const prepared: PreparedEntry[] = [];
  let compressed = 0;
  let original_size = 0;
  let stored_size = 0;
  let has_deflate = false;

  for (let index = 0; index < catalog.entries.length; index += 1) {
    const entry = catalog.entries[index]!;
    const target = join(assets_dir, snapshot_name(index));
    try {
      const data = readFileSync(entry.path);
      if (data.length !== entry.size) {
        return {
          ok: false,
          code: CODES.arca_embed_failed,
          message: `el recurso «${entry.name}» cambió de tamaño durante la compilación`,
        };
      }
      if (sha256_buffer(data) !== entry.sha256) {
        return {
          ok: false,
          code: CODES.arca_embed_failed,
          message: `el recurso «${entry.name}» cambió durante la compilación`,
        };
      }
      const encoded = compress_asset(data, compress);
      writeFileSync(target, encoded.bytes);
      if (encoded.codec !== 0) compressed += 1;
      if (encoded.codec === 2) has_deflate = true;
      original_size += entry.size;
      stored_size += encoded.bytes.length;
      prepared.push({ entry, stored_size: encoded.bytes.length, codec: encoded.codec });
    } catch (error) {
      return {
        ok: false,
        code: CODES.arca_embed_failed,
        message: `no se pudo preparar el recurso «${entry.name}»: ${String(error)}`,
      };
    }
  }

  const cpp_path = join(cache_dir, "arca_assets.cpp");
  writeFileSync(cpp_path, cpp_table(prepared), "utf8");

  const asm_path = prepared.length === 0 ? undefined : join(cache_dir, "arca_assets.s");
  if (asm_path !== undefined) {
    writeFileSync(asm_path, asm_file(prepared, format), "utf8");
  }

  const codec_path = join(cache_dir, "arca_codec.cpp");
  writeFileSync(codec_path, has_deflate ? ARCA_DEFLATE_SOURCE : ARCA_DEFLATE_STUB, "utf8");

  const files = [
    cpp_path,
    codec_path,
    ...(asm_path === undefined ? [] : [asm_path]),
    ...prepared.map((_, index) => join(assets_dir, snapshot_name(index))),
  ];
  return {
    ok: true,
    embedded: {
      cpp_path,
      asm_path,
      codec_path,
      assets_dir,
      files,
      compressed,
      original_size,
      stored_size,
    },
  };
}
