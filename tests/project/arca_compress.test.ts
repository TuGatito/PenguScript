// F13.B: códec LZ4 determinista y selección de compresión de Arca.

import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import {
  ARCA_CODEC_VERSION,
  compress_asset,
  deflate_compress,
  lz4_compress,
  lz4_decompress,
} from "../../src/project/arca_compress.ts";

function sample(size: number): Buffer {
  const data = Buffer.allocUnsafe(size);
  for (let index = 0; index < size; index += 1) data[index] = (index * 31 + (index >>> 3)) & 0xff;
  return data;
}

describe("códec LZ4 de Arca", () => {
  test("roundtrip de texto, binario y NUL", () => {
    const inputs = [
      Buffer.from("<html><body>hola</body></html>".repeat(40)),
      Buffer.from([0, 0, 0, 65, 0, 66, 255, 0, 1, 2, 3]),
      sample(4096),
    ];
    for (const input of inputs) {
      const compressed = lz4_compress(input);
      const restored = lz4_decompress(compressed, input.length);
      expect(restored).toEqual(input);
    }
  });

  test("es determinista", () => {
    const input = Buffer.from("arca comprime esto ".repeat(100));
    expect(lz4_compress(input)).toEqual(lz4_compress(input));
  });

  test("reduce texto repetitivo", () => {
    const input = Buffer.from("0123456789abcdef".repeat(128));
    expect(lz4_compress(input).length).toBeLessThan(input.length / 2);
  });

  test("rechaza bloques truncados y offsets inválidos", () => {
    const input = Buffer.from("hola hola hola hola");
    const compressed = lz4_compress(input);
    expect(lz4_decompress(compressed.subarray(0, compressed.length - 1), input.length)).toBeUndefined();
    const invalid = Buffer.from([0x10, 0x00, 0x00, 0x00]);
    expect(lz4_decompress(invalid, 16)).toBeUndefined();
    expect(lz4_decompress(compressed, input.length - 1)).toBeUndefined();
  });

  test("auto usa LZ4 solo si ahorra y max usa DEFLATE", () => {
    const repetitive = Buffer.from("repite esto muchas veces\n".repeat(200));
    const random = randomBytes(2048);
    expect(compress_asset(repetitive, "auto").codec).toBe(1);
    expect(compress_asset(random, "auto").codec).toBe(0);
    expect(compress_asset(repetitive, "max").codec).toBe(2);
    expect(compress_asset(random, "max").codec).toBe(0);
    expect(compress_asset(repetitive, "none").codec).toBe(0);
  });

  test("DEFLATE se descomprime con zlib", () => {
    const input = Buffer.from("def late esto ".repeat(100));
    const compressed = deflate_compress(input);
    expect(inflateRawSync(compressed)).toEqual(input);
    expect(ARCA_CODEC_VERSION).toBe(1);
  });
});
