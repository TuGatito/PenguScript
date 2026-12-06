/* SPDX-License-Identifier: MIT */

/*
 * tinta_h2.c — cliente y servidor HTTP/2 bloqueantes sobre nghttp2 1.71.0.
 *
 * El cliente conserva respuestas en un registro con generación y, desde
 * B.4d, mantiene sesiones persistentes multiplexadas. El servidor (B.4c)
 * asocia una sesión nghttp2 a cada conexión aceptada y entrega los streams en
 * secuencia; desde B.5d2 la respuesta puede escribirse por bloques con flow
 * control real. El transporte TCP o TLS ya está abierto por
 * `tinta_tcp.c`/`tinta_tls.c`; este shim solo mueve frames y no esconde
 * punteros nativos.
 *
 * Es código nativo: no promete seguridad sobre nghttp2 ni sobre el transporte.
 * Los límites, el plazo y el cierre se aplican aquí; el llamador sigue siendo
 * dueño del handle del transporte y debe cerrarlo pase lo que pase.
 */

#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif

#include "tinta_h2.h"
#include "tinta_tcp.h"
#include "tinta_tls.h"

#include <nghttp2/nghttp2.h>

#include <limits.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define TINTA_H2_MAX_IO ((size_t)16 * 1024 * 1024)
#define TINTA_H2_MAX_TIMEOUT 600000
#define TINTA_H2_MAX_STREAMS 1000
#define TINTA_H2_MAX_WINDOW 16777216
#define TINTA_H2_READ_CHUNK 16384

/* ------------------------------------------------------------------ */
/* Registro de respuestas                                              */
/* ------------------------------------------------------------------ */

typedef struct tinta_h2_slot {
  int used;
  int closing;
  int ready;
  uint32_t generation;
  size_t index;
  int status;
  char *headers;
  size_t headers_len;
  char *trailers;
  size_t trailers_len;
  unsigned char *body;
  size_t body_len;
  int goaway;
  int reset;
  int refused;
  int error_kind;
  int32_t stream_id;
  int32_t goaway_last_stream_id;
} tinta_h2_slot;

static pthread_mutex_t registry_lock = PTHREAD_MUTEX_INITIALIZER;
static tinta_h2_slot **registry_slots = NULL;
static size_t registry_count = 0;
static size_t registry_capacity = 0;
static uint32_t registry_generation = 1;

static tinta_h2_result result_error(int kind) {
  tinta_h2_result result;
  memset(&result, 0, sizeof(result));
  result.ok = 0;
  result.kind = kind;
  return result;
}

static tinta_h2_status status_ok(size_t needed) {
  tinta_h2_status status;
  status.ok = 1;
  status.kind = TINTA_H2_OK;
  status.needed = needed;
  return status;
}

static tinta_h2_status status_error(int kind) {
  tinta_h2_status status;
  status.ok = 0;
  status.kind = kind;
  status.needed = 0;
  return status;
}

static int hex_size(size_t binary_len, size_t *out) {
  if (binary_len > (SIZE_MAX - 1) / 2) return 0;
  *out = binary_len * 2 + 1;
  return 1;
}

static int hex_write(const unsigned char *data, size_t len, char *out,
                     size_t cap) {
  static const char digits[] = "0123456789abcdef";
  size_t needed = 0;
  size_t index = 0;

  if (!hex_size(len, &needed)) return 0;
  if (out == NULL || cap < needed) return 0;
  while (index < len) {
    out[index * 2] = digits[(data[index] >> 4) & 0x0F];
    out[index * 2 + 1] = digits[data[index] & 0x0F];
    index += 1;
  }
  out[len * 2] = '\0';
  return 1;
}

/* Registra una respuesta y devuelve su handle opaco. Transfiere la propiedad
 * de los buffers al registro. */
static int register_response(tinta_h2_slot *source, int64_t *handle) {
  tinta_h2_slot *slot = NULL;
  size_t index = 0;
  uint32_t generation = 0;

  pthread_mutex_lock(&registry_lock);
  while (index < registry_count) {
    tinta_h2_slot *candidate = registry_slots[index];
    if (candidate == NULL || (!candidate->used && !candidate->closing)) {
      slot = candidate;
      break;
    }
    index += 1;
  }
  if (slot == NULL) {
    if (registry_count == registry_capacity) {
      size_t next = registry_capacity == 0 ? 8 : registry_capacity * 2;
      tinta_h2_slot **grown =
          (tinta_h2_slot **)realloc(registry_slots, next * sizeof(*grown));
      if (grown == NULL) {
        pthread_mutex_unlock(&registry_lock);
        return 0;
      }
      registry_slots = grown;
      registry_capacity = next;
    }
    index = registry_count;
    slot = (tinta_h2_slot *)calloc(1, sizeof(*slot));
    if (slot == NULL) {
      pthread_mutex_unlock(&registry_lock);
      return 0;
    }
    registry_slots[index] = slot;
    registry_count += 1;
  }
  generation = registry_generation;
  registry_generation += 1;
  if (registry_generation == 0 || registry_generation > 0x7FFFFFFFu) {
    registry_generation = 1;
  }
  slot->headers = source->headers;
  slot->headers_len = source->headers_len;
  slot->trailers = source->trailers;
  slot->trailers_len = source->trailers_len;
  slot->body = source->body;
  slot->body_len = source->body_len;
  slot->status = source->status;
  slot->goaway = source->goaway;
  slot->reset = source->reset;
  slot->refused = source->refused;
  slot->error_kind = source->error_kind;
  slot->stream_id = source->stream_id;
  slot->goaway_last_stream_id = source->goaway_last_stream_id;
  slot->ready = source->ready;
  slot->used = 1;
  slot->closing = 0;
  slot->generation = generation;
  slot->index = index;
  *handle = (int64_t)(((uint64_t)generation << 32) | (uint64_t)index);
  source->headers = NULL;
  source->trailers = NULL;
  source->body = NULL;
  pthread_mutex_unlock(&registry_lock);
  return 1;
}

/* Reserva un slot de respuesta vacío. Se usa en F11.B.4d para que el stream
 * tenga un handle desde el momento del submit, antes de que lleguen datos. */
static int reserve_response(int64_t *handle) {
  tinta_h2_slot *slot = NULL;
  size_t index = 0;
  uint32_t generation = 0;

  pthread_mutex_lock(&registry_lock);
  while (index < registry_count) {
    tinta_h2_slot *candidate = registry_slots[index];
    if (candidate == NULL || (!candidate->used && !candidate->closing)) {
      slot = candidate;
      break;
    }
    index += 1;
  }
  if (slot == NULL) {
    if (registry_count == registry_capacity) {
      size_t next = registry_capacity == 0 ? 8 : registry_capacity * 2;
      tinta_h2_slot **grown =
          (tinta_h2_slot **)realloc(registry_slots, next * sizeof(*grown));
      if (grown == NULL) {
        pthread_mutex_unlock(&registry_lock);
        return 0;
      }
      registry_slots = grown;
      registry_capacity = next;
    }
    index = registry_count;
    slot = (tinta_h2_slot *)calloc(1, sizeof(*slot));
    if (slot == NULL) {
      pthread_mutex_unlock(&registry_lock);
      return 0;
    }
    registry_slots[index] = slot;
    registry_count += 1;
  }
  generation = registry_generation;
  registry_generation += 1;
  if (registry_generation == 0 || registry_generation > 0x7FFFFFFFu) {
    registry_generation = 1;
  }
  slot->used = 1;
  slot->closing = 0;
  slot->ready = 0;
  slot->generation = generation;
  slot->index = index;
  slot->status = 0;
  slot->headers = NULL;
  slot->headers_len = 0;
  slot->trailers = NULL;
  slot->trailers_len = 0;
  slot->body = NULL;
  slot->body_len = 0;
  slot->goaway = 0;
  slot->reset = 0;
  slot->refused = 0;
  slot->error_kind = 0;
  slot->stream_id = 0;
  slot->goaway_last_stream_id = 0;
  *handle = (int64_t)(((uint64_t)generation << 32) | (uint64_t)index);
  pthread_mutex_unlock(&registry_lock);
  return 1;
}

/*
 * Publica el estado de un stream en su slot. Las cabeceras y trailers se
 * transfieren la primera vez; el cuerpo solo en modo bufferizado. `done`
 * marca el final y `error_kind` el fallo. Devuelve 0 si el handle ya no existe.
 */
static int publish_response(int64_t handle, int status, int has_status,
                            char **headers, size_t *headers_len,
                            char **trailers, size_t *trailers_len,
                            unsigned char **body, size_t *body_len,
                            int goaway, int reset, int refused, int error_kind,
                            int done, int32_t stream_id,
                            int32_t goaway_last_stream_id) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation = (uint32_t)(bits >> 32);
  uint32_t index = (uint32_t)bits;
  tinta_h2_slot *slot = NULL;

  if (handle <= 0 || generation == 0) return 0;
  pthread_mutex_lock(&registry_lock);
  if ((size_t)index < registry_count) {
    slot = registry_slots[index];
    if (slot == NULL || !slot->used || slot->generation != generation) {
      slot = NULL;
    }
  }
  if (slot == NULL) {
    pthread_mutex_unlock(&registry_lock);
    return 0;
  }
  if (has_status) {
    slot->status = status;
  }
  if (stream_id != 0) slot->stream_id = stream_id;
  if (headers != NULL && *headers != NULL && slot->headers == NULL) {
    slot->headers = *headers;
    slot->headers_len = *headers_len;
    *headers = NULL;
    *headers_len = 0;
  }
  if (trailers != NULL && *trailers != NULL && slot->trailers == NULL) {
    slot->trailers = *trailers;
    slot->trailers_len = *trailers_len;
    *trailers = NULL;
    *trailers_len = 0;
  }
  if (body != NULL && *body != NULL && slot->body == NULL) {
    slot->body = *body;
    slot->body_len = *body_len;
    *body = NULL;
    *body_len = 0;
  }
  slot->goaway = goaway;
  slot->reset = reset;
  slot->refused = refused;
  if (error_kind != TINTA_H2_OK) slot->error_kind = error_kind;
  slot->goaway_last_stream_id = goaway_last_stream_id;
  if (done || slot->headers != NULL) slot->ready = 1;
  pthread_mutex_unlock(&registry_lock);
  return 1;
}

static tinta_h2_slot *acquire_response(int64_t handle) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation = (uint32_t)(bits >> 32);
  uint32_t index = (uint32_t)bits;
  tinta_h2_slot *slot = NULL;

  if (handle <= 0 || generation == 0) return NULL;
  pthread_mutex_lock(&registry_lock);
  if ((size_t)index < registry_count) {
    slot = registry_slots[index];
    if (slot != NULL && slot->used && slot->generation == generation) {
      /* El slot sigue siendo válido mientras el registro no lo libere. */
    } else {
      slot = NULL;
    }
  }
  pthread_mutex_unlock(&registry_lock);
  return slot;
}

static void free_slot_data(tinta_h2_slot *slot) {
  free(slot->headers);
  free(slot->trailers);
  free(slot->body);
}

static void free_slot(tinta_h2_slot *slot) {
  free_slot_data(slot);
  free(slot);
}

tinta_h2_status tinta_h2_headers(int64_t handle, char *out, size_t cap) {
  tinta_h2_slot *slot = acquire_response(handle);
  size_t needed = 0;
  size_t len;
  int ok;

  if (slot == NULL) return status_error(TINTA_H2_CLOSED);
  len = slot->headers_len;
  if (!hex_size(len, &needed)) return status_error(TINTA_H2_BODY_TOO_LARGE);
  if (out == NULL || cap < needed) return status_error(TINTA_H2_BACKEND_FAILURE);
  ok = hex_write((const unsigned char *)slot->headers, len, out, cap);
  if (!ok) return status_error(TINTA_H2_BACKEND_FAILURE);
  return status_ok(needed);
}

tinta_h2_status tinta_h2_trailers(int64_t handle, char *out, size_t cap) {
  tinta_h2_slot *slot = acquire_response(handle);
  size_t needed = 0;
  size_t len;
  int ok;

  if (slot == NULL) return status_error(TINTA_H2_CLOSED);
  len = slot->trailers_len;
  if (!hex_size(len, &needed)) return status_error(TINTA_H2_BODY_TOO_LARGE);
  if (out == NULL || cap < needed) return status_error(TINTA_H2_BACKEND_FAILURE);
  ok = hex_write((const unsigned char *)slot->trailers, len, out, cap);
  if (!ok) return status_error(TINTA_H2_BACKEND_FAILURE);
  return status_ok(needed);
}

tinta_h2_status tinta_h2_body(int64_t handle, char *out, size_t cap) {
  tinta_h2_slot *slot = acquire_response(handle);
  size_t needed = 0;
  size_t len;
  int ok;

  if (slot == NULL) return status_error(TINTA_H2_CLOSED);
  len = slot->body_len;
  if (!hex_size(len, &needed)) return status_error(TINTA_H2_BODY_TOO_LARGE);
  if (out == NULL || cap < needed) return status_error(TINTA_H2_BACKEND_FAILURE);
  ok = hex_write(slot->body, len, out, cap);
  if (!ok) return status_error(TINTA_H2_BACKEND_FAILURE);
  return status_ok(needed);
}

tinta_h2_status tinta_h2_close(int64_t handle) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation = (uint32_t)(bits >> 32);
  uint32_t index = (uint32_t)bits;
  tinta_h2_slot *slot = NULL;

  if (handle <= 0 || generation == 0) return status_error(TINTA_H2_CLOSED);
  pthread_mutex_lock(&registry_lock);
  if ((size_t)index < registry_count) {
    slot = registry_slots[index];
    if (slot != NULL && slot->used && slot->generation == generation) {
      registry_slots[index] = NULL;
    } else {
      slot = NULL;
    }
  }
  pthread_mutex_unlock(&registry_lock);
  if (slot == NULL) return status_error(TINTA_H2_CLOSED);
  free_slot(slot);
  return status_ok(0);
}

/* ------------------------------------------------------------------ */
/* Buffers de texto                                                    */
/* ------------------------------------------------------------------ */

typedef struct h2_buffer {
  char *data;
  size_t len;
  size_t cap;
} h2_buffer;

static int buffer_reserve(h2_buffer *buffer, size_t extra) {
  size_t needed;
  size_t next;
  char *grown;

  if (extra > SIZE_MAX - buffer->len) return 0;
  needed = buffer->len + extra;
  if (needed <= buffer->cap) return 1;
  next = buffer->cap == 0 ? 256 : buffer->cap;
  while (next < needed) {
    if (next > SIZE_MAX / 2) {
      next = needed;
      break;
    }
    next *= 2;
  }
  grown = (char *)realloc(buffer->data, next);
  if (grown == NULL) return 0;
  buffer->data = grown;
  buffer->cap = next;
  return 1;
}

static int buffer_append(h2_buffer *buffer, const char *text, size_t len) {
  if (!buffer_reserve(buffer, len)) return 0;
  if (len > 0) memcpy(buffer->data + buffer->len, text, len);
  buffer->len += len;
  return 1;
}

static int body_reserve(unsigned char **body, size_t *cap, size_t needed) {
  size_t next;
  unsigned char *grown;

  if (needed <= *cap) return 1;
  next = *cap == 0 ? 4096 : *cap;
  while (next < needed) {
    if (next > SIZE_MAX / 2) {
      next = needed;
      break;
    }
    next *= 2;
  }
  grown = (unsigned char *)realloc(*body, next);
  if (grown == NULL) return 0;
  *body = grown;
  *cap = next;
  return 1;
}

/* ------------------------------------------------------------------ */
/* Transporte                                                          */
/* ------------------------------------------------------------------ */

static long long monotonic_ms(void) {
  struct timespec value;
  if (clock_gettime(CLOCK_MONOTONIC, &value) != 0) return 0;
  return (long long)value.tv_sec * 1000LL +
         (long long)(value.tv_nsec / 1000000LL);
}

static int remaining_ms(long long deadline) {
  long long now = monotonic_ms();
  long long left = deadline - now;
  if (left <= 0) return 0;
  if (left > INT_MAX) return INT_MAX;
  return (int)left;
}

static int hex_value(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

static int hex_decode(const char *text, size_t len, unsigned char *out,
                      size_t cap, size_t *written) {
  size_t index = 0;
  if (len % 2 != 0) return 0;
  if (len / 2 > cap) return 0;
  while (index < len) {
    int high = hex_value(text[index]);
    int low = hex_value(text[index + 1]);
    if (high < 0 || low < 0) return 0;
    out[index / 2] = (unsigned char)((high << 4) | low);
    index += 2;
  }
  *written = len / 2;
  return 1;
}

static int map_transport_kind(int transport, int kind) {
  if (kind == TINTA_H2_OK) return TINTA_H2_OK;
  if (transport == TINTA_H2_TRANSPORT_TLS) {
    if (kind == TINTA_TLS_TIMEOUT) return TINTA_H2_TIMEOUT;
    if (kind == TINTA_TLS_CLOSED) return TINTA_H2_CLOSED;
  } else {
    if (kind == TINTA_TCP_TIMEOUT) return TINTA_H2_TIMEOUT;
    if (kind == TINTA_TCP_CLOSED) return TINTA_H2_CLOSED;
  }
  return TINTA_H2_IO_FAILURE;
}

static int read_transport(int transport, int64_t handle, unsigned char *out,
                          size_t cap, int timeout_ms, size_t *got, int *eof,
                          int *kind) {
  char *hex = NULL;
  size_t needed = 0;
  tinta_tls_read_result tls_result;
  tinta_tcp_read_result tcp_result;
  int result_kind = TINTA_H2_OK;
  int result_eof = 0;
  int ok = 0;

  *got = 0;
  *eof = 0;
  *kind = TINTA_H2_OK;
  if (cap == 0 || cap > TINTA_H2_READ_CHUNK) return 0;
  if (!hex_size(cap, &needed)) return 0;
  hex = (char *)malloc(needed);
  if (hex == NULL) {
    *kind = TINTA_H2_BACKEND_FAILURE;
    return 0;
  }
  if (transport == TINTA_H2_TRANSPORT_TLS) {
    tls_result =
        tinta_tls_read(handle, cap, timeout_ms, hex, needed);
    ok = tls_result.ok;
    result_kind = map_transport_kind(transport, tls_result.kind);
    result_eof = tls_result.eof;
  } else {
    tcp_result =
        tinta_tcp_read(handle, cap, timeout_ms, hex, needed);
    ok = tcp_result.ok;
    result_kind = map_transport_kind(transport, tcp_result.kind);
    result_eof = tcp_result.eof;
  }
  if (!ok) {
    free(hex);
    *kind = result_kind;
    return 0;
  }
  if (result_eof) {
    free(hex);
    *eof = 1;
    return 1;
  }
  if (!hex_decode(hex, strlen(hex), out, cap, got)) {
    free(hex);
    *kind = TINTA_H2_BACKEND_FAILURE;
    return 0;
  }
  free(hex);
  return 1;
}

static int write_transport(int transport, int64_t handle,
                           const unsigned char *data, size_t len,
                           int timeout_ms, int *kind) {
  size_t written = 0;
  tinta_tls_write_result tls_result;
  tinta_tcp_write_result tcp_result;
  int ok = 0;

  *kind = TINTA_H2_OK;
  if (len > TINTA_H2_MAX_IO) {
    *kind = TINTA_H2_BODY_TOO_LARGE;
    return 0;
  }
  if (transport == TINTA_H2_TRANSPORT_TLS) {
    tls_result =
        tinta_tls_write(handle, (const char *)data, len, timeout_ms);
    ok = tls_result.ok;
    written = tls_result.written;
    *kind = map_transport_kind(transport, tls_result.kind);
  } else {
    tcp_result =
        tinta_tcp_write(handle, (const char *)data, len, timeout_ms);
    ok = tcp_result.ok;
    written = tcp_result.written;
    *kind = map_transport_kind(transport, tcp_result.kind);
  }
  if (ok && written != len) *kind = TINTA_H2_IO_FAILURE;
  return ok && written == len;
}

/* ------------------------------------------------------------------ */
/* Sesión HTTP/2                                                       */
/* ------------------------------------------------------------------ */

typedef struct h2_context {
  int transport;
  int64_t handle;
  long long deadline;
  size_t max_header;
  size_t max_body;
  size_t header_bytes;
  size_t trailer_bytes;
  int32_t stream_id;
  int has_status;
  int status;
  int end_stream;
  int stream_closed;
  int goaway;
  int reset;
  int kind;
  int32_t goaway_last_stream_id;
  h2_buffer headers;
  h2_buffer trailers;
  unsigned char *body;
  size_t body_len;
  size_t body_cap;
  const unsigned char *request_body;
  size_t request_body_len;
  size_t request_body_offset;
} h2_context;

static void set_error(h2_context *context, int kind) {
  if (context->kind == TINTA_H2_OK) context->kind = kind;
}

static int header_is_forbidden(const char *name, size_t len) {
  static const char *const forbidden[] = {"connection", "proxy-connection",
                                          "keep-alive", "upgrade"};
  size_t index;
  for (index = 0; index < sizeof(forbidden) / sizeof(forbidden[0]); ++index) {
    size_t expected = strlen(forbidden[index]);
    if (len == expected && memcmp(name, forbidden[index], expected) == 0) {
      return 1;
    }
  }
  return 0;
}

static int on_header_callback(nghttp2_session *session,
                              const nghttp2_frame *frame,
                              const uint8_t *name, size_t namelen,
                              const uint8_t *value, size_t valuelen,
                              uint8_t flags, void *user_data) {
  h2_context *context = (h2_context *)user_data;
  size_t cost;
  int trailer;

  (void)session;
  (void)flags;
  if (frame->hd.type != NGHTTP2_HEADERS) return 0;
  if (frame->hd.stream_id != context->stream_id) return 0;
  if (context->kind != TINTA_H2_OK) {
    return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
  }
  if (namelen > SIZE_MAX - valuelen - 32) {
    set_error(context, TINTA_H2_HEADER_TOO_LARGE);
    return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
  }
  cost = namelen + valuelen + 32;
  trailer = frame->headers.cat == NGHTTP2_HCAT_HEADERS;

  if (namelen == 7 && memcmp(name, ":status", 7) == 0) {
    int index;
    int status = 0;
    if (valuelen != 3) {
      set_error(context, TINTA_H2_PROTOCOL);
      return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
    }
    for (index = 0; index < 3; ++index) {
      if (value[index] < '0' || value[index] > '9') {
        set_error(context, TINTA_H2_PROTOCOL);
        return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
      }
      status = status * 10 + (value[index] - '0');
    }
    if (status < 100 || status > 599) {
      set_error(context, TINTA_H2_PROTOCOL);
      return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
    }
    if (status >= 100 && status < 200) return 0;
    context->status = status;
    context->has_status = 1;
    return 0;
  }
  if (name[0] == ':') {
    /* Un pseudo-campo que no es :status en una respuesta es un protocolo
     * inválido; nghttp2 ya lo rechaza, pero no lo convertimos en cabecera. */
    set_error(context, TINTA_H2_PROTOCOL);
    return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
  }
  if (trailer) {
    if (context->trailer_bytes > context->max_header ||
        cost > context->max_header - context->trailer_bytes) {
      set_error(context, TINTA_H2_HEADER_TOO_LARGE);
      return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
    }
    context->trailer_bytes += cost;
  } else {
    if (context->header_bytes > context->max_header ||
        cost > context->max_header - context->header_bytes) {
      set_error(context, TINTA_H2_HEADER_TOO_LARGE);
      return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
    }
    context->header_bytes += cost;
  }
  if (memchr(value, '\0', valuelen) != NULL ||
      memchr(value, '\r', valuelen) != NULL ||
      memchr(value, '\n', valuelen) != NULL) {
    set_error(context, TINTA_H2_INVALID_HEADER);
    return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
  }
  {
    h2_buffer *target = trailer ? &context->trailers : &context->headers;
    if (!buffer_append(target, (const char *)name, namelen) ||
        !buffer_append(target, ": ", 2) ||
        !buffer_append(target, (const char *)value, valuelen) ||
        !buffer_append(target, "\n", 1)) {
      set_error(context, TINTA_H2_BACKEND_FAILURE);
      return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
    }
  }
  return 0;
}

static int on_data_chunk_recv_callback(nghttp2_session *session,
                                       uint8_t flags, int32_t stream_id,
                                       const uint8_t *data, size_t len,
                                       void *user_data) {
  h2_context *context = (h2_context *)user_data;

  (void)session;
  (void)flags;
  if (stream_id != context->stream_id) return 0;
  if (context->kind != TINTA_H2_OK) {
    return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
  }
  if (context->body_len > context->max_body ||
      len > context->max_body - context->body_len) {
    set_error(context, TINTA_H2_BODY_TOO_LARGE);
    return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
  }
  if (!body_reserve(&context->body, &context->body_cap,
                    context->body_len + len)) {
    set_error(context, TINTA_H2_BACKEND_FAILURE);
    return NGHTTP2_ERR_TEMPORAL_CALLBACK_FAILURE;
  }
  if (len > 0) {
    memcpy(context->body + context->body_len, data, len);
    context->body_len += len;
  }
  return 0;
}

static int on_frame_recv_callback(nghttp2_session *session,
                                  const nghttp2_frame *frame,
                                  void *user_data) {
  h2_context *context = (h2_context *)user_data;

  (void)session;
  if (frame->hd.type == NGHTTP2_GOAWAY) {
    context->goaway = 1;
    context->goaway_last_stream_id = frame->goaway.last_stream_id;
    if (!context->end_stream) {
      if (frame->goaway.last_stream_id >= context->stream_id) {
        set_error(context, TINTA_H2_GOAWAY);
      } else {
        set_error(context, TINTA_H2_REFUSED_STREAM);
      }
    }
    return 0;
  }
  if (frame->hd.type == NGHTTP2_RST_STREAM) {
    if (frame->hd.stream_id == context->stream_id) {
      context->reset = 1;
      if (context->kind == TINTA_H2_OK) {
        set_error(context, frame->rst_stream.error_code == NGHTTP2_REFUSED_STREAM
                               ? TINTA_H2_REFUSED_STREAM
                               : TINTA_H2_STREAM_RESET);
      }
    }
    return 0;
  }
  if (frame->hd.stream_id != context->stream_id) return 0;
  if ((frame->hd.flags & NGHTTP2_FLAG_END_STREAM) != 0) {
    context->end_stream = 1;
  }
  return 0;
}

static int on_stream_close_callback(nghttp2_session *session, int32_t stream_id,
                                    uint32_t error_code, void *user_data) {
  h2_context *context = (h2_context *)user_data;

  (void)session;
  if (stream_id != context->stream_id) return 0;
  context->stream_closed = 1;
  if (error_code != NGHTTP2_NO_ERROR &&
      context->kind == TINTA_H2_OK) {
    context->reset = 1;
    set_error(context, error_code == NGHTTP2_REFUSED_STREAM
                           ? TINTA_H2_REFUSED_STREAM
                           : TINTA_H2_STREAM_RESET);
  }
  return 0;
}

static nghttp2_ssize read_request_body_callback(
    nghttp2_session *session, int32_t stream_id, uint8_t *buf, size_t length,
    uint32_t *data_flags, nghttp2_data_source *source, void *user_data) {
  h2_context *context = (h2_context *)source->ptr;
  size_t left;
  size_t take;

  (void)session;
  (void)stream_id;
  (void)user_data;
  if (context == NULL) return NGHTTP2_ERR_CALLBACK_FAILURE;
  left = context->request_body_len - context->request_body_offset;
  take = length < left ? length : left;
  if (take > 0) {
    memcpy(buf, context->request_body + context->request_body_offset, take);
    context->request_body_offset += take;
  }
  if (context->request_body_offset == context->request_body_len) {
    *data_flags |= NGHTTP2_DATA_FLAG_EOF;
  }
  return (nghttp2_ssize)take;
}

/* ------------------------------------------------------------------ */
/* Construcción de cabeceras                                           */
/* ------------------------------------------------------------------ */

typedef struct h2_nv_list {
  nghttp2_nv *items;
  size_t count;
  size_t capacity;
} h2_nv_list;

static void free_nv_list(h2_nv_list *list) {
  size_t index;
  for (index = 0; index < list->count; ++index) {
    free(list->items[index].name);
    free(list->items[index].value);
  }
  free(list->items);
  list->items = NULL;
  list->count = 0;
  list->capacity = 0;
}

static int nv_push(h2_nv_list *list, const char *name, size_t name_len,
                   const char *value, size_t value_len) {
  nghttp2_nv *item;
  uint8_t *name_copy;
  uint8_t *value_copy;
  size_t index;

  if (list->count == list->capacity) {
    size_t next = list->capacity == 0 ? 8 : list->capacity * 2;
    nghttp2_nv *grown =
        (nghttp2_nv *)realloc(list->items, next * sizeof(*grown));
    if (grown == NULL) return 0;
    list->items = grown;
    list->capacity = next;
  }
  name_copy = (uint8_t *)malloc(name_len == 0 ? 1 : name_len);
  value_copy = (uint8_t *)malloc(value_len == 0 ? 1 : value_len);
  if (name_copy == NULL || value_copy == NULL) {
    free(name_copy);
    free(value_copy);
    return 0;
  }
  for (index = 0; index < name_len; ++index) {
    char c = name[index];
    if (c >= 'A' && c <= 'Z') c = (char)(c - 'A' + 'a');
    name_copy[index] = (uint8_t)c;
  }
  if (value_len > 0) memcpy(value_copy, value, value_len);
  item = &list->items[list->count];
  item->name = name_copy;
  item->value = value_copy;
  item->namelen = name_len;
  item->valuelen = value_len;
  item->flags = NGHTTP2_NV_FLAG_NONE;
  list->count += 1;
  return 1;
}

static int add_pseudo(h2_nv_list *list, const char *name, const char *value,
                      size_t value_len) {
  return nv_push(list, name, strlen(name), value, value_len);
}

static int parse_request_headers(h2_context *context, const char *headers,
                                 size_t headers_len, h2_nv_list *list) {
  size_t position = 0;
  size_t total = 0;

  if (headers_len > 0 && headers == NULL) return 0;
  while (position < headers_len) {
    size_t end = position;
    size_t colon;
    size_t name_len;
    size_t value_start;
    size_t value_len;
    while (end < headers_len && headers[end] != '\n') end += 1;
    if (end <= position) {
      position = end + 1;
      continue;
    }
    colon = position;
    while (colon < end && headers[colon] != ':') colon += 1;
    if (colon == end) return 0;
    name_len = colon - position;
    value_start = colon + 1;
    if (value_start < end && headers[value_start] == ' ') value_start += 1;
    value_len = end - value_start;
    if (name_len == 0) return 0;
    if (total > context->max_header ||
        name_len + value_len + 32 > context->max_header - total) {
      set_error(context, TINTA_H2_HEADER_TOO_LARGE);
      return 0;
    }
    total += name_len + value_len + 32;
    /* Normaliza el nombre para comparar y validar. */
    {
      char name[256];
      size_t index;
      if (name_len >= sizeof(name)) {
        set_error(context, TINTA_H2_INVALID_HEADER);
        return 0;
      }
      for (index = 0; index < name_len; ++index) {
        char c = headers[position + index];
        if (c >= 'A' && c <= 'Z') c = (char)(c - 'A' + 'a');
        name[index] = c;
      }
      name[name_len] = '\0';
      if (strcmp(name, "host") == 0 ||
          strcmp(name, "content-length") == 0 ||
          header_is_forbidden(name, name_len)) {
        position = end + 1;
        continue;
      }
      if (strcmp(name, "transfer-encoding") == 0 ||
          strcmp(name, "expect") == 0) {
        set_error(context, TINTA_H2_UNSUPPORTED);
        return 0;
      }
      if (strcmp(name, "te") == 0 &&
          !(value_len == 8 &&
            memcmp(headers + value_start, "trailers", 8) == 0)) {
        set_error(context, TINTA_H2_INVALID_HEADER);
        return 0;
      }
      if (nghttp2_check_header_name((const uint8_t *)name, name_len) == 0 ||
          nghttp2_check_header_value_rfc9113(
              (const uint8_t *)(headers + value_start), value_len) == 0) {
        set_error(context, TINTA_H2_INVALID_HEADER);
        return 0;
      }
      if (!nv_push(list, name, name_len, headers + value_start, value_len)) {
        set_error(context, TINTA_H2_BACKEND_FAILURE);
        return 0;
      }
    }
    position = end + 1;
  }
  return 1;
}

/* ------------------------------------------------------------------ */
/* Bucle de la petición                                                */
/* ------------------------------------------------------------------ */

static int flush_session(h2_context *context, nghttp2_session *session) {
  for (;;) {
    const uint8_t *data = NULL;
    nghttp2_ssize produced = nghttp2_session_mem_send2(session, &data);
    int kind = TINTA_H2_OK;
    if (produced < 0) {
      set_error(context, TINTA_H2_PROTOCOL);
      return 0;
    }
    if (produced == 0) return 1;
    if (!write_transport(context->transport, context->handle, data,
                         (size_t)produced, remaining_ms(context->deadline),
                         &kind)) {
      set_error(context, kind);
      return 0;
    }
  }
}

static int run_session(h2_context *context, nghttp2_session *session) {
  for (;;) {
    size_t got = 0;
    int eof = 0;
    int kind = TINTA_H2_OK;
    nghttp2_ssize used;
    size_t offset;
    unsigned char input[TINTA_H2_READ_CHUNK];

    if (!flush_session(context, session)) return 0;
    if (context->kind != TINTA_H2_OK) return 0;
    if (context->stream_closed || context->end_stream) return 1;
    if (!nghttp2_session_want_read(session)) {
      set_error(context, TINTA_H2_PROTOCOL);
      return 0;
    }
    if (remaining_ms(context->deadline) <= 0) {
      set_error(context, TINTA_H2_TIMEOUT);
      return 0;
    }
    if (!read_transport(context->transport, context->handle, input,
                        sizeof(input), remaining_ms(context->deadline), &got,
                        &eof, &kind)) {
      set_error(context, kind);
      return 0;
    }
    if (got == 0) {
      if (eof) {
        set_error(context, context->stream_closed ? TINTA_H2_OK
                                                   : TINTA_H2_PROTOCOL);
        return context->stream_closed != 0;
      }
      continue;
    }
    used = nghttp2_session_mem_recv2(session, input, got);
    if (used < 0) {
      if (context->kind == TINTA_H2_OK) set_error(context, TINTA_H2_PROTOCOL);
      return 0;
    }
    offset = (size_t)used;
    while (offset < got) {
      used = nghttp2_session_mem_recv2(session, input + offset, got - offset);
      if (used < 0) {
        if (context->kind == TINTA_H2_OK) {
          set_error(context, TINTA_H2_PROTOCOL);
        }
        return 0;
      }
      if (used == 0) {
        set_error(context, TINTA_H2_PROTOCOL);
        return 0;
      }
      offset += (size_t)used;
    }
    if (context->kind != TINTA_H2_OK) return 0;
  }
}

/* ------------------------------------------------------------------ */
/* API pública                                                         */
/* ------------------------------------------------------------------ */

tinta_h2_result tinta_h2_request(
    int transport, int64_t stream_handle, const char *method, size_t method_len,
    const char *scheme, size_t scheme_len, const char *authority,
    size_t authority_len, const char *path, size_t path_len, const char *headers,
    size_t headers_len, const char *body, size_t body_len, size_t max_header,
    size_t max_body, int timeout_ms, int max_concurrent_streams,
    int initial_window_bytes) {
  tinta_h2_result failure;
  h2_context context;
  nghttp2_session_callbacks *callbacks = NULL;
  nghttp2_session *session = NULL;
  nghttp2_settings_entry settings[4];
  nghttp2_data_provider2 provider;
  nghttp2_data_provider2 *provider_ptr = NULL;
  h2_nv_list list;
  int32_t stream_id;
  int rv;

  memset(&context, 0, sizeof(context));
  memset(&list, 0, sizeof(list));
  memset(&provider, 0, sizeof(provider));

  if (transport != TINTA_H2_TRANSPORT_TCP &&
      transport != TINTA_H2_TRANSPORT_TLS) {
    return result_error(TINTA_H2_INVALID_ARGUMENT);
  }
  if (stream_handle <= 0 || method_len == 0 || method_len > 32 ||
      scheme_len == 0 || scheme_len > 16 || authority_len == 0 ||
      authority_len > 1024 || path_len == 0 || path_len > 65536 ||
      max_header == 0 || max_body == 0 || max_body > TINTA_H2_MAX_IO ||
      timeout_ms <= 0 || timeout_ms > TINTA_H2_MAX_TIMEOUT ||
      max_concurrent_streams <= 0 ||
      max_concurrent_streams > TINTA_H2_MAX_STREAMS ||
      initial_window_bytes < 16384 ||
      initial_window_bytes > TINTA_H2_MAX_WINDOW) {
    return result_error(TINTA_H2_INVALID_ARGUMENT);
  }
  if (body_len > 0 && body == NULL) {
    return result_error(TINTA_H2_INVALID_ARGUMENT);
  }
  if (headers_len > 0 && headers == NULL) {
    return result_error(TINTA_H2_INVALID_ARGUMENT);
  }

  context.transport = transport;
  context.handle = stream_handle;
  context.deadline = monotonic_ms() + (long long)timeout_ms;
  context.max_header = max_header;
  context.max_body = max_body;
  context.kind = TINTA_H2_OK;
  context.request_body = (const unsigned char *)body;
  context.request_body_len = body_len;
  context.request_body_offset = 0;

  if (!add_pseudo(&list, ":method", method, method_len) ||
      !add_pseudo(&list, ":scheme", scheme, scheme_len) ||
      !add_pseudo(&list, ":authority", authority, authority_len) ||
      !add_pseudo(&list, ":path", path, path_len) ||
      !parse_request_headers(&context, headers, headers_len, &list)) {
    free_nv_list(&list);
    if (context.kind != TINTA_H2_OK) return result_error(context.kind);
    return result_error(TINTA_H2_BACKEND_FAILURE);
  }
  if (body_len > 0) {
    char content_length[32];
    int length = snprintf(content_length, sizeof(content_length), "%zu",
                          body_len);
    if (length <= 0 ||
        !nv_push(&list, "content-length", strlen("content-length"),
                 content_length, (size_t)length)) {
      free_nv_list(&list);
      return result_error(TINTA_H2_BACKEND_FAILURE);
    }
  }

  if (nghttp2_session_callbacks_new(&callbacks) != 0) {
    free_nv_list(&list);
    return result_error(TINTA_H2_BACKEND_FAILURE);
  }
  nghttp2_session_callbacks_set_on_header_callback(callbacks,
                                                   on_header_callback);
  nghttp2_session_callbacks_set_on_data_chunk_recv_callback(
      callbacks, on_data_chunk_recv_callback);
  nghttp2_session_callbacks_set_on_frame_recv_callback(callbacks,
                                                       on_frame_recv_callback);
  nghttp2_session_callbacks_set_on_stream_close_callback(
      callbacks, on_stream_close_callback);

  rv = nghttp2_session_client_new(&session, callbacks, &context);
  nghttp2_session_callbacks_del(callbacks);
  callbacks = NULL;
  if (rv != 0) {
    free_nv_list(&list);
    return result_error(TINTA_H2_BACKEND_FAILURE);
  }

  settings[0].settings_id = NGHTTP2_SETTINGS_ENABLE_PUSH;
  settings[0].value = 0;
  settings[1].settings_id = NGHTTP2_SETTINGS_MAX_CONCURRENT_STREAMS;
  settings[1].value = (uint32_t)max_concurrent_streams;
  settings[2].settings_id = NGHTTP2_SETTINGS_INITIAL_WINDOW_SIZE;
  settings[2].value = (uint32_t)initial_window_bytes;
  settings[3].settings_id = NGHTTP2_SETTINGS_MAX_HEADER_LIST_SIZE;
  settings[3].value = (uint32_t)(max_header > UINT32_MAX ? UINT32_MAX
                                                         : max_header);
  rv = nghttp2_submit_settings(session, NGHTTP2_FLAG_NONE, settings,
                               sizeof(settings) / sizeof(settings[0]));
  if (rv != 0) {
    nghttp2_session_del(session);
    free_nv_list(&list);
    return result_error(TINTA_H2_BACKEND_FAILURE);
  }

  if (body_len > 0) {
    provider.source.ptr = &context;
    provider.read_callback = read_request_body_callback;
    provider_ptr = &provider;
  }
  stream_id = nghttp2_submit_request2(session, NULL, list.items, list.count,
                                      provider_ptr, &context);
  free_nv_list(&list);
  if (stream_id < 0) {
    nghttp2_session_del(session);
    return result_error(TINTA_H2_PROTOCOL);
  }
  context.stream_id = stream_id;

  if (!run_session(&context, session) || context.kind != TINTA_H2_OK) {
    failure = result_error(context.kind == TINTA_H2_OK ? TINTA_H2_PROTOCOL
                                                       : context.kind);
    failure.stream_id = stream_id;
    failure.goaway = context.goaway;
    failure.reset = context.reset;
    failure.refused = context.kind == TINTA_H2_REFUSED_STREAM ? 1 : 0;
    failure.goaway_last_stream_id = context.goaway_last_stream_id;
    nghttp2_session_del(session);
    free(context.headers.data);
    free(context.trailers.data);
    free(context.body);
    return failure;
  }
  if (!context.has_status) {
    failure = result_error(TINTA_H2_PROTOCOL);
    failure.stream_id = stream_id;
    nghttp2_session_del(session);
    free(context.headers.data);
    free(context.trailers.data);
    free(context.body);
    return failure;
  }

  {
    tinta_h2_slot slot;
    int64_t handle = 0;
    size_t headers_needed = 0;
    size_t trailers_needed = 0;
    size_t body_needed = 0;
    memset(&slot, 0, sizeof(slot));
    slot.status = context.status;
    slot.headers = context.headers.data;
    slot.headers_len = context.headers.len;
    slot.trailers = context.trailers.data;
    slot.trailers_len = context.trailers.len;
    slot.body = context.body;
    slot.body_len = context.body_len;
    slot.goaway = context.goaway;
    slot.reset = context.reset;
    slot.goaway_last_stream_id = context.goaway_last_stream_id;
    context.headers.data = NULL;
    context.trailers.data = NULL;
    context.body = NULL;
    nghttp2_session_del(session);
    if (!hex_size(slot.headers_len, &headers_needed) ||
        !hex_size(slot.trailers_len, &trailers_needed) ||
        !hex_size(slot.body_len, &body_needed) ||
        !register_response(&slot, &handle)) {
      free_slot_data(&slot);
      return result_error(TINTA_H2_BACKEND_FAILURE);
    }
    memset(&failure, 0, sizeof(failure));
    failure.ok = 1;
    failure.kind = TINTA_H2_OK;
    failure.handle = handle;
    failure.status = slot.status;
    failure.headers_needed = headers_needed;
    failure.trailers_needed = trailers_needed;
    failure.body_needed = body_needed;
    failure.stream_id = stream_id;
    failure.goaway = slot.goaway;
    failure.reset = slot.reset;
    failure.goaway_last_stream_id = slot.goaway_last_stream_id;
    return failure;
  }
}

/* ------------------------------------------------------------------ */
/* Cliente HTTP/2 persistente y multiplexado (F11.B.4d)                */
/* ------------------------------------------------------------------ */

typedef struct h2c_stream {
  int32_t id;
  int64_t response;
  int done;
  int failed;
  int error_kind;
  int streaming;
  int headers_done;
  int has_status;
  int status;
  int end_stream;
  int goaway;
  int reset;
  int refused;
  int32_t goaway_last_stream_id;
  size_t header_bytes;
  size_t trailer_bytes;
  size_t max_header;
  size_t max_body;
  size_t total_body;
  h2_buffer headers;
  h2_buffer trailers;
  unsigned char *body;
  size_t body_len;
  size_t body_off;
  size_t body_cap;
  const unsigned char *request_body;
  size_t request_body_len;
  size_t request_body_offset;
  /* F11.B.5d4: un único proveedor DATA diferido para el cuerpo incremental.
   * `data` solo es válido durante una llamada síncrona de escritura. */
  int upload_mode;
  int upload_failed;
  const unsigned char *upload_data;
  size_t upload_len;
  size_t upload_off;
  int upload_end;
  int upload_finished;
  struct h2c_stream *next;
} h2c_stream;

typedef struct h2c_session {
  int used;
  int closing;
  int destroying;
  uint32_t generation;
  size_t index;
  size_t refs;
  int transport;
  int64_t transport_handle;
  nghttp2_session *session;
  pthread_mutex_t lock;
  size_t max_header;
  int max_concurrent_streams;
  int initial_window;
  int idle_timeout_ms;
  int active;
  int goaway;
  int closed;
  int32_t goaway_last_stream_id;
  h2c_stream *streams;
} h2c_session;

static pthread_mutex_t h2c_registry_lock = PTHREAD_MUTEX_INITIALIZER;
static h2c_session **h2c_slots = NULL;
static size_t h2c_count = 0;
static size_t h2c_capacity = 0;
static uint32_t h2c_generation = 1;

static h2c_stream *h2c_find_stream(h2c_session *session, int32_t stream_id) {
  h2c_stream *stream = session->streams;
  while (stream != NULL) {
    if (stream->id == stream_id) return stream;
    stream = stream->next;
  }
  return NULL;
}

static h2c_stream *h2c_find_response(h2c_session *session, int64_t response) {
  h2c_stream *stream = session->streams;
  while (stream != NULL) {
    if (stream->response == response) return stream;
    stream = stream->next;
  }
  return NULL;
}

static void h2c_stream_free(h2c_stream *stream) {
  if (stream == NULL) return;
  free(stream->headers.data);
  free(stream->trailers.data);
  free(stream->body);
  free((void *)stream->request_body);
  free(stream);
}

static void h2c_fail(h2c_stream *stream, int kind) {
  if (stream == NULL || stream->failed) return;
  stream->failed = 1;
  stream->error_kind = kind;
}

static void h2c_publish_headers(h2c_stream *stream) {
  if (stream == NULL || stream->response == 0) return;
  (void)publish_response(stream->response, stream->status, stream->has_status,
                         &stream->headers.data, &stream->headers.len, NULL, NULL,
                         NULL, NULL, stream->goaway, stream->reset,
                         stream->refused, stream->error_kind, 0, stream->id,
                         stream->goaway_last_stream_id);
}

static void h2c_publish_done(h2c_stream *stream) {
  if (stream == NULL || stream->response == 0) return;
  (void)publish_response(
      stream->response, stream->status, stream->has_status,
      &stream->headers.data, &stream->headers.len, &stream->trailers.data,
      &stream->trailers.len, stream->streaming ? NULL : &stream->body,
      stream->streaming ? NULL : &stream->body_len, stream->goaway,
      stream->reset, stream->refused, stream->error_kind, 1, stream->id,
      stream->goaway_last_stream_id);
}

static int h2c_on_header(nghttp2_session *session, const nghttp2_frame *frame,
                         const uint8_t *name, size_t namelen,
                         const uint8_t *value, size_t valuelen, uint8_t flags,
                         void *user_data) {
  h2c_session *context = (h2c_session *)user_data;
  h2c_stream *stream;
  int trailer;
  size_t cost;

  (void)session;
  (void)flags;
  if (frame->hd.type != NGHTTP2_HEADERS) return 0;
  stream = h2c_find_stream(context, frame->hd.stream_id);
  if (stream == NULL || stream->failed) return 0;
  trailer = frame->headers.cat == NGHTTP2_HCAT_HEADERS;
  if (namelen > SIZE_MAX - valuelen - 32) {
    h2c_fail(stream, TINTA_H2_HEADER_TOO_LARGE);
    return 0;
  }
  cost = namelen + valuelen + 32;
  if (namelen == 7 && memcmp(name, ":status", 7) == 0) {
    int index;
    int status = 0;
    if (trailer) {
      h2c_fail(stream, TINTA_H2_PROTOCOL);
      return 0;
    }
    if (valuelen != 3) {
      h2c_fail(stream, TINTA_H2_PROTOCOL);
      return 0;
    }
    for (index = 0; index < 3; ++index) {
      if (value[index] < '0' || value[index] > '9') {
        h2c_fail(stream, TINTA_H2_PROTOCOL);
        return 0;
      }
      status = status * 10 + (value[index] - '0');
    }
    if (status < 100 || status > 599) {
      h2c_fail(stream, TINTA_H2_PROTOCOL);
      return 0;
    }
    if (status >= 100 && status < 200) return 0;
    stream->status = status;
    stream->has_status = 1;
    return 0;
  }
  if (name[0] == ':') {
    h2c_fail(stream, TINTA_H2_PROTOCOL);
    return 0;
  }
  if (trailer) {
    if (stream->trailer_bytes > stream->max_header ||
        cost > stream->max_header - stream->trailer_bytes) {
      h2c_fail(stream, TINTA_H2_HEADER_TOO_LARGE);
      return 0;
    }
    stream->trailer_bytes += cost;
  } else {
    if (stream->header_bytes > stream->max_header ||
        cost > stream->max_header - stream->header_bytes) {
      h2c_fail(stream, TINTA_H2_HEADER_TOO_LARGE);
      return 0;
    }
    stream->header_bytes += cost;
  }
  if (memchr(value, '\0', valuelen) != NULL ||
      memchr(value, '\r', valuelen) != NULL ||
      memchr(value, '\n', valuelen) != NULL) {
    h2c_fail(stream, TINTA_H2_INVALID_HEADER);
    return 0;
  }
  {
    h2_buffer *target = trailer ? &stream->trailers : &stream->headers;
    if (!buffer_append(target, (const char *)name, namelen) ||
        !buffer_append(target, ": ", 2) ||
        !buffer_append(target, (const char *)value, valuelen) ||
        !buffer_append(target, "\n", 1)) {
      h2c_fail(stream, TINTA_H2_BACKEND_FAILURE);
    }
  }
  return 0;
}

static int h2c_on_data(nghttp2_session *session, uint8_t flags,
                       int32_t stream_id, const uint8_t *data, size_t len,
                       void *user_data) {
  h2c_session *context = (h2c_session *)user_data;
  h2c_stream *stream = h2c_find_stream(context, stream_id);
  (void)flags;
  if (stream == NULL) return 0;
  if (stream->failed) {
    if (nghttp2_session_consume(session, stream_id, len) != 0) {
      return NGHTTP2_ERR_CALLBACK_FAILURE;
    }
    return 0;
  }
  if (stream->total_body > stream->max_body ||
      len > stream->max_body - stream->total_body) {
    h2c_fail(stream, TINTA_H2_BODY_TOO_LARGE);
    if (nghttp2_session_consume(session, stream_id, len) != 0) {
      return NGHTTP2_ERR_CALLBACK_FAILURE;
    }
    return 0;
  }
  if (len > 0) {
    if (!body_reserve(&stream->body, &stream->body_cap,
                      stream->body_len + len)) {
      h2c_fail(stream, TINTA_H2_BACKEND_FAILURE);
      if (nghttp2_session_consume(session, stream_id, len) != 0) {
        return NGHTTP2_ERR_CALLBACK_FAILURE;
      }
      return 0;
    }
    memcpy(stream->body + stream->body_len, data, len);
    stream->body_len += len;
  }
  stream->total_body += len;
  /* En modo bufferizado los bytes se consumen al recibirlos. En streaming se
   * consumen cuando `tinta_h2_client_read` los entrega al llamador. */
  if (!stream->streaming && nghttp2_session_consume(session, stream_id, len) != 0) {
    return NGHTTP2_ERR_CALLBACK_FAILURE;
  }
  return 0;
}

static int h2c_on_frame_recv(nghttp2_session *session,
                             const nghttp2_frame *frame, void *user_data) {
  h2c_session *context = (h2c_session *)user_data;
  (void)session;
  if (frame->hd.type == NGHTTP2_GOAWAY) {
    context->goaway = 1;
    context->goaway_last_stream_id = frame->goaway.last_stream_id;
    {
      h2c_stream *stream = context->streams;
      while (stream != NULL) {
        stream->goaway = 1;
        stream->goaway_last_stream_id = frame->goaway.last_stream_id;
        if (!stream->done) {
          /* GOAWAY corta la sesión para streams nuevos. Un stream por encima
           * de last_stream_id no se procesó y es reintentable; uno por debajo
           * pudo procesarse y no se reintenta porque el servidor cerró. */
          h2c_fail(stream, TINTA_H2_GOAWAY);
          stream->done = 1;
          if (context->active > 0) context->active -= 1;
          h2c_publish_done(stream);
        }
        stream = stream->next;
      }
    }
    return 0;
  }
  if (frame->hd.type == NGHTTP2_RST_STREAM) {
    h2c_stream *stream = h2c_find_stream(context, frame->hd.stream_id);
    if (stream != NULL) {
      stream->reset = 1;
      if (frame->rst_stream.error_code == NGHTTP2_REFUSED_STREAM) {
        stream->refused = 1;
      }
      if (!stream->failed) {
        h2c_fail(stream, frame->rst_stream.error_code == NGHTTP2_REFUSED_STREAM
                             ? TINTA_H2_REFUSED_STREAM
                             : TINTA_H2_STREAM_RESET);
      }
    }
    return 0;
  }
  if (frame->hd.type == NGHTTP2_HEADERS) {
    h2c_stream *stream = h2c_find_stream(context, frame->hd.stream_id);
    if (stream == NULL) return 0;
    if (frame->headers.cat != NGHTTP2_HCAT_HEADERS && stream->has_status) {
      stream->headers_done = 1;
      h2c_publish_headers(stream);
    }
    if ((frame->hd.flags & NGHTTP2_FLAG_END_STREAM) != 0) {
      stream->end_stream = 1;
    }
  } else if (frame->hd.type == NGHTTP2_DATA) {
    h2c_stream *stream = h2c_find_stream(context, frame->hd.stream_id);
    if (stream != NULL &&
        (frame->hd.flags & NGHTTP2_FLAG_END_STREAM) != 0) {
      stream->end_stream = 1;
    }
  }
  return 0;
}

static int h2c_on_stream_close(nghttp2_session *session, int32_t stream_id,
                               uint32_t error_code, void *user_data) {
  h2c_session *context = (h2c_session *)user_data;
  h2c_stream *stream = h2c_find_stream(context, stream_id);
  (void)session;
  if (stream == NULL) return 0;
  if (!stream->done) {
    stream->done = 1;
    if (context->active > 0) context->active -= 1;
  }
  if (error_code != NGHTTP2_NO_ERROR) {
    stream->reset = 1;
    if (error_code == NGHTTP2_REFUSED_STREAM) stream->refused = 1;
    if (!stream->failed) {
      h2c_fail(stream, error_code == NGHTTP2_REFUSED_STREAM
                           ? TINTA_H2_REFUSED_STREAM
                           : TINTA_H2_STREAM_RESET);
    }
  }
  h2c_publish_done(stream);
  return 0;
}

static nghttp2_ssize h2c_read_request_body(nghttp2_session *session,
                                           int32_t stream_id, uint8_t *buf,
                                           size_t length, uint32_t *data_flags,
                                           nghttp2_data_source *source,
                                           void *user_data) {
  h2c_stream *stream = (h2c_stream *)source->ptr;
  size_t left;
  size_t take;
  (void)session;
  (void)stream_id;
  (void)user_data;
  if (stream == NULL) return NGHTTP2_ERR_CALLBACK_FAILURE;
  left = stream->request_body_len - stream->request_body_offset;
  take = length < left ? length : left;
  if (take > 0) {
    memcpy(buf, stream->request_body + stream->request_body_offset, take);
    stream->request_body_offset += take;
  }
  if (stream->request_body_offset == stream->request_body_len) {
    *data_flags |= NGHTTP2_DATA_FLAG_EOF;
  }
  return (nghttp2_ssize)take;
}

/* Proveedor DATA de una petición por bloques. El llamador mantiene el bloque
 * vivo durante la escritura síncrona; entre escrituras no hay datos y el
 * proveedor queda diferido, así que nghttp2 no acumula cuerpo ni hay cola de
 * aplicación. */
static nghttp2_ssize h2c_read_upload(nghttp2_session *session,
                                     int32_t stream_id, uint8_t *buf,
                                     size_t length, uint32_t *data_flags,
                                     nghttp2_data_source *source,
                                     void *user_data) {
  h2c_stream *stream = (h2c_stream *)source->ptr;
  size_t take;
  (void)session;
  (void)stream_id;
  (void)user_data;
  if (stream == NULL) return NGHTTP2_ERR_CALLBACK_FAILURE;
  if (stream->upload_failed) return NGHTTP2_ERR_DEFERRED;
  if (stream->upload_off < stream->upload_len) {
    take = stream->upload_len - stream->upload_off;
    if (take > length) take = length;
    if (take == 0) return NGHTTP2_ERR_DEFERRED;
    memcpy(buf, stream->upload_data + stream->upload_off, take);
    stream->upload_off += take;
    return (nghttp2_ssize)take;
  }
  if (stream->upload_end) {
    *data_flags |= NGHTTP2_DATA_FLAG_EOF;
    stream->upload_finished = 1;
    return 0;
  }
  return NGHTTP2_ERR_DEFERRED;
}

static void h2c_session_destroy(h2c_session *session) {
  h2c_stream *stream;
  if (session == NULL) return;
  session->destroying = 1;
  if (session->session != NULL) {
    nghttp2_session_del(session->session);
    session->session = NULL;
  }
  stream = session->streams;
  while (stream != NULL) {
    h2c_stream *next = stream->next;
    if (stream->response > 0) {
      (void)tinta_h2_close(stream->response);
    }
    h2c_stream_free(stream);
    stream = next;
  }
  session->streams = NULL;
  if (session->transport == TINTA_H2_TRANSPORT_TLS) {
    if (session->transport_handle > 0) {
      (void)tinta_tls_close(session->transport_handle);
    }
  } else if (session->transport_handle > 0) {
    (void)tinta_tcp_close(session->transport_handle);
  }
  pthread_mutex_destroy(&session->lock);
  free(session);
}

static void h2c_release(h2c_session *session) {
  int destroy = 0;
  if (session == NULL) return;
  pthread_mutex_lock(&h2c_registry_lock);
  if (session->refs > 0) session->refs -= 1;
  if (session->closing && session->refs == 0) {
    if (session->index < h2c_count && h2c_slots[session->index] == session) {
      h2c_slots[session->index] = NULL;
    }
    destroy = 1;
  }
  pthread_mutex_unlock(&h2c_registry_lock);
  if (destroy) h2c_session_destroy(session);
}

static h2c_session *h2c_acquire(int64_t handle) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation = (uint32_t)(bits >> 32);
  uint32_t index = (uint32_t)bits;
  h2c_session *session = NULL;

  if (handle <= 0 || generation == 0) return NULL;
  pthread_mutex_lock(&h2c_registry_lock);
  if ((size_t)index < h2c_count) {
    session = h2c_slots[index];
    if (session != NULL && session->used && !session->closing &&
        !session->destroying && session->generation == generation) {
      session->refs += 1;
    } else {
      session = NULL;
    }
  }
  pthread_mutex_unlock(&h2c_registry_lock);
  return session;
}

static int h2c_flush_locked(h2c_session *session, long long deadline) {
  for (;;) {
    const uint8_t *data = NULL;
    nghttp2_ssize produced = nghttp2_session_mem_send2(session->session, &data);
    int kind = TINTA_H2_OK;
    if (produced < 0) return TINTA_H2_PROTOCOL;
    if (produced == 0) return TINTA_H2_OK;
    if (!write_transport(session->transport, session->transport_handle, data,
                         (size_t)produced, remaining_ms(deadline), &kind)) {
      return kind;
    }
  }
}

static int h2c_drive_locked(h2c_session *session, h2c_stream *target,
                            int until_headers, long long deadline) {
  for (;;) {
    size_t got = 0;
    int eof = 0;
    int kind = TINTA_H2_OK;
    nghttp2_ssize used;
    size_t offset;
    unsigned char input[TINTA_H2_READ_CHUNK];

    if (session->closed) return TINTA_H2_CLOSED;
    if (target == NULL) {
      if (session->active == 0) return TINTA_H2_OK;
    } else {
      if (target->failed) return target->error_kind;
      if (until_headers && target->headers_done) return TINTA_H2_OK;
      if (target->done) return TINTA_H2_OK;
    }
    kind = h2c_flush_locked(session, deadline);
    if (kind != TINTA_H2_OK) return kind;
    if (target == NULL) {
      if (session->active == 0) return TINTA_H2_OK;
    } else {
      if (target->failed) return target->error_kind;
      if (until_headers && target->headers_done) return TINTA_H2_OK;
      if (target->done) return TINTA_H2_OK;
    }
    if (!nghttp2_session_want_read(session->session)) {
      return TINTA_H2_PROTOCOL;
    }
    if (remaining_ms(deadline) <= 0) return TINTA_H2_TIMEOUT;
    if (!read_transport(session->transport, session->transport_handle, input,
                        sizeof(input), remaining_ms(deadline), &got, &eof,
                        &kind)) {
      return kind;
    }
    if (got == 0) {
      if (eof) {
        if (target != NULL && target->done) return TINTA_H2_OK;
        if (target == NULL && session->active == 0) return TINTA_H2_OK;
        return TINTA_H2_CLOSED;
      }
      continue;
    }
    used = nghttp2_session_mem_recv2(session->session, input, got);
    if (used < 0) return TINTA_H2_PROTOCOL;
    offset = (size_t)used;
    while (offset < got) {
      used = nghttp2_session_mem_recv2(session->session, input + offset,
                                       got - offset);
      if (used < 0) return TINTA_H2_PROTOCOL;
      if (used == 0) return TINTA_H2_PROTOCOL;
      offset += (size_t)used;
    }
  }
}

static int h2c_build_headers(h2c_session *session, const char *method,
                             size_t method_len, const char *scheme,
                             size_t scheme_len, const char *authority,
                             size_t authority_len, const char *path,
                             size_t path_len, const char *headers,
                             size_t headers_len, size_t max_header,
                             h2_nv_list *list) {
  h2_context prep;
  (void)session;
  memset(&prep, 0, sizeof(prep));
  prep.max_header = max_header;
  prep.kind = TINTA_H2_OK;
  if (!add_pseudo(list, ":method", method, method_len) ||
      !add_pseudo(list, ":scheme", scheme, scheme_len) ||
      !add_pseudo(list, ":authority", authority, authority_len) ||
      !add_pseudo(list, ":path", path, path_len) ||
      !parse_request_headers(&prep, headers, headers_len, list)) {
    if (prep.kind != TINTA_H2_OK) return prep.kind;
    return TINTA_H2_BACKEND_FAILURE;
  }
  return TINTA_H2_OK;
}

tinta_h2_client_session_result tinta_h2_client_new(
    int transport, int64_t transport_handle, size_t max_header,
    int max_concurrent_streams, int initial_window, int idle_timeout_ms) {
  tinta_h2_client_session_result result;
  h2c_session *session;
  nghttp2_session_callbacks *callbacks = NULL;
  nghttp2_option *option = NULL;
  nghttp2_settings_entry settings[4];
  int rv;

  memset(&result, 0, sizeof(result));
  if (transport != TINTA_H2_TRANSPORT_TCP &&
      transport != TINTA_H2_TRANSPORT_TLS) {
    result.kind = TINTA_H2_INVALID_ARGUMENT;
    return result;
  }
  if (transport_handle <= 0 || max_header == 0 || max_concurrent_streams <= 0 ||
      max_concurrent_streams > TINTA_H2_MAX_STREAMS ||
      initial_window < 16384 || initial_window > TINTA_H2_MAX_WINDOW ||
      idle_timeout_ms <= 0 || idle_timeout_ms > TINTA_H2_MAX_TIMEOUT) {
    result.kind = TINTA_H2_INVALID_ARGUMENT;
    return result;
  }
  session = (h2c_session *)calloc(1, sizeof(*session));
  if (session == NULL) {
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  if (pthread_mutex_init(&session->lock, NULL) != 0) {
    free(session);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  session->transport = transport;
  session->transport_handle = transport_handle;
  session->max_header = max_header;
  session->max_concurrent_streams = max_concurrent_streams;
  session->initial_window = initial_window;
  session->idle_timeout_ms = idle_timeout_ms;
  if (nghttp2_session_callbacks_new(&callbacks) != 0) {
    pthread_mutex_destroy(&session->lock);
    free(session);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  nghttp2_session_callbacks_set_on_header_callback(callbacks, h2c_on_header);
  nghttp2_session_callbacks_set_on_data_chunk_recv_callback(callbacks,
                                                            h2c_on_data);
  nghttp2_session_callbacks_set_on_frame_recv_callback(callbacks,
                                                       h2c_on_frame_recv);
  nghttp2_session_callbacks_set_on_stream_close_callback(callbacks,
                                                         h2c_on_stream_close);
  if (nghttp2_option_new(&option) != 0) {
    nghttp2_session_callbacks_del(callbacks);
    pthread_mutex_destroy(&session->lock);
    free(session);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  nghttp2_option_set_no_auto_window_update(option, 1);
  nghttp2_option_set_peer_max_concurrent_streams(option,
                                                 (uint32_t)max_concurrent_streams);
  rv = nghttp2_session_client_new2(&session->session, callbacks, session,
                                   option);
  nghttp2_option_del(option);
  nghttp2_session_callbacks_del(callbacks);
  if (rv != 0) {
    pthread_mutex_destroy(&session->lock);
    free(session);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  settings[0].settings_id = NGHTTP2_SETTINGS_ENABLE_PUSH;
  settings[0].value = 0;
  settings[1].settings_id = NGHTTP2_SETTINGS_MAX_CONCURRENT_STREAMS;
  settings[1].value = (uint32_t)max_concurrent_streams;
  settings[2].settings_id = NGHTTP2_SETTINGS_INITIAL_WINDOW_SIZE;
  settings[2].value = (uint32_t)initial_window;
  settings[3].settings_id = NGHTTP2_SETTINGS_MAX_HEADER_LIST_SIZE;
  settings[3].value =
      (uint32_t)(max_header > UINT32_MAX ? UINT32_MAX : max_header);
  if (nghttp2_submit_settings(session->session, NGHTTP2_FLAG_NONE, settings,
                              sizeof(settings) / sizeof(settings[0])) != 0) {
    nghttp2_session_del(session->session);
    pthread_mutex_destroy(&session->lock);
    free(session);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  /* La ventana de conexión por defecto es 65535. Se amplía al máximo del
   * shim para que un `open_stream` con ventanas de stream grandes no bloquee
   * la conexión por un umbral de actualización; el límite real de memoria
   * sigue siendo la ventana de cada stream y `max_body`. */
  if (nghttp2_submit_window_update(session->session, NGHTTP2_FLAG_NONE, 0,
                                   (int32_t)TINTA_H2_MAX_WINDOW - 65535) != 0) {
    nghttp2_session_del(session->session);
    pthread_mutex_destroy(&session->lock);
    free(session);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  pthread_mutex_lock(&h2c_registry_lock);
  if (h2c_count == h2c_capacity) {
    size_t next = h2c_capacity == 0 ? 8 : h2c_capacity * 2;
    h2c_session **grown =
        (h2c_session **)realloc(h2c_slots, next * sizeof(*grown));
    if (grown == NULL) {
      pthread_mutex_unlock(&h2c_registry_lock);
      nghttp2_session_del(session->session);
      pthread_mutex_destroy(&session->lock);
      free(session);
      result.kind = TINTA_H2_BACKEND_FAILURE;
      return result;
    }
    h2c_slots = grown;
    h2c_capacity = next;
  }
  session->used = 1;
  session->closing = 0;
  session->destroying = 0;
  session->index = h2c_count;
  session->refs = 0;
  session->generation = h2c_generation;
  h2c_generation += 1;
  if (h2c_generation == 0 || h2c_generation > 0x7FFFFFFFu) {
    h2c_generation = 1;
  }
  h2c_slots[h2c_count] = session;
  h2c_count += 1;
  result.handle = (int64_t)(((uint64_t)session->generation << 32) |
                            (uint64_t)session->index);
  pthread_mutex_unlock(&h2c_registry_lock);
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  return result;
}

static tinta_h2_client_submit_result h2c_client_submit(
    int64_t handle, const char *method, size_t method_len, const char *scheme,
    size_t scheme_len, const char *authority, size_t authority_len,
    const char *path, size_t path_len, const char *headers, size_t headers_len,
    const char *body, size_t body_len, int64_t declared_length,
    size_t max_header, size_t max_body, int streaming, int upload_mode) {
  tinta_h2_client_submit_result result;
  h2c_session *session = h2c_acquire(handle);
  h2_nv_list list;
  h2c_stream *stream = NULL;
  nghttp2_data_provider2 provider;
  nghttp2_data_provider2 *provider_ptr = NULL;
  int32_t stream_id;
  int kind;
  int has_content_length = 0;
  size_t content_length_value = 0;

  memset(&result, 0, sizeof(result));
  memset(&list, 0, sizeof(list));
  memset(&provider, 0, sizeof(provider));
  if (session == NULL) {
    result.kind = TINTA_H2_CLOSED;
    return result;
  }
  if (method_len == 0 || method_len > 32 || scheme_len == 0 ||
      scheme_len > 16 || authority_len == 0 || authority_len > 1024 ||
      path_len == 0 || path_len > 65536 || max_header == 0 || max_body == 0 ||
      max_body > TINTA_H2_MAX_IO || declared_length < -1) {
    h2c_release(session);
    result.kind = TINTA_H2_INVALID_ARGUMENT;
    return result;
  }
  if ((body_len > 0 && body == NULL) ||
      (headers_len > 0 && headers == NULL)) {
    h2c_release(session);
    result.kind = TINTA_H2_INVALID_ARGUMENT;
    return result;
  }
  if (upload_mode) {
    if (declared_length >= 0) {
      has_content_length = 1;
      content_length_value = (size_t)declared_length;
    }
  } else if (body_len > 0) {
    has_content_length = 1;
    content_length_value = body_len;
  }

  pthread_mutex_lock(&session->lock);
  if (session->closed || session->goaway) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    result.kind = TINTA_H2_GOAWAY;
    return result;
  }
  kind = h2c_build_headers(session, method, method_len, scheme, scheme_len,
                           authority, authority_len, path, path_len, headers,
                           headers_len, max_header, &list);
  if (kind != TINTA_H2_OK) {
    free_nv_list(&list);
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    result.kind = kind;
    return result;
  }
  if (has_content_length) {
    char content_length[32];
    int length = snprintf(content_length, sizeof(content_length), "%lld",
                          (long long)content_length_value);
    if (length <= 0 ||
        !nv_push(&list, "content-length", strlen("content-length"),
                 content_length, (size_t)length)) {
      free_nv_list(&list);
      pthread_mutex_unlock(&session->lock);
      h2c_release(session);
      result.kind = TINTA_H2_BACKEND_FAILURE;
      return result;
    }
  }
  stream = (h2c_stream *)calloc(1, sizeof(*stream));
  if (stream == NULL) {
    free_nv_list(&list);
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  stream->streaming = streaming != 0;
  stream->max_header = max_header;
  stream->max_body = max_body;
  if (upload_mode) {
    stream->upload_mode = 1;
    stream->upload_end = 0;
    provider.source.ptr = stream;
    provider.read_callback = h2c_read_upload;
    provider_ptr = &provider;
  } else if (body_len > 0) {
    unsigned char *copy = (unsigned char *)malloc(body_len);
    if (copy == NULL) {
      free(stream);
      free_nv_list(&list);
      pthread_mutex_unlock(&session->lock);
      h2c_release(session);
      result.kind = TINTA_H2_BACKEND_FAILURE;
      return result;
    }
    memcpy(copy, body, body_len);
    stream->request_body = copy;
    stream->request_body_len = body_len;
    provider.source.ptr = stream;
    provider.read_callback = h2c_read_request_body;
    provider_ptr = &provider;
  }
  if (!reserve_response(&stream->response)) {
    h2c_stream_free(stream);
    free_nv_list(&list);
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  stream_id = nghttp2_submit_request2(session->session, NULL, list.items,
                                      list.count, provider_ptr, stream);
  free_nv_list(&list);
  if (stream_id < 0) {
    (void)tinta_h2_close(stream->response);
    h2c_stream_free(stream);
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    result.kind = TINTA_H2_PROTOCOL;
    return result;
  }
  stream->id = stream_id;
  stream->next = session->streams;
  session->streams = stream;
  session->active += 1;
  pthread_mutex_unlock(&session->lock);
  h2c_release(session);
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  result.handle = stream->response;
  result.stream_id = stream_id;
  return result;
}

tinta_h2_client_submit_result tinta_h2_client_submit(
    int64_t handle, const char *method, size_t method_len, const char *scheme,
    size_t scheme_len, const char *authority, size_t authority_len,
    const char *path, size_t path_len, const char *headers, size_t headers_len,
    const char *body, size_t body_len, size_t max_header, size_t max_body,
    int streaming) {
  return h2c_client_submit(handle, method, method_len, scheme, scheme_len,
                           authority, authority_len, path, path_len, headers,
                           headers_len, body, body_len, -1, max_header,
                           max_body, streaming, 0);
}

tinta_h2_client_submit_result tinta_h2_client_submit_stream(
    int64_t handle, const char *method, size_t method_len, const char *scheme,
    size_t scheme_len, const char *authority, size_t authority_len,
    const char *path, size_t path_len, const char *headers, size_t headers_len,
    int64_t declared_length, size_t max_header, size_t max_body) {
  return h2c_client_submit(handle, method, method_len, scheme, scheme_len,
                           authority, authority_len, path, path_len, headers,
                           headers_len, NULL, 0, declared_length, max_header,
                           max_body, 1, 1);
}

tinta_h2_client_wait_result tinta_h2_client_wait(int64_t handle,
                                                 int64_t response,
                                                 int timeout_ms) {
  tinta_h2_client_wait_result result;
  h2c_session *session = h2c_acquire(handle);
  h2c_stream *target = NULL;
  long long deadline;
  int kind;

  memset(&result, 0, sizeof(result));
  if (session == NULL) {
    result.kind = TINTA_H2_CLOSED;
    return result;
  }
  if (timeout_ms <= 0 || timeout_ms > TINTA_H2_MAX_TIMEOUT) {
    h2c_release(session);
    result.kind = TINTA_H2_INVALID_ARGUMENT;
    return result;
  }
  pthread_mutex_lock(&session->lock);
  if (response != 0) {
    target = h2c_find_response(session, response);
    if (target == NULL) {
      pthread_mutex_unlock(&session->lock);
      h2c_release(session);
      result.kind = TINTA_H2_CLOSED;
      return result;
    }
  }
  deadline = monotonic_ms() + (long long)timeout_ms;
  kind = h2c_drive_locked(session, target, response != 0, deadline);
  result.pending = session->active;
  result.goaway = session->goaway;
  result.goaway_last_stream_id = session->goaway_last_stream_id;
  if (target != NULL) {
    result.stream_id = target->id;
    result.done = target->done;
    result.headers_ready = target->headers_done;
    result.reset = target->reset;
    if (kind == TINTA_H2_OK && target->failed) kind = target->error_kind;
    if (kind == TINTA_H2_OK && target->done) result.done = 1;
  } else {
    result.done = session->active == 0;
  }
  pthread_mutex_unlock(&session->lock);
  h2c_release(session);
  if (kind != TINTA_H2_OK) {
    result.kind = kind;
    return result;
  }
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  return result;
}

tinta_h2_result tinta_h2_client_response(int64_t handle) {
  tinta_h2_result result;
  tinta_h2_slot *slot = acquire_response(handle);
  memset(&result, 0, sizeof(result));
  if (slot == NULL) {
    result.kind = TINTA_H2_CLOSED;
    return result;
  }
  result.handle = handle;
  result.status = slot->status;
  result.stream_id = slot->stream_id;
  result.goaway = slot->goaway;
  result.reset = slot->reset;
  result.refused = slot->refused;
  result.goaway_last_stream_id = slot->goaway_last_stream_id;
  if (slot->error_kind != TINTA_H2_OK) {
    result.kind = slot->error_kind;
    return result;
  }
  if (!slot->ready) {
    result.kind = TINTA_H2_NOT_READY;
    return result;
  }
  if (!hex_size(slot->headers_len, &result.headers_needed) ||
      !hex_size(slot->trailers_len, &result.trailers_needed) ||
      !hex_size(slot->body_len, &result.body_needed)) {
    result.kind = TINTA_H2_BODY_TOO_LARGE;
    return result;
  }
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  return result;
}

tinta_h2_client_read_result tinta_h2_client_read(int64_t handle,
                                                 int64_t response,
                                                 size_t max_bytes,
                                                 int timeout_ms, char *out,
                                                 size_t cap) {
  tinta_h2_client_read_result result;
  h2c_session *session = h2c_acquire(handle);
  h2c_stream *stream = NULL;
  long long deadline;
  int kind;
  size_t available;
  size_t take;
  size_t needed;

  memset(&result, 0, sizeof(result));
  if (session == NULL) {
    result.kind = TINTA_H2_CLOSED;
    return result;
  }
  if (max_bytes == 0 || max_bytes > TINTA_H2_MAX_IO || timeout_ms <= 0 ||
      timeout_ms > TINTA_H2_MAX_TIMEOUT) {
    h2c_release(session);
    result.kind = TINTA_H2_INVALID_ARGUMENT;
    return result;
  }
  pthread_mutex_lock(&session->lock);
  stream = h2c_find_response(session, response);
  if (stream == NULL) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    result.kind = TINTA_H2_CLOSED;
    return result;
  }
  deadline = monotonic_ms() + (long long)timeout_ms;
  for (;;) {
    available = stream->body_len - stream->body_off;
    if (stream->failed) {
      kind = stream->error_kind;
      break;
    }
    if (available > 0) {
      kind = TINTA_H2_OK;
      break;
    }
    if (stream->done) {
      kind = TINTA_H2_OK;
      break;
    }
    kind = h2c_drive_locked(session, stream, 0, deadline);
    if (kind != TINTA_H2_OK) break;
  }
  if (kind != TINTA_H2_OK) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    result.kind = kind;
    return result;
  }
  available = stream->body_len - stream->body_off;
  take = available < max_bytes ? available : max_bytes;
  if (!hex_size(take, &needed) || out == NULL || cap < needed) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  if (!hex_write(stream->body + stream->body_off, take, out, cap)) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  if (take > 0) {
    if (nghttp2_session_consume(session->session, stream->id, take) != 0) {
      pthread_mutex_unlock(&session->lock);
      h2c_release(session);
      result.kind = TINTA_H2_BACKEND_FAILURE;
      return result;
    }
    stream->body_off += take;
    if (stream->body_off == stream->body_len) {
      stream->body_off = 0;
      stream->body_len = 0;
    }
  }
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  result.needed = needed;
  result.eof = (stream->done && stream->body_off == stream->body_len) ? 1 : 0;
  pthread_mutex_unlock(&session->lock);
  h2c_release(session);
  return result;
}

/* Lee y procesa un bloque del transporte. La usa el upload para consumir
 * WINDOW_UPDATE/SETTINGS mientras el proveedor DATA está frenado. */
static int h2c_pump_read_locked(h2c_session *session, long long deadline) {
  size_t got = 0;
  int eof = 0;
  int kind = TINTA_H2_OK;
  nghttp2_ssize used;
  size_t offset;
  unsigned char input[TINTA_H2_READ_CHUNK];

  if (session->closed) return TINTA_H2_CLOSED;
  if (remaining_ms(deadline) <= 0) return TINTA_H2_TIMEOUT;
  if (!read_transport(session->transport, session->transport_handle, input,
                      sizeof(input), remaining_ms(deadline), &got, &eof,
                      &kind)) {
    return kind;
  }
  if (got == 0) {
    if (eof) return TINTA_H2_CLOSED;
    return TINTA_H2_TIMEOUT;
  }
  used = nghttp2_session_mem_recv2(session->session, input, got);
  if (used < 0) return TINTA_H2_PROTOCOL;
  offset = (size_t)used;
  while (offset < got) {
    used = nghttp2_session_mem_recv2(session->session, input + offset,
                                     got - offset);
    if (used < 0) return TINTA_H2_PROTOCOL;
    if (used == 0) return TINTA_H2_PROTOCOL;
    offset += (size_t)used;
  }
  return TINTA_H2_OK;
}

tinta_h2_status tinta_h2_client_write_stream(int64_t handle, int64_t response,
                                             const char *body, size_t body_len,
                                             int timeout_ms) {
  tinta_h2_status result;
  h2c_session *session = h2c_acquire(handle);
  h2c_stream *stream = NULL;
  long long deadline;
  int kind = TINTA_H2_OK;

  memset(&result, 0, sizeof(result));
  if (session == NULL) return status_error(TINTA_H2_CLOSED);
  if (timeout_ms <= 0 || timeout_ms > TINTA_H2_MAX_TIMEOUT ||
      (body_len > 0 && body == NULL) || body_len > TINTA_H2_MAX_IO) {
    h2c_release(session);
    return status_error(TINTA_H2_INVALID_ARGUMENT);
  }
  if (body_len == 0) {
    h2c_release(session);
    return status_ok(0);
  }
  pthread_mutex_lock(&session->lock);
  stream = h2c_find_response(session, response);
  if (stream == NULL) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    return status_error(TINTA_H2_CLOSED);
  }
  if (!stream->upload_mode || stream->upload_end || stream->upload_finished ||
      stream->upload_failed || stream->done) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    return status_error(TINTA_H2_STREAM_RESET);
  }
  if (stream->upload_off < stream->upload_len) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    return status_error(TINTA_H2_PROTOCOL);
  }
  stream->upload_data = (const unsigned char *)body;
  stream->upload_len = body_len;
  stream->upload_off = 0;
  stream->upload_end = 0;
  stream->upload_finished = 0;
  /* Si el DATA item está diferido, lo devuelve a la cola; si aún no se ha
   * enviado el HEADERS, el primer flush lo recogerá igualmente. */
  (void)nghttp2_session_resume_data(session->session, stream->id);
  deadline = monotonic_ms() + (long long)timeout_ms;
  for (;;) {
    if (remaining_ms(deadline) <= 0) {
      kind = TINTA_H2_TIMEOUT;
      break;
    }
    kind = h2c_flush_locked(session, deadline);
    if (kind != TINTA_H2_OK) break;
    if (stream->failed) {
      kind = stream->error_kind;
      break;
    }
    if (stream->upload_off >= stream->upload_len) break;
    if (stream->done) {
      kind = TINTA_H2_STREAM_RESET;
      break;
    }
    kind = h2c_pump_read_locked(session, deadline);
    if (kind != TINTA_H2_OK) break;
  }
  /* El puntero del llamador nunca sobrevive a esta llamada, ni siquiera en un
   * error: el proveedor queda diferido o la sesión se descarta. */
  stream->upload_data = NULL;
  stream->upload_len = 0;
  stream->upload_off = 0;
  if (kind != TINTA_H2_OK) stream->upload_failed = 1;
  pthread_mutex_unlock(&session->lock);
  h2c_release(session);
  if (kind != TINTA_H2_OK) return status_error(kind);
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  result.needed = body_len;
  return result;
}

tinta_h2_status tinta_h2_client_end_stream(int64_t handle, int64_t response,
                                           int timeout_ms) {
  tinta_h2_status result;
  h2c_session *session = h2c_acquire(handle);
  h2c_stream *stream = NULL;
  long long deadline;
  int kind = TINTA_H2_OK;

  memset(&result, 0, sizeof(result));
  if (session == NULL) return status_error(TINTA_H2_CLOSED);
  if (timeout_ms <= 0 || timeout_ms > TINTA_H2_MAX_TIMEOUT) {
    h2c_release(session);
    return status_error(TINTA_H2_INVALID_ARGUMENT);
  }
  pthread_mutex_lock(&session->lock);
  stream = h2c_find_response(session, response);
  if (stream == NULL) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    return status_error(TINTA_H2_CLOSED);
  }
  if (!stream->upload_mode) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    return status_error(TINTA_H2_PROTOCOL);
  }
  if (stream->upload_end) {
    /* Idempotente: un END_STREAM ya enviado no se repite. */
    int finished = stream->upload_finished;
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    if (finished) return status_ok(0);
    return status_error(TINTA_H2_STREAM_RESET);
  }
  if (stream->upload_off < stream->upload_len) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    return status_error(TINTA_H2_PROTOCOL);
  }
  stream->upload_end = 1;
  stream->upload_data = NULL;
  stream->upload_len = 0;
  stream->upload_off = 0;
  (void)nghttp2_session_resume_data(session->session, stream->id);
  deadline = monotonic_ms() + (long long)timeout_ms;
  for (;;) {
    if (remaining_ms(deadline) <= 0) {
      kind = TINTA_H2_TIMEOUT;
      break;
    }
    kind = h2c_flush_locked(session, deadline);
    if (kind != TINTA_H2_OK) break;
    if (stream->failed) {
      kind = stream->error_kind;
      break;
    }
    if (stream->upload_finished) break;
    if (stream->done) {
      kind = TINTA_H2_STREAM_RESET;
      break;
    }
    kind = h2c_pump_read_locked(session, deadline);
    if (kind != TINTA_H2_OK) break;
  }
  if (kind != TINTA_H2_OK) stream->upload_failed = 1;
  pthread_mutex_unlock(&session->lock);
  h2c_release(session);
  if (kind != TINTA_H2_OK) return status_error(kind);
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  result.needed = 0;
  return result;
}

tinta_h2_status tinta_h2_client_reset(int64_t handle, int64_t response,
                                      uint32_t error_code) {
  tinta_h2_status result;
  h2c_session *session = h2c_acquire(handle);
  h2c_stream *stream = NULL;
  if (session == NULL) return status_error(TINTA_H2_CLOSED);
  pthread_mutex_lock(&session->lock);
  stream = h2c_find_response(session, response);
  if (stream == NULL) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    return status_error(TINTA_H2_CLOSED);
  }
  if (!stream->done) {
    if (nghttp2_submit_rst_stream(session->session, NGHTTP2_FLAG_NONE,
                                  stream->id, error_code) != 0) {
      pthread_mutex_unlock(&session->lock);
      h2c_release(session);
      return status_error(TINTA_H2_PROTOCOL);
    }
  }
  h2c_fail(stream, TINTA_H2_STREAM_RESET);
  free(stream->body);
  stream->body = NULL;
  stream->body_len = 0;
  stream->body_cap = 0;
  pthread_mutex_unlock(&session->lock);
  h2c_release(session);
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  result.needed = 0;
  return result;
}

tinta_h2_status tinta_h2_client_release(int64_t handle, int64_t response) {
  tinta_h2_status result;
  h2c_session *session = h2c_acquire(handle);
  h2c_stream *previous = NULL;
  h2c_stream *stream = NULL;
  if (session == NULL) return status_error(TINTA_H2_CLOSED);
  pthread_mutex_lock(&session->lock);
  stream = session->streams;
  while (stream != NULL) {
    if (stream->response == response) break;
    previous = stream;
    stream = stream->next;
  }
  if (stream == NULL) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    return status_error(TINTA_H2_CLOSED);
  }
  if (!stream->done) {
    pthread_mutex_unlock(&session->lock);
    h2c_release(session);
    return status_error(TINTA_H2_PROTOCOL);
  }
  if (previous == NULL) {
    session->streams = stream->next;
  } else {
    previous->next = stream->next;
  }
  pthread_mutex_unlock(&session->lock);
  h2c_stream_free(stream);
  h2c_release(session);
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  result.needed = 0;
  return result;
}

int tinta_h2_client_usable(int64_t handle) {
  h2c_session *session = h2c_acquire(handle);
  int usable;
  if (session == NULL) return 0;
  pthread_mutex_lock(&session->lock);
  usable = !session->closed && !session->goaway;
  pthread_mutex_unlock(&session->lock);
  h2c_release(session);
  return usable;
}

int32_t tinta_h2_client_remote_max_streams(int64_t handle) {
  h2c_session *session = h2c_acquire(handle);
  int32_t value;
  if (session == NULL) return 0;
  pthread_mutex_lock(&session->lock);
  value = (int32_t)nghttp2_session_get_remote_settings(
      session->session, NGHTTP2_SETTINGS_MAX_CONCURRENT_STREAMS);
  pthread_mutex_unlock(&session->lock);
  h2c_release(session);
  return value;
}

tinta_h2_status tinta_h2_client_close(int64_t handle) {
  tinta_h2_status result;
  h2c_session *session = h2c_acquire(handle);
  if (session == NULL) return status_error(TINTA_H2_CLOSED);
  pthread_mutex_lock(&h2c_registry_lock);
  session->closing = 1;
  session->used = 0;
  pthread_mutex_unlock(&h2c_registry_lock);
  pthread_mutex_lock(&session->lock);
  if (!session->closed) {
    if (session->session != NULL) {
      (void)nghttp2_submit_goaway(
          session->session, NGHTTP2_FLAG_NONE,
          nghttp2_session_get_last_proc_stream_id(session->session),
          NGHTTP2_NO_ERROR, NULL, 0);
      (void)h2c_flush_locked(session, monotonic_ms() + 1000);
    }
    session->closed = 1;
  }
  pthread_mutex_unlock(&session->lock);
  h2c_release(session);
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  result.needed = 0;
  return result;
}

/* ------------------------------------------------------------------ */
/* Servidor HTTP/2 (F11.B.4c)                                          */
/* ------------------------------------------------------------------ */

#include "tinta_server.h"

typedef struct h2s_stream {
  int32_t id;
  int headers_received;
  int trailers_received;
  int end_stream;
  int delivered;
  int responded;
  int failed;
  int rst_submitted;
  int saw_regular;
  int error_kind;
  char *method;
  size_t method_len;
  char *scheme;
  size_t scheme_len;
  char *authority;
  size_t authority_len;
  char *path;
  size_t path_len;
  h2_buffer headers;
  h2_buffer trailers;
  unsigned char *body;
  size_t body_len;
  size_t body_cap;
  size_t header_bytes;
  size_t trailer_bytes;
  int has_length;
  int length_invalid;
  size_t declared_length;
  /* F11.B.5d2: respuesta por bloques. */
  int streaming;
  int response_started;
  int response_eof;
  int response_done;
  int response_deferred;
  int has_response_length;
  size_t response_length;
  size_t response_written;
  const unsigned char *write_ptr;
  size_t write_len;
  size_t write_off;
  int response_has_trailers;
  int trailer_submitted;
  int peer_closed;
  int peer_rst;
  int active_op;
  struct h2s_stream *next;
} h2s_stream;

typedef struct h2s_session {
  int used;
  int closing;
  int destroying;
  uint32_t generation;
  size_t index;
  size_t refs;
  int64_t transport;
  nghttp2_session *session;
  pthread_mutex_t lock;
  size_t max_header;
  size_t max_body;
  int max_concurrent_streams;
  int initial_window;
  int max_requests;
  int delivered_streams;
  int32_t delivered;
  int peer_goaway;
  int goaway_sent;
  h2s_stream *streams;
} h2s_session;

static pthread_mutex_t h2s_registry_lock = PTHREAD_MUTEX_INITIALIZER;
static h2s_session **h2s_slots = NULL;
static size_t h2s_count = 0;
static size_t h2s_capacity = 0;
static uint32_t h2s_generation = 1;

static h2s_stream *h2s_find_stream(h2s_session *session, int32_t stream_id) {
  h2s_stream *stream = session->streams;
  while (stream != NULL) {
    if (stream->id == stream_id) return stream;
    stream = stream->next;
  }
  return NULL;
}

static void h2s_stream_release(h2s_stream *stream) {
  if (stream == NULL) return;
  free(stream->method);
  free(stream->scheme);
  free(stream->authority);
  free(stream->path);
  free(stream->headers.data);
  free(stream->trailers.data);
  free(stream->body);
  free(stream);
}

static void h2s_stream_discard_payload(h2s_stream *stream) {
  free(stream->method);
  free(stream->scheme);
  free(stream->authority);
  free(stream->path);
  free(stream->headers.data);
  free(stream->trailers.data);
  free(stream->body);
  stream->method = NULL;
  stream->scheme = NULL;
  stream->authority = NULL;
  stream->path = NULL;
  stream->headers.data = NULL;
  stream->headers.len = 0;
  stream->headers.cap = 0;
  stream->trailers.data = NULL;
  stream->trailers.len = 0;
  stream->trailers.cap = 0;
  stream->body = NULL;
  stream->body_len = 0;
  stream->body_cap = 0;
}

static void h2s_session_destroy(h2s_session *session) {
  h2s_stream *stream;
  if (session == NULL) return;
  session->destroying = 1;
  if (session->session != NULL) {
    nghttp2_session_del(session->session);
    session->session = NULL;
  }
  stream = session->streams;
  while (stream != NULL) {
    h2s_stream *next = stream->next;
    h2s_stream_release(stream);
    stream = next;
  }
  session->streams = NULL;
  pthread_mutex_destroy(&session->lock);
  free(session);
}

static void h2s_release(h2s_session *session) {
  int destroy = 0;
  pthread_mutex_lock(&h2s_registry_lock);
  if (session->refs > 0) session->refs -= 1;
  if (session->closing && session->refs == 0) {
    if (session->index < h2s_count && h2s_slots[session->index] == session) {
      h2s_slots[session->index] = NULL;
    }
    destroy = 1;
  }
  pthread_mutex_unlock(&h2s_registry_lock);
  if (destroy) h2s_session_destroy(session);
}

static h2s_session *h2s_acquire(int64_t handle) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation = (uint32_t)(bits >> 32);
  uint32_t index = (uint32_t)bits;
  h2s_session *session = NULL;

  if (handle <= 0 || generation == 0) return NULL;
  pthread_mutex_lock(&h2s_registry_lock);
  if ((size_t)index < h2s_count) {
    session = h2s_slots[index];
    if (session != NULL && session->used && !session->closing &&
        session->generation == generation) {
      session->refs += 1;
    } else {
      session = NULL;
    }
  }
  pthread_mutex_unlock(&h2s_registry_lock);
  return session;
}

static void h2s_fail(h2s_stream *stream, int kind) {
  if (stream == NULL || stream->failed || stream->responded) return;
  stream->failed = 1;
  stream->error_kind = kind;
}

static void h2s_submit_failed(h2s_session *session) {
  h2s_stream *stream = session->streams;
  while (stream != NULL) {
    if (stream->failed && !stream->rst_submitted && session->session != NULL) {
      uint32_t code = NGHTTP2_PROTOCOL_ERROR;
      if (stream->error_kind == TINTA_H2_BODY_TOO_LARGE ||
          stream->error_kind == TINTA_H2_HEADER_TOO_LARGE) {
        code = NGHTTP2_ENHANCE_YOUR_CALM;
      }
      if (nghttp2_submit_rst_stream(session->session, NGHTTP2_FLAG_NONE,
                                    stream->id, code) == 0) {
        stream->rst_submitted = 1;
        h2s_stream_discard_payload(stream);
      }
    }
    stream = stream->next;
  }
}

static int h2s_value_bad(const uint8_t *value, size_t len) {
  if (len == 0) return 0;
  if (value == NULL) return 1;
  return memchr(value, '\0', len) != NULL ||
         memchr(value, '\r', len) != NULL ||
         memchr(value, '\n', len) != NULL;
}

static int h2s_header_name_lower(const uint8_t *name, size_t len) {
  size_t index;
  if (len == 0) return 0;
  for (index = 0; index < len; ++index) {
    if (name[index] >= 'A' && name[index] <= 'Z') return 0;
  }
  return 1;
}

static int h2s_forbidden_header(const uint8_t *name, size_t len) {
  static const char *const forbidden[] = {"connection", "proxy-connection",
                                          "keep-alive", "upgrade",
                                          "transfer-encoding"};
  size_t index;
  for (index = 0; index < sizeof(forbidden) / sizeof(forbidden[0]); ++index) {
    size_t expected = strlen(forbidden[index]);
    if (len == expected && memcmp(name, forbidden[index], expected) == 0) {
      return 1;
    }
  }
  return 0;
}

static int h2s_set_text(char **target, size_t *target_len,
                        const uint8_t *value, size_t len) {
  char *copy;
  if (*target != NULL) return 0;
  copy = (char *)malloc(len == 0 ? 1 : len);
  if (copy == NULL) return 0;
  if (len > 0) memcpy(copy, value, len);
  *target = copy;
  *target_len = len;
  return 1;
}

static int h2s_parse_length(const uint8_t *value, size_t len, size_t *out) {
  size_t index;
  size_t result = 0;
  if (len == 0) return 0;
  for (index = 0; index < len; ++index) {
    if (value[index] < '0' || value[index] > '9') return 0;
    if (result > (SIZE_MAX - (size_t)(value[index] - '0')) / 10) return 0;
    result = result * 10 + (size_t)(value[index] - '0');
  }
  *out = result;
  return 1;
}

static int h2s_on_begin_headers(nghttp2_session *session,
                                const nghttp2_frame *frame, void *user_data) {
  h2s_session *context = (h2s_session *)user_data;
  (void)session;
  if (frame->hd.type != NGHTTP2_HEADERS) return 0;
  if (frame->headers.cat == NGHTTP2_HCAT_REQUEST) {
    h2s_stream *stream;
    if (nghttp2_session_get_stream_user_data(context->session,
                                             frame->hd.stream_id) != NULL) {
      return 0;
    }
    stream = (h2s_stream *)calloc(1, sizeof(*stream));
    if (stream == NULL) return NGHTTP2_ERR_CALLBACK_FAILURE;
    stream->id = frame->hd.stream_id;
    stream->next = context->streams;
    context->streams = stream;
    if (nghttp2_session_set_stream_user_data(context->session, stream->id,
                                             stream) != 0) {
      return NGHTTP2_ERR_CALLBACK_FAILURE;
    }
  }
  return 0;
}

static int h2s_on_header(nghttp2_session *session, const nghttp2_frame *frame,
                         const uint8_t *name, size_t namelen,
                         const uint8_t *value, size_t valuelen, uint8_t flags,
                         void *user_data) {
  h2s_session *context = (h2s_session *)user_data;
  h2s_stream *stream;
  int trailer;
  size_t cost;

  (void)session;
  (void)flags;
  if (frame->hd.type != NGHTTP2_HEADERS) return 0;
  stream = (h2s_stream *)nghttp2_session_get_stream_user_data(
      context->session, frame->hd.stream_id);
  if (stream == NULL || stream->failed) return 0;
  trailer = frame->headers.cat == NGHTTP2_HCAT_HEADERS;
  if (namelen > SIZE_MAX - valuelen - 32) {
    h2s_fail(stream, TINTA_H2_HEADER_TOO_LARGE);
    return 0;
  }
  cost = namelen + valuelen + 32;
  if (namelen == 0 || !h2s_header_name_lower(name, namelen) ||
      h2s_value_bad(value, valuelen)) {
    h2s_fail(stream, TINTA_H2_INVALID_HEADER);
    return 0;
  }
  if (trailer) {
    if (name[0] == ':') {
      h2s_fail(stream, TINTA_H2_INVALID_HEADER);
      return 0;
    }
    if (stream->trailer_bytes > context->max_header ||
        cost > context->max_header - stream->trailer_bytes) {
      h2s_fail(stream, TINTA_H2_HEADER_TOO_LARGE);
      return 0;
    }
    stream->trailer_bytes += cost;
    if (!buffer_append(&stream->trailers, (const char *)name, namelen) ||
        !buffer_append(&stream->trailers, ": ", 2) ||
        !buffer_append(&stream->trailers, (const char *)value, valuelen) ||
        !buffer_append(&stream->trailers, "\r\n", 2)) {
      h2s_fail(stream, TINTA_H2_BACKEND_FAILURE);
    }
    return 0;
  }

  if (stream->header_bytes > context->max_header ||
      cost > context->max_header - stream->header_bytes) {
    h2s_fail(stream, TINTA_H2_HEADER_TOO_LARGE);
    return 0;
  }
  stream->header_bytes += cost;

  if (name[0] == ':') {
    if (stream->saw_regular) {
      h2s_fail(stream, TINTA_H2_INVALID_HEADER);
      return 0;
    }
    if (namelen == 7 && memcmp(name, ":method", 7) == 0) {
      if (!h2s_set_text(&stream->method, &stream->method_len, value, valuelen)) {
        h2s_fail(stream, TINTA_H2_INVALID_HEADER);
      }
    } else if (namelen == 7 && memcmp(name, ":scheme", 7) == 0) {
      if (!((valuelen == 4 && memcmp(value, "http", 4) == 0) ||
            (valuelen == 5 && memcmp(value, "https", 5) == 0)) ||
          !h2s_set_text(&stream->scheme, &stream->scheme_len, value,
                        valuelen)) {
        h2s_fail(stream, TINTA_H2_INVALID_HEADER);
      }
    } else if (namelen == 10 && memcmp(name, ":authority", 10) == 0) {
      if (valuelen == 0 ||
          !h2s_set_text(&stream->authority, &stream->authority_len, value,
                        valuelen)) {
        h2s_fail(stream, TINTA_H2_INVALID_HEADER);
      }
    } else if (namelen == 5 && memcmp(name, ":path", 5) == 0) {
      if (valuelen == 0 || value[0] != '/' ||
          !h2s_set_text(&stream->path, &stream->path_len, value, valuelen)) {
        h2s_fail(stream, TINTA_H2_INVALID_HEADER);
      }
    } else {
      h2s_fail(stream, TINTA_H2_INVALID_HEADER);
    }
    return 0;
  }

  stream->saw_regular = 1;
  if (h2s_forbidden_header(name, namelen)) {
    h2s_fail(stream, TINTA_H2_INVALID_HEADER);
    return 0;
  }
  if (namelen == 2 && memcmp(name, "te", 2) == 0) {
    if (!(valuelen == 8 && memcmp(value, "trailers", 8) == 0)) {
      h2s_fail(stream, TINTA_H2_INVALID_HEADER);
      return 0;
    }
  }
  if (namelen == 14 && memcmp(name, "content-length", 14) == 0) {
    size_t parsed = 0;
    if (!h2s_parse_length(value, valuelen, &parsed)) {
      stream->length_invalid = 1;
      h2s_fail(stream, TINTA_H2_INVALID_HEADER);
      return 0;
    }
    if (stream->has_length && stream->declared_length != parsed) {
      stream->length_invalid = 1;
      h2s_fail(stream, TINTA_H2_INVALID_HEADER);
      return 0;
    }
    stream->has_length = 1;
    stream->declared_length = parsed;
  }
  if (!buffer_append(&stream->headers, (const char *)name, namelen) ||
      !buffer_append(&stream->headers, ": ", 2) ||
      !buffer_append(&stream->headers, (const char *)value, valuelen) ||
      !buffer_append(&stream->headers, "\r\n", 2)) {
    h2s_fail(stream, TINTA_H2_BACKEND_FAILURE);
  }
  return 0;
}

static int h2s_on_data_chunk(nghttp2_session *session, uint8_t flags,
                             int32_t stream_id, const uint8_t *data, size_t len,
                             void *user_data) {
  h2s_session *context = (h2s_session *)user_data;
  h2s_stream *stream;
  (void)flags;
  stream = (h2s_stream *)nghttp2_session_get_stream_user_data(
      context->session, stream_id);
  if (stream == NULL) return 0;
  if (stream->failed) {
    if (nghttp2_session_consume(session, stream_id, len) != 0) {
      return NGHTTP2_ERR_CALLBACK_FAILURE;
    }
    return 0;
  }
  if (stream->body_len > context->max_body ||
      len > context->max_body - stream->body_len) {
    h2s_fail(stream, TINTA_H2_BODY_TOO_LARGE);
    if (nghttp2_session_consume(session, stream_id, len) != 0) {
      return NGHTTP2_ERR_CALLBACK_FAILURE;
    }
    return 0;
  }
  if (!body_reserve(&stream->body, &stream->body_cap,
                    stream->body_len + len)) {
    h2s_fail(stream, TINTA_H2_BACKEND_FAILURE);
    if (nghttp2_session_consume(session, stream_id, len) != 0) {
      return NGHTTP2_ERR_CALLBACK_FAILURE;
    }
    return 0;
  }
  if (len > 0) {
    memcpy(stream->body + stream->body_len, data, len);
    stream->body_len += len;
  }
  if (nghttp2_session_consume(session, stream_id, len) != 0) {
    return NGHTTP2_ERR_CALLBACK_FAILURE;
  }
  return 0;
}

static int h2s_on_frame_recv(nghttp2_session *session,
                             const nghttp2_frame *frame, void *user_data) {
  h2s_session *context = (h2s_session *)user_data;
  (void)session;
  if (frame->hd.type == NGHTTP2_GOAWAY) {
    context->peer_goaway = 1;
    return 0;
  }
  if (frame->hd.type == NGHTTP2_HEADERS) {
    h2s_stream *stream = h2s_find_stream(context, frame->hd.stream_id);
    if (stream == NULL) return 0;
    if (frame->headers.cat == NGHTTP2_HCAT_REQUEST) {
      stream->headers_received = 1;
    } else {
      stream->trailers_received = 1;
    }
    if ((frame->hd.flags & NGHTTP2_FLAG_END_STREAM) != 0) {
      stream->end_stream = 1;
    }
  } else if (frame->hd.type == NGHTTP2_DATA) {
    h2s_stream *stream = h2s_find_stream(context, frame->hd.stream_id);
    if (stream != NULL &&
        (frame->hd.flags & NGHTTP2_FLAG_END_STREAM) != 0) {
      stream->end_stream = 1;
    }
  }
  if ((frame->hd.type == NGHTTP2_HEADERS ||
       frame->hd.type == NGHTTP2_DATA) &&
      (frame->hd.flags & NGHTTP2_FLAG_END_STREAM) != 0) {
    h2s_stream *stream = h2s_find_stream(context, frame->hd.stream_id);
    if (stream != NULL && !stream->failed) {
      if (stream->method == NULL || stream->scheme == NULL ||
          stream->authority == NULL || stream->path == NULL) {
        h2s_fail(stream, TINTA_H2_INVALID_HEADER);
      } else if (stream->has_length && !stream->length_invalid &&
                 stream->declared_length != stream->body_len) {
        h2s_fail(stream, TINTA_H2_INVALID_HEADER);
      }
    }
  }
  h2s_submit_failed(context);
  return 0;
}

static void h2s_stream_end_op(h2s_stream *stream) {
  if (stream == NULL) return;
  if (stream->active_op > 0) stream->active_op -= 1;
  if (stream->active_op == 0 && stream->peer_closed) {
    h2s_stream_release(stream);
  }
}

static int h2s_on_stream_close(nghttp2_session *session, int32_t stream_id,
                               uint32_t error_code, void *user_data) {
  h2s_session *context = (h2s_session *)user_data;
  h2s_stream **link = &context->streams;
  h2s_stream *stream;
  (void)session;
  while (*link != NULL) {
    if ((*link)->id == stream_id) {
      stream = *link;
      *link = stream->next;
      if (context->delivered == stream_id) context->delivered = 0;
      stream->peer_closed = 1;
      if (error_code != NGHTTP2_NO_ERROR) stream->peer_rst = 1;
      /* Una operación de escritura en curso conserva el puntero; se libera al
       * terminar para no dejar dangling pointers en el proveedor. */
      if (stream->active_op == 0) h2s_stream_release(stream);
      break;
    }
    link = &(*link)->next;
  }
  return 0;
}

static int h2s_write_transport(h2s_session *context,
                               const unsigned char *data, size_t len,
                               int timeout_ms, int *kind) {
  tinta_server_write_result result;
  *kind = TINTA_H2_OK;
  if (len > TINTA_H2_MAX_IO) {
    *kind = TINTA_H2_BODY_TOO_LARGE;
    return 0;
  }
  result = tinta_server_write(context->transport, (const char *)data, len,
                              timeout_ms);
  if (result.ok == 0) {
    if (result.kind == TINTA_SERVER_TIMEOUT) *kind = TINTA_H2_TIMEOUT;
    else if (result.kind == TINTA_SERVER_CLOSED) *kind = TINTA_H2_CLOSED;
    else *kind = TINTA_H2_IO_FAILURE;
    return 0;
  }
  if (result.written != len) {
    *kind = TINTA_H2_IO_FAILURE;
    return 0;
  }
  return 1;
}

static int h2s_read_transport(h2s_session *context, unsigned char *out,
                              size_t cap, int timeout_ms, size_t *got,
                              int *eof, int *kind) {
  char hex[TINTA_H2_READ_CHUNK * 2 + 1];
  tinta_server_read_result result;
  *got = 0;
  *eof = 0;
  *kind = TINTA_H2_OK;
  if (cap == 0 || cap > TINTA_H2_READ_CHUNK) return 0;
  result = tinta_server_read(context->transport, cap, timeout_ms, hex,
                             sizeof(hex));
  if (result.ok == 0) {
    if (result.kind == TINTA_SERVER_TIMEOUT) *kind = TINTA_H2_TIMEOUT;
    else if (result.kind == TINTA_SERVER_CLOSED) *kind = TINTA_H2_CLOSED;
    else *kind = TINTA_H2_IO_FAILURE;
    return 0;
  }
  if (result.eof != 0) {
    *eof = 1;
    return 1;
  }
  if (!hex_decode(hex, strlen(hex), out, cap, got)) {
    *kind = TINTA_H2_BACKEND_FAILURE;
    return 0;
  }
  return 1;
}

static int h2s_flush_locked(h2s_session *context, long long deadline) {
  for (;;) {
    const uint8_t *data = NULL;
    nghttp2_ssize produced = nghttp2_session_mem_send2(context->session, &data);
    int kind = TINTA_H2_OK;
    int wait_ms;
    if (produced < 0) return TINTA_H2_PROTOCOL;
    if (produced == 0) return TINTA_H2_OK;
    wait_ms = remaining_ms(deadline);
    if (wait_ms <= 0) return TINTA_H2_TIMEOUT;
    if (!h2s_write_transport(context, data, (size_t)produced, wait_ms,
                             &kind)) {
      return kind;
    }
  }
}

static int h2s_session_wants_io(h2s_session *context) {
  return nghttp2_session_want_read(context->session) != 0 ||
         nghttp2_session_want_write(context->session) != 0;
}

/*
 * Vacía una respuesta hasta que el stream se cierra. Si el cuerpo supera la
 * ventana del cliente, `mem_send2` deja de producir datos; hay que leer los
 * WINDOW_UPDATE del transporte y volver a vaciar. El despachador es el único
 * dueño de la sesión en este momento (el worker está esperando en la cola).
 */
static int h2s_flush_response_locked(h2s_session *context, int32_t stream_id,
                                     long long deadline) {
  for (;;) {
    int kind = h2s_flush_locked(context, deadline);
    int remaining;
    if (kind != TINTA_H2_OK) return kind;
    if (nghttp2_session_get_stream_user_data(context->session, stream_id) ==
        NULL) {
      return TINTA_H2_OK;
    }
    remaining = remaining_ms(deadline);
    if (remaining <= 0) return TINTA_H2_TIMEOUT;
    {
      unsigned char input[TINTA_H2_READ_CHUNK];
      size_t got = 0;
      int eof = 0;
      int read_kind = TINTA_H2_OK;
      if (!h2s_read_transport(context, input, sizeof(input), remaining, &got,
                              &eof, &read_kind)) {
        return read_kind;
      }
      if (got == 0 && eof) return TINTA_H2_CLOSED;
      if (got > 0) {
        size_t offset = 0;
        while (offset < got) {
          nghttp2_ssize used = nghttp2_session_mem_recv2(
              context->session, input + offset, got - offset);
          if (used <= 0) return TINTA_H2_PROTOCOL;
          offset += (size_t)used;
        }
        h2s_submit_failed(context);
      }
    }
  }
}

/* F11.B.5d2: el proveedor de DATA solo copia lo que el llamador entregó en la
 * escritura en curso. Si no hay datos y el cuerpo no terminó, se marca
 * diferido: nghttp2 no acumula nada y el productor queda frenado hasta el
 * siguiente `tinta_h2_server_write`. */
static nghttp2_ssize h2s_stream_response_read(nghttp2_session *session,
                                              int32_t stream_id, uint8_t *buf,
                                              size_t length,
                                              uint32_t *data_flags,
                                              nghttp2_data_source *source,
                                              void *user_data) {
  h2s_stream *stream = (h2s_stream *)source->ptr;
  size_t left;
  size_t take;
  (void)session;
  (void)stream_id;
  (void)user_data;
  if (stream == NULL) return NGHTTP2_ERR_CALLBACK_FAILURE;
  if (stream->peer_closed) return NGHTTP2_ERR_DEFERRED;
  left = stream->write_len - stream->write_off;
  take = left < length ? left : length;
  if (take > 0) {
    memcpy(buf, stream->write_ptr + stream->write_off, take);
    stream->write_off += take;
    left -= take;
  }
  if (left == 0 && stream->response_eof) {
    *data_flags |= NGHTTP2_DATA_FLAG_EOF;
    if (stream->response_has_trailers) {
      *data_flags |= NGHTTP2_DATA_FLAG_NO_END_STREAM;
    }
    return (nghttp2_ssize)take;
  }
  if (take == 0) {
    stream->response_deferred = 1;
    return NGHTTP2_ERR_DEFERRED;
  }
  return (nghttp2_ssize)take;
}

/* Lee y procesa exactamente un bloque del transporte, sin tocar la ventana de
 * recepción. Los WINDOW_UPDATE del par se aplican al avanzar la sesión. */
static int h2s_recv_frames_locked(h2s_session *context, long long deadline) {
  unsigned char input[TINTA_H2_READ_CHUNK];
  size_t got = 0;
  int eof = 0;
  int kind = TINTA_H2_OK;
  int remaining = remaining_ms(deadline);

  if (remaining <= 0) return TINTA_H2_TIMEOUT;
  if (!h2s_read_transport(context, input, sizeof(input), remaining, &got, &eof,
                          &kind)) {
    return kind;
  }
  if (got == 0 && eof) return TINTA_H2_CLOSED;
  if (got > 0) {
    size_t offset = 0;
    while (offset < got) {
      nghttp2_ssize used = nghttp2_session_mem_recv2(
          context->session, input + offset, got - offset);
      if (used <= 0) return TINTA_H2_PROTOCOL;
      offset += (size_t)used;
    }
    h2s_submit_failed(context);
  }
  return TINTA_H2_OK;
}

static int h2s_stream_resume_locked(h2s_session *context, h2s_stream *stream) {
  if (!stream->response_deferred) return TINTA_H2_OK;
  stream->response_deferred = 0;
  if (nghttp2_session_resume_data(context->session, stream->id) != 0) {
    return TINTA_H2_PROTOCOL;
  }
  return TINTA_H2_OK;
}

/* Escritura bloqueante con flow control: el bucle vacía la salida y, si aún
 * quedan bytes del llamador, lee frames hasta que el par abra ventana, cierre
 * el stream o venza el plazo. No hay búfer de aplicación. */
static int h2s_stream_write_locked(h2s_session *context, h2s_stream *stream,
                                   const unsigned char *data, size_t len,
                                   long long deadline) {
  int result = TINTA_H2_OK;

  stream->write_ptr = data;
  stream->write_len = len;
  stream->write_off = 0;
  stream->active_op += 1;
  result = h2s_stream_resume_locked(context, stream);
  while (result == TINTA_H2_OK) {
    int kind = h2s_flush_locked(context, deadline);
    if (kind != TINTA_H2_OK) {
      result = kind;
      break;
    }
    if (stream->peer_rst) {
      result = TINTA_H2_STREAM_RESET;
      break;
    }
    if (stream->peer_closed) {
      result = stream->write_off == stream->write_len ? TINTA_H2_OK
                                                      : TINTA_H2_CLOSED;
      break;
    }
    if (stream->write_off >= stream->write_len) break;
    kind = h2s_recv_frames_locked(context, deadline);
    if (kind != TINTA_H2_OK) {
      result = kind;
      break;
    }
    kind = h2s_stream_resume_locked(context, stream);
    if (kind != TINTA_H2_OK) {
      result = kind;
      break;
    }
  }
  stream->write_ptr = NULL;
  stream->write_len = 0;
  stream->write_off = 0;
  h2s_stream_end_op(stream);
  return result;
}

/* Marca EOF y vacía hasta que END_STREAM salga o el stream se cierre. Los
 * trailers ya se enviaron desde `end`; aquí solo se recuerda al proveedor que
 * no debe poner END_STREAM en el último DATA. */
static int h2s_stream_end_locked(h2s_session *context, h2s_stream *stream,
                                 long long deadline) {
  int result = TINTA_H2_OK;

  stream->active_op += 1;
  stream->response_eof = 1;
  result = h2s_stream_resume_locked(context, stream);
  while (result == TINTA_H2_OK) {
    int kind = h2s_flush_locked(context, deadline);
    if (kind != TINTA_H2_OK) {
      result = kind;
      break;
    }
    if (stream->peer_rst) {
      result = TINTA_H2_STREAM_RESET;
      break;
    }
    if (stream->peer_closed ||
        nghttp2_session_get_stream_local_close(context->session, stream->id) !=
            0) {
      result = TINTA_H2_OK;
      break;
    }
    kind = h2s_recv_frames_locked(context, deadline);
    if (kind != TINTA_H2_OK) {
      result = kind;
      break;
    }
    kind = h2s_stream_resume_locked(context, stream);
    if (kind != TINTA_H2_OK) {
      result = kind;
      break;
    }
  }
  h2s_stream_end_op(stream);
  return result;
}

static int h2s_find_ready(h2s_session *context, h2s_stream **out) {
  h2s_stream *stream = context->streams;
  while (stream != NULL) {
    if (!stream->delivered && !stream->responded && !stream->failed &&
        stream->headers_received && stream->end_stream) {
      *out = stream;
      return 1;
    }
    stream = stream->next;
  }
  return 0;
}

static void h2s_fill_request_result(h2s_session *context, h2s_stream *stream,
                                    tinta_h2_server_request_result *result) {
  memset(result, 0, sizeof(*result));
  result->ok = 1;
  result->kind = TINTA_H2_OK;
  result->stream_id = stream->id;
  result->method_needed = stream->method_len * 2 + 1;
  result->scheme_needed = stream->scheme_len * 2 + 1;
  result->authority_needed = stream->authority_len * 2 + 1;
  result->path_needed = stream->path_len * 2 + 1;
  result->headers_needed = stream->headers.len * 2 + 1;
  result->body_needed = stream->body_len * 2 + 1;
  result->trailers_needed = stream->trailers.len * 2 + 1;
  stream->delivered = 1;
  context->delivered = stream->id;
  context->delivered_streams += 1;
}

static void h2s_request_error(tinta_h2_server_request_result *result, int kind) {
  memset(result, 0, sizeof(*result));
  result->ok = 0;
  result->kind = kind;
}

tinta_h2_server_session_result tinta_h2_server_attach(
    int64_t transport_handle, size_t max_header, size_t max_body,
    int max_concurrent_streams, int initial_window, int max_requests) {
  tinta_h2_server_session_result result;
  nghttp2_session_callbacks *callbacks = NULL;
  nghttp2_option *option = NULL;
  nghttp2_settings_entry settings[4];
  h2s_session *created = NULL;
  h2s_session *existing = NULL;
  size_t index = 0;
  int found = 0;
  int rv;

  memset(&result, 0, sizeof(result));
  result.kind = TINTA_H2_INVALID_ARGUMENT;
  if (transport_handle <= 0 || max_header == 0 || max_body == 0 ||
      max_body > TINTA_H2_MAX_IO || max_concurrent_streams <= 0 ||
      max_concurrent_streams > TINTA_H2_MAX_STREAMS ||
      initial_window < 16384 || initial_window > TINTA_H2_MAX_WINDOW ||
      max_requests < 0 || max_requests > 1000000) {
    return result;
  }

  pthread_mutex_lock(&h2s_registry_lock);
  while (index < h2s_count) {
    h2s_session *candidate = h2s_slots[index];
    if (candidate != NULL && candidate->used && !candidate->closing &&
        candidate->transport == transport_handle) {
      candidate->refs += 1;
      existing = candidate;
      result.ok = 1;
      result.kind = TINTA_H2_OK;
      result.handle = (int64_t)(((uint64_t)candidate->generation << 32) |
                                (uint64_t)index);
      break;
    }
    index += 1;
  }
  pthread_mutex_unlock(&h2s_registry_lock);
  if (existing != NULL) return result;

  if (nghttp2_session_callbacks_new(&callbacks) != 0) {
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  nghttp2_session_callbacks_set_on_begin_headers_callback(callbacks,
                                                          h2s_on_begin_headers);
  nghttp2_session_callbacks_set_on_header_callback(callbacks, h2s_on_header);
  nghttp2_session_callbacks_set_on_data_chunk_recv_callback(callbacks,
                                                            h2s_on_data_chunk);
  nghttp2_session_callbacks_set_on_frame_recv_callback(callbacks,
                                                       h2s_on_frame_recv);
  nghttp2_session_callbacks_set_on_stream_close_callback(callbacks,
                                                         h2s_on_stream_close);

  created = (h2s_session *)calloc(1, sizeof(*created));
  if (created == NULL) {
    nghttp2_session_callbacks_del(callbacks);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  if (pthread_mutex_init(&created->lock, NULL) != 0) {
    free(created);
    nghttp2_session_callbacks_del(callbacks);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  created->transport = transport_handle;
  created->max_header = max_header;
  created->max_body = max_body;
  created->max_concurrent_streams = max_concurrent_streams;
  created->initial_window = initial_window;
  created->max_requests = max_requests;
  if (nghttp2_option_new(&option) != 0) {
    nghttp2_session_callbacks_del(callbacks);
    pthread_mutex_destroy(&created->lock);
    free(created);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  nghttp2_option_set_no_auto_window_update(option, 1);
  rv = nghttp2_session_server_new2(&created->session, callbacks, created,
                                   option);
  nghttp2_option_del(option);
  option = NULL;
  nghttp2_session_callbacks_del(callbacks);
  callbacks = NULL;
  if (rv != 0) {
    pthread_mutex_destroy(&created->lock);
    free(created);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }
  settings[0].settings_id = NGHTTP2_SETTINGS_ENABLE_PUSH;
  settings[0].value = 0;
  settings[1].settings_id = NGHTTP2_SETTINGS_MAX_CONCURRENT_STREAMS;
  settings[1].value = (uint32_t)max_concurrent_streams;
  settings[2].settings_id = NGHTTP2_SETTINGS_INITIAL_WINDOW_SIZE;
  settings[2].value = (uint32_t)initial_window;
  settings[3].settings_id = NGHTTP2_SETTINGS_MAX_HEADER_LIST_SIZE;
  settings[3].value = (uint32_t)(max_header > UINT32_MAX ? UINT32_MAX
                                                         : max_header);
  if (nghttp2_submit_settings(created->session, NGHTTP2_FLAG_NONE, settings,
                              sizeof(settings) / sizeof(settings[0])) != 0) {
    nghttp2_session_del(created->session);
    pthread_mutex_destroy(&created->lock);
    free(created);
    result.kind = TINTA_H2_BACKEND_FAILURE;
    return result;
  }

  pthread_mutex_lock(&h2s_registry_lock);
  index = 0;
  while (index < h2s_count) {
    h2s_session *candidate = h2s_slots[index];
    if (candidate == NULL || (!candidate->used && !candidate->closing)) {
      found = 1;
      break;
    }
    index += 1;
  }
  if (!found) {
    if (h2s_count == h2s_capacity) {
      size_t next = h2s_capacity == 0 ? 8 : h2s_capacity * 2;
      h2s_session **grown =
          (h2s_session **)realloc(h2s_slots, next * sizeof(*grown));
      if (grown == NULL) {
        pthread_mutex_unlock(&h2s_registry_lock);
        nghttp2_session_del(created->session);
        pthread_mutex_destroy(&created->lock);
        free(created);
        result.kind = TINTA_H2_BACKEND_FAILURE;
        return result;
      }
      h2s_slots = grown;
      h2s_capacity = next;
    }
    index = h2s_count;
  }
  created->generation = h2s_generation;
  h2s_generation += 1;
  if (h2s_generation == 0 || h2s_generation > 0x7FFFFFFFu) h2s_generation = 1;
  created->used = 1;
  created->closing = 0;
  created->index = index;
  created->refs = 1;
  h2s_slots[index] = created;
  if (!found) h2s_count += 1;
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  result.handle =
      (int64_t)(((uint64_t)created->generation << 32) | (uint64_t)index);
  pthread_mutex_unlock(&h2s_registry_lock);
  return result;
}

tinta_h2_server_request_result tinta_h2_server_next(int64_t handle,
                                                    int timeout_ms) {
  tinta_h2_server_request_result result;
  h2s_session *context = h2s_acquire(handle);
  long long deadline;
  memset(&result, 0, sizeof(result));
  if (context == NULL) {
    h2s_request_error(&result, TINTA_H2_CLOSED);
    return result;
  }
  if (timeout_ms <= 0 || timeout_ms > TINTA_H2_MAX_TIMEOUT) {
    h2s_release(context);
    h2s_request_error(&result, TINTA_H2_INVALID_ARGUMENT);
    return result;
  }
  deadline = monotonic_ms() + (long long)timeout_ms;

  for (;;) {
    h2s_stream *ready = NULL;
    int flush_kind = TINTA_H2_OK;
    int remaining;

    pthread_mutex_lock(&context->lock);
    if (context->closing) {
      pthread_mutex_unlock(&context->lock);
      h2s_release(context);
      h2s_request_error(&result, TINTA_H2_CLOSED);
      return result;
    }
    if (context->delivered != 0) {
      pthread_mutex_unlock(&context->lock);
      h2s_release(context);
      h2s_request_error(&result, TINTA_H2_INVALID_ARGUMENT);
      return result;
    }
    if (h2s_find_ready(context, &ready)) {
      h2s_fill_request_result(context, ready, &result);
      pthread_mutex_unlock(&context->lock);
      h2s_release(context);
      return result;
    }
    h2s_submit_failed(context);
    flush_kind = h2s_flush_locked(context, deadline);
    if (flush_kind != TINTA_H2_OK) {
      pthread_mutex_unlock(&context->lock);
      h2s_release(context);
      h2s_request_error(&result, flush_kind);
      return result;
    }
    if (!h2s_session_wants_io(context)) {
      pthread_mutex_unlock(&context->lock);
      h2s_release(context);
      result.ok = 1;
      result.kind = TINTA_H2_OK;
      result.closed = 1;
      return result;
    }
    remaining = remaining_ms(deadline);
    pthread_mutex_unlock(&context->lock);
    if (remaining <= 0) {
      h2s_release(context);
      result.ok = 1;
      result.kind = TINTA_H2_OK;
      result.timed_out = 1;
      return result;
    }

    {
      unsigned char input[TINTA_H2_READ_CHUNK];
      size_t got = 0;
      int eof = 0;
      int kind = TINTA_H2_OK;
      if (!h2s_read_transport(context, input, sizeof(input), remaining, &got,
                              &eof, &kind)) {
        h2s_release(context);
        if (kind == TINTA_H2_TIMEOUT) {
          result.ok = 1;
          result.kind = TINTA_H2_OK;
          result.timed_out = 1;
          return result;
        }
        if (kind == TINTA_H2_CLOSED) {
          result.ok = 1;
          result.kind = TINTA_H2_OK;
          result.closed = 1;
          return result;
        }
        h2s_request_error(&result, kind);
        return result;
      }
      if (got == 0 && eof) {
        pthread_mutex_lock(&context->lock);
        (void)h2s_flush_locked(context, deadline);
        pthread_mutex_unlock(&context->lock);
        h2s_release(context);
        result.ok = 1;
        result.kind = TINTA_H2_OK;
        result.closed = 1;
        return result;
      }
      if (got > 0) {
        size_t offset = 0;
        pthread_mutex_lock(&context->lock);
        while (offset < got) {
          nghttp2_ssize used = nghttp2_session_mem_recv2(
              context->session, input + offset, got - offset);
          if (used < 0) {
            (void)h2s_flush_locked(context, deadline);
            pthread_mutex_unlock(&context->lock);
            h2s_release(context);
            h2s_request_error(&result, TINTA_H2_PROTOCOL);
            return result;
          }
          if (used == 0) {
            pthread_mutex_unlock(&context->lock);
            h2s_release(context);
            h2s_request_error(&result, TINTA_H2_PROTOCOL);
            return result;
          }
          offset += (size_t)used;
        }
        h2s_submit_failed(context);
        pthread_mutex_unlock(&context->lock);
      }
    }
  }
}

tinta_h2_status tinta_h2_server_field(int64_t handle, int32_t stream_id,
                                      int field, char *out, size_t cap) {
  tinta_h2_status status;
  h2s_session *context = h2s_acquire(handle);
  h2s_stream *stream;
  const unsigned char *data = NULL;
  size_t len = 0;
  size_t needed = 0;

  if (context == NULL) {
    status.ok = 0;
    status.kind = TINTA_H2_CLOSED;
    status.needed = 0;
    return status;
  }
  pthread_mutex_lock(&context->lock);
  stream = h2s_find_stream(context, stream_id);
  if (stream == NULL || !stream->delivered) {
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    status.ok = 0;
    status.kind = TINTA_H2_CLOSED;
    status.needed = 0;
    return status;
  }
  switch (field) {
  case TINTA_H2_FIELD_METHOD:
    data = (const unsigned char *)stream->method;
    len = stream->method_len;
    break;
  case TINTA_H2_FIELD_SCHEME:
    data = (const unsigned char *)stream->scheme;
    len = stream->scheme_len;
    break;
  case TINTA_H2_FIELD_AUTHORITY:
    data = (const unsigned char *)stream->authority;
    len = stream->authority_len;
    break;
  case TINTA_H2_FIELD_PATH:
    data = (const unsigned char *)stream->path;
    len = stream->path_len;
    break;
  case TINTA_H2_FIELD_HEADERS:
    data = (const unsigned char *)stream->headers.data;
    len = stream->headers.len;
    break;
  case TINTA_H2_FIELD_BODY:
    data = stream->body;
    len = stream->body_len;
    break;
  case TINTA_H2_FIELD_TRAILERS:
    data = (const unsigned char *)stream->trailers.data;
    len = stream->trailers.len;
    break;
  default:
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    status.ok = 0;
    status.kind = TINTA_H2_INVALID_ARGUMENT;
    status.needed = 0;
    return status;
  }
  if (!hex_size(len, &needed)) {
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    status.ok = 0;
    status.kind = TINTA_H2_BODY_TOO_LARGE;
    status.needed = 0;
    return status;
  }
  status.ok = 1;
  status.kind = TINTA_H2_OK;
  status.needed = needed;
  if (out != NULL && cap >= needed &&
      !hex_write(data, len, out, cap)) {
    status.ok = 0;
    status.kind = TINTA_H2_BACKEND_FAILURE;
  }
  pthread_mutex_unlock(&context->lock);
  h2s_release(context);
  return status;
}

static int h2s_status_has_body(int status) {
  return status >= 200 && status != 204 && status != 304;
}

static int h2s_parse_nv_block(const char *block, size_t length, int trailers,
                              h2_nv_list *list) {
  size_t position = 0;
  while (position < length) {
    size_t end = position;
    size_t colon;
    size_t name_len;
    size_t value_start;
    size_t value_len;
    char name[256];
    size_t index;
    while (end < length && block[end] != '\n') end += 1;
    if (end == position) {
      position = end + 1;
      continue;
    }
    colon = position;
    while (colon < end && block[colon] != ':') colon += 1;
    if (colon == end || colon == position) return 0;
    name_len = colon - position;
    if (name_len >= sizeof(name)) return 0;
    for (index = 0; index < name_len; ++index) {
      char c = block[position + index];
      if (c >= 'A' && c <= 'Z') c = (char)(c - 'A' + 'a');
      name[index] = c;
    }
    name[name_len] = '\0';
    value_start = colon + 1;
    if (value_start < end && block[value_start] == ' ') value_start += 1;
    value_len = end - value_start;
    while (value_len > 0 && block[value_start + value_len - 1] == '\r') {
      value_len -= 1;
    }
    if (name[0] == ':') return 0;
    if (nghttp2_check_header_name((const uint8_t *)name, name_len) == 0 ||
        nghttp2_check_header_value_rfc9113(
            (const uint8_t *)(block + value_start), value_len) == 0) {
      return 0;
    }
    if (!trailers) {
      if (h2s_forbidden_header((const uint8_t *)name, name_len)) {
        position = end + 1;
        continue;
      }
      if (strcmp(name, "content-length") == 0) {
        position = end + 1;
        continue;
      }
    }
    if (!nv_push(list, name, name_len, block + value_start, value_len)) {
      return 0;
    }
    position = end + 1;
  }
  return 1;
}

tinta_h2_status tinta_h2_server_begin(int64_t handle, int32_t stream_id,
                                     int status, const char *headers,
                                     size_t headers_len,
                                     int64_t declared_length, int send_body,
                                     int timeout_ms) {
  tinta_h2_status result;
  h2s_session *context;
  h2s_stream *stream;
  h2_nv_list list;
  nghttp2_data_provider2 provider;
  nghttp2_data_provider2 *provider_ptr = NULL;
  char content_length[32];
  int length;
  int rv;
  long long deadline;
  int kind;

  memset(&list, 0, sizeof(list));
  memset(&provider, 0, sizeof(provider));
  context = h2s_acquire(handle);
  if (context == NULL) return status_error(TINTA_H2_CLOSED);
  if (stream_id <= 0 || status < 200 || status > 599 ||
      (headers_len > 0 && headers == NULL) || declared_length < -1 ||
      (declared_length >= 0 && (uint64_t)declared_length > (uint64_t)SIZE_MAX) ||
      (send_body != 0 && send_body != 1) || timeout_ms <= 0 ||
      timeout_ms > TINTA_H2_MAX_TIMEOUT) {
    h2s_release(context);
    return status_error(TINTA_H2_INVALID_ARGUMENT);
  }
  deadline = monotonic_ms() + (long long)timeout_ms;
  pthread_mutex_lock(&context->lock);
  stream = h2s_find_stream(context, stream_id);
  if (context->closing || stream == NULL || !stream->delivered ||
      stream->responded || stream->failed) {
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    return status_error(stream != NULL && stream->failed
                            ? TINTA_H2_STREAM_RESET
                            : TINTA_H2_CLOSED);
  }
  {
    char status_text[4];
    snprintf(status_text, sizeof(status_text), "%d", status);
    if (!add_pseudo(&list, ":status", status_text, 3)) {
      free_nv_list(&list);
      pthread_mutex_unlock(&context->lock);
      h2s_release(context);
      return status_error(TINTA_H2_BACKEND_FAILURE);
    }
  }
  if (!h2s_parse_nv_block(headers, headers_len, 0, &list)) {
    free_nv_list(&list);
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    return status_error(TINTA_H2_INVALID_HEADER);
  }
  if (declared_length >= 0) {
    length = snprintf(content_length, sizeof(content_length), "%lld",
                      (long long)declared_length);
    if (length <= 0 ||
        !nv_push(&list, "content-length", strlen("content-length"),
                 content_length, (size_t)length)) {
      free_nv_list(&list);
      pthread_mutex_unlock(&context->lock);
      h2s_release(context);
      return status_error(TINTA_H2_BACKEND_FAILURE);
    }
  }
  stream->streaming = 1;
  stream->response_started = 1;
  stream->has_response_length = declared_length >= 0;
  stream->response_length =
      declared_length >= 0 ? (size_t)declared_length : 0;
  stream->response_written = 0;
  stream->response_eof = 0;
  stream->response_done = 0;
  stream->peer_closed = 0;
  stream->peer_rst = 0;
  /* Mantiene vivo el stream aunque el par lo cierre durante el primer flush;
   * sin esto, `send_body == 0` podría liberarlo y el `end_op` leería memoria
   * liberada. */
  stream->active_op += 1;
  if (send_body != 0 && declared_length != 0) {
    provider.source.ptr = stream;
    provider.read_callback = h2s_stream_response_read;
    provider_ptr = &provider;
    stream->response_deferred = 0;
  } else {
    stream->response_done = 1;
  }
  rv = nghttp2_submit_response2(context->session, stream_id, list.items,
                                list.count, provider_ptr);
  free_nv_list(&list);
  if (rv != 0) {
    stream->active_op -= 1;
    stream->response_deferred = 0;
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    return status_error(TINTA_H2_PROTOCOL);
  }
  stream->responded = 1;
  context->delivered = 0;
  kind = h2s_flush_locked(context, deadline);
  h2s_stream_end_op(stream);
  pthread_mutex_unlock(&context->lock);
  h2s_release(context);
  if (kind != TINTA_H2_OK) return status_error(kind);
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  result.needed = 0;
  return result;
}

tinta_h2_status tinta_h2_server_write(int64_t handle, int32_t stream_id,
                                      const char *body, size_t body_len,
                                      int timeout_ms) {
  tinta_h2_status result;
  h2s_session *context;
  h2s_stream *stream;
  long long deadline;
  int kind;

  context = h2s_acquire(handle);
  if (context == NULL) return status_error(TINTA_H2_CLOSED);
  if (stream_id <= 0 || (body_len > 0 && body == NULL) ||
      body_len > TINTA_H2_MAX_IO || timeout_ms <= 0 ||
      timeout_ms > TINTA_H2_MAX_TIMEOUT) {
    h2s_release(context);
    return status_error(TINTA_H2_INVALID_ARGUMENT);
  }
  if (body_len == 0) {
    h2s_release(context);
    result.ok = 1;
    result.kind = TINTA_H2_OK;
    result.needed = 0;
    return result;
  }
  deadline = monotonic_ms() + (long long)timeout_ms;
  pthread_mutex_lock(&context->lock);
  stream = h2s_find_stream(context, stream_id);
  if (context->closing || stream == NULL || !stream->response_started ||
      stream->response_eof || stream->response_done || stream->peer_closed) {
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    return status_error(stream != NULL && stream->peer_rst
                            ? TINTA_H2_STREAM_RESET
                            : TINTA_H2_CLOSED);
  }
  if (stream->has_response_length &&
      stream->response_written + body_len > stream->response_length) {
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    return status_error(TINTA_H2_INVALID_ARGUMENT);
  }
  stream->response_written += body_len;
  kind = h2s_stream_write_locked(context, stream, (const unsigned char *)body,
                                 body_len, deadline);
  pthread_mutex_unlock(&context->lock);
  h2s_release(context);
  if (kind != TINTA_H2_OK) return status_error(kind);
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  result.needed = 0;
  return result;
}

tinta_h2_status tinta_h2_server_end(int64_t handle, int32_t stream_id,
                                    const char *trailers,
                                    size_t trailers_len, int timeout_ms) {
  tinta_h2_status result;
  h2s_session *context;
  h2s_stream *stream;
  h2_nv_list trailer_list;
  long long deadline;
  int kind;

  memset(&trailer_list, 0, sizeof(trailer_list));
  context = h2s_acquire(handle);
  if (context == NULL) return status_error(TINTA_H2_CLOSED);
  if (stream_id <= 0 || (trailers_len > 0 && trailers == NULL) ||
      timeout_ms <= 0 || timeout_ms > TINTA_H2_MAX_TIMEOUT) {
    h2s_release(context);
    return status_error(TINTA_H2_INVALID_ARGUMENT);
  }
  deadline = monotonic_ms() + (long long)timeout_ms;
  pthread_mutex_lock(&context->lock);
  stream = h2s_find_stream(context, stream_id);
  if (context->closing || stream == NULL) {
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    return status_error(TINTA_H2_CLOSED);
  }
  if (stream->response_done) {
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    result.ok = 1;
    result.kind = TINTA_H2_OK;
    result.needed = 0;
    return result;
  }
  if (!stream->response_started || stream->response_eof ||
      stream->peer_closed) {
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    return status_error(stream->peer_rst ? TINTA_H2_STREAM_RESET
                                         : TINTA_H2_CLOSED);
  }
  if (stream->has_response_length &&
      stream->response_written != stream->response_length) {
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    return status_error(TINTA_H2_INVALID_ARGUMENT);
  }
  if (trailers_len > 0 &&
      !h2s_parse_nv_block(trailers, trailers_len, 1, &trailer_list)) {
    free_nv_list(&trailer_list);
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    return status_error(TINTA_H2_INVALID_HEADER);
  }
  if (trailer_list.count > 0) {
    if (nghttp2_submit_trailer(context->session, stream_id, trailer_list.items,
                               trailer_list.count) != 0) {
      free_nv_list(&trailer_list);
      pthread_mutex_unlock(&context->lock);
      h2s_release(context);
      return status_error(TINTA_H2_PROTOCOL);
    }
    stream->response_has_trailers = 1;
    stream->trailer_submitted = 1;
  }
  stream->response_done = 1;
  kind = h2s_stream_end_locked(context, stream, deadline);
  free_nv_list(&trailer_list);
  pthread_mutex_unlock(&context->lock);
  h2s_release(context);
  if (kind != TINTA_H2_OK) return status_error(kind);
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  result.needed = 0;
  return result;
}

struct h2s_response_source {
  const unsigned char *body;
  size_t len;
  size_t offset;
  int no_end_stream;
  nghttp2_nv *trailers;
  size_t trailer_count;
  int trailer_submitted;
};

static nghttp2_ssize h2s_response_read(nghttp2_session *session,
                                       int32_t stream_id, uint8_t *buf,
                                       size_t length, uint32_t *data_flags,
                                       nghttp2_data_source *source,
                                       void *user_data) {
  struct h2s_response_source *response =
      (struct h2s_response_source *)source->ptr;
  size_t left;
  size_t take;
  (void)user_data;
  if (response == NULL) return NGHTTP2_ERR_CALLBACK_FAILURE;
  left = response->len - response->offset;
  take = length < left ? length : left;
  if (take > 0) {
    memcpy(buf, response->body + response->offset, take);
    response->offset += take;
  }
  if (response->offset == response->len) {
    *data_flags |= NGHTTP2_DATA_FLAG_EOF;
    if (response->no_end_stream) {
      *data_flags |= NGHTTP2_DATA_FLAG_NO_END_STREAM;
      if (!response->trailer_submitted && response->trailer_count > 0) {
        if (nghttp2_submit_trailer(session, stream_id, response->trailers,
                                   response->trailer_count) != 0) {
          return NGHTTP2_ERR_CALLBACK_FAILURE;
        }
        response->trailer_submitted = 1;
      }
    }
  }
  return (nghttp2_ssize)take;
}

tinta_h2_status tinta_h2_server_respond(
    int64_t handle, int32_t stream_id, int status, const char *headers,
    size_t headers_len, const char *body, size_t body_len, int send_body,
    const char *trailers, size_t trailers_len, int goaway, int timeout_ms) {
  tinta_h2_status result;
  h2s_session *context;
  h2s_stream *stream;
  h2_nv_list list;
  h2_nv_list trailer_list;
  struct h2s_response_source source;
  nghttp2_data_provider2 provider;
  nghttp2_data_provider2 *provider_ptr = NULL;
  char content_length[32];
  int length;
  int rv;
  long long deadline;
  int kind;

  memset(&list, 0, sizeof(list));
  memset(&trailer_list, 0, sizeof(trailer_list));
  memset(&source, 0, sizeof(source));
  memset(&provider, 0, sizeof(provider));
  context = h2s_acquire(handle);
  if (context == NULL) {
    result.ok = 0;
    result.kind = TINTA_H2_CLOSED;
    result.needed = 0;
    return result;
  }
  if (status < 100 || status > 599 || (body_len > 0 && body == NULL) ||
      (headers_len > 0 && headers == NULL) ||
      (trailers_len > 0 && trailers == NULL) ||
      timeout_ms <= 0 || timeout_ms > TINTA_H2_MAX_TIMEOUT ||
      body_len > TINTA_H2_MAX_IO) {
    h2s_release(context);
    result.ok = 0;
    result.kind = TINTA_H2_INVALID_ARGUMENT;
    result.needed = 0;
    return result;
  }
  deadline = monotonic_ms() + (long long)timeout_ms;
  pthread_mutex_lock(&context->lock);
  stream = h2s_find_stream(context, stream_id);
  if (context->closing || stream == NULL || !stream->delivered ||
      stream->responded || stream->failed) {
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    result.ok = 0;
    result.kind = stream != NULL && stream->failed ? TINTA_H2_STREAM_RESET
                                                   : TINTA_H2_CLOSED;
    result.needed = 0;
    return result;
  }
  {
    char status_text[4];
    snprintf(status_text, sizeof(status_text), "%d", status);
    if (!add_pseudo(&list, ":status", status_text, 3)) {
      free_nv_list(&list);
      pthread_mutex_unlock(&context->lock);
      h2s_release(context);
      result.ok = 0;
      result.kind = TINTA_H2_BACKEND_FAILURE;
      result.needed = 0;
      return result;
    }
  }
  if (!h2s_parse_nv_block(headers, headers_len, 0, &list)) {
    free_nv_list(&list);
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    result.ok = 0;
    result.kind = TINTA_H2_INVALID_HEADER;
    result.needed = 0;
    return result;
  }
  if (h2s_status_has_body(status)) {
    length = snprintf(content_length, sizeof(content_length), "%zu", body_len);
    if (length <= 0 ||
        !nv_push(&list, "content-length", strlen("content-length"),
                 content_length, (size_t)length)) {
      free_nv_list(&list);
      pthread_mutex_unlock(&context->lock);
      h2s_release(context);
      result.ok = 0;
      result.kind = TINTA_H2_BACKEND_FAILURE;
      result.needed = 0;
      return result;
    }
  }
  if (send_body && trailers_len > 0 &&
      !h2s_parse_nv_block(trailers, trailers_len, 1, &trailer_list)) {
    free_nv_list(&list);
    free_nv_list(&trailer_list);
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    result.ok = 0;
    result.kind = TINTA_H2_INVALID_HEADER;
    result.needed = 0;
    return result;
  }
  if (send_body && (body_len > 0 || trailer_list.count > 0)) {
    source.body = (const unsigned char *)body;
    source.len = body_len;
    source.offset = 0;
    source.no_end_stream = trailer_list.count > 0 ? 1 : 0;
    source.trailers = trailer_list.items;
    source.trailer_count = trailer_list.count;
    provider.source.ptr = &source;
    provider.read_callback = h2s_response_read;
    provider_ptr = &provider;
  }
  rv = nghttp2_submit_response2(context->session, stream_id, list.items,
                                list.count, provider_ptr);
  free_nv_list(&list);
  if (rv != 0) {
    free_nv_list(&trailer_list);
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    result.ok = 0;
    result.kind = TINTA_H2_PROTOCOL;
    result.needed = 0;
    return result;
  }
  stream->responded = 1;
  context->delivered = 0;
  if (goaway != 0 || (context->max_requests > 0 &&
                      context->delivered_streams >= context->max_requests)) {
    if (!context->goaway_sent) {
      (void)nghttp2_submit_goaway(
          context->session, NGHTTP2_FLAG_NONE,
          nghttp2_session_get_last_proc_stream_id(context->session),
          NGHTTP2_NO_ERROR, NULL, 0);
      context->goaway_sent = 1;
    }
  }
  kind = h2s_flush_response_locked(context, stream_id, deadline);
  free_nv_list(&trailer_list);
  pthread_mutex_unlock(&context->lock);
  h2s_release(context);
  if (kind != TINTA_H2_OK) {
    result.ok = 0;
    result.kind = kind;
    result.needed = 0;
    return result;
  }
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  result.needed = 0;
  return result;
}

tinta_h2_status tinta_h2_server_goaway(int64_t handle, int timeout_ms) {
  tinta_h2_status result;
  h2s_session *context = h2s_acquire(handle);
  long long deadline;
  int kind;
  if (context == NULL) {
    result.ok = 0;
    result.kind = TINTA_H2_CLOSED;
    result.needed = 0;
    return result;
  }
  if (timeout_ms <= 0 || timeout_ms > TINTA_H2_MAX_TIMEOUT) {
    h2s_release(context);
    result.ok = 0;
    result.kind = TINTA_H2_INVALID_ARGUMENT;
    result.needed = 0;
    return result;
  }
  deadline = monotonic_ms() + (long long)timeout_ms;
  pthread_mutex_lock(&context->lock);
  if (context->closing) {
    pthread_mutex_unlock(&context->lock);
    h2s_release(context);
    result.ok = 0;
    result.kind = TINTA_H2_CLOSED;
    result.needed = 0;
    return result;
  }
  if (!context->goaway_sent) {
    (void)nghttp2_submit_goaway(
        context->session, NGHTTP2_FLAG_NONE,
        nghttp2_session_get_last_proc_stream_id(context->session),
        NGHTTP2_NO_ERROR, NULL, 0);
    context->goaway_sent = 1;
  }
  kind = h2s_flush_locked(context, deadline);
  pthread_mutex_unlock(&context->lock);
  h2s_release(context);
  if (kind != TINTA_H2_OK) {
    result.ok = 0;
    result.kind = kind;
    result.needed = 0;
    return result;
  }
  result.ok = 1;
  result.kind = TINTA_H2_OK;
  result.needed = 0;
  return result;
}

void tinta_h2_server_transport_closing(int64_t transport_handle) {
  h2s_session *session = NULL;
  int destroy = 0;
  if (transport_handle <= 0) return;
  pthread_mutex_lock(&h2s_registry_lock);
  {
    size_t index = 0;
    while (index < h2s_count) {
      h2s_session *candidate = h2s_slots[index];
      if (candidate != NULL && candidate->used && !candidate->closing &&
          candidate->transport == transport_handle) {
        candidate->closing = 1;
        candidate->used = 0;
        if (candidate->refs == 0) {
          h2s_slots[index] = NULL;
          destroy = 1;
          session = candidate;
        }
        break;
      }
      index += 1;
    }
  }
  pthread_mutex_unlock(&h2s_registry_lock);
  if (destroy) h2s_session_destroy(session);
}
