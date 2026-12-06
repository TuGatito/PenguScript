/* SPDX-License-Identifier: MIT */

#include "tinta_ws.h"

#include <openssl/evp.h>
#include <openssl/rand.h>

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define TINTA_WS_MAX_HEADER 14u
#define TINTA_WS_SLOTS 128
#define TINTA_WS_GUID "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
#define TINTA_WS_MAX_KEY 8192u

typedef struct tinta_ws_parser {
  int is_client;
  size_t max_frame;
  size_t max_message;
  unsigned char *buffer;
  size_t buffer_len;
  size_t buffer_cap;
  unsigned char *message;
  size_t message_len;
  size_t message_cap;
  int fragmented_opcode;
  int complete_ready;
  int complete_opcode;
  int closed;
  int failed;
  int failure_kind;
  int close_delivered;
  int close_code;
  unsigned char close_reason[124];
  size_t close_reason_len;
  size_t buffer_limit;
} tinta_ws_parser;

typedef struct tinta_ws_slot {
  uint32_t generation;
  tinta_ws_parser *parser;
} tinta_ws_slot;

static tinta_ws_slot g_tinta_ws_slots[TINTA_WS_SLOTS];
static uint32_t g_tinta_ws_next_generation = 1;

static tinta_ws_status ws_status(int ok, int kind, size_t needed) {
  tinta_ws_status status;
  status.ok = ok;
  status.kind = kind;
  status.needed = needed;
  return status;
}

static tinta_ws_result ws_result(int ok, int kind, int opcode, int fin,
                                 int closed, int close_code, size_t needed,
                                 size_t reason_needed) {
  tinta_ws_result result;
  result.ok = ok;
  result.kind = kind;
  result.opcode = opcode;
  result.fin = fin;
  result.closed = closed;
  result.close_code = close_code;
  result.needed = needed;
  result.reason_needed = reason_needed;
  return result;
}

static int64_t ws_make_handle(size_t slot, uint32_t generation) {
  return ((int64_t)generation << 32) | (int64_t)(slot + 1u);
}

static tinta_ws_parser *ws_lookup(int64_t handle) {
  if (handle <= 0) {
    return NULL;
  }
  size_t slot = (size_t)(handle & 0xffffffffu) - 1u;
  if (slot >= TINTA_WS_SLOTS) {
    return NULL;
  }
  uint32_t generation = (uint32_t)((uint64_t)handle >> 32);
  if (g_tinta_ws_slots[slot].parser == NULL ||
      g_tinta_ws_slots[slot].generation != generation) {
    return NULL;
  }
  return g_tinta_ws_slots[slot].parser;
}

static int ws_reserve(unsigned char **buffer, size_t *cap, size_t needed,
                      size_t limit) {
  if (needed > limit) {
    return 0;
  }
  if (*cap >= needed) {
    return 1;
  }
  size_t next = *cap == 0 ? 256u : *cap;
  while (next < needed) {
    if (next > limit / 2u) {
      next = limit;
      break;
    }
    next *= 2u;
  }
  if (next > limit) {
    next = limit;
  }
  unsigned char *grown = (unsigned char *)realloc(*buffer, next);
  if (grown == NULL) {
    return 0;
  }
  *buffer = grown;
  *cap = next;
  return 1;
}

static int ws_is_valid_opcode(int opcode) {
  return opcode == TINTA_WS_OPCODE_CONTINUATION ||
         opcode == TINTA_WS_OPCODE_TEXT || opcode == TINTA_WS_OPCODE_BINARY ||
         opcode == TINTA_WS_OPCODE_CLOSE || opcode == TINTA_WS_OPCODE_PING ||
         opcode == TINTA_WS_OPCODE_PONG;
}

static int ws_is_control(int opcode) {
  return opcode == TINTA_WS_OPCODE_CLOSE || opcode == TINTA_WS_OPCODE_PING ||
         opcode == TINTA_WS_OPCODE_PONG;
}

static int ws_utf8_valid(const unsigned char *data, size_t len) {
  size_t index = 0;
  while (index < len) {
    unsigned char first = data[index];
    if (first <= 0x7fu) {
      index += 1u;
      continue;
    }
    size_t extra;
    uint32_t code;
    if ((first & 0xe0u) == 0xc0u) {
      extra = 1u;
      code = (uint32_t)(first & 0x1fu);
      if (code < 2u) {
        return 0;
      }
    } else if ((first & 0xf0u) == 0xe0u) {
      extra = 2u;
      code = (uint32_t)(first & 0x0fu);
    } else if ((first & 0xf8u) == 0xf0u) {
      extra = 3u;
      code = (uint32_t)(first & 0x07u);
    } else {
      return 0;
    }
    if (index + extra >= len) {
      return 0;
    }
    size_t offset = 1u;
    while (offset <= extra) {
      unsigned char continuation = data[index + offset];
      if ((continuation & 0xc0u) != 0x80u) {
        return 0;
      }
      code = (code << 6u) | (uint32_t)(continuation & 0x3fu);
      offset += 1u;
    }
    if (extra == 2u && (code < 0x800u || (code >= 0xd800u && code <= 0xdfffu))) {
      return 0;
    }
    if (extra == 3u && (code < 0x10000u || code > 0x10ffffu)) {
      return 0;
    }
    index += extra + 1u;
  }
  return 1;
}

static int ws_close_code_valid(int code) {
  if (code >= 3000 && code <= 4999) {
    return 1;
  }
  switch (code) {
  case 1000:
  case 1001:
  case 1002:
  case 1003:
  case 1007:
  case 1008:
  case 1009:
  case 1010:
  case 1011:
  case 1012:
  case 1013:
  case 1014:
    return 1;
  default:
    return 0;
  }
}

static void ws_fail(tinta_ws_parser *parser, int kind) {
  if (!parser->failed) {
    parser->failed = 1;
    parser->failure_kind = kind;
  }
}

static void ws_consume(tinta_ws_parser *parser, size_t amount) {
  if (amount >= parser->buffer_len) {
    parser->buffer_len = 0;
    return;
  }
  memmove(parser->buffer, parser->buffer + amount, parser->buffer_len - amount);
  parser->buffer_len -= amount;
}

static size_t ws_size_add(size_t left, size_t right, int *ok) {
  if (left > SIZE_MAX - right) {
    *ok = 0;
    return 0;
  }
  return left + right;
}

/*
 * Inspecciona la cabecera del primer frame. Devuelve 1 si está completa, 0 si
 * faltan bytes y -1 si es inválida. No consume.
 */
static int ws_frame_info(tinta_ws_parser *parser, size_t *header_len,
                         size_t *payload_len, int *opcode, int *fin,
                         int *masked, int *failure) {
  size_t length = parser->buffer_len;
  if (length < 2u) {
    return 0;
  }
  const unsigned char *data = parser->buffer;
  int first = data[0];
  int second = data[1];
  if ((first & 0x70) != 0) {
    *failure = TINTA_WS_PROTOCOL;
    return -1;
  }
  int frame_opcode = first & 0x0f;
  int frame_fin = (first & 0x80) != 0;
  if (!ws_is_valid_opcode(frame_opcode)) {
    *failure = TINTA_WS_PROTOCOL;
    return -1;
  }
  int frame_masked = (second & 0x80) != 0;
  if (parser->is_client ? frame_masked : !frame_masked) {
    *failure = TINTA_WS_PROTOCOL;
    return -1;
  }
  int length_code = second & 0x7f;
  size_t offset = 2u;
  size_t frame_payload = (size_t)length_code;
  if (length_code == 126) {
    if (length < 4u) {
      return 0;
    }
    frame_payload = ((size_t)data[2] << 8u) | (size_t)data[3];
    if (frame_payload < 126u) {
      *failure = TINTA_WS_PROTOCOL;
      return -1;
    }
    offset = 4u;
  } else if (length_code == 127) {
    if (length < 10u) {
      return 0;
    }
    if ((data[2] & 0x80u) != 0) {
      *failure = TINTA_WS_PROTOCOL;
      return -1;
    }
    uint64_t wide = 0;
    size_t index = 2u;
    while (index < 10u) {
      wide = (wide << 8u) | (uint64_t)data[index];
      index += 1u;
    }
    if (wide < 65536u || wide > (uint64_t)SIZE_MAX) {
      *failure = TINTA_WS_PROTOCOL;
      return -1;
    }
    frame_payload = (size_t)wide;
    offset = 10u;
  }
  if (ws_is_control(frame_opcode)) {
    if (!frame_fin || frame_payload > 125u) {
      *failure = TINTA_WS_PROTOCOL;
      return -1;
    }
  }
  if (!ws_is_control(frame_opcode) && frame_payload > parser->max_frame) {
    *failure = TINTA_WS_LIMIT;
    return -1;
  }
  if (!ws_is_control(frame_opcode) && frame_payload > parser->max_message) {
    *failure = TINTA_WS_LIMIT;
    return -1;
  }
  if (frame_masked) {
    offset += 4u;
  }
  if (length < offset) {
    return 0;
  }
  int sum_ok = 1;
  size_t total = ws_size_add(offset, frame_payload, &sum_ok);
  if (!sum_ok || total > parser->buffer_limit) {
    *failure = TINTA_WS_LIMIT;
    return -1;
  }
  *header_len = offset;
  *payload_len = frame_payload;
  *opcode = frame_opcode;
  *fin = frame_fin ? 1 : 0;
  *masked = frame_masked ? 1 : 0;
  return 1;
}

static size_t ws_hex_needed(size_t payload) {
  int ok = 1;
  size_t doubled = ws_size_add(payload, payload, &ok);
  if (!ok) {
    return 0;
  }
  return ws_size_add(doubled, 1u, &ok);
}

static void ws_hex_write(const unsigned char *payload, size_t len, char *out) {
  static const char digits[] = "0123456789abcdef";
  size_t index = 0;
  while (index < len) {
    unsigned char value = payload[index];
    out[index * 2u] = digits[value >> 4u];
    out[index * 2u + 1u] = digits[value & 0x0fu];
    index += 1u;
  }
  out[len * 2u] = '\0';
}

tinta_ws_status tinta_ws_accept_key(const char *key, size_t key_len, char *out,
                                    size_t cap) {
  if (key == NULL || key_len == 0u || key_len > TINTA_WS_MAX_KEY) {
    return ws_status(0, TINTA_WS_INVALID_ARGUMENT, 0);
  }
  if (memchr(key, '\0', key_len) != NULL) {
    return ws_status(0, TINTA_WS_INVALID_ARGUMENT, 0);
  }
  int sum_ok = 1;
  size_t material_len =
      ws_size_add(key_len, sizeof(TINTA_WS_GUID) - 1u, &sum_ok);
  if (!sum_ok) {
    return ws_status(0, TINTA_WS_LIMIT, 0);
  }
  unsigned char *material = (unsigned char *)malloc(material_len);
  if (material == NULL) {
    return ws_status(0, TINTA_WS_BACKEND_FAILURE, 0);
  }
  memcpy(material, key, key_len);
  memcpy(material + key_len, TINTA_WS_GUID, sizeof(TINTA_WS_GUID) - 1u);
  unsigned char digest[EVP_MAX_MD_SIZE];
  unsigned int digest_len = 0;
  int ok = EVP_Digest(material, material_len, digest, &digest_len, EVP_sha1(),
                      NULL);
  free(material);
  if (!ok || digest_len == 0u) {
    return ws_status(0, TINTA_WS_BACKEND_FAILURE, 0);
  }
  size_t needed = 4u * ((size_t)digest_len + 2u) / 3u + 1u;
  if (out == NULL || cap < needed) {
    return ws_status(0, TINTA_WS_OK, needed);
  }
  int encoded = EVP_EncodeBlock((unsigned char *)out, digest, (int)digest_len);
  if (encoded < 0) {
    return ws_status(0, TINTA_WS_BACKEND_FAILURE, 0);
  }
  return ws_status(1, TINTA_WS_OK, (size_t)encoded + 1u);
}

tinta_ws_status tinta_ws_random_key(char *out, size_t cap) {
  unsigned char material[16];
  if (RAND_bytes(material, (int)sizeof(material)) != 1) {
    return ws_status(0, TINTA_WS_BACKEND_FAILURE, 0);
  }
  size_t needed = 4u * ((sizeof(material) + 2u) / 3u) + 1u;
  if (out == NULL || cap < needed) {
    return ws_status(0, TINTA_WS_OK, needed);
  }
  int encoded = EVP_EncodeBlock((unsigned char *)out, material,
                                (int)sizeof(material));
  if (encoded < 0) {
    return ws_status(0, TINTA_WS_BACKEND_FAILURE, 0);
  }
  return ws_status(1, TINTA_WS_OK, (size_t)encoded + 1u);
}

int64_t tinta_ws_parser_new(int is_client, size_t max_frame,
                            size_t max_message) {
  if (max_frame == 0u || max_message == 0u) {
    return 0;
  }
  if (max_frame > (size_t)1u << 30u || max_message > (size_t)1u << 30u) {
    return 0;
  }
  int sum_ok = 1;
  size_t limit = ws_size_add(max_message, max_frame, &sum_ok);
  if (!sum_ok) {
    return 0;
  }
  limit = ws_size_add(limit, TINTA_WS_MAX_HEADER + 16u, &sum_ok);
  if (!sum_ok) {
    return 0;
  }
  tinta_ws_parser *parser = (tinta_ws_parser *)calloc(1, sizeof(*parser));
  if (parser == NULL) {
    return 0;
  }
  parser->is_client = is_client != 0;
  parser->max_frame = max_frame;
  parser->max_message = max_message;
  parser->buffer_limit = limit;
  size_t slot = 0;
  while (slot < TINTA_WS_SLOTS && g_tinta_ws_slots[slot].parser != NULL) {
    slot += 1u;
  }
  if (slot == TINTA_WS_SLOTS) {
    free(parser);
    return 0;
  }
  uint32_t generation = g_tinta_ws_next_generation;
  g_tinta_ws_next_generation += 1u;
  if (g_tinta_ws_next_generation == 0u) {
    g_tinta_ws_next_generation = 1u;
  }
  if (generation == 0u) {
    generation = 1u;
  }
  g_tinta_ws_slots[slot].generation = generation;
  g_tinta_ws_slots[slot].parser = parser;
  return ws_make_handle(slot, generation);
}

tinta_ws_status tinta_ws_parser_free(int64_t parser_handle) {
  if (parser_handle <= 0) {
    return ws_status(1, TINTA_WS_OK, 0);
  }
  size_t slot = (size_t)(parser_handle & 0xffffffffu) - 1u;
  if (slot >= TINTA_WS_SLOTS) {
    return ws_status(0, TINTA_WS_CLOSED, 0);
  }
  uint32_t generation = (uint32_t)((uint64_t)parser_handle >> 32);
  tinta_ws_slot *entry = &g_tinta_ws_slots[slot];
  if (entry->parser == NULL || entry->generation != generation) {
    return ws_status(1, TINTA_WS_OK, 0);
  }
  free(entry->parser->buffer);
  free(entry->parser->message);
  free(entry->parser);
  entry->parser = NULL;
  entry->generation = generation + 1u;
  if (entry->generation == 0u) {
    entry->generation = 1u;
  }
  return ws_status(1, TINTA_WS_OK, 0);
}

tinta_ws_status tinta_ws_feed(int64_t parser_handle, const char *data,
                              size_t len) {
  tinta_ws_parser *parser = ws_lookup(parser_handle);
  if (parser == NULL) {
    return ws_status(0, TINTA_WS_CLOSED, 0);
  }
  if (len == 0u) {
    return ws_status(1, TINTA_WS_OK, 0);
  }
  if (data == NULL) {
    return ws_status(0, TINTA_WS_INVALID_ARGUMENT, 0);
  }
  if (parser->failed) {
    return ws_status(0, parser->failure_kind, 0);
  }
  if (parser->closed) {
    return ws_status(0, TINTA_WS_CLOSED, 0);
  }
  int sum_ok = 1;
  size_t needed = ws_size_add(parser->buffer_len, len, &sum_ok);
  if (!sum_ok || needed > parser->buffer_limit) {
    ws_fail(parser, TINTA_WS_LIMIT);
    return ws_status(0, TINTA_WS_LIMIT, 0);
  }
  if (!ws_reserve(&parser->buffer, &parser->buffer_cap, needed,
                  parser->buffer_limit)) {
    return ws_status(0, TINTA_WS_BACKEND_FAILURE, 0);
  }
  memcpy(parser->buffer + parser->buffer_len, data, len);
  parser->buffer_len = needed;
  return ws_status(1, TINTA_WS_OK, 0);
}

size_t tinta_ws_wanted(int64_t parser_handle) {
  tinta_ws_parser *parser = ws_lookup(parser_handle);
  if (parser == NULL || parser->failed || parser->closed ||
      parser->close_delivered) {
    return 0;
  }
  if (parser->buffer_len < 2u) {
    return 2u - parser->buffer_len;
  }
  const unsigned char *data = parser->buffer;
  int length_code = data[1] & 0x7f;
  int masked = (data[1] & 0x80) != 0;
  size_t offset = 2u;
  if (length_code == 126) {
    if (parser->buffer_len < 4u) {
      return 4u - parser->buffer_len;
    }
    offset = 4u;
  } else if (length_code == 127) {
    if (parser->buffer_len < 10u) {
      return 10u - parser->buffer_len;
    }
    offset = 10u;
  }
  if (masked) {
    offset += 4u;
  }
  if (parser->buffer_len < offset) {
    return offset - parser->buffer_len;
  }
  size_t payload = (size_t)(data[1] & 0x7f);
  if (length_code == 126) {
    payload = ((size_t)data[2] << 8u) | (size_t)data[3];
  } else if (length_code == 127) {
    payload = 0;
    size_t index = 2u;
    while (index < 10u) {
      payload = payload * 256u + (size_t)data[index];
      index += 1u;
    }
  }
  int sum_ok = 1;
  size_t total = ws_size_add(offset, payload, &sum_ok);
  if (!sum_ok || total > parser->buffer_limit) {
    return 0;
  }
  if (parser->buffer_len < total) {
    return total - parser->buffer_len;
  }
  return 0;
}

static int ws_append_message(tinta_ws_parser *parser, const unsigned char *data,
                             size_t len, int *failure) {
  int sum_ok = 1;
  size_t needed = ws_size_add(parser->message_len, len, &sum_ok);
  if (!sum_ok || needed > parser->max_message) {
    *failure = TINTA_WS_LIMIT;
    return 0;
  }
  if (!ws_reserve(&parser->message, &parser->message_cap, needed,
                  parser->max_message)) {
    *failure = TINTA_WS_BACKEND_FAILURE;
    return 0;
  }
  if (len > 0u) {
    memcpy(parser->message + parser->message_len, data, len);
  }
  parser->message_len = needed;
  return 1;
}

tinta_ws_result tinta_ws_next(int64_t parser_handle, char *out, size_t cap,
                              char *reason_out, size_t reason_cap) {
  tinta_ws_parser *parser = ws_lookup(parser_handle);
  if (parser == NULL) {
    return ws_result(0, TINTA_WS_CLOSED, 0, 0, 1, 0, 0, 0);
  }
  if (parser->failed) {
    return ws_result(0, parser->failure_kind, 0, 0, 1, parser->close_code, 0,
                     0);
  }
  if (parser->close_delivered) {
    size_t reason_needed = parser->close_reason_len + 1u;
    if (reason_out != NULL && reason_cap >= reason_needed) {
      if (parser->close_reason_len > 0u) {
        memcpy(reason_out, parser->close_reason, parser->close_reason_len);
      }
      reason_out[parser->close_reason_len] = '\0';
    }
    return ws_result(1, TINTA_WS_OK, TINTA_WS_OPCODE_CLOSE, 1, 1,
                     parser->close_code, 0, reason_needed);
  }
  if (parser->complete_ready) {
    size_t needed = ws_hex_needed(parser->message_len);
    if (out == NULL || cap < needed) {
      return ws_result(0, TINTA_WS_OK, parser->complete_opcode, 1, 0, 0,
                       needed, 0);
    }
    if (parser->message_len > 0u) {
      ws_hex_write(parser->message, parser->message_len, out);
    } else {
      out[0] = '\0';
    }
    int complete_opcode = parser->complete_opcode;
    parser->complete_ready = 0;
    parser->message_len = 0;
    return ws_result(1, TINTA_WS_OK, complete_opcode, 1, 0, 0, needed, 0);
  }
  size_t header_len = 0;
  size_t payload_len = 0;
  int opcode = 0;
  int fin = 0;
  int masked = 0;
  int failure = TINTA_WS_PROTOCOL;
  int info = ws_frame_info(parser, &header_len, &payload_len, &opcode, &fin,
                           &masked, &failure);
  if (info == 0) {
    return ws_result(0, TINTA_WS_NEED_MORE, 0, 0, 0, 0, 0, 0);
  }
  if (info < 0) {
    ws_fail(parser, failure);
    return ws_result(0, failure, 0, 0, 1, parser->close_code, 0, 0);
  }
  int sum_ok = 1;
  size_t total = ws_size_add(header_len, payload_len, &sum_ok);
  if (!sum_ok || total > parser->buffer_len) {
    return ws_result(0, TINTA_WS_NEED_MORE, 0, 0, 0, 0, 0, 0);
  }
  unsigned char *payload = parser->buffer + header_len;
  if (ws_is_control(opcode) && opcode != TINTA_WS_OPCODE_CLOSE) {
    size_t needed = ws_hex_needed(payload_len);
    if (out == NULL || cap < needed) {
      return ws_result(0, TINTA_WS_OK, opcode, fin, 0, 0, needed, 0);
    }
  }
  if (!ws_is_control(opcode) &&
      (opcode == TINTA_WS_OPCODE_TEXT || opcode == TINTA_WS_OPCODE_BINARY) &&
      fin && parser->fragmented_opcode == 0) {
    size_t needed = ws_hex_needed(payload_len);
    if (out == NULL || cap < needed) {
      return ws_result(0, TINTA_WS_OK, opcode, 1, 0, 0, needed, 0);
    }
  }
  if (masked && payload_len > 0u) {
    const unsigned char *mask = parser->buffer + header_len - 4u;
    size_t index = 0;
    while (index < payload_len) {
      payload[index] ^= mask[index % 4u];
      index += 1u;
    }
  }

  if (ws_is_control(opcode)) {
    if (opcode == TINTA_WS_OPCODE_CLOSE) {
      int code = 0;
      size_t reason_len = 0;
      if (payload_len == 1u) {
        ws_fail(parser, TINTA_WS_PROTOCOL);
        return ws_result(0, TINTA_WS_PROTOCOL, 0, 0, 1, 0, 0, 0);
      }
      if (payload_len >= 2u) {
        code = ((int)payload[0] << 8u) | (int)payload[1];
        if (!ws_close_code_valid(code)) {
          ws_fail(parser, TINTA_WS_PROTOCOL);
          return ws_result(0, TINTA_WS_PROTOCOL, 0, 0, 1, 0, 0, 0);
        }
        reason_len = payload_len - 2u;
        if (!ws_utf8_valid(payload + 2u, reason_len)) {
          ws_fail(parser, TINTA_WS_INVALID_UTF8);
          return ws_result(0, TINTA_WS_INVALID_UTF8, 0, 0, 1, 0, 0, 0);
        }
      }
      if (reason_len > sizeof(parser->close_reason)) {
        ws_fail(parser, TINTA_WS_LIMIT);
        return ws_result(0, TINTA_WS_LIMIT, 0, 0, 1, 0, 0, 0);
      }
      if (reason_len > 0u) {
        memcpy(parser->close_reason, payload + 2u, reason_len);
      }
      parser->close_reason_len = reason_len;
      parser->close_code = code;
      parser->closed = 1;
      parser->close_delivered = 1;
      parser->fragmented_opcode = 0;
      parser->message_len = 0;
      ws_consume(parser, total);
      size_t reason_needed = reason_len + 1u;
      if (reason_out != NULL && reason_cap >= reason_needed) {
        if (reason_len > 0u) {
          memcpy(reason_out, parser->close_reason, reason_len);
        }
        reason_out[reason_len] = '\0';
      }
      return ws_result(1, TINTA_WS_OK, TINTA_WS_OPCODE_CLOSE, 1, 1, code, 0,
                       reason_needed);
    }
    size_t needed = ws_hex_needed(payload_len);
    if (out == NULL || cap < needed) {
      return ws_result(0, TINTA_WS_OK, opcode, fin, 0, 0, needed, 0);
    }
    if (payload_len > 0u) {
      ws_hex_write(payload, payload_len, out);
    } else {
      out[0] = '\0';
    }
    ws_consume(parser, total);
    return ws_result(1, TINTA_WS_OK, opcode, fin, 0, 0, needed, 0);
  }

  if (opcode == TINTA_WS_OPCODE_TEXT || opcode == TINTA_WS_OPCODE_BINARY) {
    if (parser->fragmented_opcode != 0) {
      ws_fail(parser, TINTA_WS_PROTOCOL);
      return ws_result(0, TINTA_WS_PROTOCOL, 0, 0, 1, 0, 0, 0);
    }
    if (!fin) {
      parser->fragmented_opcode = opcode;
      parser->message_len = 0;
      int append_failure = TINTA_WS_PROTOCOL;
      if (!ws_append_message(parser, payload, payload_len, &append_failure)) {
        ws_fail(parser, append_failure);
        return ws_result(0, append_failure, 0, 0, 1, 0, 0, 0);
      }
      ws_consume(parser, total);
      return ws_result(0, TINTA_WS_NEED_MORE, 0, 0, 0, 0, 0, 0);
    }
    if (opcode == TINTA_WS_OPCODE_TEXT &&
        !ws_utf8_valid(payload, payload_len)) {
      ws_fail(parser, TINTA_WS_INVALID_UTF8);
      return ws_result(0, TINTA_WS_INVALID_UTF8, 0, 0, 1, 0, 0, 0);
    }
    size_t needed = ws_hex_needed(payload_len);
    if (out == NULL || cap < needed) {
      return ws_result(0, TINTA_WS_OK, opcode, 1, 0, 0, needed, 0);
    }
    if (payload_len > 0u) {
      ws_hex_write(payload, payload_len, out);
    } else {
      out[0] = '\0';
    }
    ws_consume(parser, total);
    return ws_result(1, TINTA_WS_OK, opcode, 1, 0, 0, needed, 0);
  }

  if (opcode == TINTA_WS_OPCODE_CONTINUATION) {
    if (parser->fragmented_opcode == 0) {
      ws_fail(parser, TINTA_WS_PROTOCOL);
      return ws_result(0, TINTA_WS_PROTOCOL, 0, 0, 1, 0, 0, 0);
    }
    int append_failure = TINTA_WS_PROTOCOL;
    if (!ws_append_message(parser, payload, payload_len, &append_failure)) {
      ws_fail(parser, append_failure);
      return ws_result(0, append_failure, 0, 0, 1, 0, 0, 0);
    }
    ws_consume(parser, total);
    if (!fin) {
      return ws_result(0, TINTA_WS_NEED_MORE, 0, 0, 0, 0, 0, 0);
    }
    int message_opcode = parser->fragmented_opcode;
    if (message_opcode == TINTA_WS_OPCODE_TEXT &&
        !ws_utf8_valid(parser->message, parser->message_len)) {
      ws_fail(parser, TINTA_WS_INVALID_UTF8);
      return ws_result(0, TINTA_WS_INVALID_UTF8, 0, 0, 1, 0, 0, 0);
    }
    parser->fragmented_opcode = 0;
    parser->complete_ready = 1;
    parser->complete_opcode = message_opcode;
    size_t needed = ws_hex_needed(parser->message_len);
    if (out == NULL || cap < needed) {
      return ws_result(0, TINTA_WS_OK, message_opcode, 1, 0, 0, needed, 0);
    }
    if (parser->message_len > 0u) {
      ws_hex_write(parser->message, parser->message_len, out);
    } else {
      out[0] = '\0';
    }
    parser->complete_ready = 0;
    parser->message_len = 0;
    return ws_result(1, TINTA_WS_OK, message_opcode, 1, 0, 0, needed, 0);
  }

  ws_fail(parser, TINTA_WS_PROTOCOL);
  return ws_result(0, TINTA_WS_PROTOCOL, 0, 0, 1, 0, 0, 0);
}

tinta_ws_status tinta_ws_encode(int64_t parser_handle, int opcode, int fin,
                                const char *payload, size_t payload_len,
                                char *out, size_t cap) {
  tinta_ws_parser *parser = ws_lookup(parser_handle);
  if (parser == NULL) {
    return ws_status(0, TINTA_WS_CLOSED, 0);
  }
  if (!ws_is_valid_opcode(opcode) || (fin != 0 && fin != 1)) {
    return ws_status(0, TINTA_WS_INVALID_ARGUMENT, 0);
  }
  if (payload_len > 0u && payload == NULL) {
    return ws_status(0, TINTA_WS_INVALID_ARGUMENT, 0);
  }
  if (!ws_is_control(opcode) && payload_len > parser->max_frame) {
    return ws_status(0, TINTA_WS_LIMIT, 0);
  }
  if (ws_is_control(opcode) && (fin != 1 || payload_len > 125u)) {
    return ws_status(0, TINTA_WS_PROTOCOL, 0);
  }
  size_t header = 2u;
  if (payload_len >= 65536u) {
    header += 8u;
  } else if (payload_len >= 126u) {
    header += 2u;
  }
  if (parser->is_client) {
    header += 4u;
  }
  int sum_ok = 1;
  size_t frame_len = ws_size_add(header, payload_len, &sum_ok);
  if (!sum_ok) {
    return ws_status(0, TINTA_WS_LIMIT, 0);
  }
  size_t needed = ws_hex_needed(frame_len);
  if (!sum_ok || needed == 0u) {
    return ws_status(0, TINTA_WS_LIMIT, 0);
  }
  if (out == NULL || cap < needed) {
    return ws_status(0, TINTA_WS_OK, needed);
  }
  unsigned char *frame = (unsigned char *)malloc(frame_len);
  if (frame == NULL) {
    return ws_status(0, TINTA_WS_BACKEND_FAILURE, 0);
  }
  size_t offset = 0;
  frame[offset++] = (unsigned char)((fin != 0 ? 0x80 : 0) | (opcode & 0x0f));
  int mask_bit = parser->is_client ? 0x80 : 0;
  if (payload_len >= 65536u) {
    frame[offset++] = (char)(mask_bit | 127);
    uint64_t wide = (uint64_t)payload_len;
    int shift = 56;
    while (shift >= 0) {
      frame[offset++] = (char)((wide >> (unsigned)shift) & 0xffu);
      shift -= 8;
    }
  } else if (payload_len >= 126u) {
    frame[offset++] = (char)(mask_bit | 126);
    frame[offset++] = (char)((payload_len >> 8u) & 0xffu);
    frame[offset++] = (char)(payload_len & 0xffu);
  } else {
    frame[offset++] = (char)(mask_bit | (unsigned char)payload_len);
  }
  if (parser->is_client) {
    unsigned char mask[4];
    if (RAND_bytes(mask, (int)sizeof(mask)) != 1) {
      free(frame);
      return ws_status(0, TINTA_WS_BACKEND_FAILURE, 0);
    }
    memcpy(frame + offset, mask, sizeof(mask));
    offset += sizeof(mask);
    size_t index = 0;
    while (index < payload_len) {
      frame[offset + index] = (char)((unsigned char)payload[index] ^
                                   mask[index % 4u]);
      index += 1u;
    }
  } else if (payload_len > 0u) {
    memcpy(frame + offset, payload, payload_len);
  }
  ws_hex_write(frame, frame_len, out);
  free(frame);
  return ws_status(1, TINTA_WS_OK, needed);
}

int tinta_ws_is_closed(int64_t parser_handle) {
  tinta_ws_parser *parser = ws_lookup(parser_handle);
  if (parser == NULL) {
    return 1;
  }
  return (parser->closed || parser->failed) ? 1 : 0;
}

int tinta_ws_has_failed(int64_t parser_handle) {
  tinta_ws_parser *parser = ws_lookup(parser_handle);
  if (parser == NULL) {
    return 1;
  }
  return parser->failed ? 1 : 0;
}
