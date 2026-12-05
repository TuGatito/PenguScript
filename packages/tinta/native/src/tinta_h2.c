/* SPDX-License-Identifier: MIT */

/*
 * tinta_h2.c — cliente HTTP/2 bloqueante sobre nghttp2 1.71.0.
 *
 * Una petición ocupa exactamente un stream. El transporte TCP o TLS ya está
 * abierto por `tinta_tcp.c`/`tinta_tls.c`; este shim solo mueve frames y
 * conserva la respuesta en un registro con generación. No hay multiplexación
 * entre llamadas, event loop persistente ni servidor HTTP/2.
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
  slot->goaway_last_stream_id = source->goaway_last_stream_id;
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
