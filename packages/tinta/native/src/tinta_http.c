/* SPDX-License-Identifier: MIT */

#include "tinta_http.h"

#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#include "llhttp.h"

typedef struct tinta_http_buffer {
  char *data;
  size_t len;
  size_t cap;
  int failed;
} tinta_http_buffer;

typedef struct tinta_http_parse_state {
  llhttp_t parser;
  llhttp_settings_t settings;
  tinta_http_buffer headers;
  char *method;
  size_t method_len;
  size_t method_cap;
  char *target;
  size_t target_len;
  size_t target_cap;
  char *name;
  size_t name_len;
  size_t name_cap;
  char *value;
  size_t value_len;
  size_t value_cap;
  int in_value;
  int headers_complete;
  int header_count;
} tinta_http_parse_state;

static int buffer_reserve(tinta_http_buffer *buffer, size_t extra) {
  size_t needed;
  size_t next;
  char *grown;

  if (extra > SIZE_MAX - buffer->len - 1) {
    return 0;
  }
  needed = buffer->len + extra + 1;
  if (needed <= buffer->cap) {
    return 1;
  }
  next = buffer->cap == 0 ? 128 : buffer->cap;
  while (next < needed) {
    if (next > SIZE_MAX / 2) {
      next = needed;
      break;
    }
    next *= 2;
  }
  grown = (char *)realloc(buffer->data, next);
  if (grown == NULL) {
    return 0;
  }
  buffer->data = grown;
  buffer->cap = next;
  return 1;
}

static int buffer_put(tinta_http_buffer *buffer, const char *data, size_t len) {
  if (buffer->failed) {
    return 0;
  }
  if (len == 0) {
    return 1;
  }
  if (!buffer_reserve(buffer, len)) {
    buffer->failed = 1;
    return 0;
  }
  memcpy(buffer->data + buffer->len, data, len);
  buffer->len += len;
  buffer->data[buffer->len] = '\0';
  return 1;
}

static int buffer_putc(tinta_http_buffer *buffer, char value) {
  return buffer_put(buffer, &value, 1);
}

static int buffer_put_hex(tinta_http_buffer *buffer, const char *data,
                          size_t len) {
  static const char digits[] = "0123456789abcdef";
  size_t index;

  if (buffer->failed) {
    return 0;
  }
  if (len == 0) {
    return 1;
  }
  if (len > (SIZE_MAX - buffer->len - 1) / 2) {
    buffer->failed = 1;
    return 0;
  }
  if (!buffer_reserve(buffer, len * 2)) {
    buffer->failed = 1;
    return 0;
  }
  for (index = 0; index < len; index += 1) {
    unsigned char byte = (unsigned char)data[index];
    buffer->data[buffer->len] = digits[byte >> 4];
    buffer->data[buffer->len + 1] = digits[byte & 0x0f];
    buffer->len += 2;
  }
  buffer->data[buffer->len] = '\0';
  return 1;
}

static int grow_span(char **data, size_t *len, size_t *cap, const char *source,
                     size_t amount) {
  size_t needed;
  size_t next;
  char *grown;

  if (amount == 0) {
    return 1;
  }
  if (amount > SIZE_MAX - *len - 1) {
    return 0;
  }
  needed = *len + amount + 1;
  if (needed > *cap) {
    next = *cap == 0 ? 128 : *cap;
    while (next < needed) {
      if (next > SIZE_MAX / 2) {
        next = needed;
        break;
      }
      next *= 2;
    }
    grown = (char *)realloc(*data, next);
    if (grown == NULL) {
      return 0;
    }
    *data = grown;
    *cap = next;
  }
  memcpy(*data + *len, source, amount);
  *len += amount;
  (*data)[*len] = '\0';
  return 1;
}

static int flush_header(tinta_http_parse_state *state) {
  if (!state->in_value && state->name_len == 0) {
    return 1;
  }
  if (!buffer_put_hex(&state->headers, state->name, state->name_len) ||
      !buffer_putc(&state->headers, ' ') ||
      !buffer_put_hex(&state->headers, state->value, state->value_len) ||
      !buffer_putc(&state->headers, '\n')) {
    return 0;
  }
  state->header_count += 1;
  state->name_len = 0;
  state->value_len = 0;
  state->in_value = 0;
  return 1;
}

static int on_method(llhttp_t *parser, const char *at, size_t length) {
  tinta_http_parse_state *state = (tinta_http_parse_state *)parser->data;
  return grow_span(&state->method, &state->method_len, &state->method_cap, at,
                   length)
             ? 0
             : HPE_USER;
}

static int on_url(llhttp_t *parser, const char *at, size_t length) {
  tinta_http_parse_state *state = (tinta_http_parse_state *)parser->data;
  return grow_span(&state->target, &state->target_len, &state->target_cap, at,
                   length)
             ? 0
             : HPE_USER;
}

static int on_header_field(llhttp_t *parser, const char *at, size_t length) {
  tinta_http_parse_state *state = (tinta_http_parse_state *)parser->data;
  if (state->in_value) {
    if (!flush_header(state)) {
      return HPE_USER;
    }
  }
  return grow_span(&state->name, &state->name_len, &state->name_cap, at, length)
             ? 0
             : HPE_USER;
}

static int on_header_value(llhttp_t *parser, const char *at, size_t length) {
  tinta_http_parse_state *state = (tinta_http_parse_state *)parser->data;
  state->in_value = 1;
  return grow_span(&state->value, &state->value_len, &state->value_cap, at,
                   length)
             ? 0
             : HPE_USER;
}

static int on_headers_complete(llhttp_t *parser) {
  tinta_http_parse_state *state = (tinta_http_parse_state *)parser->data;
  if (!flush_header(state)) {
    return HPE_USER;
  }
  state->headers_complete = 1;
  return HPE_PAUSED;
}

static void release_state(tinta_http_parse_state *state) {
  free(state->headers.data);
  free(state->method);
  free(state->target);
  free(state->name);
  free(state->value);
}

static int header_block_looks_like_request(const char *data, size_t len) {
  size_t first = 0;
  size_t second = 0;
  size_t index;
  int saw_first = 0;
  int saw_second = 0;

  for (index = 0; index < len; index += 1) {
    if (data[index] == ' ') {
      if (!saw_first) {
        first = index;
        saw_first = 1;
      } else {
        second = index;
        saw_second = 1;
        break;
      }
    } else if (data[index] == '\r' || data[index] == '\n') {
      return 0;
    }
  }
  if (!saw_first || !saw_second || first == 0 || second == first + 1) {
    return 0;
  }
  if (len - second - 1 < 8) {
    return 0;
  }
  return memcmp(data + second + 1, "HTTP/1.", 7) == 0;
}

static int map_parse_error(const tinta_http_parse_state *state,
                           llhttp_errno_t errno_value, int is_request,
                           int error_kind) {
  if (errno_value == HPE_UNEXPECTED_CONTENT_LENGTH &&
      state->parser.reason != NULL &&
      strcmp(state->parser.reason, "Duplicate Content-Length") == 0) {
    return TINTA_HTTP_DUPLICATE_CONTENT_LENGTH;
  }
  if (errno_value == HPE_INVALID_METHOD && is_request) {
    return TINTA_HTTP_INVALID_REQUEST;
  }
  return error_kind;
}

static tinta_http_result run_parser(const char *data, size_t len,
                                    size_t max_header, int is_request,
                                    int allow_http_10, int skip_body,
                                    int min_status, int max_status, char *out,
                                    size_t cap) {
  tinta_http_result result;
  tinta_http_parse_state *state;
  llhttp_errno_t errno_value;
  int error_kind;
  size_t needed;
  size_t offset;

  memset(&result, 0, sizeof(result));
  result.kind = TINTA_HTTP_INVALID_ARGUMENT;
  if (data == NULL || out == NULL || cap == 0 || len == 0) {
    return result;
  }
  if (max_header != 0 && len > max_header) {
    result.kind = TINTA_HTTP_HEADER_TOO_LARGE;
    return result;
  }
  state = (tinta_http_parse_state *)calloc(1, sizeof(*state));
  if (state == NULL) {
    result.kind = TINTA_HTTP_BACKEND_FAILURE;
    return result;
  }
  llhttp_settings_init(&state->settings);
  state->settings.on_method = on_method;
  state->settings.on_url = on_url;
  state->settings.on_header_field = on_header_field;
  state->settings.on_header_value = on_header_value;
  state->settings.on_headers_complete = on_headers_complete;
  llhttp_init(&state->parser, is_request ? HTTP_REQUEST : HTTP_RESPONSE,
              &state->settings);
  state->parser.data = state;
  /* Conserva la semántica histórica de `tinta`: una respuesta con
   * Transfer-Encoding y Content-Length se resuelve como chunked y la cabecera
   * Content-Length sigue visible. llhttp lo permite con este flag. */
  llhttp_set_lenient_chunked_length(&state->parser, 1);
  if (!is_request && skip_body == 1) {
    state->parser.flags |= F_SKIPBODY;
  }
  errno_value = llhttp_execute(&state->parser, data, len);
  if (errno_value == HPE_PAUSED && state->headers_complete) {
    if (is_request) {
      if (llhttp_get_http_major(&state->parser) != 1 ||
          (llhttp_get_http_minor(&state->parser) != 0 &&
           llhttp_get_http_minor(&state->parser) != 1)) {
        result.kind = TINTA_HTTP_UNSUPPORTED_VERSION;
        release_state(state);
        free(state);
        return result;
      }
    } else {
      if (llhttp_get_http_major(&state->parser) != 1 ||
          (allow_http_10 == 0
               ? llhttp_get_http_minor(&state->parser) != 1
               : (llhttp_get_http_minor(&state->parser) != 0 &&
                  llhttp_get_http_minor(&state->parser) != 1))) {
        result.kind = TINTA_HTTP_UNSUPPORTED_VERSION;
        release_state(state);
        free(state);
        return result;
      }
      if (llhttp_get_status_code(&state->parser) < min_status ||
          llhttp_get_status_code(&state->parser) > max_status) {
        result.kind = TINTA_HTTP_INVALID_RESPONSE;
        release_state(state);
        free(state);
        return result;
      }
    }
    result.ok = 1;
    result.kind = TINTA_HTTP_OK;
    result.message_type = is_request ? 1 : 2;
    result.status = is_request ? 0 : llhttp_get_status_code(&state->parser);
    result.method = llhttp_get_method(&state->parser);
    result.version_major = llhttp_get_http_major(&state->parser);
    result.version_minor = llhttp_get_http_minor(&state->parser);
    result.header_count = state->header_count;
    result.has_content_length =
        (state->parser.flags & F_CONTENT_LENGTH) != 0 ? 1 : 0;
    result.content_length = state->parser.content_length;
    result.chunked = (state->parser.flags & F_CHUNKED) != 0 ? 1 : 0;
    result.transfer_encoding =
        (state->parser.flags & F_TRANSFER_ENCODING) != 0 ? 1 : 0;
    result.connection_close =
        (state->parser.flags & F_CONNECTION_CLOSE) != 0 ? 1 : 0;
    result.connection_keep_alive =
        (state->parser.flags & F_CONNECTION_KEEP_ALIVE) != 0 ? 1 : 0;
    result.parser_error = (int)errno_value;
    needed = state->method_len * 2 + 2 + state->target_len * 2 + 2 +
             state->headers.len + 1;
    if (state->headers.failed || needed > cap) {
      result.ok = 0;
      result.kind = TINTA_HTTP_BUFFER_TOO_SMALL;
      result.needed = needed;
      release_state(state);
      free(state);
      return result;
    }
    offset = 0;
    {
      static const char digits[] = "0123456789abcdef";
      size_t index;
      for (index = 0; index < state->method_len; index += 1) {
        unsigned char byte = (unsigned char)state->method[index];
        out[offset++] = digits[byte >> 4];
        out[offset++] = digits[byte & 0x0f];
      }
    }
    out[offset++] = '\n';
    {
      static const char digits[] = "0123456789abcdef";
      size_t index;
      for (index = 0; index < state->target_len; index += 1) {
        unsigned char byte = (unsigned char)state->target[index];
        out[offset++] = digits[byte >> 4];
        out[offset++] = digits[byte & 0x0f];
      }
    }
    out[offset++] = '\n';
    if (state->headers.len > 0) {
      memcpy(out + offset, state->headers.data, state->headers.len);
      offset += state->headers.len;
    }
    out[offset] = '\0';
    result.needed = offset + 1;
    release_state(state);
    free(state);
    return result;
  }
  result.parser_error = (int)errno_value;
  if (errno_value == HPE_USER) {
    result.kind = TINTA_HTTP_BACKEND_FAILURE;
  } else if (is_request && errno_value == HPE_INVALID_METHOD) {
    result.kind = header_block_looks_like_request(data, len)
                      ? TINTA_HTTP_UNSUPPORTED_METHOD
                      : TINTA_HTTP_INVALID_REQUEST;
  } else {
    error_kind = is_request ? TINTA_HTTP_INVALID_REQUEST
                            : TINTA_HTTP_INVALID_RESPONSE;
    result.kind =
        map_parse_error(state, errno_value, is_request, error_kind);
  }
  release_state(state);
  free(state);
  return result;
}

tinta_http_result tinta_http_parse_request_head(const char *data, size_t len,
                                                size_t max_header, char *out,
                                                size_t cap) {
  return run_parser(data, len, max_header, 1, 0, 0, 0, 0, out, cap);
}

tinta_http_result tinta_http_parse_response_head(const char *data, size_t len,
                                                 size_t max_header,
                                                 int allow_http_10,
                                                 int skip_body, int min_status,
                                                 int max_status, char *out,
                                                 size_t cap) {
  return run_parser(data, len, max_header, 0, allow_http_10, skip_body,
                    min_status, max_status, out, cap);
}

tinta_http_backend_info tinta_http_backend(void) {
  tinta_http_backend_info info;
  info.major = LLHTTP_VERSION_MAJOR;
  info.minor = LLHTTP_VERSION_MINOR;
  info.patch = LLHTTP_VERSION_PATCH;
  info.vendored = 1;
  return info;
}
