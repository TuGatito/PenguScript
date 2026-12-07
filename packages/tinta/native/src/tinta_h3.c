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

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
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
#include <openssl/x509_vfy.h>
#include <openssl/x509v3.h>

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
    /* Un cliente que cierra o resetea durante la respuesta no es un error
       del servidor: la conexión se descarta y el listener sigue vivo. */
    if (conn->closed) return h3_ok();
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
          if (!h3_conn_alive(server, conn)) return h3_ok();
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

/* ========================= F11.B.6c: cliente ============================= */

#define H3C_MAX_RESPONSE_BYTES ((size_t)1024 * 1024 * 1024)
#define H3C_PUMP_SLICE_MS 10

typedef struct h3c_req h3c_req;

typedef struct h3c_cid {
  ngtcp2_cid cid;
} h3c_cid;

typedef struct h3c_result {
  uint32_t generation;
  int used;
  int status;
  char *headers;
  size_t headers_len;
  unsigned char *body;
  size_t body_len;
  char *trailers;
  size_t trailers_len;
} h3c_result;

struct h3c_req {
  int fd;
  SSL_CTX *ssl_ctx;
  SSL *ssl;
  ngtcp2_crypto_ossl_ctx *ossl_ctx;
  ngtcp2_crypto_conn_ref conn_ref;
  ngtcp2_conn *qconn;
  nghttp3_conn *httpconn;
  struct sockaddr_storage remote;
  struct sockaddr_storage local;
  socklen_t remote_len;
  socklen_t local_len;
  unsigned char static_secret[32];
  h3c_cid cids[H3_MAX_CIDS];
  size_t cid_count;
  char *host;
  char *authority;
  char *method;
  char *path;
  char *header_copy;
  size_t header_len;
  char content_length_text[32];
  const char *req_body;
  size_t req_body_len;
  size_t max_header;
  size_t max_body;
  int max_streams;
  int idle_timeout_ms;
  int handshake_timeout_ms;
  int timeout_ms;
  uint64_t deadline;
  int64_t stream_id;
  int request_started;
  int handshake_done;
  int handshake_confirmed;
  int alpn_ok;
  int version_negotiated;
  int goaway_received;
  int64_t goaway_id;
  int stream_reset;
  int complete;
  int failed;
  int error_kind;
  int status;
  int has_status;
  int status_final;
  int seen_regular;
  int informational;
  int in_trailers;
  char *resp_headers;
  size_t resp_headers_len;
  size_t resp_headers_cap;
  unsigned char *resp_body;
  size_t resp_body_len;
  size_t resp_body_cap;
  char *resp_trailers;
  size_t resp_trailers_len;
  size_t resp_trailers_cap;
  int64_t content_length;
  int has_content_length;
  int response_body_too_large;
  int response_header_too_large;
  int response_invalid;
};

static pthread_mutex_t h3c_registry_lock = PTHREAD_MUTEX_INITIALIZER;
static h3c_result *h3c_registry = NULL;
static size_t h3c_registry_count = 0;
static size_t h3c_registry_capacity = 0;
static uint32_t h3c_registry_generation = 1;
static pthread_once_t h3c_crypto_once = PTHREAD_ONCE_INIT;
static int h3c_crypto_ready = 0;

static void h3c_crypto_init_once(void) {
  if (ngtcp2_crypto_ossl_init() == 0) h3c_crypto_ready = 1;
}

static int h3c_crypto_init(void) {
  pthread_once(&h3c_crypto_once, h3c_crypto_init_once);
  return h3c_crypto_ready;
}

static ngtcp2_conn *h3c_get_conn(ngtcp2_crypto_conn_ref *ref) {
  h3c_req *req = (h3c_req *)ref->user_data;
  return req != NULL ? req->qconn : NULL;
}

static void h3c_fail(h3c_req *req, int kind) {
  if (req == NULL || req->failed) return;
  req->failed = 1;
  req->error_kind = kind;
}

static int h3c_headers_append(char **buffer, size_t *length, size_t *capacity,
                              const char *name, size_t name_len,
                              const char *value, size_t value_len,
                              size_t max_header) {
  size_t need = *length + name_len + value_len + 4;
  char *grown = NULL;
  if (need > max_header) return -1;
  if (need + 1 > *capacity) {
    size_t cap = *capacity == 0 ? 512 : *capacity * 2;
    while (cap < need + 1) cap *= 2;
    grown = (char *)realloc(*buffer, cap);
    if (grown == NULL) return 0;
    *buffer = grown;
    *capacity = cap;
  }
  memcpy(*buffer + *length, name, name_len);
  (*buffer)[*length + name_len] = ':';
  (*buffer)[*length + name_len + 1] = ' ';
  memcpy(*buffer + *length + name_len + 2, value, value_len);
  (*buffer)[*length + name_len + 2 + value_len] = '\r';
  (*buffer)[*length + name_len + 3 + value_len] = '\n';
  *length = need;
  (*buffer)[need] = '\0';
  return 1;
}

static int h3c_body_append(h3c_req *req, const unsigned char *data,
                           size_t len) {
  unsigned char *grown = NULL;
  if (req->response_body_too_large || req->response_invalid) return 1;
  if (req->resp_body_len + len > req->max_body) {
    req->response_body_too_large = 1;
    return 0;
  }
  if (req->resp_body_len + len > req->resp_body_cap) {
    size_t cap = req->resp_body_cap == 0 ? 4096 : req->resp_body_cap * 2;
    while (cap < req->resp_body_len + len) cap *= 2;
    grown = (unsigned char *)realloc(req->resp_body, cap);
    if (grown == NULL) return 0;
    req->resp_body = grown;
    req->resp_body_cap = cap;
  }
  memcpy(req->resp_body + req->resp_body_len, data, len);
  req->resp_body_len += len;
  return 1;
}

static int h3c_header_name_valid(const char *name, size_t len) {
  size_t index = 0;
  if (len == 0) return 0;
  for (index = 0; index < len; index++) {
    unsigned char c = (unsigned char)name[index];
    if (c <= 0x20 || c >= 0x7f) return 0;
    if (strchr("()<>@,;:\\\"/[]?={} \t", (int)c) != NULL) return 0;
    if (c >= 'A' && c <= 'Z') return 0;
  }
  return 1;
}

static int h3c_header_value_valid(const char *value, size_t len) {
  size_t index = 0;
  for (index = 0; index < len; index++) {
    unsigned char c = (unsigned char)value[index];
    if (c == '\r' || c == '\n' || c == 0) return 0;
  }
  return 1;
}

static int h3c_method_has_body(const char *method) {
  return strcmp(method, "POST") == 0 || strcmp(method, "PUT") == 0 ||
         strcmp(method, "PATCH") == 0;
}

static int h3c_parse_content_length(const char *text, size_t len,
                                    int64_t *out) {
  size_t index = 0;
  int64_t value = 0;
  if (len == 0) return 0;
  for (index = 0; index < len; index++) {
    if (text[index] < '0' || text[index] > '9') return 0;
    if (value > (INT64_MAX - (text[index] - '0')) / 10) return 0;
    value = value * 10 + (text[index] - '0');
  }
  *out = value;
  return 1;
}

static int h3c_parse_status(const char *text, size_t len) {
  int value = 0;
  size_t index = 0;
  if (len != 3) return -1;
  for (index = 0; index < 3; index++) {
    if (text[index] < '0' || text[index] > '9') return -1;
    value = value * 10 + (text[index] - '0');
  }
  if (value < 100 || value > 599) return -1;
  return value;
}

static char *h3c_duplicate(const char *text, size_t len) {
  char *copy = (char *)malloc(len + 1);
  if (copy == NULL) return NULL;
  memcpy(copy, text, len);
  copy[len] = '\0';
  return copy;
}

static char *h3c_authority_of(const char *host, int port) {
  size_t host_len = strlen(host);
  int ipv6 = strchr(host, ':') != NULL;
  size_t need = host_len + (ipv6 ? 2 : 0) + (port != 443 ? 7 : 0) + 1;
  char *authority = (char *)malloc(need);
  size_t offset = 0;
  if (authority == NULL) return NULL;
  if (ipv6) {
    authority[offset++] = '[';
    memcpy(authority + offset, host, host_len);
    offset += host_len;
    authority[offset++] = ']';
  } else {
    memcpy(authority + offset, host, host_len);
    offset += host_len;
  }
  if (port != 443) {
    offset += (size_t)snprintf(authority + offset, need - offset, ":%d", port);
  }
  authority[offset] = '\0';
  return authority;
}

static int h3c_verify_host(SSL *ssl, const char *host) {
  unsigned char address[16];
  X509_VERIFY_PARAM *param = SSL_get0_param(ssl);
  X509_VERIFY_PARAM_set_hostflags(param, X509_CHECK_FLAG_NO_PARTIAL_WILDCARDS);
  if (inet_pton(AF_INET, host, address) == 1 ||
      inet_pton(AF_INET6, host, address) == 1)
    return X509_VERIFY_PARAM_set1_ip_asc(param, host) == 1;
  return X509_VERIFY_PARAM_set1_host(param, host, 0) == 1;
}

static SSL_CTX *h3c_make_ssl_ctx(const char *ca_file, size_t ca_len,
                                 int *kind) {
  SSL_CTX *ctx = SSL_CTX_new(TLS_client_method());
  *kind = TINTA_H3_IO_FAILURE;
  if (ctx == NULL) return NULL;
  if (SSL_CTX_set_min_proto_version(ctx, TLS1_3_VERSION) != 1) goto fail;
  if (SSL_CTX_set_max_proto_version(ctx, TLS1_3_VERSION) != 1) goto fail;
  SSL_CTX_set_session_cache_mode(ctx, SSL_SESS_CACHE_OFF);
  SSL_CTX_set_max_early_data(ctx, 0);
  if (ca_len > 0) {
    char *path = h3c_duplicate(ca_file, ca_len);
    int loaded = 0;
    if (path == NULL) goto fail;
    loaded = SSL_CTX_load_verify_locations(ctx, path, NULL);
    free(path);
    if (loaded != 1) {
      *kind = TINTA_H3_INVALID_CA;
      goto fail;
    }
  } else if (SSL_CTX_set_default_verify_paths(ctx) != 1) {
    *kind = TINTA_H3_INVALID_CA;
    goto fail;
  }
  SSL_CTX_set_verify(ctx, SSL_VERIFY_PEER, NULL);
  if (SSL_CTX_set_alpn_protos(ctx, (const unsigned char *)"\x02h3", 3) != 0)
    goto fail;
  *kind = TINTA_H3_OK;
  return ctx;
fail:
  SSL_CTX_free(ctx);
  return NULL;
}

/* ---------------------------- callbacks ---------------------------------- */

static int h3c_cb_recv_data(nghttp3_conn *httpconn, int64_t stream_id,
                            const uint8_t *data, size_t datalen,
                            void *user_data, void *stream_user_data) {
  h3c_req *req = (h3c_req *)stream_user_data;
  (void)httpconn;
  (void)user_data;
  if (req == NULL) return 0;
  if (!h3c_body_append(req, data, datalen)) return NGHTTP3_ERR_CALLBACK_FAILURE;
  ngtcp2_conn_extend_max_stream_offset(req->qconn, stream_id, datalen);
  ngtcp2_conn_extend_max_offset(req->qconn, datalen);
  return 0;
}

static int h3c_cb_deferred(nghttp3_conn *httpconn, int64_t stream_id,
                           size_t consumed, void *user_data,
                           void *stream_user_data) {
  h3c_req *req = (h3c_req *)user_data;
  (void)httpconn;
  (void)stream_user_data;
  if (req == NULL) return 0;
  ngtcp2_conn_extend_max_stream_offset(req->qconn, stream_id, consumed);
  ngtcp2_conn_extend_max_offset(req->qconn, consumed);
  return 0;
}

static int h3c_cb_begin_headers(nghttp3_conn *httpconn, int64_t stream_id,
                                void *user_data, void *stream_user_data) {
  h3c_req *req = (h3c_req *)stream_user_data;
  (void)httpconn;
  (void)user_data;
  (void)stream_id;
  if (req == NULL) return 0;
  if (req->status_final) {
    req->response_invalid = 1;
    return 0;
  }
  req->seen_regular = 0;
  req->has_status = 0;
  req->response_header_too_large = 0;
  req->resp_headers_len = 0;
  if (req->resp_headers != NULL) req->resp_headers[0] = '\0';
  return 0;
}

static int h3c_cb_recv_header(nghttp3_conn *httpconn, int64_t stream_id,
                              int32_t token, nghttp3_rcbuf *name,
                              nghttp3_rcbuf *value, uint8_t flags,
                              void *user_data, void *stream_user_data) {
  h3c_req *req = (h3c_req *)stream_user_data;
  nghttp3_vec name_buf;
  nghttp3_vec value_buf;
  const char *name_text = NULL;
  const char *value_text = NULL;
  (void)httpconn;
  (void)stream_id;
  (void)flags;
  (void)user_data;
  if (req == NULL) return 0;
  name_buf = nghttp3_rcbuf_get_buf(name);
  value_buf = nghttp3_rcbuf_get_buf(value);
  name_text = (const char *)name_buf.base;
  value_text = (const char *)value_buf.base;
  if (token == NGHTTP3_QPACK_TOKEN__STATUS) {
    int status = h3c_parse_status(value_text, value_buf.len);
    if (req->has_status || req->seen_regular || status < 0) {
      req->response_invalid = 1;
      return 0;
    }
    req->status = status;
    req->has_status = 1;
    return 0;
  }
  if (name_buf.len > 0 && name_text[0] == ':') {
    req->response_invalid = 1;
    return 0;
  }
  req->seen_regular = 1;
  if (!h3c_header_name_valid(name_text, name_buf.len) ||
      !h3c_header_value_valid(value_text, value_buf.len) ||
      h3_header_forbidden(name_text, name_buf.len)) {
    req->response_invalid = 1;
    return 0;
  }
  if (name_buf.len == 2 && memcmp(name_text, "te", 2) == 0) {
    if (!(value_buf.len == 8 && memcmp(value_text, "trailers", 8) == 0)) {
      req->response_invalid = 1;
      return 0;
    }
  }
  if (name_buf.len == 14 && memcmp(name_text, "content-length", 14) == 0) {
    int64_t parsed = 0;
    if (req->has_content_length ||
        !h3c_parse_content_length(value_text, value_buf.len, &parsed)) {
      req->response_invalid = 1;
      return 0;
    }
    req->content_length = parsed;
    req->has_content_length = 1;
  }
  {
    int appended = h3c_headers_append(
        &req->resp_headers, &req->resp_headers_len, &req->resp_headers_cap,
        name_text, name_buf.len, value_text, value_buf.len, req->max_header);
    if (appended < 0) {
      req->response_header_too_large = 1;
      return NGHTTP3_ERR_CALLBACK_FAILURE;
    }
    if (appended == 0) return NGHTTP3_ERR_NOMEM;
  }
  return 0;
}

static int h3c_cb_end_headers(nghttp3_conn *httpconn, int64_t stream_id,
                              int fin, void *user_data,
                              void *stream_user_data) {
  h3c_req *req = (h3c_req *)stream_user_data;
  (void)httpconn;
  (void)stream_id;
  (void)user_data;
  if (req == NULL) return 0;
  if (!req->has_status) {
    req->response_invalid = 1;
    return 0;
  }
  if (req->status < 200) {
    req->informational = 1;
    req->has_status = 0;
    req->seen_regular = 0;
    req->resp_headers_len = 0;
    if (req->resp_headers != NULL) req->resp_headers[0] = '\0';
    return 0;
  }
  req->informational = 0;
  req->status_final = 1;
  if (req->has_content_length && req->status != 204 && req->status != 304 &&
      strcmp(req->method, "HEAD") != 0) {
    if (req->content_length < 0 ||
        req->content_length > (int64_t)req->max_body) {
      req->response_body_too_large = 1;
      return NGHTTP3_ERR_CALLBACK_FAILURE;
    }
  }
  if (fin) req->complete = 1;
  return 0;
}

static int h3c_cb_begin_trailers(nghttp3_conn *httpconn, int64_t stream_id,
                                 void *user_data, void *stream_user_data) {
  h3c_req *req = (h3c_req *)stream_user_data;
  (void)httpconn;
  (void)stream_id;
  (void)user_data;
  if (req == NULL) return 0;
  if (!req->status_final) {
    req->response_invalid = 1;
    return 0;
  }
  req->in_trailers = 1;
  req->resp_trailers_len = 0;
  if (req->resp_trailers != NULL) req->resp_trailers[0] = '\0';
  return 0;
}

static int h3c_cb_recv_trailer(nghttp3_conn *httpconn, int64_t stream_id,
                               int32_t token, nghttp3_rcbuf *name,
                               nghttp3_rcbuf *value, uint8_t flags,
                               void *user_data, void *stream_user_data) {
  h3c_req *req = (h3c_req *)stream_user_data;
  nghttp3_vec name_buf;
  nghttp3_vec value_buf;
  const char *name_text = NULL;
  const char *value_text = NULL;
  int appended = 0;
  (void)httpconn;
  (void)stream_id;
  (void)token;
  (void)flags;
  (void)user_data;
  if (req == NULL) return 0;
  name_buf = nghttp3_rcbuf_get_buf(name);
  value_buf = nghttp3_rcbuf_get_buf(value);
  name_text = (const char *)name_buf.base;
  value_text = (const char *)value_buf.base;
  if ((name_buf.len > 0 && name_text[0] == ':') ||
      !h3c_header_name_valid(name_text, name_buf.len) ||
      !h3c_header_value_valid(value_text, value_buf.len) ||
      h3_header_forbidden(name_text, name_buf.len)) {
    req->response_invalid = 1;
    return 0;
  }
  appended = h3c_headers_append(&req->resp_trailers, &req->resp_trailers_len,
                                &req->resp_trailers_cap, name_text,
                                name_buf.len, value_text, value_buf.len,
                                req->max_header);
  if (appended < 0) {
    req->response_header_too_large = 1;
    return NGHTTP3_ERR_CALLBACK_FAILURE;
  }
  if (appended == 0) return NGHTTP3_ERR_NOMEM;
  return 0;
}

static int h3c_cb_end_trailers(nghttp3_conn *httpconn, int64_t stream_id,
                               int fin, void *user_data,
                               void *stream_user_data) {
  h3c_req *req = (h3c_req *)stream_user_data;
  (void)httpconn;
  (void)stream_id;
  (void)user_data;
  if (req == NULL) return 0;
  req->in_trailers = 0;
  if (fin) req->complete = 1;
  return 0;
}

static int h3c_cb_end_stream(nghttp3_conn *httpconn, int64_t stream_id,
                             void *user_data, void *stream_user_data) {
  h3c_req *req = (h3c_req *)stream_user_data;
  (void)httpconn;
  (void)stream_id;
  (void)user_data;
  if (req == NULL) return 0;
  req->complete = 1;
  return 0;
}

static int h3c_cb_acked(nghttp3_conn *httpconn, int64_t stream_id,
                        uint64_t datalen, void *user_data,
                        void *stream_user_data) {
  (void)httpconn;
  (void)stream_id;
  (void)datalen;
  (void)user_data;
  (void)stream_user_data;
  return 0;
}

static int h3c_cb_stop_sending(nghttp3_conn *httpconn, int64_t stream_id,
                               uint64_t app_error_code, void *user_data,
                               void *stream_user_data) {
  h3c_req *req = (h3c_req *)stream_user_data;
  (void)httpconn;
  (void)app_error_code;
  (void)user_data;
  if (req == NULL) return 0;
  if (stream_id == req->stream_id) req->stream_reset = 1;
  if (req->qconn != NULL)
    ngtcp2_conn_shutdown_stream_read(req->qconn, 0, stream_id,
                                     NGHTTP3_H3_REQUEST_CANCELLED);
  return 0;
}

static int h3c_cb_reset_stream(nghttp3_conn *httpconn, int64_t stream_id,
                               uint64_t app_error_code, void *user_data,
                               void *stream_user_data) {
  h3c_req *req = (h3c_req *)stream_user_data;
  (void)httpconn;
  (void)app_error_code;
  (void)user_data;
  if (req == NULL) return 0;
  if (stream_id == req->stream_id) req->stream_reset = 1;
  if (req->qconn != NULL)
    ngtcp2_conn_shutdown_stream_write(req->qconn, 0, stream_id,
                                      NGHTTP3_H3_REQUEST_CANCELLED);
  return 0;
}

static int h3c_cb_shutdown(nghttp3_conn *httpconn, int64_t id,
                           void *user_data) {
  h3c_req *req = (h3c_req *)user_data;
  (void)httpconn;
  if (req == NULL) return 0;
  if (id == (int64_t)NGHTTP3_SHUTDOWN_NOTICE_STREAM_ID) return 0;
  req->goaway_received = 1;
  req->goaway_id = id;
  if (req->stream_id >= id) h3c_fail(req, TINTA_H3_GOAWAY);
  return 0;
}

static void h3c_cb_rand(uint8_t *dest, size_t destlen) {
  if (RAND_bytes(dest, (int)destlen) != 1) abort();
}

static const nghttp3_callbacks h3c_callbacks = {
    .acked_stream_data = h3c_cb_acked,
    .recv_data = h3c_cb_recv_data,
    .deferred_consume = h3c_cb_deferred,
    .begin_headers = h3c_cb_begin_headers,
    .recv_header = h3c_cb_recv_header,
    .end_headers = h3c_cb_end_headers,
    .begin_trailers = h3c_cb_begin_trailers,
    .recv_trailer = h3c_cb_recv_trailer,
    .end_trailers = h3c_cb_end_trailers,
    .stop_sending = h3c_cb_stop_sending,
    .end_stream = h3c_cb_end_stream,
    .reset_stream = h3c_cb_reset_stream,
    .shutdown = h3c_cb_shutdown,
    .rand = h3c_cb_rand,
};

/* ------------------------------ ngtcp2 ----------------------------------- */

static int h3c_q_recv_stream_data(ngtcp2_conn *qconn, uint32_t flags,
                                  int64_t stream_id, uint64_t offset,
                                  const uint8_t *data, size_t datalen,
                                  void *user_data, void *stream_user_data) {
  h3c_req *req = (h3c_req *)user_data;
  nghttp3_ssize consumed = 0;
  (void)offset;
  (void)stream_user_data;
  if (req == NULL || req->httpconn == NULL) return 0;
  consumed = nghttp3_conn_read_stream2(
      req->httpconn, stream_id, data, datalen,
      (flags & NGTCP2_STREAM_DATA_FLAG_FIN) != 0, (nghttp3_tstamp)h3_now_ns());
  if (consumed < 0) {
    if (!req->response_body_too_large && !req->response_header_too_large) {
      h3_log_h("client read_stream2", (int)consumed);
      req->response_invalid = 1;
    }
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
  ngtcp2_conn_extend_max_stream_offset(qconn, stream_id, (uint64_t)consumed);
  ngtcp2_conn_extend_max_offset(qconn, (uint64_t)consumed);
  return 0;
}

static int h3c_q_acked_stream_data(ngtcp2_conn *qconn, int64_t stream_id,
                                   uint64_t offset, uint64_t datalen,
                                   void *user_data, void *stream_user_data) {
  h3c_req *req = (h3c_req *)user_data;
  (void)qconn;
  (void)offset;
  (void)stream_user_data;
  if (req != NULL && req->httpconn != NULL) {
    int rv = nghttp3_conn_add_ack_offset(req->httpconn, stream_id, datalen);
    if (rv != 0 && rv != NGHTTP3_ERR_STREAM_NOT_FOUND) return -1;
  }
  return 0;
}

static int h3c_q_stream_close(ngtcp2_conn *qconn, uint32_t flags,
                              int64_t stream_id, uint64_t rx_error,
                              uint64_t tx_error, void *user_data,
                              void *stream_user_data) {
  h3c_req *req = (h3c_req *)user_data;
  uint32_t close_flags = NGHTTP3_STREAM_CLOSE_FLAG_NONE;
  (void)qconn;
  (void)stream_user_data;
  if (req != NULL && req->httpconn != NULL) {
    if (flags & NGTCP2_STREAM_CLOSE2_FLAG_RX_APP_ERROR_CODE_SET)
      close_flags |= NGHTTP3_STREAM_CLOSE_FLAG_RX_APP_ERROR_CODE_SET;
    if (flags & NGTCP2_STREAM_CLOSE2_FLAG_TX_APP_ERROR_CODE_SET)
      close_flags |= NGHTTP3_STREAM_CLOSE_FLAG_TX_APP_ERROR_CODE_SET;
    {
      int rv = nghttp3_conn_close_stream2(req->httpconn, close_flags,
                                          stream_id, rx_error, tx_error);
      if (rv != 0 && rv != NGHTTP3_ERR_STREAM_NOT_FOUND)
        h3_log_h("client close_stream2", rv);
    }
    if (stream_id == req->stream_id &&
        (flags & NGTCP2_STREAM_CLOSE2_FLAG_RX_APP_ERROR_CODE_SET) != 0 &&
        rx_error != 0 && !req->complete)
      req->stream_reset = 1;
  }
  return 0;
}

static int h3c_q_stream_reset(ngtcp2_conn *qconn, int64_t stream_id,
                              uint64_t final_size, uint64_t app_error,
                              void *user_data, void *stream_user_data) {
  h3c_req *req = (h3c_req *)user_data;
  (void)qconn;
  (void)final_size;
  (void)app_error;
  (void)stream_user_data;
  if (req != NULL && stream_id == req->stream_id) req->stream_reset = 1;
  return 0;
}

static int h3c_q_stream_stop_sending(ngtcp2_conn *qconn, int64_t stream_id,
                                     uint64_t app_error, void *user_data,
                                     void *stream_user_data) {
  h3c_req *req = (h3c_req *)user_data;
  (void)qconn;
  (void)app_error;
  (void)stream_user_data;
  if (req != NULL && stream_id == req->stream_id) req->stream_reset = 1;
  return 0;
}

static int h3c_q_extend_max_stream_data(ngtcp2_conn *qconn, int64_t stream_id,
                                        uint64_t max_data, void *user_data,
                                        void *stream_user_data) {
  h3c_req *req = (h3c_req *)user_data;
  (void)qconn;
  (void)max_data;
  (void)stream_user_data;
  if (req != NULL && req->httpconn != NULL) {
    int rv = nghttp3_conn_unblock_stream(req->httpconn, stream_id);
    if (rv != 0 && rv != NGHTTP3_ERR_STREAM_NOT_FOUND) return -1;
  }
  return 0;
}

static int h3c_q_extend_max_streams(ngtcp2_conn *qconn, uint64_t max_streams,
                                    void *user_data) {
  (void)qconn;
  (void)max_streams;
  (void)user_data;
  return 0;
}

static int h3c_q_handshake_completed(ngtcp2_conn *qconn, void *user_data) {
  h3c_req *req = (h3c_req *)user_data;
  const unsigned char *proto = NULL;
  unsigned int proto_len = 0;
  (void)qconn;
  if (req == NULL) return NGTCP2_ERR_CALLBACK_FAILURE;
  req->handshake_done = 1;
  SSL_get0_alpn_selected(req->ssl, &proto, &proto_len);
  if (proto_len != 2 || proto == NULL || memcmp(proto, "h3", 2) != 0) {
    req->alpn_ok = 0;
    h3c_fail(req, TINTA_H3_ALPN_MISMATCH);
    return NGTCP2_ERR_CALLBACK_FAILURE;
  }
  req->alpn_ok = 1;
  return 0;
}

static int h3c_q_handshake_confirmed(ngtcp2_conn *qconn, void *user_data) {
  h3c_req *req = (h3c_req *)user_data;
  (void)qconn;
  if (req == NULL) return 0;
  req->handshake_confirmed = 1;
  return 0;
}

static int h3c_q_recv_version_negotiation(ngtcp2_conn *qconn,
                                          const ngtcp2_pkt_hd *hd,
                                          const uint32_t *sv, size_t nsv,
                                          void *user_data) {
  h3c_req *req = (h3c_req *)user_data;
  (void)qconn;
  (void)hd;
  (void)sv;
  (void)nsv;
  if (req != NULL) {
    req->version_negotiated = 1;
    h3c_fail(req, TINTA_H3_PROTOCOL);
  }
  return 0;
}

static void h3c_q_rand(uint8_t *dest, size_t destlen,
                       const ngtcp2_rand_ctx *rand_ctx) {
  (void)rand_ctx;
  if (RAND_bytes(dest, (int)destlen) != 1) abort();
}

static int h3c_q_new_cid(ngtcp2_conn *qconn, ngtcp2_cid *cid,
                         ngtcp2_stateless_reset_token *token, size_t cidlen,
                         void *user_data) {
  h3c_req *req = (h3c_req *)user_data;
  (void)qconn;
  if (req == NULL || cidlen > NGTCP2_MAX_CIDLEN ||
      req->cid_count >= H3_MAX_CIDS)
    return NGTCP2_ERR_CALLBACK_FAILURE;
  if (RAND_bytes(cid->data, (int)cidlen) != 1)
    return NGTCP2_ERR_CALLBACK_FAILURE;
  cid->datalen = cidlen;
  if (ngtcp2_crypto_generate_stateless_reset_token(
          token->data, req->static_secret, sizeof(req->static_secret), cid) !=
      0)
    return NGTCP2_ERR_CALLBACK_FAILURE;
  req->cids[req->cid_count++].cid = *cid;
  return 0;
}

static int h3c_q_remove_cid(ngtcp2_conn *qconn, const ngtcp2_cid *cid,
                            void *user_data) {
  h3c_req *req = (h3c_req *)user_data;
  size_t index = 0;
  (void)qconn;
  if (req == NULL) return 0;
  for (index = 0; index < req->cid_count; index++) {
    if (req->cids[index].cid.datalen == cid->datalen &&
        memcmp(req->cids[index].cid.data, cid->data, cid->datalen) == 0) {
      req->cids[index] = req->cids[--req->cid_count];
      break;
    }
  }
  return 0;
}

static int h3c_q_update_key(ngtcp2_conn *qconn, uint8_t *rx_secret,
                            uint8_t *tx_secret,
                            ngtcp2_crypto_aead_ctx *rx_aead_ctx,
                            uint8_t *rx_iv, ngtcp2_crypto_aead_ctx *tx_aead_ctx,
                            uint8_t *tx_iv, const uint8_t *current_rx_secret,
                            const uint8_t *current_tx_secret,
                            size_t secretlen, void *user_data) {
  uint8_t rx_key[64];
  uint8_t tx_key[64];
  (void)user_data;
  if (ngtcp2_crypto_update_key(qconn, rx_secret, tx_secret, rx_aead_ctx,
                               rx_key, rx_iv, tx_aead_ctx, tx_key, tx_iv,
                               current_rx_secret, current_tx_secret,
                               secretlen) != 0)
    return NGTCP2_ERR_CALLBACK_FAILURE;
  return 0;
}

static int h3c_setup_httpconn(h3c_req *req);

static int h3c_q_recv_rx_key(ngtcp2_conn *qconn, ngtcp2_encryption_level level,
                             void *user_data) {
  h3c_req *req = (h3c_req *)user_data;
  (void)qconn;
  if (level != NGTCP2_ENCRYPTION_LEVEL_1RTT) return 0;
  if (req == NULL) return NGTCP2_ERR_CALLBACK_FAILURE;
  if (req->httpconn == NULL && !h3c_setup_httpconn(req))
    return NGTCP2_ERR_CALLBACK_FAILURE;
  return 0;
}

static const ngtcp2_callbacks h3c_qcallbacks = {
    .client_initial = ngtcp2_crypto_client_initial_cb,
    .recv_crypto_data = ngtcp2_crypto_recv_crypto_data_cb,
    .handshake_completed = h3c_q_handshake_completed,
    .recv_version_negotiation = h3c_q_recv_version_negotiation,
    .encrypt = ngtcp2_crypto_encrypt_cb,
    .decrypt = ngtcp2_crypto_decrypt_cb,
    .hp_mask = ngtcp2_crypto_hp_mask_cb,
    .recv_stream_data = h3c_q_recv_stream_data,
    .acked_stream_data_offset = h3c_q_acked_stream_data,
    .recv_retry = ngtcp2_crypto_recv_retry_cb,
    .rand = h3c_q_rand,
    .remove_connection_id = h3c_q_remove_cid,
    .update_key = h3c_q_update_key,
    .stream_reset = h3c_q_stream_reset,
    .extend_max_remote_streams_bidi = h3c_q_extend_max_streams,
    .extend_max_stream_data = h3c_q_extend_max_stream_data,
    .handshake_confirmed = h3c_q_handshake_confirmed,
    .delete_crypto_aead_ctx = ngtcp2_crypto_delete_crypto_aead_ctx_cb,
    .delete_crypto_cipher_ctx = ngtcp2_crypto_delete_crypto_cipher_ctx_cb,
    .stream_stop_sending = h3c_q_stream_stop_sending,
    .version_negotiation = ngtcp2_crypto_version_negotiation_cb,
    .recv_rx_key = h3c_q_recv_rx_key,
    .get_new_connection_id2 = h3c_q_new_cid,
    .get_path_challenge_data2 = ngtcp2_crypto_get_path_challenge_data2_cb,
    .stream_close2 = h3c_q_stream_close,
};

/* --------------------------- request setup ------------------------------- */

static int h3c_setup_httpconn(h3c_req *req) {
  nghttp3_settings settings;
  int64_t ctrl = -1;
  int64_t qpack_enc = -1;
  int64_t qpack_dec = -1;
  uint64_t field_limit = (uint64_t)req->max_header + 64 * 1024;
  if (req->httpconn != NULL) return 1;
  if (ngtcp2_conn_get_streams_uni_left2(req->qconn) < 3) {
    h3c_fail(req, TINTA_H3_LIMIT);
    return 0;
  }
  nghttp3_settings_default(&settings);
  settings.max_field_section_size = field_limit;
  settings.qpack_max_dtable_capacity = 4096;
  settings.qpack_encoder_max_dtable_capacity = 4096;
  settings.qpack_blocked_streams = 16;
  if (nghttp3_conn_client_new(&req->httpconn, &h3c_callbacks, &settings,
                              nghttp3_mem_default(), req) != 0) {
    h3c_fail(req, TINTA_H3_PROTOCOL);
    return 0;
  }
  if (ngtcp2_conn_open_uni_stream(req->qconn, &ctrl, NULL) != 0 ||
      nghttp3_conn_bind_control_stream(req->httpconn, ctrl) != 0 ||
      ngtcp2_conn_open_uni_stream(req->qconn, &qpack_enc, NULL) != 0 ||
      ngtcp2_conn_open_uni_stream(req->qconn, &qpack_dec, NULL) != 0 ||
      nghttp3_conn_bind_qpack_streams(req->httpconn, qpack_enc, qpack_dec) !=
          0) {
    h3c_fail(req, TINTA_H3_PROTOCOL);
    return 0;
  }
  return 1;
}

static int h3c_build_request_headers(h3c_req *req, nghttp3_nv **out_nva,
                                     size_t *out_nvlen) {
  size_t capacity = 8;
  size_t nvlen = 0;
  size_t index = 0;
  int has_length = 0;
  int64_t declared = 0;
  char *line = req->header_copy;
  nghttp3_nv *nva = NULL;
  for (index = 0; index < req->header_len; index++) {
    if (req->header_copy[index] == '\n') capacity++;
  }
  nva = (nghttp3_nv *)calloc(capacity, sizeof(*nva));
  if (nva == NULL) return 0;

  nva[nvlen++] = (nghttp3_nv){(uint8_t *)":method", (uint8_t *)req->method,
                              7, strlen(req->method), NGHTTP3_NV_FLAG_NONE};
  nva[nvlen++] = (nghttp3_nv){(uint8_t *)":scheme", (uint8_t *)"https", 7, 5,
                              NGHTTP3_NV_FLAG_NONE};
  nva[nvlen++] =
      (nghttp3_nv){(uint8_t *)":authority", (uint8_t *)req->authority, 10,
                   strlen(req->authority), NGHTTP3_NV_FLAG_NONE};
  nva[nvlen++] = (nghttp3_nv){(uint8_t *)":path", (uint8_t *)req->path, 5,
                              strlen(req->path), NGHTTP3_NV_FLAG_NONE};

  while (line < req->header_copy + req->header_len) {
    char *end = line;
    char *colon = NULL;
    char *value = NULL;
    char *value_end = NULL;
    size_t name_len = 0;
    size_t value_len = 0;
    while (end < req->header_copy + req->header_len && *end != '\n') end++;
    if (end > line && end[-1] == '\r') end[-1] = '\0';
    else if (end < req->header_copy + req->header_len) *end = '\0';
    if (*line == '\0') {
      line = end < req->header_copy + req->header_len ? end + 1 : end;
      continue;
    }
    colon = strchr(line, ':');
    if (colon == NULL || colon == line) {
      free(nva);
      return -1;
    }
    *colon = '\0';
    name_len = (size_t)(colon - line);
    for (index = 0; index < name_len; index++) {
      if (line[index] >= 'A' && line[index] <= 'Z')
        line[index] = (char)(line[index] - 'A' + 'a');
    }
    if (!h3c_header_name_valid(line, name_len)) {
      free(nva);
      return -1;
    }
    value = colon + 1;
    while (*value == ' ' || *value == '\t') value++;
    value_end = value + strlen(value);
    while (value_end > value &&
           (value_end[-1] == ' ' || value_end[-1] == '\t'))
      value_end--;
    value_len = (size_t)(value_end - value);
    if (!h3c_header_value_valid(value, value_len)) {
      free(nva);
      return -1;
    }
    if (strcmp(line, "host") == 0 || h3_header_forbidden(line, name_len)) {
      line = end < req->header_copy + req->header_len ? end + 1 : end;
      continue;
    }
    if (strcmp(line, "transfer-encoding") == 0 || strcmp(line, "expect") == 0) {
      free(nva);
      return -1;
    }
    if (strcmp(line, "te") == 0) {
      if (!(value_len == 8 && memcmp(value, "trailers", 8) == 0)) {
        free(nva);
        return -1;
      }
    }
    if (strcmp(line, "content-length") == 0) {
      if (has_length ||
          !h3c_parse_content_length(value, value_len, &declared)) {
        free(nva);
        return -1;
      }
      has_length = 1;
      if (declared != (int64_t)req->req_body_len) {
        free(nva);
        return -1;
      }
      nva[nvlen++] = (nghttp3_nv){(uint8_t *)line, (uint8_t *)value, name_len,
                                  value_len, NGHTTP3_NV_FLAG_NONE};
      line = end < req->header_copy + req->header_len ? end + 1 : end;
      continue;
    }
    nva[nvlen++] = (nghttp3_nv){(uint8_t *)line, (uint8_t *)value, name_len,
                                value_len, NGHTTP3_NV_FLAG_NONE};
    line = end < req->header_copy + req->header_len ? end + 1 : end;
  }

  if (!has_length && (req->req_body_len > 0 || h3c_method_has_body(req->method))) {
    snprintf(req->content_length_text, sizeof(req->content_length_text), "%zu",
             req->req_body_len);
    nva[nvlen++] =
        (nghttp3_nv){(uint8_t *)"content-length",
                     (uint8_t *)req->content_length_text, 14,
                     strlen(req->content_length_text), NGHTTP3_NV_FLAG_NONE};
  }
  *out_nva = nva;
  *out_nvlen = nvlen;
  return 1;
}

static nghttp3_ssize h3c_read_body(nghttp3_conn *httpconn, int64_t stream_id,
                                   nghttp3_vec *vec, size_t veccnt,
                                   uint32_t *pflags, void *user_data,
                                   void *stream_user_data) {
  h3c_req *req = (h3c_req *)stream_user_data;
  (void)httpconn;
  (void)stream_id;
  (void)veccnt;
  (void)user_data;
  if (req == NULL || req->req_body_len == 0) {
    *pflags |= NGHTTP3_DATA_FLAG_EOF;
    return 0;
  }
  vec[0].base = (uint8_t *)req->req_body;
  vec[0].len = req->req_body_len;
  *pflags |= NGHTTP3_DATA_FLAG_EOF;
  return 1;
}

static int h3c_start_request(h3c_req *req) {
  nghttp3_nv *nva = NULL;
  size_t nvlen = 0;
  nghttp3_data_reader reader;
  nghttp3_data_reader *dr = NULL;
  int built = 0;
  if (req->request_started || req->failed) return req->request_started;
  if (!h3c_setup_httpconn(req)) return 0;
  if (ngtcp2_conn_open_bidi_stream(req->qconn, &req->stream_id, req) != 0) {
    h3c_fail(req, TINTA_H3_LIMIT);
    return 0;
  }
  built = h3c_build_request_headers(req, &nva, &nvlen);
  if (built != 1) {
    free(nva);
    h3c_fail(req, built < 0 ? TINTA_H3_INVALID_REQUEST : TINTA_H3_IO_FAILURE);
    return 0;
  }
  if (req->req_body_len > 0) {
    memset(&reader, 0, sizeof(reader));
    reader.read_data = h3c_read_body;
    dr = &reader;
  }
  {
    int rv = nghttp3_conn_submit_request(req->httpconn, req->stream_id, nva,
                                         nvlen, dr, req);
    free(nva);
    if (rv != 0) {
      h3_log_h("client submit_request", rv);
      h3c_fail(req, TINTA_H3_PROTOCOL);
      return 0;
    }
  }
  req->request_started = 1;
  return 1;
}

/* ----------------------------- transport --------------------------------- */

static int h3c_send_packet(h3c_req *req, const unsigned char *data, size_t len) {
  for (;;) {
    ssize_t written = send(req->fd, data, len, 0);
    if (written == (ssize_t)len) return 1;
    if (written < 0 && errno == EINTR) continue;
    if (written < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
      struct pollfd pfd;
      pfd.fd = req->fd;
      pfd.events = POLLOUT;
      pfd.revents = 0;
      if (poll(&pfd, 1, 100) <= 0) return 0;
      continue;
    }
    return 0;
  }
}

static int h3c_flush(h3c_req *req) {
  unsigned char buffer[H3_MAX_UDP];
  int iteration = 0;
  for (iteration = 0; iteration < 256; iteration++) {
    int64_t stream_id = -1;
    int fin = 0;
    nghttp3_vec vec[16];
    nghttp3_ssize vec_count = 0;
    ngtcp2_ssize data_len = 0;
    ngtcp2_ssize written = 0;
    ngtcp2_path_storage path;
    ngtcp2_pkt_info packet_info;
    uint32_t flags = NGTCP2_WRITE_STREAM_FLAG_MORE;
    ngtcp2_path_storage_zero(&path);
    memset(&packet_info, 0, sizeof(packet_info));
    if (req->httpconn != NULL && ngtcp2_conn_get_max_data_left2(req->qconn)) {
      vec_count = nghttp3_conn_writev_stream(req->httpconn, &stream_id, &fin,
                                             vec, 16);
      if (vec_count < 0) {
        h3_log_h("client writev_stream", (int)vec_count);
        h3c_fail(req, TINTA_H3_PROTOCOL);
        return 0;
      }
    }
    if (fin) flags |= NGTCP2_WRITE_STREAM_FLAG_FIN;
    written = ngtcp2_conn_writev_stream(
        req->qconn, &path.path, &packet_info, buffer, sizeof(buffer), &data_len,
        flags, stream_id, (const ngtcp2_vec *)vec, (size_t)vec_count,
        h3_now_ns());
    if (written < 0) {
      if (written == NGTCP2_ERR_STREAM_DATA_BLOCKED) {
        nghttp3_conn_block_stream(req->httpconn, stream_id);
        continue;
      }
      if (written == NGTCP2_ERR_STREAM_SHUT_WR) {
        nghttp3_conn_shutdown_stream_write(req->httpconn, stream_id);
        continue;
      }
      if (written == NGTCP2_ERR_WRITE_MORE) {
        if (data_len >= 0 && req->httpconn != NULL)
          nghttp3_conn_add_write_offset(req->httpconn, stream_id,
                                        (size_t)data_len);
        continue;
      }
      h3_log_q("client writev_stream", (int)written);
      h3c_fail(req,
               req->handshake_done ? TINTA_H3_PROTOCOL
                                   : TINTA_H3_TLS_HANDSHAKE_FAILED);
      return 0;
    }
    if (data_len >= 0 && req->httpconn != NULL) {
      int rv = nghttp3_conn_add_write_offset(req->httpconn, stream_id,
                                             (size_t)data_len);
      if (rv != 0) {
        h3_log_h("client add_write_offset", rv);
        h3c_fail(req, TINTA_H3_PROTOCOL);
        return 0;
      }
    }
    if (written == 0) break;
    if (!h3c_send_packet(req, buffer, (size_t)written)) {
      h3c_fail(req, TINTA_H3_IO_FAILURE);
      return 0;
    }
  }
  return 1;
}

static void h3c_map_tls_error(h3c_req *req) {
  long verify = SSL_get_verify_result(req->ssl);
  if (!req->alpn_ok && req->handshake_done) {
    h3c_fail(req, TINTA_H3_ALPN_MISMATCH);
    return;
  }
  if (verify != X509_V_OK) {
    if (verify == X509_V_ERR_HOSTNAME_MISMATCH ||
        verify == X509_V_ERR_IP_ADDRESS_MISMATCH)
      h3c_fail(req, TINTA_H3_HOSTNAME_MISMATCH);
    else
      h3c_fail(req, TINTA_H3_TLS_CERTIFICATE);
    return;
  }
  h3c_fail(req, TINTA_H3_TLS_HANDSHAKE_FAILED);
}

static int h3c_read_packet(h3c_req *req) {
  unsigned char buffer[H3_MAX_UDP];
  ssize_t received = recv(req->fd, buffer, sizeof(buffer), 0);
  ngtcp2_path path;
  ngtcp2_pkt_info packet_info;
  int rv = 0;
  if (received < 0) {
    if (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR) return 1;
    h3c_fail(req, TINTA_H3_IO_FAILURE);
    return 0;
  }
  if (received == 0) return 1;
  memset(&path, 0, sizeof(path));
  path.local.addr = (struct sockaddr *)&req->local;
  path.local.addrlen = req->local_len;
  path.remote.addr = (struct sockaddr *)&req->remote;
  path.remote.addrlen = req->remote_len;
  memset(&packet_info, 0, sizeof(packet_info));
  rv = ngtcp2_conn_read_pkt(req->qconn, &path, &packet_info, buffer,
                            (size_t)received, h3_now_ns());
  if (rv == 0) return 1;
  if (req->failed) return 0;
  if (req->response_body_too_large) {
    h3c_fail(req, TINTA_H3_BODY_TOO_LARGE);
    return 0;
  }
  if (req->response_header_too_large) {
    h3c_fail(req, TINTA_H3_HEADER_TOO_LARGE);
    return 0;
  }
  if (rv == NGTCP2_ERR_CRYPTO) {
    h3c_map_tls_error(req);
    return 0;
  }
  if (rv == NGTCP2_ERR_DRAINING || rv == NGTCP2_ERR_IDLE_CLOSE ||
      rv == NGTCP2_ERR_HANDSHAKE_TIMEOUT) {
    h3c_fail(req, TINTA_H3_TIMEOUT);
    return 0;
  }
  if (rv == NGTCP2_ERR_VERSION_NEGOTIATION || req->version_negotiated) {
    h3c_fail(req, TINTA_H3_PROTOCOL);
    return 0;
  }
  if (req->stream_reset) {
    h3c_fail(req, TINTA_H3_STREAM_RESET);
    return 0;
  }
  if (req->goaway_received) {
    h3c_fail(req, TINTA_H3_GOAWAY);
    return 0;
  }
  h3_log_q("client read_pkt", rv);
  h3c_fail(req, req->handshake_done ? TINTA_H3_PROTOCOL
                                    : TINTA_H3_TLS_HANDSHAKE_FAILED);
  return 0;
}

static int h3c_handle_expiry(h3c_req *req) {
  int rv = ngtcp2_conn_handle_expiry(req->qconn, h3_now_ns());
  if (rv == 0) return 1;
  if (rv == NGTCP2_ERR_HANDSHAKE_TIMEOUT || rv == NGTCP2_ERR_IDLE_CLOSE) {
    h3c_fail(req, TINTA_H3_TIMEOUT);
    return 0;
  }
  h3_log_q("client handle_expiry", rv);
  h3c_fail(req, TINTA_H3_PROTOCOL);
  return 0;
}

static int h3c_run(h3c_req *req) {
  req->deadline = h3_now_ns() + (uint64_t)req->timeout_ms * 1000000ull;
  while (!req->complete && !req->failed) {
    uint64_t now = 0;
    uint64_t next = 0;
    int wait = 0;
    struct pollfd pfd;
    if (!h3c_flush(req)) break;
    now = h3_now_ns();
    if (now >= req->deadline) {
      h3c_fail(req, TINTA_H3_TIMEOUT);
      break;
    }
    next = ngtcp2_conn_get_expiry2(req->qconn);
    if (next == UINT64_MAX || next > req->deadline) next = req->deadline;
    wait = next <= now ? 0 : (int)((next - now) / 1000000ull);
    if (wait > H3C_PUMP_SLICE_MS) wait = H3C_PUMP_SLICE_MS;
    pfd.fd = req->fd;
    pfd.events = POLLIN;
    pfd.revents = 0;
    {
      int ready = poll(&pfd, 1, wait);
      if (ready < 0 && errno != EINTR) {
        h3c_fail(req, TINTA_H3_IO_FAILURE);
        break;
      }
      if (ready > 0 && (pfd.revents & (POLLIN | POLLERR | POLLHUP)) != 0) {
        if (!h3c_read_packet(req)) break;
      }
    }
    if (req->failed || req->complete) break;
    if (!h3c_handle_expiry(req)) break;
    if (!req->request_started && req->handshake_confirmed &&
        !h3c_start_request(req))
      break;
  }
  return !req->failed;
}

/* ------------------------------ lifecycle -------------------------------- */

static void h3c_req_free(h3c_req *req) {
  if (req == NULL) return;
  if (req->ssl != NULL) {
    SSL_set_app_data(req->ssl, NULL);
    SSL_free(req->ssl);
  }
  if (req->ossl_ctx != NULL) ngtcp2_crypto_ossl_ctx_del(req->ossl_ctx);
  if (req->qconn != NULL) ngtcp2_conn_del(req->qconn);
  if (req->httpconn != NULL) nghttp3_conn_del(req->httpconn);
  if (req->ssl_ctx != NULL) SSL_CTX_free(req->ssl_ctx);
  if (req->fd >= 0) close(req->fd);
  free(req->host);
  free(req->authority);
  free(req->method);
  free(req->path);
  free(req->header_copy);
  free(req->resp_headers);
  free(req->resp_body);
  free(req->resp_trailers);
  free(req);
}

static int h3c_connect_udp(h3c_req *req, const char *host, int port) {
  struct addrinfo hints;
  struct addrinfo *result = NULL;
  struct addrinfo *candidate = NULL;
  char service[16];
  int fd = -1;
  memset(&hints, 0, sizeof(hints));
  hints.ai_family = AF_UNSPEC;
  hints.ai_socktype = SOCK_DGRAM;
  hints.ai_protocol = IPPROTO_UDP;
  hints.ai_flags = AI_NUMERICSERV;
  snprintf(service, sizeof(service), "%d", port);
  if (getaddrinfo(host, service, &hints, &result) != 0) {
    h3c_fail(req, TINTA_H3_DNS_FAILURE);
    return 0;
  }
  /* Prefiere IPv4 cuando el nombre resuelve a ambas familias: el listener
     local de pruebas y la mayoría de servidores HTTP/3 de este corte son
     IPv4. Un literal o un nombre solo-IPv6 sigue usando IPv6. */
  for (candidate = result; candidate != NULL; candidate = candidate->ai_next) {
    if (candidate->ai_family == AF_INET) break;
  }
  if (candidate == NULL) {
    for (candidate = result; candidate != NULL; candidate = candidate->ai_next) {
      if (candidate->ai_family == AF_INET6) break;
    }
  }
  if (candidate != NULL) {
    fd = socket(candidate->ai_family, candidate->ai_socktype,
                candidate->ai_protocol);
    if (fd >= 0) {
      if (connect(fd, candidate->ai_addr, candidate->ai_addrlen) == 0) {
        memset(&req->remote, 0, sizeof(req->remote));
        memcpy(&req->remote, candidate->ai_addr, candidate->ai_addrlen);
        req->remote_len = (socklen_t)candidate->ai_addrlen;
      } else {
        close(fd);
        fd = -1;
      }
    }
  }
  freeaddrinfo(result);
  if (fd < 0) {
    h3c_fail(req, TINTA_H3_CONNECT_FAILED);
    return 0;
  }
  {
    int flags = fcntl(fd, F_GETFL, 0);
    if (flags >= 0) (void)fcntl(fd, F_SETFL, flags | O_NONBLOCK);
    (void)setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &(int){4 * 1024 * 1024},
                     sizeof(int));
    (void)setsockopt(fd, SOL_SOCKET, SO_SNDBUF, &(int){4 * 1024 * 1024},
                     sizeof(int));
  }
  req->local_len = sizeof(req->local);
  if (getsockname(fd, (struct sockaddr *)&req->local, &req->local_len) != 0) {
    close(fd);
    h3c_fail(req, TINTA_H3_CONNECT_FAILED);
    return 0;
  }
  req->fd = fd;
  return 1;
}

static int h3c_setup_tls(h3c_req *req, const char *ca_file, size_t ca_len) {
  int kind = TINTA_H3_OK;
  req->ssl_ctx = h3c_make_ssl_ctx(ca_file, ca_len, &kind);
  if (req->ssl_ctx == NULL) {
    h3c_fail(req, kind);
    return 0;
  }
  req->ssl = SSL_new(req->ssl_ctx);
  if (req->ssl == NULL) {
    h3c_fail(req, TINTA_H3_TLS_HANDSHAKE_FAILED);
    return 0;
  }
  if (ngtcp2_crypto_ossl_ctx_new(&req->ossl_ctx, req->ssl) != 0) {
    h3c_fail(req, TINTA_H3_TLS_HANDSHAKE_FAILED);
    return 0;
  }
  if (ngtcp2_crypto_ossl_configure_client_session(req->ssl) != 0) {
    h3c_fail(req, TINTA_H3_TLS_HANDSHAKE_FAILED);
    return 0;
  }
  SSL_set_app_data(req->ssl, &req->conn_ref);
  if (!h3c_verify_host(req->ssl, req->host)) {
    h3c_fail(req, TINTA_H3_INVALID_ARGUMENT);
    return 0;
  }
  if (inet_pton(AF_INET, req->host, (unsigned char[16]){0}) != 1 &&
      inet_pton(AF_INET6, req->host, (unsigned char[16]){0}) != 1) {
    if (SSL_set_tlsext_host_name(req->ssl, req->host) != 1) {
      h3c_fail(req, TINTA_H3_TLS_HANDSHAKE_FAILED);
      return 0;
    }
  }
  SSL_set_connect_state(req->ssl);
  return 1;
}

static int h3c_setup_quic(h3c_req *req) {
  ngtcp2_settings settings;
  ngtcp2_transport_params params;
  ngtcp2_path path;
  ngtcp2_cid dcid;
  ngtcp2_cid scid;
  uint8_t dcid_buf[18];
  uint8_t scid_buf[18];
  uint64_t window = (uint64_t)req->max_body + 1024 * 1024;
  if (RAND_bytes(dcid_buf, sizeof(dcid_buf)) != 1 ||
      RAND_bytes(scid_buf, sizeof(scid_buf)) != 1 ||
      RAND_bytes(req->static_secret, sizeof(req->static_secret)) != 1) {
    h3c_fail(req, TINTA_H3_IO_FAILURE);
    return 0;
  }
  ngtcp2_cid_init(&dcid, dcid_buf, sizeof(dcid_buf));
  ngtcp2_cid_init(&scid, scid_buf, sizeof(scid_buf));
  req->cids[0].cid = scid;
  req->cid_count = 1;
  req->conn_ref.get_conn = h3c_get_conn;
  req->conn_ref.user_data = req;
  ngtcp2_settings_default(&settings);
  settings.initial_ts = h3_now_ns();
  settings.handshake_timeout =
      (ngtcp2_duration)req->handshake_timeout_ms * 1000000ull;
  settings.max_window = window;
  settings.max_stream_window = (uint64_t)req->max_body + 256 * 1024;
  ngtcp2_transport_params_default(&params);
  params.initial_max_stream_data_bidi_local = 256 * 1024;
  params.initial_max_stream_data_bidi_remote = (uint64_t)req->max_body + 256 * 1024;
  params.initial_max_stream_data_uni = 256 * 1024;
  params.initial_max_data = window;
  params.initial_max_streams_bidi = (uint64_t)req->max_streams;
  params.initial_max_streams_uni = 8;
  params.max_idle_timeout = (uint64_t)req->idle_timeout_ms;
  params.active_connection_id_limit = 4;
  params.disable_active_migration = 1;
  params.grease_quic_bit = 1;
  memset(&path, 0, sizeof(path));
  path.local.addr = (struct sockaddr *)&req->local;
  path.local.addrlen = req->local_len;
  path.remote.addr = (struct sockaddr *)&req->remote;
  path.remote.addrlen = req->remote_len;
  if (ngtcp2_conn_client_new(&req->qconn, &dcid, &scid, &path,
                             NGTCP2_PROTO_VER_V1, &h3c_qcallbacks, &settings,
                             &params, NULL, req) != 0) {
    h3c_fail(req, TINTA_H3_PROTOCOL);
    return 0;
  }
  ngtcp2_conn_set_tls_native_handle(req->qconn, req->ossl_ctx);
  return 1;
}

static void h3c_send_close(h3c_req *req) {
  unsigned char buffer[H3_MAX_UDP];
  ngtcp2_path_storage path;
  ngtcp2_pkt_info packet_info;
  ngtcp2_ccerr ccerr;
  ngtcp2_ssize written = 0;
  if (req == NULL || req->qconn == NULL) return;
  if (ngtcp2_conn_in_closing_period2(req->qconn) ||
      ngtcp2_conn_in_draining_period2(req->qconn))
    return;
  ngtcp2_path_storage_zero(&path);
  memset(&packet_info, 0, sizeof(packet_info));
  ngtcp2_ccerr_default(&ccerr);
  if (req->failed && req->error_kind != TINTA_H3_TIMEOUT)
    ngtcp2_ccerr_set_application_error(&ccerr, NGHTTP3_H3_INTERNAL_ERROR,
                                       NULL, 0);
  else
    ngtcp2_ccerr_set_application_error(&ccerr, NGHTTP3_H3_NO_ERROR, NULL, 0);
  written = ngtcp2_conn_write_connection_close(
      req->qconn, &path.path, &packet_info, buffer, sizeof(buffer), &ccerr,
      h3_now_ns());
  if (written > 0) (void)h3c_send_packet(req, buffer, (size_t)written);
}

/* ------------------------------ registry --------------------------------- */

static int h3c_result_register(h3c_result *source, int64_t *handle) {
  size_t index = 0;
  h3c_result *slot = NULL;
  pthread_mutex_lock(&h3c_registry_lock);
  for (index = 0; index < h3c_registry_count; index++) {
    if (!h3c_registry[index].used) {
      slot = &h3c_registry[index];
      break;
    }
  }
  if (slot == NULL) {
    if (h3c_registry_count == h3c_registry_capacity) {
      size_t next = h3c_registry_capacity == 0 ? 8 : h3c_registry_capacity * 2;
      h3c_result *grown =
          (h3c_result *)realloc(h3c_registry, next * sizeof(*grown));
      if (grown == NULL) {
        pthread_mutex_unlock(&h3c_registry_lock);
        return 0;
      }
      h3c_registry = grown;
      h3c_registry_capacity = next;
    }
    index = h3c_registry_count++;
    slot = &h3c_registry[index];
    memset(slot, 0, sizeof(*slot));
  }
  *slot = *source;
  slot->used = 1;
  slot->generation = h3c_registry_generation++;
  if (slot->generation == 0) slot->generation = h3c_registry_generation++;
  *handle = (int64_t)(((uint64_t)slot->generation << 32) | (uint64_t)(index + 1));
  pthread_mutex_unlock(&h3c_registry_lock);
  return 1;
}

static h3c_result *h3c_result_acquire(int64_t handle, size_t *out_index) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation = (uint32_t)(bits >> 32);
  size_t index = (size_t)(bits & 0xffffffffu);
  h3c_result *result = NULL;
  if (handle <= 0 || generation == 0 || index == 0) return NULL;
  index -= 1;
  pthread_mutex_lock(&h3c_registry_lock);
  if (index < h3c_registry_count && h3c_registry[index].used &&
      h3c_registry[index].generation == generation) {
    result = &h3c_registry[index];
    if (out_index != NULL) *out_index = index;
  }
  pthread_mutex_unlock(&h3c_registry_lock);
  return result;
}

static void h3c_result_release(size_t index) {
  pthread_mutex_lock(&h3c_registry_lock);
  if (index < h3c_registry_count && h3c_registry[index].used) {
    h3c_registry[index].used = 0;
    free(h3c_registry[index].headers);
    free(h3c_registry[index].body);
    free(h3c_registry[index].trailers);
    memset(&h3c_registry[index], 0, sizeof(h3c_registry[index]));
  }
  pthread_mutex_unlock(&h3c_registry_lock);
}

/* ------------------------------ public API ------------------------------- */

static int h3c_result_fill(h3c_req *req, h3c_result *result) {
  memset(result, 0, sizeof(*result));
  if (req->resp_headers_len > 0) {
    result->headers = h3c_duplicate(req->resp_headers, req->resp_headers_len);
    if (result->headers == NULL) return 0;
  }
  if (req->resp_body_len > 0) {
    result->body = (unsigned char *)malloc(req->resp_body_len);
    if (result->body == NULL) return 0;
    memcpy(result->body, req->resp_body, req->resp_body_len);
  }
  if (req->resp_trailers_len > 0) {
    result->trailers =
        h3c_duplicate(req->resp_trailers, req->resp_trailers_len);
    if (result->trailers == NULL) return 0;
  }
  result->headers_len = req->resp_headers_len;
  result->body_len = req->resp_body_len;
  result->trailers_len = req->resp_trailers_len;
  result->status = req->status;
  return 1;
}

static void h3c_result_cleanup(h3c_result *result) {
  free(result->headers);
  free(result->body);
  free(result->trailers);
  memset(result, 0, sizeof(*result));
}

tinta_h3_client_result tinta_h3_client_request(
    const char *host, size_t host_len, int port, const char *method,
    size_t method_len, const char *path, size_t path_len, const char *headers,
    size_t headers_len, const char *body, size_t body_len, const char *ca_file,
    size_t ca_file_len, int timeout_ms, size_t max_header, size_t max_body,
    int max_streams, int idle_timeout_ms, int handshake_timeout_ms) {
  tinta_h3_client_result result;
  h3c_req *req = NULL;
  h3c_result snapshot;
  int response_ok = 0;
  memset(&result, 0, sizeof(result));
  memset(&snapshot, 0, sizeof(snapshot));
  if (!h3c_crypto_init()) {
    result.kind = TINTA_H3_UNSUPPORTED;
    return result;
  }
  if (host == NULL || host_len == 0 || host_len > H3_MAX_HOST || port <= 0 ||
      port > 65535 || method == NULL || method_len == 0 || method_len > 32 ||
      path == NULL || path_len == 0 || path_len > 64 * 1024 ||
      (path[0] != '/' && !(path_len == 1 && path[0] == '*')) ||
      headers_len > max_header || body_len > max_body ||
      ca_file_len > 64 * 1024 || timeout_ms <= 0 ||
      timeout_ms > H3_MAX_TIMEOUT || max_header == 0 ||
      max_header > (size_t)16 * 1024 * 1024 || max_body == 0 ||
      max_body > H3C_MAX_RESPONSE_BYTES || max_streams <= 0 ||
      max_streams > 1000 || idle_timeout_ms <= 0 ||
      idle_timeout_ms > H3_MAX_TIMEOUT || handshake_timeout_ms <= 0 ||
      handshake_timeout_ms > H3_MAX_TIMEOUT ||
      memchr(host, '\0', host_len) != NULL ||
      memchr(method, '\0', method_len) != NULL ||
      memchr(path, '\0', path_len) != NULL ||
      (headers != NULL && memchr(headers, '\0', headers_len) != NULL) ||
      (headers == NULL && headers_len > 0) ||
      (body == NULL && body_len > 0) ||
      (ca_file == NULL && ca_file_len > 0) ||
      (ca_file != NULL && memchr(ca_file, '\0', ca_file_len) != NULL)) {
    result.kind = TINTA_H3_INVALID_ARGUMENT;
    return result;
  }
  req = (h3c_req *)calloc(1, sizeof(*req));
  if (req == NULL) {
    result.kind = TINTA_H3_IO_FAILURE;
    return result;
  }
  req->fd = -1;
  req->max_header = max_header;
  req->max_body = max_body;
  req->max_streams = max_streams;
  req->idle_timeout_ms = idle_timeout_ms;
  req->timeout_ms = timeout_ms;
  req->handshake_timeout_ms = handshake_timeout_ms;
  req->req_body = body;
  req->req_body_len = body_len;
  req->content_length = -1;
  req->host = h3c_duplicate(host, host_len);
  req->method = h3c_duplicate(method, method_len);
  req->path = h3c_duplicate(path, path_len);
  req->authority = req->host != NULL ? h3c_authority_of(req->host, port) : NULL;
  req->header_copy =
      headers_len > 0 ? h3c_duplicate(headers, headers_len) : h3c_duplicate("", 0);
  if (req->host == NULL || req->method == NULL || req->path == NULL ||
      req->authority == NULL || req->header_copy == NULL) {
    h3c_fail(req, TINTA_H3_IO_FAILURE);
    goto finish;
  }
  req->header_len = headers_len;
  if (!h3c_connect_udp(req, req->host, port)) goto finish;
  if (!h3c_setup_tls(req, ca_file, ca_file_len)) goto finish;
  if (!h3c_setup_quic(req)) goto finish;
  if (!h3c_run(req)) goto finish;
  if (!req->complete) {
    h3c_fail(req, TINTA_H3_PROTOCOL);
    goto finish;
  }
  if (req->response_body_too_large) {
    h3c_fail(req, TINTA_H3_BODY_TOO_LARGE);
    goto finish;
  }
  if (req->response_header_too_large) {
    h3c_fail(req, TINTA_H3_HEADER_TOO_LARGE);
    goto finish;
  }
  if (req->response_invalid || !req->status_final || !req->has_status ||
      req->status < 200 || req->status > 599) {
    h3c_fail(req, TINTA_H3_PROTOCOL);
    goto finish;
  }
  if (req->has_content_length && req->status != 204 && req->status != 304 &&
      strcmp(req->method, "HEAD") != 0 &&
      req->content_length != (int64_t)req->resp_body_len) {
    h3c_fail(req, TINTA_H3_PROTOCOL);
    goto finish;
  }
  if ((req->status == 204 || req->status == 304 ||
       strcmp(req->method, "HEAD") == 0) &&
      req->resp_body_len > 0) {
    h3c_fail(req, TINTA_H3_PROTOCOL);
    goto finish;
  }
  response_ok = 1;
finish:
  h3c_send_close(req);
  if (response_ok) {
    if (!h3c_result_fill(req, &snapshot)) {
      h3c_result_cleanup(&snapshot);
      response_ok = 0;
      h3c_fail(req, TINTA_H3_IO_FAILURE);
    }
  }
  if (response_ok) {
    if (h3c_result_register(&snapshot, &result.handle)) {
      result.ok = 1;
      result.kind = TINTA_H3_OK;
      result.status = snapshot.status;
      h3_hex_size(snapshot.headers_len, &result.headers_needed);
      h3_hex_size(snapshot.body_len, &result.body_needed);
      h3_hex_size(snapshot.trailers_len, &result.trailers_needed);
      snapshot.headers = NULL;
      snapshot.body = NULL;
      snapshot.trailers = NULL;
    } else {
      result.kind = TINTA_H3_IO_FAILURE;
    }
    h3c_result_cleanup(&snapshot);
  } else {
    result.ok = 0;
    result.kind = req->error_kind != 0 ? req->error_kind : TINTA_H3_PROTOCOL;
  }
  h3c_req_free(req);
  return result;
}

tinta_h3_status tinta_h3_client_field(int64_t handle, int field, char *out,
                                      size_t cap) {
  h3c_result *result = h3c_result_acquire(handle, NULL);
  tinta_h3_status status;
  const unsigned char *data = NULL;
  size_t len = 0;
  if (result == NULL) return h3_error(TINTA_H3_CLOSED);
  switch (field) {
  case TINTA_H3_CLIENT_FIELD_HEADERS:
    data = (const unsigned char *)result->headers;
    len = result->headers_len;
    break;
  case TINTA_H3_CLIENT_FIELD_BODY:
    data = result->body;
    len = result->body_len;
    break;
  case TINTA_H3_CLIENT_FIELD_TRAILERS:
    data = (const unsigned char *)result->trailers;
    len = result->trailers_len;
    break;
  default:
    return h3_error(TINTA_H3_INVALID_ARGUMENT);
  }
  if (!h3_hex_write(data, len, out, cap))
    return h3_error(TINTA_H3_INVALID_ARGUMENT);
  status.ok = 1;
  status.kind = TINTA_H3_OK;
  return status;
}

tinta_h3_status tinta_h3_client_release(int64_t handle) {
  size_t index = 0;
  h3c_result *result = h3c_result_acquire(handle, &index);
  if (result == NULL) return h3_error(TINTA_H3_CLOSED);
  h3c_result_release(index);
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

tinta_h3_client_result tinta_h3_client_request(
    const char *host, size_t host_len, int port, const char *method,
    size_t method_len, const char *path, size_t path_len, const char *headers,
    size_t headers_len, const char *body, size_t body_len, const char *ca_file,
    size_t ca_file_len, int timeout_ms, size_t max_header, size_t max_body,
    int max_streams, int idle_timeout_ms, int handshake_timeout_ms) {
  tinta_h3_client_result result;
  (void)host;
  (void)host_len;
  (void)port;
  (void)method;
  (void)method_len;
  (void)path;
  (void)path_len;
  (void)headers;
  (void)headers_len;
  (void)body;
  (void)body_len;
  (void)ca_file;
  (void)ca_file_len;
  (void)timeout_ms;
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

tinta_h3_status tinta_h3_client_field(int64_t handle, int field, char *out,
                                      size_t cap) {
  tinta_h3_status status;
  (void)handle;
  (void)field;
  (void)out;
  (void)cap;
  status.ok = 0;
  status.kind = TINTA_H3_UNSUPPORTED;
  return status;
}

tinta_h3_status tinta_h3_client_release(int64_t handle) {
  tinta_h3_status status;
  (void)handle;
  status.ok = 0;
  status.kind = TINTA_H3_UNSUPPORTED;
  return status;
}

#endif /* OPENSSL_VERSION_NUMBER */
