/* SPDX-License-Identifier: MIT */

/*
 * tinta_zlib.c — decodificación gzip/deflate con zlib.
 *
 * El shim posee el búfer descomprimido y solo entrega handles opacos y
 * buffers hexadecimales. `max_out` se comprueba mientras se infla: la salida
 * nunca crece por encima del límite del cliente, así que una bomba de
 * compresión no puede agotar la memoria.
 *
 * gzip se decodifica con el envoltorio RFC 1952 de zlib, que verifica CRC-32 e
 * ISIZE. deflate se acepta con envoltorio zlib (RFC 1950) o crudo (RFC 1951);
 * el formato se decide por la cabecera y no se reintenta una segunda
 * decodificación. Un flujo truncado, corrupto, con basura al final o con un
 * diccionario preajustado devuelve un error estable.
 *
 * Es código nativo: no promete memoria segura fuera de esta frontera ni
 * sustituye a las garantías de zlib.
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

#include <zlib.h>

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

  if (encoding != TINTA_ZLIB_GZIP && encoding != TINTA_ZLIB_DEFLATE) {
    return decode_error(TINTA_ZLIB_UNSUPPORTED_ENCODING);
  }
  if (data == NULL && data_len != 0) {
    return decode_error(TINTA_ZLIB_INVALID_ARGUMENT);
  }

  if (encoding == TINTA_ZLIB_GZIP) {
    ok = inflate_buffer(input, data_len, TINTA_ZLIB_GZIP_BITS, max_out,
                        &output, &output_len, &kind);
  } else {
    int header = zlib_header_state(input, data_len);
    int bits;
    if (header < 0) {
      return decode_error(TINTA_ZLIB_INVALID_DATA);
    }
    bits = header == 1 ? TINTA_ZLIB_ZLIB_BITS : TINTA_ZLIB_RAW_BITS;
    ok = inflate_buffer(input, data_len, bits, max_out, &output,
                        &output_len, &kind);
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
