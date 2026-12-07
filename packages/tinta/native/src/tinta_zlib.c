/* SPDX-License-Identifier: MIT */

/*
 * tinta_zlib.c — decodificación gzip, deflate, Brotli y Zstandard.
 *
 * gzip/deflate usan zlib; Brotli y Zstandard usan las fuentes vendorizadas en
 * `third_party/`. El shim posee el búfer descomprimido y solo entrega handles
 * opacos y buffers hexadecimales. `max_out` se comprueba mientras se decodifica:
 * la salida nunca crece por encima del límite del cliente, así que una bomba de
 * compresión no puede agotar la memoria. Zstandard además acota la ventana del
 * frame al límite solicitado.
 *
 * gzip se decodifica con el envoltorio RFC 1952 de zlib, que verifica CRC-32 e
 * ISIZE. deflate se acepta con envoltorio zlib (RFC 1950) o crudo (RFC 1951);
 * el formato se decide por la cabecera y no se reintenta una segunda
 * decodificación. Brotli es RFC 7932 y Zstandard RFC 8878; ambos exigen un
 * único flujo completo y rechazan truncación, frames concatenados y basura al
 * final. Brotli no incluye checksum; Zstandard verifica el suyo si el frame lo
 * declara. Un diccionario preajustado no soportado devuelve un error estable.
 *
 * Es código nativo: no promete memoria segura fuera de esta frontera ni
 * sustituye a las garantías de zlib, Brotli o Zstandard.
 */

#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif

#include "tinta_zlib.h"

#include <limits.h>
#include <pthread.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include <brotli/decode.h>
#include <brotli/encode.h>
#include <zlib.h>
#include <zstd.h>

#define TINTA_ZLIB_CHUNK ((size_t)16384)
#define TINTA_ZLIB_GZIP_BITS (MAX_WBITS + 16)
#define TINTA_ZLIB_ZLIB_BITS MAX_WBITS
#define TINTA_ZLIB_RAW_BITS (-MAX_WBITS)

typedef struct tinta_zlib_slot {
  unsigned char *data;
  size_t len;
  int used;
  uint32_t generation;
  size_t index;
} tinta_zlib_slot;

static pthread_mutex_t registry_lock = PTHREAD_MUTEX_INITIALIZER;
static tinta_zlib_slot **registry_slots = NULL;
static size_t registry_count = 0;
static size_t registry_capacity = 0;
static uint32_t registry_generation = 1;

static tinta_zlib_status ok_status(size_t needed) {
  tinta_zlib_status status;
  status.ok = 1;
  status.kind = TINTA_ZLIB_OK;
  status.needed = needed;
  return status;
}

static tinta_zlib_status error_status(int kind) {
  tinta_zlib_status status;
  status.ok = 0;
  status.kind = kind;
  status.needed = 0;
  return status;
}

static tinta_zlib_decode_result decode_error(int kind) {
  tinta_zlib_decode_result result;
  result.ok = 0;
  result.kind = kind;
  result.handle = 0;
  result.out_len = 0;
  return result;
}

static tinta_zlib_decode_result decode_ok(int64_t handle, size_t out_len) {
  tinta_zlib_decode_result result;
  result.ok = 1;
  result.kind = TINTA_ZLIB_OK;
  result.handle = handle;
  result.out_len = out_len;
  return result;
}

static tinta_zlib_read_result read_error(int kind, size_t needed) {
  tinta_zlib_read_result result;
  result.ok = 0;
  result.kind = kind;
  result.needed = needed;
  result.written = 0;
  return result;
}

static tinta_zlib_read_result read_ok(size_t needed, size_t written) {
  tinta_zlib_read_result result;
  result.ok = 1;
  result.kind = TINTA_ZLIB_OK;
  result.needed = needed;
  result.written = written;
  return result;
}

/*
 * Añade `amount` bytes al búfer de salida respetando `max_out`. El búfer
 * crece por duplicación, pero nunca por encima del límite del cliente. Un
 * `required` mayor que `max_out` devuelve `output_too_large` sin reservar.
 */
static int append_output(unsigned char **buffer, size_t *cap, size_t *len,
                         const unsigned char *chunk, size_t amount,
                         size_t max_out, int *kind) {
  size_t needed;
  unsigned char *grown;

  if (amount == 0) return 1;
  if (amount > max_out - *len) {
    *kind = TINTA_ZLIB_OUTPUT_TOO_LARGE;
    return 0;
  }
  needed = *len + amount;
  if (needed > *cap) {
    size_t next = *cap == 0 ? (needed < 65536 ? needed : 65536) : *cap;
    while (next < needed) {
      size_t doubled = next * 2;
      if (doubled < next || doubled > max_out) {
        next = needed;
        break;
      }
      next = doubled;
    }
    if (next < needed) next = needed;
    grown = (unsigned char *)realloc(*buffer, next);
    if (grown == NULL) {
      *kind = TINTA_ZLIB_BACKEND_FAILURE;
      return 0;
    }
    *buffer = grown;
    *cap = next;
  }
  memcpy(*buffer + *len, chunk, amount);
  *len = needed;
  return 1;
}

/*
 * Brotli (RFC 7932). El decodificador rechaza por sí mismo ventanas grandes
 * (large-window) y errores de formato. Cuando termina debe haber consumido
 * toda la entrada: un byte extra sería otro miembro concatenado o basura.
 */
static int inflate_brotli(const unsigned char *input, size_t input_len,
                          size_t max_out, unsigned char **out,
                          size_t *out_len, int *kind) {
  BrotliDecoderState *state;
  unsigned char chunk[TINTA_ZLIB_CHUNK];
  unsigned char *buffer = NULL;
  size_t buffer_cap = 0;
  size_t produced_total = 0;
  const uint8_t *next_in = input;
  size_t available_in = input_len;
  int result = 0;

  *out = NULL;
  *out_len = 0;
  state = BrotliDecoderCreateInstance(NULL, NULL, NULL);
  if (state == NULL) {
    *kind = TINTA_ZLIB_BACKEND_FAILURE;
    return 0;
  }

  while (1) {
    uint8_t *next_out = chunk;
    size_t available_out = sizeof(chunk);
    size_t produced;
    BrotliDecoderResult status;

    status = BrotliDecoderDecompressStream(state, &available_in, &next_in,
                                           &available_out, &next_out, NULL);
    produced = sizeof(chunk) - available_out;
    if (!append_output(&buffer, &buffer_cap, &produced_total, chunk, produced,
                       max_out, kind)) {
      goto done;
    }
    if (status == BROTLI_DECODER_RESULT_SUCCESS) {
      if (available_in != 0) {
        *kind = TINTA_ZLIB_INVALID_DATA;
        goto done;
      }
      result = 1;
      break;
    }
    if (status == BROTLI_DECODER_RESULT_NEEDS_MORE_OUTPUT) {
      if (produced == 0) {
        *kind = TINTA_ZLIB_BACKEND_FAILURE;
        goto done;
      }
      continue;
    }
    if (status == BROTLI_DECODER_RESULT_NEEDS_MORE_INPUT) {
      *kind = available_in == 0 ? TINTA_ZLIB_TRUNCATED
                                : TINTA_ZLIB_INVALID_DATA;
      goto done;
    }
    *kind = TINTA_ZLIB_INVALID_DATA;
    goto done;
  }

done:
  BrotliDecoderDestroyInstance(state);
  if (!result) {
    free(buffer);
    buffer = NULL;
    produced_total = 0;
  }
  *out = buffer;
  *out_len = produced_total;
  return result;
}

/* Ventana zstd máxima en potencia de dos para no exceder `max_out`. Se usa un
 * mínimo de 1 MiB para aceptar frames normales comprimidos con ventana de
 * bloque y un techo de 128 MiB para que un frame hostil no reserve más. */
static int zstd_window_log(size_t max_out) {
  int log = 20;
  size_t value = (size_t)1 << 20;
  while (log < 27 && value < max_out) {
    value <<= 1;
    log += 1;
  }
  return log;
}

/*
 * Zstandard (RFC 8878). Se exige un único frame completo: `ret == 0` cierra
 * el frame y cualquier byte restante es un frame concatenado o basura. La
 * ventana se acota al límite de salida para que un frame malicioso no reserve
 * más memoria que el cuerpo que el cliente acepta.
 */
static int inflate_zstd(const unsigned char *input, size_t input_len,
                        size_t max_out, unsigned char **out, size_t *out_len,
                        int *kind) {
  ZSTD_DStream *stream;
  ZSTD_inBuffer in;
  unsigned char chunk[TINTA_ZLIB_CHUNK];
  unsigned char *buffer = NULL;
  size_t buffer_cap = 0;
  size_t produced_total = 0;
  size_t init;
  size_t parameter;
  int result = 0;

  *out = NULL;
  *out_len = 0;
  stream = ZSTD_createDStream();
  if (stream == NULL) {
    *kind = TINTA_ZLIB_BACKEND_FAILURE;
    return 0;
  }
  parameter = ZSTD_DCtx_setParameter(stream, ZSTD_d_windowLogMax,
                                     zstd_window_log(max_out));
  if (ZSTD_isError(parameter)) {
    *kind = TINTA_ZLIB_BACKEND_FAILURE;
    ZSTD_freeDStream(stream);
    return 0;
  }
  init = ZSTD_initDStream(stream);
  if (ZSTD_isError(init)) {
    *kind = TINTA_ZLIB_BACKEND_FAILURE;
    ZSTD_freeDStream(stream);
    return 0;
  }

  in.src = input;
  in.size = input_len;
  in.pos = 0;
  while (1) {
    ZSTD_outBuffer out_buffer;
    size_t status;
    size_t produced;

    out_buffer.dst = chunk;
    out_buffer.size = sizeof(chunk);
    out_buffer.pos = 0;
    status = ZSTD_decompressStream(stream, &out_buffer, &in);
    produced = out_buffer.pos;
    if (!append_output(&buffer, &buffer_cap, &produced_total, chunk, produced,
                       max_out, kind)) {
      goto done;
    }
    if (ZSTD_isError(status)) {
      *kind = TINTA_ZLIB_INVALID_DATA;
      goto done;
    }
    if (status == 0) {
      if (in.pos != in.size) {
        *kind = TINTA_ZLIB_INVALID_DATA;
        goto done;
      }
      result = 1;
      break;
    }
    if (produced == 0 && in.pos == in.size) {
      *kind = TINTA_ZLIB_TRUNCATED;
      goto done;
    }
  }

done:
  ZSTD_freeDStream(stream);
  if (!result) {
    free(buffer);
    buffer = NULL;
    produced_total = 0;
  }
  *out = buffer;
  *out_len = produced_total;
  return result;
}

/*
 * Deflate/zlib/gzip (RFC 1950/1951/1952). El bucle entrega la entrada en
 * trozos y cambia a Z_FINISH cuando ya no queda entrada; el búfer de salida
 * está acotado por `max_out` en `append_output`.
 */
static int deflate_buffer(const unsigned char *input, size_t input_len,
                          int window_bits, int level, size_t max_out,
                          unsigned char **out, size_t *out_len, int *kind) {
  z_stream stream;
  unsigned char chunk[TINTA_ZLIB_CHUNK];
  unsigned char *buffer = NULL;
  size_t buffer_cap = 0;
  size_t produced_total = 0;
  size_t input_pos = 0;
  int flush = Z_NO_FLUSH;
  int status;
  int result = 0;

  *out = NULL;
  *out_len = 0;
  memset(&stream, 0, sizeof(stream));
  status = deflateInit2(&stream, level, Z_DEFLATED, window_bits, 8,
                        Z_DEFAULT_STRATEGY);
  if (status != Z_OK) {
    *kind = TINTA_ZLIB_BACKEND_FAILURE;
    return 0;
  }

  while (1) {
    size_t produced;
    if (stream.avail_in == 0 && input_pos < input_len) {
      size_t remaining = input_len - input_pos;
      uInt take = remaining > (size_t)UINT_MAX ? (uInt)UINT_MAX : (uInt)remaining;
      stream.next_in = (Bytef *)(input + input_pos);
      stream.avail_in = take;
      input_pos += take;
    }
    if (input_pos >= input_len && stream.avail_in == 0) {
      flush = Z_FINISH;
    }
    stream.next_out = chunk;
    stream.avail_out = (uInt)sizeof(chunk);
    status = deflate(&stream, flush);
    produced = sizeof(chunk) - (size_t)stream.avail_out;
    if (!append_output(&buffer, &buffer_cap, &produced_total, chunk, produced,
                       max_out, kind)) {
      goto done;
    }
    if (status == Z_STREAM_END) {
      result = 1;
      break;
    }
    if (status != Z_OK && status != Z_BUF_ERROR) {
      *kind = TINTA_ZLIB_BACKEND_FAILURE;
      goto done;
    }
    if (status == Z_BUF_ERROR && produced == 0 && flush == Z_FINISH &&
        stream.avail_in == 0) {
      *kind = TINTA_ZLIB_BACKEND_FAILURE;
      goto done;
    }
  }

done:
  deflateEnd(&stream);
  if (!result) {
    free(buffer);
    buffer = NULL;
    produced_total = 0;
  }
  *out = buffer;
  *out_len = produced_total;
  return result;
}

/* Brotli (RFC 7932), streaming y acotado por `max_out`. La calidad se acota a
 * 0..11 y la ventana a 22 (4 MiB) para no emitir ventanas grandes fuera de
 * RFC 7932. */
static int deflate_brotli(const unsigned char *input, size_t input_len,
                          int level, size_t max_out, unsigned char **out,
                          size_t *out_len, int *kind) {
  BrotliEncoderState *state;
  unsigned char chunk[TINTA_ZLIB_CHUNK];
  unsigned char *buffer = NULL;
  size_t buffer_cap = 0;
  size_t produced_total = 0;
  const uint8_t *next_in = input;
  size_t available_in = input_len;
  int quality = level < 0 ? 0 : (level > 11 ? 11 : level);
  int result = 0;

  *out = NULL;
  *out_len = 0;
  state = BrotliEncoderCreateInstance(NULL, NULL, NULL);
  if (state == NULL) {
    *kind = TINTA_ZLIB_BACKEND_FAILURE;
    return 0;
  }
  if (!BrotliEncoderSetParameter(state, BROTLI_PARAM_QUALITY,
                                 (uint32_t)quality) ||
      !BrotliEncoderSetParameter(state, BROTLI_PARAM_LGWIN, 22)) {
    *kind = TINTA_ZLIB_BACKEND_FAILURE;
    goto done;
  }

  while (!BrotliEncoderIsFinished(state)) {
    uint8_t *next_out = chunk;
    size_t available_out = sizeof(chunk);
    size_t produced;
    if (!BrotliEncoderCompressStream(state, BROTLI_OPERATION_FINISH,
                                     &available_in, &next_in, &available_out,
                                     &next_out, NULL)) {
      *kind = TINTA_ZLIB_BACKEND_FAILURE;
      goto done;
    }
    produced = sizeof(chunk) - available_out;
    if (!append_output(&buffer, &buffer_cap, &produced_total, chunk, produced,
                       max_out, kind)) {
      goto done;
    }
    if (BrotliEncoderIsFinished(state)) {
      if (available_in != 0) {
        *kind = TINTA_ZLIB_BACKEND_FAILURE;
        goto done;
      }
      result = 1;
      break;
    }
    if (produced == 0 && available_in == 0) {
      *kind = TINTA_ZLIB_BACKEND_FAILURE;
      goto done;
    }
  }

done:
  BrotliEncoderDestroyInstance(state);
  if (!result) {
    free(buffer);
    buffer = NULL;
    produced_total = 0;
  }
  *out = buffer;
  *out_len = produced_total;
  return result;
}

/* Zstandard (RFC 8878), streaming con ZSTD_e_continue/ZSTD_e_end. El nivel se
 * acota a 1..22; 0 usa el nivel por defecto del backend. */
static int deflate_zstd(const unsigned char *input, size_t input_len,
                        int level, size_t max_out, unsigned char **out,
                        size_t *out_len, int *kind) {
  ZSTD_CStream *stream;
  ZSTD_inBuffer in;
  unsigned char chunk[TINTA_ZLIB_CHUNK];
  unsigned char *buffer = NULL;
  size_t buffer_cap = 0;
  size_t produced_total = 0;
  int zlevel = level <= 0 ? ZSTD_CLEVEL_DEFAULT : (level > 22 ? 22 : level);
  int result = 0;

  *out = NULL;
  *out_len = 0;
  stream = ZSTD_createCStream();
  if (stream == NULL) {
    *kind = TINTA_ZLIB_BACKEND_FAILURE;
    return 0;
  }
  {
    size_t parameter =
        ZSTD_CCtx_setParameter(stream, ZSTD_c_compressionLevel, zlevel);
    if (ZSTD_isError(parameter)) {
      *kind = TINTA_ZLIB_BACKEND_FAILURE;
      ZSTD_freeCStream(stream);
      return 0;
    }
    /* El decodificador limita la ventana a `max_out` con un mínimo de 1 MiB.
     * Fijar la ventana del frame a 20 bits evita que un cuerpo pequeño emita
     * una ventana mayor que la que el propio cliente acepta. */
    parameter = ZSTD_CCtx_setParameter(stream, ZSTD_c_windowLog, 20);
    if (ZSTD_isError(parameter)) {
      *kind = TINTA_ZLIB_BACKEND_FAILURE;
      ZSTD_freeCStream(stream);
      return 0;
    }
  }

  in.src = input;
  in.size = input_len;
  in.pos = 0;
  while (1) {
    ZSTD_outBuffer out_buffer;
    ZSTD_EndDirective directive =
        in.pos < in.size ? ZSTD_e_continue : ZSTD_e_end;
    size_t remaining;
    out_buffer.dst = chunk;
    out_buffer.size = sizeof(chunk);
    out_buffer.pos = 0;
    remaining = ZSTD_compressStream2(stream, &out_buffer, &in, directive);
    if (ZSTD_isError(remaining)) {
      *kind = TINTA_ZLIB_BACKEND_FAILURE;
      goto done;
    }
    if (!append_output(&buffer, &buffer_cap, &produced_total, chunk,
                       out_buffer.pos, max_out, kind)) {
      goto done;
    }
    if (directive == ZSTD_e_end && remaining == 0) {
      result = 1;
      break;
    }
    if (directive == ZSTD_e_end && out_buffer.pos == 0 && remaining != 0) {
      *kind = TINTA_ZLIB_BACKEND_FAILURE;
      goto done;
    }
  }

done:
  ZSTD_freeCStream(stream);
  if (!result) {
    free(buffer);
    buffer = NULL;
    produced_total = 0;
  }
  *out = buffer;
  *out_len = produced_total;
  return result;
}

/*
 * Un handle es `generación << 32 | índice`. La generación se incrementa en
 * cada alta, así que un handle antiguo nunca apunta a un búfer nuevo.
 */
static int register_buffer(unsigned char *data, size_t len, int64_t *handle) {
  tinta_zlib_slot *slot = NULL;
  size_t index = 0;
  uint32_t generation;
  int ok = 0;

  pthread_mutex_lock(&registry_lock);
  while (index < registry_count) {
    if (!registry_slots[index]->used) {
      slot = registry_slots[index];
      break;
    }
    index += 1;
  }
  if (slot == NULL) {
    if (registry_count == registry_capacity) {
      size_t next = registry_capacity == 0 ? 8 : registry_capacity * 2;
      tinta_zlib_slot **grown =
          (tinta_zlib_slot **)realloc(registry_slots, next * sizeof(*grown));
      if (grown == NULL) {
        pthread_mutex_unlock(&registry_lock);
        return 0;
      }
      registry_slots = grown;
      registry_capacity = next;
    }
    slot = (tinta_zlib_slot *)calloc(1, sizeof(*slot));
    if (slot == NULL) {
      pthread_mutex_unlock(&registry_lock);
      return 0;
    }
    slot->index = registry_count;
    registry_slots[registry_count] = slot;
    registry_count += 1;
    index = slot->index;
  }
  if (index > (size_t)0xFFFFFFFFu) {
    pthread_mutex_unlock(&registry_lock);
    return 0;
  }
  generation = registry_generation;
  registry_generation += 1;
  if (registry_generation == 0 || registry_generation > 0x7FFFFFFFu) {
    registry_generation = 1;
  }
  slot->data = data;
  slot->len = len;
  slot->used = 1;
  slot->generation = generation;
  *handle = (int64_t)(((uint64_t)generation << 32) | (uint64_t)index);
  ok = 1;
  pthread_mutex_unlock(&registry_lock);
  return ok;
}

/* El llamador debe mantener `registry_lock`. */
static tinta_zlib_slot *lookup_locked(int64_t handle) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation;
  size_t index;
  tinta_zlib_slot *slot;

  if (handle <= 0) return NULL;
  generation = (uint32_t)(bits >> 32);
  index = (size_t)(bits & 0xFFFFFFFFu);
  if (generation == 0 || index >= registry_count) return NULL;
  slot = registry_slots[index];
  if (slot == NULL || !slot->used || slot->generation != generation) {
    return NULL;
  }
  return slot;
}

static int hex_digit(int value) {
  if (value < 10) return (char)('0' + value);
  return (char)('a' + (value - 10));
}

/*
 * Infla un flujo completo. Devuelve 1 con `*out`/`*out_len` si el flujo llega
 * a Z_STREAM_END y consume toda la entrada; 0 con `*kind` si falla.
 */
static int inflate_buffer(const unsigned char *input, size_t input_len,
                          int window_bits, size_t max_out,
                          unsigned char **out, size_t *out_len, int *kind) {
  z_stream stream;
  unsigned char chunk[TINTA_ZLIB_CHUNK];
  unsigned char *buffer = NULL;
  size_t buffer_cap = 0;
  size_t produced_total = 0;
  size_t input_pos = 0;
  int status;
  int result = 0;

  *out = NULL;
  *out_len = 0;
  memset(&stream, 0, sizeof(stream));
  status = inflateInit2(&stream, window_bits);
  if (status != Z_OK) {
    *kind = TINTA_ZLIB_BACKEND_FAILURE;
    return 0;
  }

  while (1) {
    size_t before_in;
    size_t produced;
    int supplied = 0;

    if (stream.avail_in == 0 && input_pos < input_len) {
      size_t remaining = input_len - input_pos;
      uInt take = remaining > (size_t)UINT_MAX ? (uInt)UINT_MAX : (uInt)remaining;
      stream.next_in = (Bytef *)(input + input_pos);
      stream.avail_in = take;
      input_pos += take;
      supplied = 1;
    }

    before_in = (size_t)stream.avail_in;
    stream.next_out = chunk;
    stream.avail_out = (uInt)sizeof(chunk);
    status = inflate(&stream, Z_NO_FLUSH);
    produced = sizeof(chunk) - (size_t)stream.avail_out;

    if (produced > 0) {
      size_t needed;
      if (produced > max_out - produced_total) {
        *kind = TINTA_ZLIB_OUTPUT_TOO_LARGE;
        goto done;
      }
      needed = produced_total + produced;
      if (needed > buffer_cap) {
        size_t next = buffer_cap == 0 ? (needed < 65536 ? needed : 65536) : buffer_cap;
        unsigned char *grown;
        while (next < needed) {
          size_t doubled = next * 2;
          if (doubled < next || doubled > max_out) {
            next = needed;
            break;
          }
          next = doubled;
        }
        if (next < needed) next = needed;
        grown = (unsigned char *)realloc(buffer, next);
        if (grown == NULL) {
          *kind = TINTA_ZLIB_BACKEND_FAILURE;
          goto done;
        }
        buffer = grown;
        buffer_cap = next;
      }
      memcpy(buffer + produced_total, chunk, produced);
      produced_total = needed;
    }

    if (status == Z_STREAM_END) {
      result = 1;
      break;
    }
    if (status == Z_OK) {
      if (produced == 0 && !supplied && (size_t)stream.avail_in == before_in) {
        *kind = input_pos >= input_len ? TINTA_ZLIB_TRUNCATED
                                       : TINTA_ZLIB_INVALID_DATA;
        goto done;
      }
      continue;
    }
    if (status == Z_BUF_ERROR) {
      if (produced == 0) {
        *kind = TINTA_ZLIB_TRUNCATED;
        goto done;
      }
      continue;
    }
    if (status == Z_DATA_ERROR) {
      if (stream.msg != NULL &&
          (strstr(stream.msg, "incorrect data check") != NULL ||
           strstr(stream.msg, "incorrect length check") != NULL)) {
        *kind = TINTA_ZLIB_CHECKSUM_MISMATCH;
      } else {
        *kind = TINTA_ZLIB_INVALID_DATA;
      }
      goto done;
    }
    if (status == Z_NEED_DICT) {
      *kind = TINTA_ZLIB_INVALID_DATA;
      goto done;
    }
    *kind = TINTA_ZLIB_BACKEND_FAILURE;
    goto done;
  }

  /* Un flujo válido debe consumir exactamente la entrada: no se aceptan
   * miembros concatenados ni basura después del trailer. */
  if (stream.avail_in != 0 || input_pos != input_len) {
    *kind = TINTA_ZLIB_INVALID_DATA;
    result = 0;
  }

done:
  inflateEnd(&stream);
  if (!result) {
    free(buffer);
    buffer = NULL;
    produced_total = 0;
  }
  *out = buffer;
  *out_len = produced_total;
  return result;
}

/* Estado de la cabecera zlib (RFC 1950): 1 válida, -1 zlib con diccionario
 * preajustado (no soportado) y 0 no es una cabecera zlib. */
static int zlib_header_state(const unsigned char *data, size_t len) {
  unsigned int cmf;
  unsigned int flg;
  if (len < 2) return 0;
  cmf = data[0];
  flg = data[1];
  if ((cmf & 0x0F) != Z_DEFLATED) return 0;
  if ((cmf >> 4) > 7) return 0;
  if (((cmf << 8) + flg) % 31 != 0) return 0;
  if ((flg & 0x20) != 0) return -1;
  return 1;
}

tinta_zlib_decode_result tinta_zlib_decode(int encoding, const char *data,
                                           size_t data_len, size_t max_out) {
  const unsigned char *input = (const unsigned char *)data;
  unsigned char *output = NULL;
  size_t output_len = 0;
  int kind = TINTA_ZLIB_OK;
  int ok;
  int64_t handle = 0;

  if (encoding != TINTA_ZLIB_GZIP && encoding != TINTA_ZLIB_DEFLATE &&
      encoding != TINTA_ZLIB_BROTLI && encoding != TINTA_ZLIB_ZSTD) {
    return decode_error(TINTA_ZLIB_UNSUPPORTED_ENCODING);
  }
  if (data == NULL && data_len != 0) {
    return decode_error(TINTA_ZLIB_INVALID_ARGUMENT);
  }

  if (encoding == TINTA_ZLIB_GZIP) {
    ok = inflate_buffer(input, data_len, TINTA_ZLIB_GZIP_BITS, max_out,
                        &output, &output_len, &kind);
  } else if (encoding == TINTA_ZLIB_DEFLATE) {
    int header = zlib_header_state(input, data_len);
    int bits;
    if (header < 0) {
      return decode_error(TINTA_ZLIB_INVALID_DATA);
    }
    bits = header == 1 ? TINTA_ZLIB_ZLIB_BITS : TINTA_ZLIB_RAW_BITS;
    ok = inflate_buffer(input, data_len, bits, max_out, &output,
                        &output_len, &kind);
  } else if (encoding == TINTA_ZLIB_BROTLI) {
    ok = inflate_brotli(input, data_len, max_out, &output, &output_len,
                        &kind);
  } else {
    ok = inflate_zstd(input, data_len, max_out, &output, &output_len, &kind);
  }
  if (!ok) {
    return decode_error(kind);
  }
  if (!register_buffer(output, output_len, &handle)) {
    free(output);
    return decode_error(TINTA_ZLIB_BACKEND_FAILURE);
  }
  return decode_ok(handle, output_len);
}

tinta_zlib_compress_result tinta_zlib_compress(int encoding, const char *data,
                                               size_t data_len, int level,
                                               size_t max_out) {
  const unsigned char *input = (const unsigned char *)data;
  unsigned char *output = NULL;
  size_t output_len = 0;
  int kind = TINTA_ZLIB_OK;
  int ok;
  int64_t handle = 0;
  tinta_zlib_compress_result result;

  result.ok = 0;
  result.kind = TINTA_ZLIB_OK;
  result.handle = 0;
  result.out_len = 0;
  if (encoding != TINTA_ZLIB_GZIP && encoding != TINTA_ZLIB_DEFLATE &&
      encoding != TINTA_ZLIB_BROTLI && encoding != TINTA_ZLIB_ZSTD) {
    result.kind = TINTA_ZLIB_UNSUPPORTED_ENCODING;
    return result;
  }
  if ((data == NULL && data_len != 0) || max_out == 0) {
    result.kind = TINTA_ZLIB_INVALID_ARGUMENT;
    return result;
  }

  if (encoding == TINTA_ZLIB_GZIP) {
    ok = deflate_buffer(input, data_len, TINTA_ZLIB_GZIP_BITS, level, max_out,
                        &output, &output_len, &kind);
  } else if (encoding == TINTA_ZLIB_DEFLATE) {
    ok = deflate_buffer(input, data_len, TINTA_ZLIB_ZLIB_BITS, level, max_out,
                        &output, &output_len, &kind);
  } else if (encoding == TINTA_ZLIB_BROTLI) {
    ok = deflate_brotli(input, data_len, level, max_out, &output, &output_len,
                        &kind);
  } else {
    ok = deflate_zstd(input, data_len, level, max_out, &output, &output_len,
                      &kind);
  }
  if (!ok) {
    result.kind = kind;
    return result;
  }
  if (!register_buffer(output, output_len, &handle)) {
    free(output);
    result.kind = TINTA_ZLIB_BACKEND_FAILURE;
    return result;
  }
  result.ok = 1;
  result.handle = handle;
  result.out_len = output_len;
  return result;
}

tinta_zlib_status tinta_zlib_output_measure(int64_t handle, size_t offset,
                                            size_t max_bytes) {
  tinta_zlib_slot *slot;
  size_t available;
  size_t take;
  size_t needed;
  tinta_zlib_status result;

  pthread_mutex_lock(&registry_lock);
  slot = lookup_locked(handle);
  if (slot == NULL) {
    pthread_mutex_unlock(&registry_lock);
    return error_status(TINTA_ZLIB_CLOSED);
  }
  if (offset > slot->len) {
    pthread_mutex_unlock(&registry_lock);
    return error_status(TINTA_ZLIB_INVALID_ARGUMENT);
  }
  available = slot->len - offset;
  take = max_bytes < available ? max_bytes : available;
  if (take > (SIZE_MAX - 1) / 2) {
    pthread_mutex_unlock(&registry_lock);
    return error_status(TINTA_ZLIB_INVALID_ARGUMENT);
  }
  needed = take * 2 + 1;
  result = ok_status(needed);
  pthread_mutex_unlock(&registry_lock);
  return result;
}

tinta_zlib_read_result tinta_zlib_output_read(int64_t handle, size_t offset,
                                              size_t max_bytes, char *out,
                                              size_t cap) {
  tinta_zlib_slot *slot;
  size_t available;
  size_t take;
  size_t needed;
  size_t index;
  tinta_zlib_read_result result;

  if (out == NULL) {
    return read_error(TINTA_ZLIB_INVALID_ARGUMENT, 0);
  }
  pthread_mutex_lock(&registry_lock);
  slot = lookup_locked(handle);
  if (slot == NULL) {
    pthread_mutex_unlock(&registry_lock);
    return read_error(TINTA_ZLIB_CLOSED, 0);
  }
  if (offset > slot->len) {
    pthread_mutex_unlock(&registry_lock);
    return read_error(TINTA_ZLIB_INVALID_ARGUMENT, 0);
  }
  available = slot->len - offset;
  take = max_bytes < available ? max_bytes : available;
  if (take > (SIZE_MAX - 1) / 2) {
    pthread_mutex_unlock(&registry_lock);
    return read_error(TINTA_ZLIB_INVALID_ARGUMENT, 0);
  }
  needed = take * 2 + 1;
  if (cap < needed) {
    pthread_mutex_unlock(&registry_lock);
    return read_error(TINTA_ZLIB_INVALID_ARGUMENT, needed);
  }
  for (index = 0; index < take; index += 1) {
    unsigned int value = slot->data[offset + index];
    out[index * 2] = hex_digit((int)(value >> 4));
    out[index * 2 + 1] = hex_digit((int)(value & 0x0F));
  }
  out[take * 2] = '\0';
  result = read_ok(needed, take);
  pthread_mutex_unlock(&registry_lock);
  return result;
}

tinta_zlib_status tinta_zlib_output_close(int64_t handle) {
  tinta_zlib_slot *slot;

  pthread_mutex_lock(&registry_lock);
  slot = lookup_locked(handle);
  if (slot == NULL) {
    pthread_mutex_unlock(&registry_lock);
    return error_status(TINTA_ZLIB_CLOSED);
  }
  slot->used = 0;
  free(slot->data);
  slot->data = NULL;
  slot->len = 0;
  pthread_mutex_unlock(&registry_lock);
  return ok_status(0);
}
