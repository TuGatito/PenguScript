/* SPDX-License-Identifier: MIT */

/*
 * tinta_h3.c — servidor HTTP/3 sobre QUIC (F11.B.6b).
 *
 * Una conexión QUIC se representa con ngtcp2 1.26.0 y su TLS 1.3 con OpenSSL.
 * La semántica HTTP/3 y QPACK la aporta nghttp3 1.19.0. Este shim posee el
 * socket UDP, el event loop, los límites de cabecera/cuerpo y el ciclo de vida;
 * el routing y la construcción de `Response` viven en PenguScript.
 *
 * Las respuestas son bufferizadas. No se finge DATA incremental ni se
 * implementa un cliente HTTP/3. La API no cruza punteros al código PenguScript.
 */

#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif

#include "tinta_h3.h"

#include <errno.h>
#include <netdb.h>
#include <netinet/in.h>
#include <poll.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <time.h>
#include <unistd.h>

#include <openssl/err.h>
#include <openssl/opensslv.h>
#include <openssl/pem.h>
#include <openssl/rand.h>
#include <openssl/ssl.h>
#include <openssl/x509.h>

#if OPENSSL_VERSION_NUMBER >= 0x30500000L

#include <nghttp3/nghttp3.h>
#include <ngtcp2/ngtcp2.h>
#include <ngtcp2/ngtcp2_crypto.h>
#include <ngtcp2/ngtcp2_crypto_ossl.h>

#define H3_MAX_CONNECTIONS 32
#define H3_MAX_CIDS 8
#define H3_MAX_HEADERS 128
#define H3_MAX_UDP 65536
#define H3_MAX_HOST 255
#define H3_MAX_TIMEOUT 600000
#define H3_MAX_PEM ((size_t)512 * 1024)
#define H3_MAX_RESPONSE_HEADERS ((size_t)64 * 1024)
#define H3_PUMP_SLICE_MS 10

typedef struct h3_stream h3_stream;
typedef struct h3_conn h3_conn;
typedef struct h3_server h3_server;

struct h3_stream {
  int64_t id;
  h3_conn *conn;
  char *method;
  char *scheme;
  char *authority;
  char *path;
  char *headers;
  size_t headers_len;
  size_t headers_cap;
  unsigned char *body;
  size_t body_len;
  size_t body_cap;
  int64_t content_length;
  int has_content_length;
  int headers_done;
  int complete;
  int invalid;
  int header_too_large;
  int body_too_large;
  int reported;
  int responded;
  int send_body;
  unsigned char *resp_body;
  size_t resp_len;
  int eof_sent;
  h3_stream *next;
};

typedef struct h3_cid {
  ngtcp2_cid cid;
} h3_cid;

struct h3_conn {
  h3_server *server;
  ngtcp2_conn *qconn;
  SSL *ssl;
  ngtcp2_crypto_ossl_ctx *ossl_ctx;
  ngtcp2_crypto_conn_ref conn_ref;
  nghttp3_conn *httpconn;
  struct sockaddr_storage remote;
  socklen_t remote_len;
  struct sockaddr_storage local;
  socklen_t local_len;
  h3_cid cids[H3_MAX_CIDS];
  size_t cid_count;
  h3_stream *streams;
  h3_stream **queue;
  size_t queue_len;
  size_t queue_cap;
  int closed;
  int graceful;
  h3_conn *next;
};

struct h3_server {
  int fd;
  SSL_CTX *ssl_ctx;
  ngtcp2_settings settings;
  ngtcp2_transport_params params;
  unsigned char static_secret[32];
  size_t max_header;
  size_t max_body;
  int max_streams;
  int idle_timeout_ms;
  int handshake_timeout_ms;
  h3_conn *conns;
  size_t connection_count;
  int stop;
  int closed;
};

typedef struct h3_slot {
  h3_server *server;
  uint32_t generation;
  int used;
} h3_slot;

static pthread_mutex_t h3_registry_lock = PTHREAD_MUTEX_INITIALIZER;
static h3_slot *h3_registry = NULL;
static size_t h3_registry_count = 0;
static size_t h3_registry_capacity = 0;
static uint32_t h3_registry_generation = 1;
static pthread_once_t h3_sigpipe_once = PTHREAD_ONCE_INIT;
static volatile sig_atomic_t h3_stop_signal = 0;

static void h3_on_stop_signal(int signal_number) {
  (void)signal_number;
  h3_stop_signal = 1;
}

static void h3_install_signal_handlers_once(void) {
  struct sigaction action;
  signal(SIGPIPE, SIG_IGN);
  memset(&action, 0, sizeof(action));
  action.sa_handler = h3_on_stop_signal;
  sigemptyset(&action.sa_mask);
  sigaction(SIGTERM, &action, NULL);
  sigaction(SIGINT, &action, NULL);
}

static void h3_install_signal_handlers(void) {
  pthread_once(&h3_sigpipe_once, h3_install_signal_handlers_once);
}

static uint64_t h3_now_ns(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}

static uint64_t h3_wall_ns(void) {
  struct timespec ts;
  clock_gettime(CLOCK_REALTIME, &ts);
  return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
}

static int h3_register(h3_server *server, int64_t *handle) {
  size_t index = 0;
  h3_slot *slot = NULL;
  pthread_mutex_lock(&h3_registry_lock);
  for (index = 0; index < h3_registry_count; index++) {
    if (!h3_registry[index].used) {
      slot = &h3_registry[index];
      break;
    }
  }
  if (slot == NULL) {
    if (h3_registry_count == h3_registry_capacity) {
      size_t next = h3_registry_capacity == 0 ? 8 : h3_registry_capacity * 2;
      h3_slot *grown =
          (h3_slot *)realloc(h3_registry, next * sizeof(*grown));
      if (grown == NULL) {
        pthread_mutex_unlock(&h3_registry_lock);
        return 0;
      }
      h3_registry = grown;
      h3_registry_capacity = next;
    }
    index = h3_registry_count++;
    slot = &h3_registry[index];
    memset(slot, 0, sizeof(*slot));
  }
  slot->used = 1;
  slot->server = server;
  slot->generation = h3_registry_generation++;
  if (slot->generation == 0) slot->generation = h3_registry_generation++;
  *handle = (int64_t)(((uint64_t)slot->generation << 32) | (uint64_t)(index + 1));
  pthread_mutex_unlock(&h3_registry_lock);
  return 1;
}

static h3_server *h3_acquire(int64_t handle, size_t *out_index) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation = (uint32_t)(bits >> 32);
  size_t index = (size_t)(bits & 0xffffffffu);
  h3_server *server = NULL;
  if (handle <= 0 || generation == 0 || index == 0) return NULL;
  index -= 1;
  pthread_mutex_lock(&h3_registry_lock);
  if (index < h3_registry_count && h3_registry[index].used &&
      h3_registry[index].generation == generation) {
    server = h3_registry[index].server;
    if (out_index != NULL) *out_index = index;
  }
  pthread_mutex_unlock(&h3_registry_lock);
  return server;
}

static void h3_release_handle(size_t index) {
  pthread_mutex_lock(&h3_registry_lock);
  if (index < h3_registry_count) {
    h3_registry[index].used = 0;
    h3_registry[index].server = NULL;
  }
  pthread_mutex_unlock(&h3_registry_lock);
}

static tinta_h3_status h3_ok(void) {
  tinta_h3_status status;
  status.ok = 1;
  status.kind = TINTA_H3_OK;
  return status;
}

static tinta_h3_status h3_error(int kind) {
  tinta_h3_status status;
  status.ok = 0;
  status.kind = kind;
  return status;
}

static tinta_h3_event h3_empty_event(int kind, int timed_out, int closed) {
  tinta_h3_event event;
  memset(&event, 0, sizeof(event));
  event.ok = kind == TINTA_H3_OK ? 1 : 0;
  event.kind = kind;
  event.timed_out = timed_out;
  event.closed = closed;
  return event;
}

static int h3_hex_size(size_t binary_len, size_t *out) {
  if (binary_len > ((SIZE_MAX - 1) / 2)) return 0;
  *out = binary_len * 2 + 1;
  return 1;
}

static int h3_hex_write(const unsigned char *data, size_t len, char *out,
                        size_t cap) {
  static const char digits[] = "0123456789abcdef";
  size_t needed = 0;
  size_t index = 0;
  if (!h3_hex_size(len, &needed)) return 0;
  if (out == NULL || cap < needed) return 0;
  for (index = 0; index < len; index++) {
    out[index * 2] = digits[data[index] >> 4];
    out[index * 2 + 1] = digits[data[index] & 0x0f];
  }
  out[len * 2] = '\0';
  return 1;
}

static ngtcp2_conn *h3_get_conn(ngtcp2_crypto_conn_ref *ref) {
  h3_conn *conn = (h3_conn *)ref->user_data;
  return conn != NULL ? conn->qconn : NULL;
}

static void h3_stream_free(h3_stream *stream) {
  if (stream == NULL) return;
  free(stream->method);
  free(stream->scheme);
  free(stream->authority);
  free(stream->path);
  free(stream->headers);
  free(stream->body);
  free(stream->resp_body);
  free(stream);
}

static h3_stream *h3_stream_find(h3_conn *conn, int64_t id) {
  h3_stream *stream = NULL;
  for (stream = conn->streams; stream != NULL; stream = stream->next) {
    if (stream->id == id) return stream;
  }
  return NULL;
}

static h3_stream *h3_stream_new(h3_conn *conn, int64_t id) {
  h3_stream *stream = (h3_stream *)calloc(1, sizeof(*stream));
  if (stream == NULL) return NULL;
  stream->id = id;
  stream->conn = conn;
  stream->content_length = -1;
  stream->next = conn->streams;
  conn->streams = stream;
  return stream;
}

static void h3_stream_remove(h3_conn *conn, h3_stream *stream) {
  h3_stream **link = &conn->streams;
  while (*link != NULL && *link != stream) link = &(*link)->next;
  if (*link != NULL) *link = stream->next;
}

static int h3_set_str(char **dest, const unsigned char *base, size_t len) {
  char *copy = (char *)malloc(len + 1);
  if (copy == NULL) return 0;
  memcpy(copy, base, len);
  copy[len] = '\0';
  free(*dest);
  *dest = copy;
  return 1;
}

static int h3_headers_append(h3_stream *stream, const char *name, size_t nlen,
                             const char *value, size_t vlen) {
  size_t need = stream->headers_len + nlen + vlen + 4;
  if (need + 1 > stream->headers_cap) {
    size_t cap = stream->headers_cap == 0 ? 512 : stream->headers_cap * 2;
    char *grown = NULL;
    while (cap < need + 1) cap *= 2;
    grown = (char *)realloc(stream->headers, cap);
    if (grown == NULL) return 0;
    stream->headers = grown;
    stream->headers_cap = cap;
  }
  memcpy(stream->headers + stream->headers_len, name, nlen);
  stream->headers[stream->headers_len + nlen] = ':';
  stream->headers[stream->headers_len + nlen + 1] = ' ';
  memcpy(stream->headers + stream->headers_len + nlen + 2, value, vlen);
  stream->headers[stream->headers_len + nlen + 2 + vlen] = '\r';
  stream->headers[stream->headers_len + nlen + 3 + vlen] = '\n';
  stream->headers_len = need;
  stream->headers[need] = '\0';
  return 1;
}

static int h3_body_append(h3_stream *stream, const unsigned char *data,
                          size_t len, size_t max_body) {
  if (stream->invalid || stream->body_too_large) return 1;
  if (stream->body_len + len > max_body) {
    stream->body_too_large = 1;
    return 1;
  }
  if (stream->body_len + len > stream->body_cap) {
    size_t cap = stream->body_cap == 0 ? 4096 : stream->body_cap * 2;
    unsigned char *grown = NULL;
    while (cap < stream->body_len + len) cap *= 2;
    grown = (unsigned char *)realloc(stream->body, cap);
    if (grown == NULL) return 0;
    stream->body = grown;
    stream->body_cap = cap;
  }
  memcpy(stream->body + stream->body_len, data, len);
  stream->body_len += len;
  return 1;
}

static int h3_queue_push(h3_conn *conn, h3_stream *stream) {
  if (conn->queue_len == conn->queue_cap) {
    size_t cap = conn->queue_cap == 0 ? 16 : conn->queue_cap * 2;
    h3_stream **grown = (h3_stream **)realloc(conn->queue, cap * sizeof(*grown));
    if (grown == NULL) return 0;
    conn->queue = grown;
    conn->queue_cap = cap;
  }
  conn->queue[conn->queue_len++] = stream;
  return 1;
}

static void h3_log_ssl(const char *where) {
  unsigned long error = ERR_get_error();
  if (error != 0) {
    char buffer[256];
    ERR_error_string_n(error, buffer, sizeof(buffer));
    fprintf(stderr, "tinta h3: %s: %s\n", where, buffer);
  }
}

static void h3_log_q(const char *where, int rv) {
  if (rv != 0)
    fprintf(stderr, "tinta h3: %s: %s\n", where, ngtcp2_strerror(rv));
}

static void h3_log_h(const char *where, int rv) {
  if (rv != 0)
    fprintf(stderr, "tinta h3: %s: %s\n", where, nghttp3_strerror(rv));
}

static int h3_send_packet(h3_server *server, h3_conn *conn,
                          const unsigned char *data, size_t len) {
  ssize_t written = 0;
  if (server == NULL || conn == NULL || data == NULL || len == 0) return 0;
  written = sendto(server->fd, data, len, 0, (const struct sockaddr *)&conn->remote,
                   conn->remote_len);
  if (written < 0 && errno != EAGAIN && errno != EWOULDBLOCK) return 0;
  return 1;
}

/* ------------------------------- nghttp3 -------------------------------- */

/* Los callbacks reales se declaran antes de setup para poder inicializarlos. */
static int h3_cb_acked(nghttp3_conn *httpconn, int64_t stream_id,
                       uint64_t datalen, void *user_data,
                       void *stream_user_data);
static int h3_cb_recv_data(nghttp3_conn *httpconn, int64_t stream_id,
                           const uint8_t *data, size_t datalen,
                           void *user_data, void *stream_user_data);
static int h3_cb_deferred(nghttp3_conn *httpconn, int64_t stream_id,
                          size_t consumed, void *user_data,
                          void *stream_user_data);
static int h3_cb_begin_headers(nghttp3_conn *httpconn, int64_t stream_id,
                               void *user_data, void *stream_user_data);
static int h3_cb_recv_header(nghttp3_conn *httpconn, int64_t stream_id,
                             int32_t token, nghttp3_rcbuf *name,
                             nghttp3_rcbuf *value, uint8_t flags,
                             void *user_data, void *stream_user_data);
static int h3_cb_end_headers(nghttp3_conn *httpconn, int64_t stream_id,
                             int fin, void *user_data,
                             void *stream_user_data);
static int h3_cb_end_stream(nghttp3_conn *httpconn, int64_t stream_id,
                            void *user_data, void *stream_user_data);

static const nghttp3_callbacks h3_callbacks = {
    .acked_stream_data = h3_cb_acked,
    .recv_data = h3_cb_recv_data,
    .deferred_consume = h3_cb_deferred,
    .begin_headers = h3_cb_begin_headers,
    .recv_header = h3_cb_recv_header,
    .end_headers = h3_cb_end_headers,
    .end_stream = h3_cb_end_stream,
};

static int h3_setup_httpconn_real(h3_conn *conn) {
  nghttp3_settings settings;
  const ngtcp2_transport_params *params = NULL;
  int64_t ctrl = -1;
  int64_t qpack_enc = -1;
  int64_t qpack_dec = -1;
  if (conn->httpconn != NULL) return 1;
  if (ngtcp2_conn_get_streams_uni_left2(conn->qconn) < 3) return 0;
  nghttp3_settings_default(&settings);
  settings.max_field_section_size = conn->server->max_header > 1024 * 1024
                                        ? (uint64_t)conn->server->max_header +
                                              64 * 1024
                                        : 1024 * 1024;
  settings.qpack_max_dtable_capacity = 4096;
  settings.qpack_encoder_max_dtable_capacity = 4096;
  settings.qpack_blocked_streams = 100;
  if (nghttp3_conn_server_new(&conn->httpconn, &h3_callbacks, &settings,
                              nghttp3_mem_default(), conn) != 0)
    return 0;
  params = ngtcp2_conn_get_local_transport_params2(conn->qconn);
  nghttp3_conn_set_max_client_streams_bidi(conn->httpconn,
                                           params->initial_max_streams_bidi);
  if (ngtcp2_conn_open_uni_stream(conn->qconn, &ctrl, NULL) != 0) return 0;
  if (nghttp3_conn_bind_control_stream(conn->httpconn, ctrl) != 0) return 0;
  if (ngtcp2_conn_open_uni_stream(conn->qconn, &qpack_enc, NULL) != 0) return 0;
  if (ngtcp2_conn_open_uni_stream(conn->qconn, &qpack_dec, NULL) != 0) return 0;
  if (nghttp3_conn_bind_qpack_streams(conn->httpconn, qpack_enc, qpack_dec) != 0)
    return 0;
  return 1;
}

static int h3_write_streams(h3_server *server, h3_conn *conn) {
  unsigned char buffer[H3_MAX_UDP];
  int packets = 0;
  int iteration = 0;
  for (iteration = 0; iteration < 512; iteration++) {
    int64_t stream_id = -1;
    int fin = 0;
    nghttp3_vec vec[16];
    nghttp3_ssize vec_count = 0;
    ngtcp2_ssize data_len = 0;
    ngtcp2_ssize written = 0;
    ngtcp2_path_storage path;
    ngtcp2_pkt_info packet_info;
    uint32_t flags = NGTCP2_WRITE_STREAM_FLAG_MORE |
                     NGTCP2_WRITE_STREAM_FLAG_PADDING;
    ngtcp2_path_storage_zero(&path);
    memset(&packet_info, 0, sizeof(packet_info));
    if (conn->httpconn != NULL && ngtcp2_conn_get_max_data_left2(conn->qconn)) {
      vec_count =
          nghttp3_conn_writev_stream(conn->httpconn, &stream_id, &fin, vec, 16);
      if (vec_count < 0) {
        h3_log_h("writev_stream", (int)vec_count);
        return -1;
      }
    }
    if (fin) flags |= NGTCP2_WRITE_STREAM_FLAG_FIN;
    written = ngtcp2_conn_writev_stream(
        conn->qconn, &path.path, &packet_info, buffer, sizeof(buffer), &data_len,
        flags, stream_id, (const ngtcp2_vec *)vec, (size_t)vec_count, h3_now_ns());
    if (written < 0) {
      if (written == NGTCP2_ERR_STREAM_DATA_BLOCKED) {
        nghttp3_conn_block_stream(conn->httpconn, stream_id);
        continue;
      }
      if (written == NGTCP2_ERR_STREAM_SHUT_WR) {
        nghttp3_conn_shutdown_stream_write(conn->httpconn, stream_id);
        continue;
      }
      if (written == NGTCP2_ERR_WRITE_MORE) {
        if (data_len >= 0 && conn->httpconn != NULL)
          h3_log_h("add_write_offset",
                   nghttp3_conn_add_write_offset(conn->httpconn, stream_id,
                                                 (size_t)data_len));
        continue;
      }
      h3_log_q("writev_stream", (int)written);
      return -1;
    }
    if (data_len >= 0 && conn->httpconn != NULL) {
      int rv = nghttp3_conn_add_write_offset(conn->httpconn, stream_id,
                                             (size_t)data_len);
      if (rv != 0) {
        h3_log_h("add_write_offset", rv);
        return -1;
      }
    }
    if (written == 0) break;
    if (!h3_send_packet(server, conn, buffer, (size_t)written)) return -1;
    packets++;
  }
  return packets;
}

/* ------------------------------ callbacks -------------------------------- */

static int h3_cb_recv_data(nghttp3_conn *httpconn, int64_t stream_id,
                           const uint8_t *data, size_t datalen,
                           void *user_data, void *stream_user_data) {
  h3_stream *stream = (h3_stream *)stream_user_data;
  (void)httpconn;
  (void)user_data;
  if (stream == NULL) return 0;
  if (!h3_body_append(stream, data, datalen, stream->conn->server->max_body))
    return NGHTTP3_ERR_NOMEM;
  ngtcp2_conn_extend_max_stream_offset(stream->conn->qconn, stream_id, datalen);
  ngtcp2_conn_extend_max_offset(stream->conn->qconn, datalen);
  return 0;
}

static int h3_cb_begin_headers(nghttp3_conn *httpconn, int64_t stream_id,
                               void *user_data, void *stream_user_data) {
  h3_conn *conn = (h3_conn *)user_data;
  h3_stream *stream = (h3_stream *)stream_user_data;
  if (stream == NULL) {
    stream = h3_stream_new(conn, stream_id);
    if (stream == NULL) return NGHTTP3_ERR_NOMEM;
    nghttp3_conn_set_stream_user_data(httpconn, stream_id, stream);
  }
  return 0;
}

static int h3_header_forbidden(const char *name, size_t len) {
  static const char *const forbidden[] = {"connection",
                                          "proxy-connection",
                                          "keep-alive",
                                          "transfer-encoding",
                                          "upgrade"};
  size_t index = 0;
  for (index = 0; index < sizeof(forbidden) / sizeof(forbidden[0]); index++) {
    if (strlen(forbidden[index]) == len &&
        memcmp(forbidden[index], name, len) == 0)
      return 1;
  }
  return 0;
}

static int h3_cb_recv_header(nghttp3_conn *httpconn, int64_t stream_id,
                             int32_t token, nghttp3_rcbuf *name,
                             nghttp3_rcbuf *value, uint8_t flags,
                             void *user_data, void *stream_user_data) {
  h3_stream *stream = (h3_stream *)stream_user_data;
  nghttp3_vec name_buf;
  nghttp3_vec value_buf;
  const char *name_text = NULL;
  const char *value_text = NULL;
  size_t total = 0;
  (void)httpconn;
  (void)stream_id;
  (void)flags;
  (void)user_data;
  if (stream == NULL) return 0;
  name_buf = nghttp3_rcbuf_get_buf(name);
  value_buf = nghttp3_rcbuf_get_buf(value);
  name_text = (const char *)name_buf.base;
  value_text = (const char *)value_buf.base;
  total = stream->headers_len + name_buf.len + value_buf.len + 4;
  if (total > stream->conn->server->max_header) {
    stream->header_too_large = 1;
    stream->invalid = 1;
    return 0;
  }
  switch (token) {
  case NGHTTP3_QPACK_TOKEN__METHOD:
    if (stream->method != NULL || value_buf.len == 0) stream->invalid = 1;
    if (!h3_set_str(&stream->method, value_buf.base, value_buf.len))
      return NGHTTP3_ERR_NOMEM;
    return 0;
  case NGHTTP3_QPACK_TOKEN__SCHEME:
    if (stream->scheme != NULL) stream->invalid = 1;
    if (!h3_set_str(&stream->scheme, value_buf.base, value_buf.len))
      return NGHTTP3_ERR_NOMEM;
    return 0;
  case NGHTTP3_QPACK_TOKEN__AUTHORITY:
    if (stream->authority != NULL) stream->invalid = 1;
    if (!h3_set_str(&stream->authority, value_buf.base, value_buf.len))
      return NGHTTP3_ERR_NOMEM;
    return 0;
  case NGHTTP3_QPACK_TOKEN__PATH:
    if (stream->path != NULL) stream->invalid = 1;
    if (!h3_set_str(&stream->path, value_buf.base, value_buf.len))
      return NGHTTP3_ERR_NOMEM;
    return 0;
  default:
    break;
  }
  if (name_buf.len > 0 && name_text[0] == ':') {
    stream->invalid = 1;
    return 0;
  }
  if (h3_header_forbidden(name_text, name_buf.len)) {
    stream->invalid = 1;
    return 0;
  }
  if (name_buf.len == 2 && memcmp(name_text, "te", 2) == 0) {
    if (!(value_buf.len == 8 && memcmp(value_text, "trailers", 8) == 0))
      stream->invalid = 1;
  }
  if (name_buf.len == 14 && memcmp(name_text, "content-length", 14) == 0) {
    char number[32];
    char *end = NULL;
    long long parsed = 0;
    if (stream->has_content_length || value_buf.len >= sizeof(number)) {
      stream->invalid = 1;
      return 0;
    }
    memcpy(number, value_text, value_buf.len);
    number[value_buf.len] = '\0';
    parsed = strtoll(number, &end, 10);
    if (end == number || *end != '\0' || parsed < 0) {
      stream->invalid = 1;
      return 0;
    }
    stream->content_length = parsed;
    stream->has_content_length = 1;
  }
  if (!h3_headers_append(stream, name_text, name_buf.len, value_text,
                         value_buf.len))
    return NGHTTP3_ERR_NOMEM;
  return 0;
}

static int h3_cb_end_headers(nghttp3_conn *httpconn, int64_t stream_id, int fin,
                             void *user_data, void *stream_user_data) {
  h3_stream *stream = (h3_stream *)stream_user_data;
  (void)httpconn;
  (void)stream_id;
  (void)fin;
  (void)user_data;
  if (stream == NULL) return 0;
  stream->headers_done = 1;
  if (stream->method == NULL || stream->scheme == NULL ||
      stream->path == NULL || stream->authority == NULL)
    stream->invalid = 1;
  if (stream->scheme != NULL && strcmp(stream->scheme, "https") != 0)
    stream->invalid = 1;
  if (stream->path != NULL && stream->path[0] != '/' &&
      strcmp(stream->path, "*") != 0)
    stream->invalid = 1;
  if (stream->method != NULL && strcmp(stream->method, "CONNECT") == 0)
    stream->invalid = 1;
  return 0;
}

static int h3_cb_end_stream(nghttp3_conn *httpconn, int64_t stream_id,
                            void *user_data, void *stream_user_data) {
  h3_stream *stream = (h3_stream *)stream_user_data;
  (void)httpconn;
  (void)stream_id;
  (void)user_data;
  if (stream == NULL) return 0;
  stream->complete = 1;
  if (!stream->headers_done) stream->invalid = 1;
  if (stream->has_content_length && !stream->body_too_large &&
      (int64_t)stream->body_len != stream->content_length)
    stream->invalid = 1;
  if (!stream->reported) {
    stream->reported = 1;
    if (!h3_queue_push(stream->conn, stream)) return NGHTTP3_ERR_NOMEM;
  }
  return 0;
}

static int h3_cb_acked(nghttp3_conn *httpconn, int64_t stream_id,
                       uint64_t datalen, void *user_data,
                       void *stream_user_data) {
  (void)httpconn;
  (void)stream_id;
  (void)datalen;
  (void)user_data;
  (void)stream_user_data;
  return 0;
}

static int h3_cb_deferred(nghttp3_conn *httpconn, int64_t stream_id,
                          size_t consumed, void *user_data,
                          void *stream_user_data) {
  h3_conn *conn = (h3_conn *)user_data;
  (void)httpconn;
  (void)stream_user_data;
  ngtcp2_conn_extend_max_stream_offset(conn->qconn, stream_id, consumed);
  ngtcp2_conn_extend_max_offset(conn->qconn, consumed);
  return 0;
}

/* ------------------------------- ngtcp2 ---------------------------------- */

static int h3_q_recv_stream_data(ngtcp2_conn *qconn, uint32_t flags,
                                 int64_t stream_id, uint64_t offset,
                                 const uint8_t *data, size_t datalen,
                                 void *user_data, void *stream_user_data) {
  h3_conn *conn = (h3_conn *)user_data;
  nghttp3_ssize consumed = 0;
  (void)offset;
  (void)stream_user_data;
  if (conn->httpconn == NULL) return 0;
  consumed = nghttp3_conn_read_stream2(
      conn->httpconn, stream_id, data, datalen,
      (flags & NGTCP2_STREAM_DATA_FLAG_FIN) != 0,
      (nghttp3_tstamp)h3_now_ns());
  if (consumed < 0) {
    h3_log_h("read_stream2", (int)consumed);
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
  ngtcp2_conn_extend_max_stream_offset(qconn, stream_id, (uint64_t)consumed);
  ngtcp2_conn_extend_max_offset(qconn, (uint64_t)consumed);
  return 0;
}

static int h3_q_acked_stream_data(ngtcp2_conn *qconn, int64_t stream_id,
                                  uint64_t offset, uint64_t datalen,
                                  void *user_data, void *stream_user_data) {
  h3_conn *conn = (h3_conn *)user_data;
  (void)qconn;
  (void)offset;
  (void)stream_user_data;
  if (conn->httpconn != NULL) {
    int rv = nghttp3_conn_add_ack_offset(conn->httpconn, stream_id, datalen);
    if (rv != 0 && rv != NGHTTP3_ERR_STREAM_NOT_FOUND) return -1;
  }
  return 0;
}

static int h3_q_stream_open(ngtcp2_conn *qconn, int64_t stream_id,
                            void *user_data) {
  (void)qconn;
  (void)stream_id;
  (void)user_data;
  return 0;
}

static int h3_q_stream_close(ngtcp2_conn *qconn, uint32_t flags,
                             int64_t stream_id, uint64_t rx_error,
                             uint64_t tx_error, void *user_data,
                             void *stream_user_data) {
  h3_conn *conn = (h3_conn *)user_data;
  h3_stream *stream = (h3_stream *)stream_user_data;
  (void)flags;
  (void)rx_error;
  (void)tx_error;
  if (conn->httpconn != NULL) {
    int rv = nghttp3_conn_close_stream2(conn->httpconn,
                                        NGHTTP3_STREAM_CLOSE_FLAG_NONE,
                                        stream_id, 0, 0);
    if (rv != 0 && rv != NGHTTP3_ERR_STREAM_NOT_FOUND)
      h3_log_h("close_stream2", rv);
  }
  if (stream != NULL) {
    h3_stream_remove(conn, stream);
    h3_stream_free(stream);
  }
  (void)qconn;
  return 0;
}

static int h3_q_stream_reset(ngtcp2_conn *qconn, int64_t stream_id,
                             uint64_t final_size, uint64_t app_error,
                             void *user_data, void *stream_user_data) {
  (void)qconn;
  (void)stream_id;
  (void)final_size;
  (void)app_error;
  (void)user_data;
  (void)stream_user_data;
  return 0;
}

static int h3_q_stream_stop_sending(ngtcp2_conn *qconn, int64_t stream_id,
                                    uint64_t app_error, void *user_data,
                                    void *stream_user_data) {
  (void)qconn;
  (void)stream_id;
  (void)app_error;
  (void)user_data;
  (void)stream_user_data;
  return 0;
}

static int h3_q_extend_max_streams(ngtcp2_conn *qconn, uint64_t max_streams,
                                   void *user_data) {
  h3_conn *conn = (h3_conn *)user_data;
  (void)qconn;
  if (conn->httpconn != NULL)
    nghttp3_conn_set_max_client_streams_bidi(conn->httpconn, max_streams);
  return 0;
}

static int h3_q_extend_max_stream_data(ngtcp2_conn *qconn, int64_t stream_id,
                                       uint64_t max_data, void *user_data,
                                       void *stream_user_data) {
  h3_conn *conn = (h3_conn *)user_data;
  (void)qconn;
  (void)max_data;
  (void)stream_user_data;
  if (conn->httpconn != NULL) {
    int rv = nghttp3_conn_unblock_stream(conn->httpconn, stream_id);
    if (rv != 0 && rv != NGHTTP3_ERR_STREAM_NOT_FOUND) return -1;
  }
  return 0;
}

static int h3_q_recv_tx_key(ngtcp2_conn *qconn, ngtcp2_encryption_level level,
                            void *user_data) {
  h3_conn *conn = (h3_conn *)user_data;
  (void)qconn;
  if (level != NGTCP2_ENCRYPTION_LEVEL_1RTT) return 0;
  if (!h3_setup_httpconn_real(conn)) return NGTCP2_ERR_CALLBACK_FAILURE;
  return 0;
}

static void h3_q_rand(uint8_t *dest, size_t destlen,
                      const ngtcp2_rand_ctx *rand_ctx) {
  (void)rand_ctx;
  if (RAND_bytes(dest, (int)destlen) != 1) abort();
}

static int h3_q_new_cid(ngtcp2_conn *qconn, ngtcp2_cid *cid,
                        ngtcp2_stateless_reset_token *token, size_t cidlen,
                        void *user_data) {
  h3_conn *conn = (h3_conn *)user_data;
  (void)qconn;
  if (cidlen > NGTCP2_MAX_CIDLEN || conn->cid_count >= H3_MAX_CIDS)
    return NGTCP2_ERR_CALLBACK_FAILURE;
  if (RAND_bytes(cid->data, (int)cidlen) != 1)
    return NGTCP2_ERR_CALLBACK_FAILURE;
  cid->datalen = cidlen;
  memset(token, 0, sizeof(*token));
  conn->cids[conn->cid_count++].cid = *cid;
  return 0;
}

static int h3_q_remove_cid(ngtcp2_conn *qconn, const ngtcp2_cid *cid,
                           void *user_data) {
  h3_conn *conn = (h3_conn *)user_data;
  size_t index = 0;
  (void)qconn;
  for (index = 0; index < conn->cid_count; index++) {
    if (conn->cids[index].cid.datalen == cid->datalen &&
        memcmp(conn->cids[index].cid.data, cid->data, cid->datalen) == 0) {
      conn->cids[index] = conn->cids[--conn->cid_count];
      break;
    }
  }
  return 0;
}

static int h3_q_update_key(ngtcp2_conn *qconn, uint8_t *rx_secret,
                           uint8_t *tx_secret,
                           ngtcp2_crypto_aead_ctx *rx_aead_ctx, uint8_t *rx_iv,
                           ngtcp2_crypto_aead_ctx *tx_aead_ctx, uint8_t *tx_iv,
                           const uint8_t *current_rx_secret,
                           const uint8_t *current_tx_secret, size_t secretlen,
                           void *user_data) {
  uint8_t rx_key[64];
  uint8_t tx_key[64];
  (void)user_data;
  if (ngtcp2_crypto_update_key(qconn, rx_secret, tx_secret, rx_aead_ctx, rx_key,
                               rx_iv, tx_aead_ctx, tx_key, tx_iv,
                               current_rx_secret, current_tx_secret,
                               secretlen) != 0)
    return NGTCP2_ERR_CALLBACK_FAILURE;
  return 0;
}

static int h3_q_handshake_completed(ngtcp2_conn *qconn, void *user_data) {
  (void)qconn;
  (void)user_data;
  return 0;
}

static const ngtcp2_callbacks h3_qcallbacks = {
    .recv_client_initial = ngtcp2_crypto_recv_client_initial_cb,
    .recv_crypto_data = ngtcp2_crypto_recv_crypto_data_cb,
    .handshake_completed = h3_q_handshake_completed,
    .encrypt = ngtcp2_crypto_encrypt_cb,
    .decrypt = ngtcp2_crypto_decrypt_cb,
    .hp_mask = ngtcp2_crypto_hp_mask_cb,
    .recv_stream_data = h3_q_recv_stream_data,
    .acked_stream_data_offset = h3_q_acked_stream_data,
    .stream_open = h3_q_stream_open,
    .rand = h3_q_rand,
    .remove_connection_id = h3_q_remove_cid,
    .update_key = h3_q_update_key,
    .stream_reset = h3_q_stream_reset,
    .extend_max_remote_streams_bidi = h3_q_extend_max_streams,
    .extend_max_stream_data = h3_q_extend_max_stream_data,
    .delete_crypto_aead_ctx = ngtcp2_crypto_delete_crypto_aead_ctx_cb,
    .delete_crypto_cipher_ctx = ngtcp2_crypto_delete_crypto_cipher_ctx_cb,
    .stream_stop_sending = h3_q_stream_stop_sending,
    .version_negotiation = ngtcp2_crypto_version_negotiation_cb,
    .recv_tx_key = h3_q_recv_tx_key,
    .get_new_connection_id2 = h3_q_new_cid,
    .get_path_challenge_data2 = ngtcp2_crypto_get_path_challenge_data2_cb,
    .stream_close2 = h3_q_stream_close,
};

/* --------------------------- connection setup ---------------------------- */

static h3_conn *h3_conn_new(h3_server *server, const ngtcp2_pkt_hd *header,
                            const ngtcp2_cid *original_dcid,
                            const struct sockaddr_storage *remote,
                            socklen_t remote_len,
                            const struct sockaddr_storage *local,
                            socklen_t local_len) {
  h3_conn *conn = (h3_conn *)calloc(1, sizeof(*conn));
  ngtcp2_cid dcid;
  ngtcp2_cid scid;
  ngtcp2_path path;
  ngtcp2_transport_params params;
  ngtcp2_settings settings;
  uint8_t scid_buf[18];
  if (conn == NULL) return NULL;
  conn->server = server;
  conn->conn_ref.get_conn = h3_get_conn;
  conn->conn_ref.user_data = conn;
  if (header->scid.datalen == 0 || header->scid.datalen > NGTCP2_MAX_CIDLEN)
    goto fail;
  conn->remote = *remote;
  conn->remote_len = remote_len;
  conn->local = *local;
  conn->local_len = local_len;
  dcid = header->scid;
  if (header->dcid.datalen > 0 && header->dcid.datalen <= NGTCP2_MAX_CIDLEN) {
    scid = header->dcid;
  } else {
    if (RAND_bytes(scid_buf, sizeof(scid_buf)) != 1) goto fail;
    ngtcp2_cid_init(&scid, scid_buf, sizeof(scid_buf));
  }
  memset(&path, 0, sizeof(path));
  path.local.addr = (struct sockaddr *)&conn->local;
  path.local.addrlen = local_len;
  path.remote.addr = (struct sockaddr *)&conn->remote;
  path.remote.addrlen = remote_len;
  params = server->params;
  params.original_dcid = *original_dcid;
  params.original_dcid_present = 1;
  params.retry_scid = scid;
  params.retry_scid_present = 1;
  settings = server->settings;
  settings.initial_ts = h3_now_ns();
  if (header->tokenlen > 0) {
    settings.token = header->token;
    settings.tokenlen = header->tokenlen;
    settings.token_type = NGTCP2_TOKEN_TYPE_RETRY;
  }
  if (ngtcp2_conn_server_new(&conn->qconn, &dcid, &scid, &path, header->version,
                             &h3_qcallbacks, &settings, &params, NULL,
                             conn) != 0)
    goto fail;
  conn->cids[0].cid = scid;
  conn->cid_count = 1;
  conn->ssl = SSL_new(server->ssl_ctx);
  if (conn->ssl == NULL) goto fail;
  if (ngtcp2_crypto_ossl_ctx_new(&conn->ossl_ctx, conn->ssl) != 0) goto fail;
  if (ngtcp2_crypto_ossl_configure_server_session(conn->ssl) != 0) goto fail;
  SSL_set_app_data(conn->ssl, &conn->conn_ref);
  SSL_set_accept_state(conn->ssl);
  ngtcp2_conn_set_tls_native_handle(conn->qconn, conn->ossl_ctx);
  conn->next = server->conns;
  server->conns = conn;
  server->connection_count++;
  return conn;
fail:
  if (conn->ssl != NULL) SSL_free(conn->ssl);
  if (conn->ossl_ctx != NULL) ngtcp2_crypto_ossl_ctx_del(conn->ossl_ctx);
  if (conn->qconn != NULL) ngtcp2_conn_del(conn->qconn);
  free(conn);
  return NULL;
}

static void h3_conn_free(h3_server *server, h3_conn *conn) {
  h3_conn **link = &server->conns;
  h3_stream *stream = NULL;
  while (*link != NULL && *link != conn) link = &(*link)->next;
  if (*link != NULL) *link = conn->next;
  if (server->connection_count > 0) server->connection_count--;
  stream = conn->streams;
  while (stream != NULL) {
    h3_stream *next = stream->next;
    h3_stream_free(stream);
    stream = next;
  }
  free(conn->queue);
  if (conn->httpconn != NULL) nghttp3_conn_del(conn->httpconn);
  if (conn->ssl != NULL) {
    SSL_set_app_data(conn->ssl, NULL);
    SSL_free(conn->ssl);
  }
  if (conn->ossl_ctx != NULL) ngtcp2_crypto_ossl_ctx_del(conn->ossl_ctx);
  if (conn->qconn != NULL) ngtcp2_conn_del(conn->qconn);
  free(conn);
}

static h3_conn *h3_find_conn(h3_server *server, const uint8_t *dcid,
                             size_t dcid_len) {
  h3_conn *conn = NULL;
  for (conn = server->conns; conn != NULL; conn = conn->next) {
    size_t index = 0;
    for (index = 0; index < conn->cid_count; index++) {
      if (conn->cids[index].cid.datalen == dcid_len &&
          memcmp(conn->cids[index].cid.data, dcid, dcid_len) == 0)
        return conn;
    }
  }
  return NULL;
}

static int h3_send_retry(h3_server *server, const ngtcp2_pkt_hd *header,
                         const struct sockaddr_storage *remote,
                         socklen_t remote_len) {
  uint8_t scid_buf[18];
  uint8_t token_buf[NGTCP2_CRYPTO_MAX_RETRY_TOKENLEN2];
  uint8_t packet[NGTCP2_MAX_UDP_PAYLOAD_SIZE];
  ngtcp2_cid scid;
  ngtcp2_ssize token_len = 0;
  ngtcp2_ssize packet_len = 0;
  if (RAND_bytes(scid_buf, sizeof(scid_buf)) != 1) return 0;
  ngtcp2_cid_init(&scid, scid_buf, sizeof(scid_buf));
  token_len = ngtcp2_crypto_generate_retry_token2(
      token_buf, server->static_secret, sizeof(server->static_secret),
      header->version, (ngtcp2_sockaddr *)remote, remote_len, &scid,
      &header->dcid, (ngtcp2_tstamp)h3_wall_ns());
  if (token_len < 0) return 0;
  packet_len = ngtcp2_crypto_write_retry(
      packet, sizeof(packet), header->version, &header->scid, &scid,
      &header->dcid, token_buf, (size_t)token_len);
  if (packet_len < 0) return 0;
  return sendto(server->fd, packet, (size_t)packet_len, 0,
                (const struct sockaddr *)remote, remote_len) >= 0;
}

static int h3_send_connection_close(h3_server *server, h3_conn *conn,
                                    uint64_t app_error) {
  uint8_t packet[H3_MAX_UDP];
  ngtcp2_path_storage path;
  ngtcp2_pkt_info packet_info;
  ngtcp2_ccerr ccerr;
  ngtcp2_ssize written = 0;
  ngtcp2_path_storage_zero(&path);
  memset(&packet_info, 0, sizeof(packet_info));
  ngtcp2_ccerr_default(&ccerr);
  ngtcp2_ccerr_set_application_error(&ccerr, app_error, NULL, 0);
  written = ngtcp2_conn_write_connection_close(
      conn->qconn, &path.path, &packet_info, packet, sizeof(packet), &ccerr,
      h3_now_ns());
  if (written > 0) h3_send_packet(server, conn, packet, (size_t)written);
  return 1;
}

/* ------------------------------- response -------------------------------- */

static nghttp3_ssize h3_resp_read(nghttp3_conn *httpconn, int64_t stream_id,
                                  nghttp3_vec *vec, size_t veccnt,
                                  uint32_t *pflags, void *user_data,
                                  void *stream_user_data) {
  h3_stream *stream = (h3_stream *)stream_user_data;
  (void)httpconn;
  (void)stream_id;
  (void)veccnt;
  (void)user_data;
  if (stream == NULL || stream->eof_sent || stream->resp_len == 0) {
    *pflags |= NGHTTP3_DATA_FLAG_EOF;
    return 0;
  }
  stream->eof_sent = 1;
  vec[0].base = stream->resp_body;
  vec[0].len = stream->resp_len;
  *pflags |= NGHTTP3_DATA_FLAG_EOF;
  return 1;
}

static int h3_is_connection_forbidden(const char *name, size_t len) {
  static const char *const names[] = {"connection", "proxy-connection",
                                      "keep-alive", "transfer-encoding",
                                      "upgrade"};
  size_t index = 0;
  for (index = 0; index < sizeof(names) / sizeof(names[0]); index++) {
    if (strlen(names[index]) == len && memcmp(names[index], name, len) == 0)
      return 1;
  }
  return 0;
}

static int h3_process_packet(h3_server *server, const unsigned char *packet,
                             size_t packet_len,
                             const struct sockaddr_storage *remote,
                             socklen_t remote_len,
                             const struct sockaddr_storage *local,
                             socklen_t local_len);

static int h3_conn_owned(h3_server *server, h3_conn *conn) {
  h3_conn *item = NULL;
  if (server == NULL || conn == NULL) return 0;
  for (item = server->conns; item != NULL; item = item->next) {
    if (item == conn) return 1;
  }
  return 0;
}

static int h3_conn_alive(h3_server *server, h3_conn *conn) {
  h3_conn *item = NULL;
  for (item = server->conns; item != NULL; item = item->next) {
    if (item == conn) return !conn->closed;
  }
  return 0;
}

static tinta_h3_status h3_respond_internal(h3_server *server, h3_conn *conn,
                                           h3_stream *stream, int status,
                                           const char *headers,
                                           size_t headers_len,
                                           const char *body, size_t body_len,
                                           int send_body, int timeout_ms) {
  nghttp3_nv *nva = NULL;
  size_t capacity = 2;
  size_t nvlen = 0;
  size_t index = 0;
  size_t budget = 0;
  uint64_t deadline = 0;
  char status_text[8];
  char length_text[32];
  int has_length = 0;
  int result = TINTA_H3_OK;
  if (server == NULL || conn == NULL || stream == NULL || conn->httpconn == NULL)
    return h3_error(TINTA_H3_CLOSED);
  if (stream->responded) return h3_error(TINTA_H3_PROTOCOL);
  if (headers_len > H3_MAX_RESPONSE_HEADERS || body_len > server->max_body)
    return h3_error(TINTA_H3_INVALID_ARGUMENT);
  for (index = 0; index < headers_len;) {
    size_t end = index;
    while (end + 1 < headers_len &&
           !(headers[end] == '\r' && headers[end + 1] == '\n'))
      end++;
    if (end + 1 >= headers_len) break;
    if (end > index) capacity++;
    index = end + 2;
  }
  nva = (nghttp3_nv *)calloc(capacity, sizeof(*nva));
  if (nva == NULL) return h3_error(TINTA_H3_IO_FAILURE);
  snprintf(status_text, sizeof(status_text), "%d", status);
  nva[nvlen].name = (uint8_t *)":status";
  nva[nvlen].value = (uint8_t *)status_text;
  nva[nvlen].namelen = 7;
  nva[nvlen].valuelen = strlen(status_text);
  nva[nvlen].flags = NGHTTP3_NV_FLAG_NONE;
  nvlen++;
  for (index = 0; index < headers_len;) {
    size_t end = index;
    size_t colon = index;
    size_t value_start = 0;
    int found_colon = 0;
    while (end + 1 < headers_len &&
           !(headers[end] == '\r' && headers[end + 1] == '\n'))
      end++;
    if (end + 1 >= headers_len) break;
    if (end == index) {
      index = end + 2;
      continue;
    }
    for (colon = index; colon < end; colon++) {
      if (headers[colon] == ':') {
        found_colon = 1;
        break;
      }
    }
    if (!found_colon || colon == index) {
      free(nva);
      return h3_error(TINTA_H3_INVALID_ARGUMENT);
    }
    value_start = colon + 1;
    while (value_start < end &&
           (headers[value_start] == ' ' || headers[value_start] == '\t'))
      value_start++;
    if (headers[index] == ':' ||
        h3_is_connection_forbidden(headers + index, colon - index)) {
      index = end + 2;
      continue;
    }
    if (colon - index == 14 && memcmp(headers + index, "content-length", 14) == 0)
      has_length = 1;
    nva[nvlen].name = (uint8_t *)(headers + index);
    nva[nvlen].namelen = colon - index;
    nva[nvlen].value = (uint8_t *)(headers + value_start);
    nva[nvlen].valuelen = end - value_start;
    nva[nvlen].flags = NGHTTP3_NV_FLAG_NONE;
    nvlen++;
    index = end + 2;
  }
  if (send_body && !has_length) {
    snprintf(length_text, sizeof(length_text), "%zu", body_len);
    nva[nvlen].name = (uint8_t *)"content-length";
    nva[nvlen].value = (uint8_t *)length_text;
    nva[nvlen].namelen = 14;
    nva[nvlen].valuelen = strlen(length_text);
    nva[nvlen].flags = NGHTTP3_NV_FLAG_NONE;
    nvlen++;
  }
  free(stream->resp_body);
  stream->resp_body = NULL;
  stream->resp_len = 0;
  stream->eof_sent = 0;
  if (send_body && body_len > 0) {
    stream->resp_body = (unsigned char *)malloc(body_len);
    if (stream->resp_body == NULL) {
      free(nva);
      return h3_error(TINTA_H3_IO_FAILURE);
    }
    memcpy(stream->resp_body, body, body_len);
    stream->resp_len = body_len;
  }
  {
    nghttp3_data_reader reader;
    memset(&reader, 0, sizeof(reader));
    reader.read_data = h3_resp_read;
    result = nghttp3_conn_submit_response(
        conn->httpconn, stream->id, nva, nvlen,
        (send_body && body_len > 0) ? &reader : NULL);
  }
  free(nva);
  if (result != 0) {
    h3_log_h("submit_response", result);
    return h3_error(TINTA_H3_PROTOCOL);
  }
  stream->responded = 1;
  stream->send_body = send_body;
  if (h3_write_streams(server, conn) < 0) return h3_error(TINTA_H3_IO_FAILURE);
  if (timeout_ms < 0) timeout_ms = 0;
  if (timeout_ms > H3_MAX_TIMEOUT) timeout_ms = H3_MAX_TIMEOUT;
  deadline = h3_now_ns() + (uint64_t)timeout_ms * 1000000ull;
  while (!nghttp3_conn_is_stream_flushed(conn->httpconn, stream->id)) {
    if (h3_now_ns() >= deadline) break;
    h3_write_streams(server, conn);
    if (conn->closed) return h3_error(TINTA_H3_CLOSED);
    {
      struct pollfd fd;
      uint64_t now = h3_now_ns();
      uint64_t until = deadline;
      uint64_t expiry = ngtcp2_conn_get_expiry2(conn->qconn);
      int wait = 0;
      unsigned char packet[H3_MAX_UDP];
      ssize_t received = 0;
      fd.fd = server->fd;
      fd.events = POLLIN;
      fd.revents = 0;
      if (expiry != UINT64_MAX && expiry < until) until = expiry;
      wait = until <= now ? 0 : (int)((until - now) / 1000000ull);
      if (wait > H3_PUMP_SLICE_MS) wait = H3_PUMP_SLICE_MS;
      if (poll(&fd, 1, wait) > 0 && (fd.revents & POLLIN) != 0) {
        struct sockaddr_storage remote;
        struct sockaddr_storage local;
        socklen_t remote_len = sizeof(remote);
        socklen_t local_len = sizeof(local);
        received = recvfrom(server->fd, packet, sizeof(packet), 0,
                             (struct sockaddr *)&remote, &remote_len);
        if (received > 0) {
          getsockname(server->fd, (struct sockaddr *)&local, &local_len);
          h3_process_packet(server, packet, (size_t)received, &remote,
                            remote_len, &local, local_len);
          if (!h3_conn_alive(server, conn)) return h3_error(TINTA_H3_CLOSED);
        }
      }
    }
    if (ngtcp2_conn_handle_expiry(conn->qconn, h3_now_ns()) != 0) {
      conn->closed = 1;
      return h3_error(TINTA_H3_CLOSED);
    }
    budget++;
    if (budget > 100000) break;
  }
  return h3_ok();
}

static tinta_h3_status h3_auto_respond(h3_server *server, h3_conn *conn,
                                       h3_stream *stream) {
  const char *body = "bad request\n";
  size_t body_len = 12;
  int status = 400;
  int send_body = 1;
  if (stream->header_too_large) {
    status = 431;
    body = "request header fields too large\n";
    body_len = 32;
  } else if (stream->body_too_large) {
    status = 413;
    body = "body too large\n";
    body_len = 15;
  }
  if (stream->method != NULL && strcmp(stream->method, "HEAD") == 0)
    send_body = 0;
  return h3_respond_internal(server, conn, stream, status,
                             "content-type: text/plain\r\n", 26, body, body_len,
                             send_body, 1000);
}

/* ------------------------------- event loop ------------------------------ */

static void h3_reap_closed(h3_server *server) {
  h3_conn *conn = server->conns;
  while (conn != NULL) {
    h3_conn *next = conn->next;
    if (conn->closed) {
      h3_send_connection_close(server, conn, NGHTTP3_H3_NO_ERROR);
      h3_conn_free(server, conn);
    }
    conn = next;
  }
}

static void h3_flush_all(h3_server *server) {
  h3_conn *conn = server->conns;
  while (conn != NULL) {
    h3_conn *next = conn->next;
    if (!conn->closed && h3_write_streams(server, conn) < 0) conn->closed = 1;
    conn = next;
  }
}

static int h3_process_packet(h3_server *server, const unsigned char *packet,
                             size_t packet_len,
                             const struct sockaddr_storage *remote,
                             socklen_t remote_len,
                             const struct sockaddr_storage *local,
                             socklen_t local_len) {
  ngtcp2_version_cid version_cid;
  h3_conn *conn = NULL;
  if (ngtcp2_pkt_decode_version_cid(&version_cid, packet, packet_len, 18) != 0)
    return 1;
  conn = h3_find_conn(server, version_cid.dcid, version_cid.dcidlen);
  if (conn == NULL && (packet[0] & 0x80) != 0 && version_cid.scidlen > 0) {
    ngtcp2_pkt_hd header;
    ngtcp2_cid original_dcid;
    if (ngtcp2_accept(&header, packet, packet_len) != 0) return 1;
    if (header.tokenlen == 0) {
      h3_send_retry(server, &header, remote, remote_len);
      return 1;
    }
    if (ngtcp2_crypto_verify_retry_token2(
            &original_dcid, header.token, header.tokenlen, server->static_secret,
            sizeof(server->static_secret), header.version,
            (ngtcp2_sockaddr *)remote, remote_len, &header.dcid,
            (ngtcp2_duration)10 * NGTCP2_SECONDS,
            (ngtcp2_tstamp)h3_wall_ns()) != 0) {
      h3_send_retry(server, &header, remote, remote_len);
      return 1;
    }
    if (server->connection_count >= H3_MAX_CONNECTIONS) return 1;
    conn = h3_conn_new(server, &header, &original_dcid, remote, remote_len,
                       local, local_len);
    if (conn == NULL) return 1;
  }
  if (conn != NULL && !conn->closed) {
    ngtcp2_path path;
    ngtcp2_pkt_info packet_info;
    int rv = 0;
    conn->remote = *remote;
    conn->remote_len = remote_len;
    memset(&path, 0, sizeof(path));
    path.local.addr = (struct sockaddr *)&conn->local;
    path.local.addrlen = conn->local_len;
    path.remote.addr = (struct sockaddr *)&conn->remote;
    path.remote.addrlen = conn->remote_len;
    memset(&packet_info, 0, sizeof(packet_info));
    rv = ngtcp2_conn_read_pkt(conn->qconn, &path, &packet_info, packet,
                              packet_len, h3_now_ns());
    if (rv == NGTCP2_ERR_DRAINING) {
      conn->closed = 1;
    } else if (rv != 0 && rv != NGTCP2_ERR_RETRY) {
      h3_log_q("read_pkt", rv);
      conn->closed = 1;
    } else if (rv == 0) {
      if (h3_write_streams(server, conn) < 0) conn->closed = 1;
    }
  }
  return 1;
}

static int h3_pump(h3_server *server, int wait_ms) {
  struct pollfd fd;
  uint64_t now = h3_now_ns();
  uint64_t next = now + (uint64_t)(wait_ms < 0 ? 0 : wait_ms) * 1000000ull;
  uint64_t expiry = UINT64_MAX;
  int poll_ms = 0;
  h3_conn *conn = NULL;
  h3_flush_all(server);
  h3_reap_closed(server);
  for (conn = server->conns; conn != NULL; conn = conn->next) {
    uint64_t candidate = ngtcp2_conn_get_expiry2(conn->qconn);
    if (candidate != UINT64_MAX && candidate < expiry) expiry = candidate;
  }
  if (expiry < next) next = expiry;
  poll_ms = next <= now ? 0 : (int)((next - now) / 1000000ull);
  fd.fd = server->fd;
  fd.events = POLLIN;
  fd.revents = 0;
  if (poll(&fd, 1, poll_ms) > 0 && (fd.revents & POLLIN) != 0) {
    unsigned char packet[H3_MAX_UDP];
    struct sockaddr_storage remote;
    struct sockaddr_storage local;
    socklen_t remote_len = sizeof(remote);
    socklen_t local_len = sizeof(local);
    ssize_t received = recvfrom(server->fd, packet, sizeof(packet), 0,
                                (struct sockaddr *)&remote, &remote_len);
    if (received > 0) {
      getsockname(server->fd, (struct sockaddr *)&local, &local_len);
      h3_process_packet(server, packet, (size_t)received, &remote, remote_len,
                        &local, local_len);
    }
  }
  now = h3_now_ns();
  conn = server->conns;
  while (conn != NULL) {
    h3_conn *next_conn = conn->next;
    if (!conn->closed) {
      int rv = ngtcp2_conn_handle_expiry(conn->qconn, now);
      if (rv != 0) conn->closed = 1;
    }
    conn = next_conn;
  }
  h3_reap_closed(server);
  h3_flush_all(server);
  h3_reap_closed(server);
  return 1;
}

static h3_stream *h3_pop_event(h3_server *server, h3_conn **out_conn) {
  h3_conn *conn = NULL;
  for (conn = server->conns; conn != NULL; conn = conn->next) {
    while (conn->queue_len > 0) {
      h3_stream *stream = conn->queue[0];
      memmove(conn->queue, conn->queue + 1,
              (conn->queue_len - 1) * sizeof(*conn->queue));
      conn->queue_len--;
      if (stream->invalid || stream->header_too_large ||
          stream->body_too_large) {
        h3_auto_respond(server, conn, stream);
        continue;
      }
      *out_conn = conn;
      return stream;
    }
  }
  return NULL;
}

/* ------------------------------- public API ------------------------------ */

int tinta_h3_available(void) { return 1; }

static SSL_CTX *h3_make_ssl_ctx(const char *certificate, size_t certificate_len,
                                const char *key, size_t key_len) {
  SSL_CTX *ctx = NULL;
  BIO *cert_bio = NULL;
  BIO *key_bio = NULL;
  X509 *leaf = NULL;
  EVP_PKEY *private_key = NULL;
  int loaded_leaf = 0;
  ctx = SSL_CTX_new(TLS_server_method());
  if (ctx == NULL) return NULL;
  if (SSL_CTX_set_min_proto_version(ctx, TLS1_3_VERSION) != 1) goto fail;
  if (SSL_CTX_set_max_proto_version(ctx, TLS1_3_VERSION) != 1) goto fail;
  SSL_CTX_set_max_early_data(ctx, 0);
  cert_bio = BIO_new_mem_buf(certificate, (int)certificate_len);
  if (cert_bio == NULL) goto fail;
  for (;;) {
    X509 *cert = PEM_read_bio_X509(cert_bio, NULL, NULL, NULL);
    if (cert == NULL) break;
    if (!loaded_leaf) {
      if (SSL_CTX_use_certificate(ctx, cert) != 1) {
        X509_free(cert);
        goto fail;
      }
      leaf = cert;
      loaded_leaf = 1;
    } else {
      if (SSL_CTX_add1_chain_cert(ctx, cert) != 1) {
        X509_free(cert);
        goto fail;
      }
      X509_free(cert);
    }
  }
  ERR_clear_error();
  if (!loaded_leaf) goto fail;
  key_bio = BIO_new_mem_buf(key, (int)key_len);
  if (key_bio == NULL) goto fail;
  private_key = PEM_read_bio_PrivateKey(key_bio, NULL, NULL, NULL);
  if (private_key == NULL) goto fail;
  if (SSL_CTX_use_PrivateKey(ctx, private_key) != 1) goto fail;
  if (SSL_CTX_check_private_key(ctx) != 1) goto fail;
  BIO_free(cert_bio);
  BIO_free(key_bio);
  X509_free(leaf);
  EVP_PKEY_free(private_key);
  return ctx;
fail:
  h3_log_ssl("ssl_ctx");
  if (cert_bio != NULL) BIO_free(cert_bio);
  if (key_bio != NULL) BIO_free(key_bio);
  if (leaf != NULL) X509_free(leaf);
  if (private_key != NULL) EVP_PKEY_free(private_key);
  SSL_CTX_free(ctx);
  return NULL;
}

static int h3_alpn_select(SSL *ssl, const unsigned char **out,
                          unsigned char *out_len, const unsigned char *in,
                          unsigned int in_len, void *arg) {
  unsigned int index = 0;
  (void)ssl;
  (void)arg;
  while (index < in_len) {
    unsigned int length = in[index];
    if (index + 1 + length > in_len) break;
    if (length == 2 && memcmp(in + index + 1, "h3", 2) == 0) {
      *out = in + index + 1;
      *out_len = 2;
      return SSL_TLSEXT_ERR_OK;
    }
    index += 1 + length;
  }
  return SSL_TLSEXT_ERR_ALERT_FATAL;
}

static int h3_resolve(const char *host, int port,
                      struct sockaddr_storage *storage, socklen_t *storage_len,
                      int socktype) {
  struct addrinfo hints;
  struct addrinfo *result = NULL;
  struct addrinfo *candidate = NULL;
  char service[16];
  int rv = 0;
  memset(&hints, 0, sizeof(hints));
  hints.ai_family = AF_UNSPEC;
  hints.ai_socktype = socktype;
  hints.ai_flags = AI_NUMERICSERV;
  snprintf(service, sizeof(service), "%d", port);
  rv = getaddrinfo(host, service, &hints, &result);
  if (rv != 0) return 0;
  for (candidate = result; candidate != NULL; candidate = candidate->ai_next) {
    if (candidate->ai_addrlen <= sizeof(*storage)) {
      memset(storage, 0, sizeof(*storage));
      memcpy(storage, candidate->ai_addr, candidate->ai_addrlen);
      *storage_len = (socklen_t)candidate->ai_addrlen;
      freeaddrinfo(result);
      return 1;
    }
  }
  freeaddrinfo(result);
  return 0;
}

tinta_h3_bind_result tinta_h3_server_bind(
    const char *host, size_t host_len, int port, const char *certificate,
    size_t certificate_len, const char *key, size_t key_len, size_t max_header,
    size_t max_body, int max_streams, int idle_timeout_ms,
    int handshake_timeout_ms) {
  tinta_h3_bind_result result;
  h3_server *server = NULL;
  struct sockaddr_storage address;
  socklen_t address_len = 0;
  int fd = -1;
  int one = 1;
  memset(&result, 0, sizeof(result));
  if (host == NULL || host_len == 0 || host_len > H3_MAX_HOST || port < 0 ||
      port > 65535 || certificate == NULL || certificate_len == 0 ||
      certificate_len > H3_MAX_PEM || key == NULL || key_len == 0 ||
      key_len > H3_MAX_PEM || max_header == 0 || max_header > (size_t)16 * 1024 * 1024 ||
      max_body > (size_t)1024 * 1024 * 1024 || max_streams <= 0 ||
      max_streams > 1000 || idle_timeout_ms <= 0 ||
      idle_timeout_ms > H3_MAX_TIMEOUT || handshake_timeout_ms <= 0 ||
      handshake_timeout_ms > H3_MAX_TIMEOUT) {
    result.kind = TINTA_H3_INVALID_ARGUMENT;
    return result;
  }
  if (memchr(host, '\0', host_len) != NULL) {
    result.kind = TINTA_H3_INVALID_ARGUMENT;
    return result;
  }
  h3_install_signal_handlers();
  if (ngtcp2_crypto_ossl_init() != 0) {
    result.kind = TINTA_H3_IO_FAILURE;
    return result;
  }
  if (!h3_resolve(host, port, &address, &address_len, SOCK_DGRAM)) {
    result.kind = TINTA_H3_BIND_FAILED;
    return result;
  }
  fd = socket(address.ss_family, SOCK_DGRAM, 0);
  if (fd < 0) {
    result.kind = TINTA_H3_BIND_FAILED;
    return result;
  }
  (void)setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
  {
    int buffer_size = 4 * 1024 * 1024;
    (void)setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &buffer_size, sizeof(buffer_size));
    (void)setsockopt(fd, SOL_SOCKET, SO_SNDBUF, &buffer_size, sizeof(buffer_size));
  }
  if (bind(fd, (struct sockaddr *)&address, address_len) != 0) {
    result.kind = errno == EADDRINUSE ? TINTA_H3_ADDRESS_IN_USE
                                      : TINTA_H3_BIND_FAILED;
    close(fd);
    return result;
  }
  if (getsockname(fd, (struct sockaddr *)&address, &address_len) != 0) {
    result.kind = TINTA_H3_BIND_FAILED;
    close(fd);
    return result;
  }
  server = (h3_server *)calloc(1, sizeof(*server));
  if (server == NULL) {
    close(fd);
    result.kind = TINTA_H3_IO_FAILURE;
    return result;
  }
  server->fd = fd;
  server->max_header = max_header;
  server->max_body = max_body;
  server->max_streams = max_streams;
  server->idle_timeout_ms = idle_timeout_ms;
  server->handshake_timeout_ms = handshake_timeout_ms;
  server->ssl_ctx = h3_make_ssl_ctx(certificate, certificate_len, key, key_len);
  if (server->ssl_ctx == NULL) {
    close(fd);
    free(server);
    result.kind = TINTA_H3_TLS_CERTIFICATE;
    return result;
  }
  SSL_CTX_set_alpn_select_cb(server->ssl_ctx, h3_alpn_select, NULL);
  if (RAND_bytes(server->static_secret, sizeof(server->static_secret)) != 1) {
    SSL_CTX_free(server->ssl_ctx);
    close(fd);
    free(server);
    result.kind = TINTA_H3_IO_FAILURE;
    return result;
  }
  ngtcp2_settings_default(&server->settings);
  server->settings.initial_ts = h3_now_ns();
  server->settings.handshake_timeout =
      (ngtcp2_duration)handshake_timeout_ms * 1000000ull;
  server->settings.max_window = (uint64_t)max_body + 1024 * 1024;
  server->settings.max_stream_window = (uint64_t)max_body + 256 * 1024;
  ngtcp2_transport_params_default(&server->params);
  server->params.initial_max_stream_data_bidi_local = 256 * 1024;
  server->params.initial_max_stream_data_bidi_remote =
      (uint64_t)max_body + 256 * 1024;
  server->params.initial_max_stream_data_uni = 256 * 1024;
  server->params.initial_max_data = (uint64_t)max_body + 1024 * 1024;
  server->params.initial_max_streams_bidi = (uint64_t)max_streams;
  server->params.initial_max_streams_uni = 8;
  server->params.max_idle_timeout = (uint64_t)idle_timeout_ms;
  server->params.active_connection_id_limit = 4;
  server->params.disable_active_migration = 1;
  server->params.grease_quic_bit = 1;
  if (port == 0) {
    if (address.ss_family == AF_INET)
      result.port = ntohs(((struct sockaddr_in *)&address)->sin_port);
    else
      result.port = ntohs(((struct sockaddr_in6 *)&address)->sin6_port);
  } else {
    result.port = port;
  }
  if (!h3_register(server, &result.handle)) {
    SSL_CTX_free(server->ssl_ctx);
    close(fd);
    free(server);
    result.kind = TINTA_H3_IO_FAILURE;
    return result;
  }
  result.ok = 1;
  result.kind = TINTA_H3_OK;
  return result;
}

static tinta_h3_status h3_goaway_internal(h3_server *server, int timeout_ms) {
  uint64_t deadline = 0;
  h3_conn *conn = NULL;
  if (timeout_ms < 0) timeout_ms = 0;
  if (timeout_ms > H3_MAX_TIMEOUT) timeout_ms = H3_MAX_TIMEOUT;
  deadline = h3_now_ns() + (uint64_t)timeout_ms * 1000000ull;
  for (conn = server->conns; conn != NULL; conn = conn->next) {
    if (conn->httpconn != NULL)
      nghttp3_conn_submit_shutdown_notice(conn->httpconn);
  }
  h3_flush_all(server);
  while (h3_now_ns() < deadline) {
    int active = 0;
    for (conn = server->conns; conn != NULL; conn = conn->next) {
      if (conn->streams != NULL) {
        active = 1;
        break;
      }
    }
    if (!active) break;
    h3_pump(server, H3_PUMP_SLICE_MS);
  }
  for (conn = server->conns; conn != NULL; conn = conn->next) {
    if (conn->httpconn != NULL) nghttp3_conn_shutdown(conn->httpconn);
  }
  h3_flush_all(server);
  conn = server->conns;
  while (conn != NULL) {
    h3_conn *next = conn->next;
    h3_send_connection_close(server, conn, NGHTTP3_H3_NO_ERROR);
    h3_conn_free(server, conn);
    conn = next;
  }
  server->stop = 1;
  return h3_ok();
}

tinta_h3_event tinta_h3_server_next(int64_t handle, int timeout_ms) {
  h3_server *server = h3_acquire(handle, NULL);
  uint64_t deadline = 0;
  if (server == NULL) return h3_empty_event(TINTA_H3_CLOSED, 0, 0);
  if (h3_stop_signal) {
    h3_stop_signal = 0;
    h3_goaway_internal(server, 1000);
    return h3_empty_event(TINTA_H3_OK, 0, 1);
  }
  if (timeout_ms < 0) timeout_ms = 0;
  if (timeout_ms > H3_MAX_TIMEOUT) timeout_ms = H3_MAX_TIMEOUT;
  deadline = h3_now_ns() + (uint64_t)timeout_ms * 1000000ull;
  for (;;) {
    h3_conn *conn = NULL;
    h3_stream *stream;
    if (h3_stop_signal) {
      h3_stop_signal = 0;
      h3_goaway_internal(server, 1000);
      return h3_empty_event(TINTA_H3_OK, 0, 1);
    }
    stream = h3_pop_event(server, &conn);
    tinta_h3_event event;
    if (stream != NULL) {
      memset(&event, 0, sizeof(event));
      event.ok = 1;
      event.kind = TINTA_H3_OK;
      event.connection = (int64_t)(uintptr_t)conn;
      event.stream_id = stream->id;
      h3_hex_size(stream->method != NULL ? strlen(stream->method) : 0,
                  &event.method_needed);
      h3_hex_size(stream->scheme != NULL ? strlen(stream->scheme) : 0,
                  &event.scheme_needed);
      h3_hex_size(stream->authority != NULL ? strlen(stream->authority) : 0,
                  &event.authority_needed);
      h3_hex_size(stream->path != NULL ? strlen(stream->path) : 0,
                  &event.path_needed);
      h3_hex_size(stream->headers_len, &event.headers_needed);
      h3_hex_size(stream->body_len, &event.body_needed);
      return event;
    }
    if (server->stop) return h3_empty_event(TINTA_H3_OK, 0, 1);
    if (h3_now_ns() >= deadline) return h3_empty_event(TINTA_H3_OK, 1, 0);
    h3_pump(server, H3_PUMP_SLICE_MS);
  }
}

tinta_h3_status tinta_h3_server_field(int64_t handle, int64_t connection,
                                      int64_t stream_id, int field, char *out,
                                      size_t cap) {
  h3_server *server = h3_acquire(handle, NULL);
  h3_conn *conn = (h3_conn *)(uintptr_t)connection;
  h3_stream *stream = NULL;
  const unsigned char *data = NULL;
  size_t len = 0;
  if (server == NULL) return h3_error(TINTA_H3_CLOSED);
  if (!h3_conn_owned(server, conn)) return h3_error(TINTA_H3_CLOSED);
  stream = h3_stream_find(conn, stream_id);
  if (stream == NULL) return h3_error(TINTA_H3_CLOSED);
  switch (field) {
  case TINTA_H3_FIELD_METHOD:
    data = (const unsigned char *)stream->method;
    len = stream->method != NULL ? strlen(stream->method) : 0;
    break;
  case TINTA_H3_FIELD_SCHEME:
    data = (const unsigned char *)stream->scheme;
    len = stream->scheme != NULL ? strlen(stream->scheme) : 0;
    break;
  case TINTA_H3_FIELD_AUTHORITY:
    data = (const unsigned char *)stream->authority;
    len = stream->authority != NULL ? strlen(stream->authority) : 0;
    break;
  case TINTA_H3_FIELD_PATH:
    data = (const unsigned char *)stream->path;
    len = stream->path != NULL ? strlen(stream->path) : 0;
    break;
  case TINTA_H3_FIELD_HEADERS:
    data = (const unsigned char *)stream->headers;
    len = stream->headers_len;
    break;
  case TINTA_H3_FIELD_BODY:
    data = stream->body;
    len = stream->body_len;
    break;
  default:
    return h3_error(TINTA_H3_INVALID_ARGUMENT);
  }
  if (!h3_hex_write(data, len, out, cap)) return h3_error(TINTA_H3_INVALID_ARGUMENT);
  return h3_ok();
}

tinta_h3_status tinta_h3_server_respond(int64_t handle, int64_t connection,
                                        int64_t stream_id, int status,
                                        const char *headers, size_t headers_len,
                                        const char *body, size_t body_len,
                                        int send_body, int timeout_ms) {
  h3_server *server = h3_acquire(handle, NULL);
  h3_conn *conn = (h3_conn *)(uintptr_t)connection;
  h3_stream *stream = NULL;
  if (server == NULL) return h3_error(TINTA_H3_CLOSED);
  if (!h3_conn_owned(server, conn)) return h3_error(TINTA_H3_CLOSED);
  if (status < 100 || status > 599) return h3_error(TINTA_H3_INVALID_ARGUMENT);
  stream = h3_stream_find(conn, stream_id);
  if (stream == NULL) return h3_error(TINTA_H3_CLOSED);
  return h3_respond_internal(server, conn, stream, status, headers, headers_len,
                             body, body_len, send_body, timeout_ms);
}

tinta_h3_status tinta_h3_server_goaway(int64_t handle, int timeout_ms) {
  h3_server *server = h3_acquire(handle, NULL);
  if (server == NULL) return h3_error(TINTA_H3_CLOSED);
  return h3_goaway_internal(server, timeout_ms);
}

tinta_h3_status tinta_h3_server_close(int64_t handle) {
  size_t index = 0;
  h3_server *server = h3_acquire(handle, &index);
  h3_conn *conn = NULL;
  if (server == NULL) return h3_error(TINTA_H3_CLOSED);
  h3_release_handle(index);
  conn = server->conns;
  while (conn != NULL) {
    h3_conn *next = conn->next;
    h3_send_connection_close(server, conn, NGHTTP3_H3_NO_ERROR);
    h3_conn_free(server, conn);
    conn = next;
  }
  if (server->ssl_ctx != NULL) SSL_CTX_free(server->ssl_ctx);
  if (server->fd >= 0) close(server->fd);
  free(server);
  return h3_ok();
}

#else /* OPENSSL_VERSION_NUMBER < 0x30500000L */

int tinta_h3_available(void) { return 0; }

tinta_h3_bind_result tinta_h3_server_bind(
    const char *host, size_t host_len, int port, const char *certificate,
    size_t certificate_len, const char *key, size_t key_len, size_t max_header,
    size_t max_body, int max_streams, int idle_timeout_ms,
    int handshake_timeout_ms) {
  tinta_h3_bind_result result;
  (void)host;
  (void)host_len;
  (void)port;
  (void)certificate;
  (void)certificate_len;
  (void)key;
  (void)key_len;
  (void)max_header;
  (void)max_body;
  (void)max_streams;
  (void)idle_timeout_ms;
  (void)handshake_timeout_ms;
  memset(&result, 0, sizeof(result));
  result.ok = 0;
  result.kind = TINTA_H3_UNSUPPORTED;
  return result;
}

tinta_h3_event tinta_h3_server_next(int64_t handle, int timeout_ms) {
  tinta_h3_event event;
  (void)handle;
  (void)timeout_ms;
  memset(&event, 0, sizeof(event));
  event.kind = TINTA_H3_UNSUPPORTED;
  return event;
}

tinta_h3_status tinta_h3_server_field(int64_t handle, int64_t connection,
                                      int64_t stream_id, int field, char *out,
                                      size_t cap) {
  tinta_h3_status status;
  (void)handle;
  (void)connection;
  (void)stream_id;
  (void)field;
  (void)out;
  (void)cap;
  status.ok = 0;
  status.kind = TINTA_H3_UNSUPPORTED;
  return status;
}

tinta_h3_status tinta_h3_server_respond(int64_t handle, int64_t connection,
                                        int64_t stream_id, int status,
                                        const char *headers, size_t headers_len,
                                        const char *body, size_t body_len,
                                        int send_body, int timeout_ms) {
  tinta_h3_status result;
  (void)handle;
  (void)connection;
  (void)stream_id;
  (void)status;
  (void)headers;
  (void)headers_len;
  (void)body;
  (void)body_len;
  (void)send_body;
  (void)timeout_ms;
  result.ok = 0;
  result.kind = TINTA_H3_UNSUPPORTED;
  return result;
}

tinta_h3_status tinta_h3_server_goaway(int64_t handle, int timeout_ms) {
  tinta_h3_status status;
  (void)handle;
  (void)timeout_ms;
  status.ok = 0;
  status.kind = TINTA_H3_UNSUPPORTED;
  return status;
}

tinta_h3_status tinta_h3_server_close(int64_t handle) {
  tinta_h3_status status;
  (void)handle;
  status.ok = 0;
  status.kind = TINTA_H3_UNSUPPORTED;
  return status;
}

#endif /* OPENSSL_VERSION_NUMBER */
