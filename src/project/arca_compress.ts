// Códecs de compresión de Arca.
//
// LZ4 block lo implementamos aquí para que el build sea determinista y no
// dependa de una biblioteca nativa. DEFLATE usa el zlib de Bun/Node; el
// decoder C++ vive en `src/codegen/arca_deflate_source.ts`.

import { deflateRawSync } from "node:zlib";
import type { ArcaCompression } from "./manifest.ts";

/** Cambiar la implementación o el formato invalida la caché de Arca. */
export const ARCA_CODEC_VERSION = 1;

/** Bytes mínimos que debe ahorrar una compresión para compensar su coste. */
const MIN_SAVINGS = 16;

/** Códigos guardados en la tabla generada. */
export type ArcaCodec = 0 | 1 | 2;

export interface ArcaCompressed {
  readonly codec: ArcaCodec;
  readonly bytes: Buffer;
}

function worth(original: Buffer, compressed: Buffer): boolean {
  return original.length >= 32 && compressed.length < original.length && original.length - compressed.length >= MIN_SAVINGS;
}

const MIN_MATCH = 4;
const MAX_DISTANCE = 65535;
const MF_LIMIT = 12;
const LAST_LITERALS = 5;
const HASH_BITS = 16;
const HASH_SIZE = 1 << HASH_BITS;
const MAX_CHAIN = 64;

function hash4(data: Buffer, offset: number): number {
  const value =
    (data[offset]! | (data[offset + 1]! << 8) | (data[offset + 2]! << 16) | (data[offset + 3]! << 24)) >>> 0;
  return Math.imul(value, 0x9e3779b1) >>> (32 - HASH_BITS);
}

function write_length(output: Buffer, state: { offset: number }, length: number): void {
  while (length >= 255) {
    output[state.offset] = 255;
    state.offset += 1;
    length -= 255;
  }
  output[state.offset] = length;
  state.offset += 1;
}

/**
 * Comprime un bloque LZ4. El tamaño original no se guarda dentro del bloque:
 * el catálogo de Arca ya lo conoce.
 */
export function lz4_compress(input: Buffer): Buffer {
  const length = input.length;
  const output = Buffer.allocUnsafe(Math.max(16, length + Math.ceil(length / 255) + 32));
  const state = { offset: 0 };
  let anchor = 0;
  let position = 0;

  const head = new Int32Array(HASH_SIZE).fill(-1);
  const chain = new Int32Array(length).fill(-1);

  const insert = (index: number): void => {
    if (index + MIN_MATCH > length) return;
    const slot = hash4(input, index);
    chain[index] = head[slot]!;
    head[slot] = index;
  };

  const find = (index: number, slot: number): { readonly start: number; readonly size: number } | undefined => {
    const max_size = length - LAST_LITERALS - index;
    if (max_size < MIN_MATCH) return undefined;
    let candidate = head[slot]!;
    let attempts = 0;
    let best_start = -1;
    let best_size = 0;
    while (candidate >= 0 && index - candidate <= MAX_DISTANCE && attempts < MAX_CHAIN) {
      attempts += 1;
      if (
        input[candidate] === input[index] &&
        input[candidate + 1] === input[index + 1] &&
        input[candidate + 2] === input[index + 2] &&
        input[candidate + 3] === input[index + 3]
      ) {
        let size = MIN_MATCH;
        while (size < max_size && input[candidate + size] === input[index + size]) size += 1;
        if (size > best_size) {
          best_start = candidate;
          best_size = size;
          if (size === max_size) break;
        }
      }
      candidate = chain[candidate]!;
    }
    return best_start < 0 ? undefined : { start: best_start, size: best_size };
  };

  const emit = (literal_end: number, offset?: number, match_size?: number): void => {
    const literal_size = literal_end - anchor;
    const token_offset = state.offset;
    output[state.offset] = 0;
    state.offset += 1;
    if (literal_size >= 15) {
      output[token_offset] = 15 << 4;
      write_length(output, state, literal_size - 15);
    } else {
      output[token_offset] = literal_size << 4;
    }
    if (literal_size > 0) {
      input.copy(output, state.offset, anchor, literal_end);
      state.offset += literal_size;
    }
    if (offset !== undefined && match_size !== undefined) {
      output[state.offset] = offset & 0xff;
      output[state.offset + 1] = (offset >>> 8) & 0xff;
      state.offset += 2;
      const encoded = match_size - MIN_MATCH;
      if (encoded >= 15) {
        output[token_offset] |= 15;
        write_length(output, state, encoded - 15);
      } else {
        output[token_offset] |= encoded;
      }
    }
  };

  while (position <= length - MF_LIMIT) {
    const slot = hash4(input, position);
    const match = find(position, slot);
    if (match !== undefined) {
      emit(position, position - match.start, match.size);
      const end = position + match.size;
      for (let index = position + 1; index < end; index += 1) insert(index);
      position = end;
      anchor = end;
      continue;
    }
    insert(position);
    position += 1;
  }
  emit(length);
  return output.subarray(0, state.offset);
}

function read_length(data: Buffer, state: { offset: number }): number | undefined {
  let length = 0;
  while (true) {
    if (state.offset >= data.length) return undefined;
    const value = data[state.offset]!;
    state.offset += 1;
    length += value;
    if (value !== 255) return length;
  }
}

/** Descomprime un bloque LZ4 de tamaño original conocido. */
export function lz4_decompress(data: Buffer, size: number): Buffer | undefined {
  if (!Number.isSafeInteger(size) || size < 0) return undefined;
  if (size === 0) return data.length === 0 ? Buffer.alloc(0) : undefined;
  const output = Buffer.allocUnsafe(size);
  const state = { offset: 0 };
  let written = 0;
  while (state.offset < data.length) {
    const token = data[state.offset]!;
    state.offset += 1;
    let literals = token >>> 4;
    if (literals === 15) {
      const extra = read_length(data, state);
      if (extra === undefined) return undefined;
      literals += extra;
    }
    if (state.offset + literals > data.length || written + literals > size) return undefined;
    data.copy(output, written, state.offset, state.offset + literals);
    state.offset += literals;
    written += literals;
    if (state.offset === data.length) break;
    if (state.offset + 2 > data.length) return undefined;
    const distance = data[state.offset]! | (data[state.offset + 1]! << 8);
    state.offset += 2;
    if (distance === 0 || distance > written) return undefined;
    let match = token & 0x0f;
    if (match === 15) {
      const extra = read_length(data, state);
      if (extra === undefined) return undefined;
      match += extra;
    }
    match += MIN_MATCH;
    if (written + match > size) return undefined;
    for (let index = 0; index < match; index += 1) {
      output[written + index] = output[written - distance + index]!;
    }
    written += match;
  }
  return written === size ? output : undefined;
}

export function deflate_compress(input: Buffer): Buffer {
  return deflateRawSync(input, { level: 9 });
}

/** Elige el códec según el modo configurado en `[arca].compress`. */
export function compress_asset(input: Buffer, mode: ArcaCompression): ArcaCompressed {
  if (mode === "none" || input.length === 0) return { codec: 0, bytes: input };
  if (mode === "auto") {
    const compressed = lz4_compress(input);
    return worth(input, compressed) ? { codec: 1, bytes: compressed } : { codec: 0, bytes: input };
  }
  const compressed = deflate_compress(input);
  return worth(input, compressed) ? { codec: 2, bytes: compressed } : { codec: 0, bytes: input };
}
