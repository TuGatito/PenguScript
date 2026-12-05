/* SPDX-License-Identifier: MIT */

/*
 * tinta_tls.c — cliente TLS bloqueante sobre OpenSSL 3.
 *
 * El shim posee los SSL_CTX, SSL y sockets. PenguScript recibe un
 * identificador opaco que se valida contra una tabla interna con contador de
 * generación y de referencias: un identificador inventado no se desreferencia.
 * La memoria de salida se copia a un buffer del llamador; nunca se expone un
 * puntero nativo en la API pública.
 *
 * Es código nativo: no promete memoria segura ni sustituye a las garantías de
 * OpenSSL. La verificación del certificado y del nombre siempre está activa.
 * El socket es no bloqueante y cada operación espera con `poll` hasta su
 * plazo; no hay event loop, DNS asíncrono ni servidor TLS.
 */

#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif

#include "tinta_tls.h"
#include "tinta_tcp_internal.h"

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
#include <openssl/ssl.h>
#include <openssl/x509_vfy.h>

#define TINTA_TLS_MAX_IO ((size_t)16 * 1024 * 1024)
#define TINTA_TLS_MAX_HOST 255
#define TINTA_TLS_MAX_PATH 4096
#define TINTA_TLS_MAX_ALPN 4096
#define TINTA_TLS_MAX_TIMEOUT 600000

typedef struct tinta_tls_slot {
  SSL_CTX *ctx;
  SSL *ssl;
  int fd;
  int closed;
  int closing;
  int used;
  int protocol;
  uint32_t generation;
  size_t index;
  size_t refs;
  char alpn[256];
  size_t alpn_len;
  pthread_mutex_t lock;
} tinta_tls_slot;

static pthread_mutex_t registry_lock = PTHREAD_MUTEX_INITIALIZER;
static tinta_tls_slot **registry_slots = NULL;
static size_t registry_count = 0;
static size_t registry_capacity = 0;
static uint32_t registry_generation = 1;

static pthread_once_t sigpipe_once = PTHREAD_ONCE_INIT;

static void ignore_sigpipe(void) {
  signal(SIGPIPE, SIG_IGN);
}

static tinta_tls_status ok_status(size_t needed) {
  tinta_tls_status status;
  status.ok = 1;
  status.kind = TINTA_TLS_OK;
  status.needed = needed;
  return status;
}

static tinta_tls_status error_status(int kind) {
  tinta_tls_status status;
  status.ok = 0;
  status.kind = kind;
  status.needed = 0;
  return status;
}

static tinta_tls_connect_result connect_error(int kind) {
  tinta_tls_connect_result result;
  result.ok = 0;
  result.kind = kind;
  result.handle = 0;
  result.protocol = TINTA_TLS_ALPN_NONE;
  return result;
}

/* Compara el ALPN elegido con una lista separada por comas. */
static int alpn_accepted(const unsigned char *selected, size_t selected_len,
                         const char *accept) {
  const char *cursor = accept;
  if (accept == NULL || accept[0] == '\0') return 1;
  while (*cursor != '\0') {
    const char *comma = strchr(cursor, ',');
    size_t chunk = comma == NULL ? strlen(cursor) : (size_t)(comma - cursor);
    if (chunk > 0 && chunk == selected_len &&
        memcmp(cursor, selected, selected_len) == 0) {
      return 1;
    }
    if (comma == NULL) break;
    cursor = comma + 1;
  }
  return 0;
}

static int alpn_protocol(const unsigned char *selected, size_t selected_len) {
  if (selected_len == 0) return TINTA_TLS_ALPN_NONE;
  if (selected_len == 8 && memcmp(selected, "http/1.1", 8) == 0) {
    return TINTA_TLS_ALPN_HTTP1;
  }
  if (selected_len == 2 && memcmp(selected, "h2", 2) == 0) {
    return TINTA_TLS_ALPN_H2;
  }
  return TINTA_TLS_ALPN_OTHER;
}

static tinta_tls_read_result read_error(int kind) {
  tinta_tls_read_result result;
  result.ok = 0;
  result.kind = kind;
  result.needed = 0;
  result.eof = 0;
  return result;
}

static tinta_tls_read_result read_ok(size_t needed, int eof) {
  tinta_tls_read_result result;
  result.ok = 1;
  result.kind = TINTA_TLS_OK;
  result.needed = needed;
  result.eof = eof;
  return result;
}

static tinta_tls_write_result write_error(int kind) {
  tinta_tls_write_result result;
  result.ok = 0;
  result.kind = kind;
  result.written = 0;
  return result;
}

static tinta_tls_write_result write_ok(size_t written) {
  tinta_tls_write_result result;
  result.ok = 1;
  result.kind = TINTA_TLS_OK;
  result.written = written;
  return result;
}

/* Copia un texto con longitud explícita; rechaza NUL intermedios. */
static char *copy_text(const char *data, size_t len) {
  char *text;
  if (len > 0 && data == NULL) return NULL;
  if (len > 0 && memchr(data, '\0', len) != NULL) return NULL;
  text = (char *)malloc(len + 1);
  if (text == NULL) return NULL;
  if (len > 0) memcpy(text, data, len);
  text[len] = '\0';
  return text;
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

static int set_nonblocking(int fd) {
  int flags = fcntl(fd, F_GETFL, 0);
  if (flags < 0) return 0;
  return fcntl(fd, F_SETFL, flags | O_NONBLOCK) == 0;
}

/* Espera E/S con plazo. Devuelve 1 si hay evento, 0 si vence, -1 si falla. */
static int wait_fd(int fd, short events, long long deadline) {
  struct pollfd entry;
  for (;;) {
    int waited = remaining_ms(deadline);
    int ready;
    if (waited <= 0) return 0;
    entry.fd = fd;
    entry.events = events;
    entry.revents = 0;
    ready = poll(&entry, 1, waited);
    if (ready < 0) {
      if (errno == EINTR) continue;
      return -1;
    }
    if (ready == 0) return 0;
    if ((entry.revents & (events | POLLERR | POLLHUP | POLLNVAL)) != 0) {
      return 1;
    }
  }
}

static int is_ip_literal(const char *host) {
  unsigned char address[16];
  return inet_pton(AF_INET, host, address) == 1 ||
         inet_pton(AF_INET6, host, address) == 1;
}

/* Convierte "h2,http/1.1" al formato de lista de ALPN. */
static int build_alpn(const char *alpn, unsigned char **out,
                      unsigned int *out_len) {
  unsigned char *wire;
  size_t length;
  size_t position = 0;
  const char *cursor;

  *out = NULL;
  *out_len = 0;
  length = strlen(alpn);
  if (length == 0) return 1;
  wire = (unsigned char *)malloc(length + 1);
  if (wire == NULL) return 0;
  cursor = alpn;
  while (*cursor != '\0') {
    const char *comma = strchr(cursor, ',');
    size_t chunk = comma == NULL ? strlen(cursor) : (size_t)(comma - cursor);
    if (chunk == 0 || chunk > 255 || (comma != NULL && comma[1] == '\0')) {
      free(wire);
      return 0;
    }
    wire[position] = (unsigned char)chunk;
    memcpy(wire + position + 1, cursor, chunk);
    position += chunk + 1;
    cursor = comma == NULL ? cursor + chunk : comma + 1;
  }
  *out = wire;
  *out_len = (unsigned int)position;
  return 1;
}

static int connect_one(const struct addrinfo *candidate, long long deadline,
                       int *kind_out) {
  int fd = socket(candidate->ai_family, candidate->ai_socktype,
                  candidate->ai_protocol);
  int error_code;
  socklen_t error_len = sizeof(error_code);

  if (fd < 0) {
    *kind_out = TINTA_TLS_CONNECT_FAILED;
    return -1;
  }
  if (!set_nonblocking(fd)) {
    close(fd);
    *kind_out = TINTA_TLS_BACKEND_FAILURE;
    return -1;
  }
  if (connect(fd, candidate->ai_addr, candidate->ai_addrlen) == 0) return fd;
  error_code = errno;
  if (error_code != EINPROGRESS && error_code != EWOULDBLOCK) {
    close(fd);
    *kind_out = error_code == ECONNREFUSED ? TINTA_TLS_REFUSED
                                           : TINTA_TLS_CONNECT_FAILED;
    return -1;
  }
  if (wait_fd(fd, POLLOUT, deadline) != 1) {
    close(fd);
    *kind_out = remaining_ms(deadline) == 0 ? TINTA_TLS_TIMEOUT
                                            : TINTA_TLS_CONNECT_FAILED;
    return -1;
  }
  if (getsockopt(fd, SOL_SOCKET, SO_ERROR, &error_code, &error_len) != 0) {
    close(fd);
    *kind_out = TINTA_TLS_BACKEND_FAILURE;
    return -1;
  }
  if (error_code != 0) {
    close(fd);
    *kind_out = error_code == ECONNREFUSED ? TINTA_TLS_REFUSED
                                           : TINTA_TLS_CONNECT_FAILED;
    return -1;
  }
  return fd;
}

static int connect_socket(const char *host, int port, int timeout_ms,
                          int *kind_out) {
  struct addrinfo hints;
  struct addrinfo *results = NULL;
  struct addrinfo *candidate;
  char service[16];
  long long deadline = monotonic_ms() + (long long)timeout_ms;
  int last_kind = TINTA_TLS_CONNECT_FAILED;
  int saw_refused = 0;
  int saw_timeout = 0;

  snprintf(service, sizeof(service), "%d", port);
  memset(&hints, 0, sizeof(hints));
  hints.ai_family = AF_UNSPEC;
  hints.ai_socktype = SOCK_STREAM;
  hints.ai_protocol = IPPROTO_TCP;
  if (getaddrinfo(host, service, &hints, &results) != 0) {
    *kind_out = TINTA_TLS_DNS_FAILURE;
    return -1;
  }
  candidate = results;
  while (candidate != NULL) {
    int kind = TINTA_TLS_CONNECT_FAILED;
    int fd = connect_one(candidate, deadline, &kind);
    if (fd >= 0) {
      freeaddrinfo(results);
      return fd;
    }
    last_kind = kind;
    if (kind == TINTA_TLS_REFUSED) saw_refused = 1;
    if (kind == TINTA_TLS_TIMEOUT) saw_timeout = 1;
    candidate = candidate->ai_next;
  }
  freeaddrinfo(results);
  if (saw_refused) *kind_out = TINTA_TLS_REFUSED;
  else if (saw_timeout) *kind_out = TINTA_TLS_TIMEOUT;
  else *kind_out = last_kind;
  return -1;
}

static int set_peer_name(SSL *ssl, const char *host) {
  X509_VERIFY_PARAM *param = SSL_get0_param(ssl);
  if (param == NULL) return 0;
  if (is_ip_literal(host)) {
    return X509_VERIFY_PARAM_set1_ip_asc(param, host) == 1;
  }
  return X509_VERIFY_PARAM_set1_host(param, host, 0) == 1;
}

static int configure_context(SSL_CTX *ctx, const char *ca_file) {
  if (SSL_CTX_set_min_proto_version(ctx, TLS1_2_VERSION) != 1) return 0;
  if (SSL_CTX_set_max_proto_version(ctx, TLS1_3_VERSION) != 1) return 0;
  (void)SSL_CTX_set_options(ctx, SSL_OP_NO_COMPRESSION);
  SSL_CTX_set_verify(ctx, SSL_VERIFY_PEER, NULL);
  SSL_CTX_set_verify_depth(ctx, 10);
  if (ca_file[0] == '\0') {
    return SSL_CTX_set_default_verify_paths(ctx) == 1;
  }
  return SSL_CTX_load_verify_locations(ctx, ca_file, NULL) == 1;
}

static int certificate_error_kind(long verify_result) {
  if (verify_result == X509_V_ERR_HOSTNAME_MISMATCH ||
      verify_result == X509_V_ERR_IP_ADDRESS_MISMATCH) {
    return TINTA_TLS_HOSTNAME_MISMATCH;
  }
  return TINTA_TLS_CERTIFICATE_VERIFICATION;
}

/* Espera a que SSL quiera leer o escribir, con el plazo de la operación. */
static int wait_ssl(int ssl_error, int fd, long long deadline) {
  short events;
  if (ssl_error == SSL_ERROR_WANT_READ) events = POLLIN;
  else if (ssl_error == SSL_ERROR_WANT_WRITE) events = POLLOUT;
  else return -1;
  return wait_fd(fd, events, deadline);
}

static int register_stream(SSL_CTX *ctx, SSL *ssl, int fd, int64_t *handle) {
  tinta_tls_slot *slot = NULL;
  size_t index = 0;
  uint32_t generation = 0;
  int found = 0;

  pthread_mutex_lock(&registry_lock);
  while (index < registry_count) {
    tinta_tls_slot *candidate = registry_slots[index];
    if (candidate == NULL || (!candidate->used && candidate->refs == 0)) {
      slot = candidate;
      found = 1;
      break;
    }
    index += 1;
  }
  if (!found) {
    if (registry_count == registry_capacity) {
      size_t next = registry_capacity == 0 ? 8 : registry_capacity * 2;
      tinta_tls_slot **grown =
          (tinta_tls_slot **)realloc(registry_slots, next * sizeof(*grown));
      if (grown == NULL) {
        pthread_mutex_unlock(&registry_lock);
        return 0;
      }
      registry_slots = grown;
      registry_capacity = next;
    }
    index = registry_count;
  }
  if (slot == NULL) {
    slot = (tinta_tls_slot *)calloc(1, sizeof(*slot));
    if (slot == NULL) {
      pthread_mutex_unlock(&registry_lock);
      return 0;
    }
    if (pthread_mutex_init(&slot->lock, NULL) != 0) {
      free(slot);
      pthread_mutex_unlock(&registry_lock);
      return 0;
    }
    registry_slots[index] = slot;
    if (!found) registry_count += 1;
  }
  if (slot->refs != 0) {
    pthread_mutex_unlock(&registry_lock);
    return 0;
  }
  generation = registry_generation;
  registry_generation += 1;
  if (registry_generation == 0 || registry_generation > 0x7FFFFFFFu) {
    registry_generation = 1;
  }
  slot->ctx = ctx;
  slot->ssl = ssl;
  slot->fd = fd;
  slot->closed = 0;
  slot->closing = 0;
  slot->used = 1;
  slot->generation = generation;
  slot->index = index;
  slot->refs = 0;
  *handle = (int64_t)(((uint64_t)generation << 32) | (uint64_t)index);
  pthread_mutex_unlock(&registry_lock);
  return 1;
}

static tinta_tls_slot *slot_acquire(int64_t handle) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation = (uint32_t)(bits >> 32);
  uint32_t index = (uint32_t)bits;
  tinta_tls_slot *slot = NULL;

  if (handle <= 0 || generation == 0) return NULL;
  pthread_mutex_lock(&registry_lock);
  if ((size_t)index < registry_count) {
    slot = registry_slots[index];
    if (slot != NULL && slot->used && slot->generation == generation &&
        !slot->closing) {
      slot->refs += 1;
    } else {
      slot = NULL;
    }
  }
  pthread_mutex_unlock(&registry_lock);
  return slot;
}

static tinta_tls_slot *slot_begin_close(int64_t handle) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation = (uint32_t)(bits >> 32);
  uint32_t index = (uint32_t)bits;
  tinta_tls_slot *slot = NULL;

  if (handle <= 0 || generation == 0) return NULL;
  pthread_mutex_lock(&registry_lock);
  if ((size_t)index < registry_count) {
    slot = registry_slots[index];
    if (slot != NULL && slot->used && slot->generation == generation &&
        !slot->closing) {
      slot->closing = 1;
      slot->used = 0;
      slot->refs += 1;
    } else {
      slot = NULL;
    }
  }
  pthread_mutex_unlock(&registry_lock);
  return slot;
}

static void slot_release(tinta_tls_slot *slot) {
  int destroy = 0;
  size_t index = slot->index;

  pthread_mutex_lock(&registry_lock);
  slot->refs -= 1;
  if (slot->closing && slot->refs == 0) {
    registry_slots[index] = NULL;
    destroy = 1;
  }
  pthread_mutex_unlock(&registry_lock);
  if (destroy) {
    pthread_mutex_destroy(&slot->lock);
    free(slot);
  }
}

static void stream_free(tinta_tls_slot *slot) {
  if (slot->ssl != NULL) {
    SSL_free(slot->ssl);
    slot->ssl = NULL;
  }
  if (slot->fd >= 0) {
    shutdown(slot->fd, SHUT_RDWR);
    close(slot->fd);
    slot->fd = -1;
  }
  if (slot->ctx != NULL) {
    SSL_CTX_free(slot->ctx);
    slot->ctx = NULL;
  }
  slot->closed = 1;
}

/* Crea y configura el contexto TLS. Devuelve NULL y el código estable si la
 * CA no se puede cargar o el backend falla. */
static SSL_CTX *prepare_context(const char *ca_text, int *kind_out) {
  SSL_CTX *ctx;

  ERR_clear_error();
  ctx = SSL_CTX_new(TLS_client_method());
  if (ctx == NULL) {
    *kind_out = TINTA_TLS_BACKEND_FAILURE;
    return NULL;
  }
  if (!configure_context(ctx, ca_text)) {
    SSL_CTX_free(ctx);
    *kind_out = TINTA_TLS_INVALID_CA_FILE;
    return NULL;
  }
  return ctx;
}

/* Hace el handshake sobre `fd`, que pasa a ser propiedad de esta función.
 * `ctx` también pasa a ser propiedad de esta función. Si algo falla cierra
 * `fd` y libera `ctx`; si termina bien registra el SSL y el socket. */
static tinta_tls_connect_result tls_upgrade_fd(
    SSL_CTX *ctx, int fd, const char *host_text,
    const unsigned char *alpn_wire, unsigned int alpn_wire_len,
    const char *accept, int allow_no_alpn, int timeout_ms) {
  tinta_tls_connect_result failure;
  SSL *ssl = NULL;
  int64_t handle = 0;
  long long deadline;
  int kind = TINTA_TLS_OK;
  const unsigned char *selected = NULL;
  unsigned int selected_len = 0;
  int protocol = TINTA_TLS_ALPN_NONE;

  pthread_once(&sigpipe_once, ignore_sigpipe);
  if (!set_nonblocking(fd)) {
    close(fd);
    SSL_CTX_free(ctx);
    return connect_error(TINTA_TLS_BACKEND_FAILURE);
  }
  ERR_clear_error();
  ssl = SSL_new(ctx);
  if (ssl == NULL) {
    SSL_CTX_free(ctx);
    close(fd);
    return connect_error(TINTA_TLS_BACKEND_FAILURE);
  }
  if (SSL_set_fd(ssl, fd) != 1) {
    failure = connect_error(TINTA_TLS_BACKEND_FAILURE);
    goto done;
  }
  if (!set_peer_name(ssl, host_text)) {
    failure = connect_error(TINTA_TLS_INVALID_HOST);
    goto done;
  }
  if (!is_ip_literal(host_text)) {
    if (SSL_set_tlsext_host_name(ssl, host_text) != 1) {
      failure = connect_error(TINTA_TLS_BACKEND_FAILURE);
      goto done;
    }
  }
  if (alpn_wire_len > 0 &&
      SSL_set_alpn_protos(ssl, alpn_wire, alpn_wire_len) != 0) {
    failure = connect_error(TINTA_TLS_INVALID_ALPN);
    goto done;
  }

  deadline = monotonic_ms() + (long long)timeout_ms;
  for (;;) {
    int connected;
    int ssl_error;
    int ready;
    ERR_clear_error();
    connected = SSL_connect(ssl);
    if (connected == 1) break;
    ssl_error = SSL_get_error(ssl, connected);
    ready = wait_ssl(ssl_error, fd, deadline);
    if (ready == 1) continue;
    if (ready == 0) {
      kind = TINTA_TLS_TIMEOUT;
    } else {
      long verify_result = SSL_get_verify_result(ssl);
      unsigned long ssl_error_code = ERR_peek_last_error();
      if (verify_result != X509_V_OK) {
        kind = certificate_error_kind(verify_result);
      } else if (ERR_GET_LIB(ssl_error_code) == ERR_LIB_SSL &&
                 (ERR_GET_REASON(ssl_error_code) ==
                      SSL_R_NO_APPLICATION_PROTOCOL ||
                  ERR_GET_REASON(ssl_error_code) ==
                      SSL_R_TLSV1_ALERT_NO_APPLICATION_PROTOCOL)) {
        kind = TINTA_TLS_ALPN_MISMATCH;
      } else {
        kind = TINTA_TLS_HANDSHAKE_FAILED;
      }
    }
    failure = connect_error(kind);
    goto done;
  }

  if (alpn_wire_len > 0) {
    SSL_get0_alpn_selected(ssl, &selected, &selected_len);
    if (selected_len == 0) {
      if (!allow_no_alpn) {
        failure = connect_error(TINTA_TLS_ALPN_MISMATCH);
        goto done;
      }
    } else if (!alpn_accepted(selected, selected_len, accept)) {
      failure = connect_error(TINTA_TLS_ALPN_MISMATCH);
      goto done;
    }
    protocol = alpn_protocol(selected, selected_len);
  }

  if (!register_stream(ctx, ssl, fd, &handle)) {
    failure = connect_error(TINTA_TLS_BACKEND_FAILURE);
    goto done;
  }
  {
    tinta_tls_slot *slot = slot_acquire(handle);
    if (slot != NULL) {
      size_t copy_len = selected_len < sizeof(slot->alpn)
                            ? (size_t)selected_len
                            : sizeof(slot->alpn) - 1;
      pthread_mutex_lock(&slot->lock);
      slot->protocol = protocol;
      slot->alpn_len = copy_len;
      if (copy_len > 0) memcpy(slot->alpn, selected, copy_len);
      slot->alpn[copy_len] = '\0';
      pthread_mutex_unlock(&slot->lock);
      slot_release(slot);
    }
  }
  failure.ok = 1;
  failure.kind = TINTA_TLS_OK;
  failure.handle = handle;
  failure.protocol = protocol;
  ERR_clear_error();
  return failure;

done:
  if (ssl != NULL) SSL_free(ssl);
  if (fd >= 0) close(fd);
  if (ctx != NULL) SSL_CTX_free(ctx);
  ERR_clear_error();
  return failure;
}

tinta_tls_connect_result tinta_tls_connect(
    const char *host, size_t host_len, int port, const char *ca_file,
    size_t ca_len, const char *alpn, size_t alpn_len, int timeout_ms) {
  char *host_text = NULL;
  char *ca_text = NULL;
  char *alpn_text = NULL;
  unsigned char *alpn_wire = NULL;
  unsigned int alpn_wire_len = 0;
  SSL_CTX *ctx = NULL;
  int ctx_kind = TINTA_TLS_OK;
  int fd = -1;
  int kind = TINTA_TLS_OK;
  tinta_tls_connect_result result;

  if (host_len == 0 || host_len > TINTA_TLS_MAX_HOST) {
    return connect_error(TINTA_TLS_INVALID_HOST);
  }
  if (port <= 0 || port > 65535) {
    return connect_error(TINTA_TLS_INVALID_PORT);
  }
  if (timeout_ms <= 0 || timeout_ms > TINTA_TLS_MAX_TIMEOUT) {
    return connect_error(TINTA_TLS_INVALID_TIMEOUT);
  }
  if (ca_len > TINTA_TLS_MAX_PATH || alpn_len > TINTA_TLS_MAX_ALPN) {
    return connect_error(TINTA_TLS_INPUT_TOO_LARGE);
  }

  host_text = copy_text(host, host_len);
  if (host_text == NULL || host_text[0] == '\0') {
    free(host_text);
    return connect_error(TINTA_TLS_INVALID_HOST);
  }
  ca_text = copy_text(ca_file, ca_len);
  if (ca_text == NULL) {
    free(host_text);
    return connect_error(TINTA_TLS_INVALID_CA_FILE);
  }
  alpn_text = copy_text(alpn, alpn_len);
  if (alpn_text == NULL) {
    free(ca_text);
    free(host_text);
    return connect_error(TINTA_TLS_INVALID_ALPN);
  }
  if (!build_alpn(alpn_text, &alpn_wire, &alpn_wire_len)) {
    free(alpn_text);
    free(ca_text);
    free(host_text);
    return connect_error(TINTA_TLS_INVALID_ALPN);
  }

  /* La CA se valida antes de abrir el socket, como en B.1.2b. */
  ctx = prepare_context(ca_text, &ctx_kind);
  if (ctx == NULL) {
    free(alpn_wire);
    free(alpn_text);
    free(ca_text);
    free(host_text);
    return connect_error(ctx_kind);
  }

  pthread_once(&sigpipe_once, ignore_sigpipe);
  fd = connect_socket(host_text, port, timeout_ms, &kind);
  if (fd < 0) {
    SSL_CTX_free(ctx);
    result = connect_error(kind);
  } else {
    result = tls_upgrade_fd(ctx, fd, host_text, alpn_wire, alpn_wire_len,
                            "http/1.1", 1, timeout_ms);
  }
  free(alpn_wire);
  free(alpn_text);
  free(ca_text);
  free(host_text);
  return result;
}

tinta_tls_connect_result tinta_tls_connect_negotiated(
    const char *host, size_t host_len, int port, const char *ca_file,
    size_t ca_len, const char *alpn, size_t alpn_len, const char *accept,
    size_t accept_len, int allow_no_alpn, int timeout_ms) {
  char *host_text = NULL;
  char *ca_text = NULL;
  char *alpn_text = NULL;
  char *accept_text = NULL;
  unsigned char *alpn_wire = NULL;
  unsigned int alpn_wire_len = 0;
  SSL_CTX *ctx = NULL;
  int ctx_kind = TINTA_TLS_OK;
  int fd = -1;
  int kind = TINTA_TLS_OK;
  tinta_tls_connect_result result;

  if (host_len == 0 || host_len > TINTA_TLS_MAX_HOST) {
    return connect_error(TINTA_TLS_INVALID_HOST);
  }
  if (port <= 0 || port > 65535) {
    return connect_error(TINTA_TLS_INVALID_PORT);
  }
  if (timeout_ms <= 0 || timeout_ms > TINTA_TLS_MAX_TIMEOUT) {
    return connect_error(TINTA_TLS_INVALID_TIMEOUT);
  }
  if (ca_len > TINTA_TLS_MAX_PATH || alpn_len > TINTA_TLS_MAX_ALPN ||
      accept_len > TINTA_TLS_MAX_ALPN) {
    return connect_error(TINTA_TLS_INPUT_TOO_LARGE);
  }

  host_text = copy_text(host, host_len);
  if (host_text == NULL || host_text[0] == '\0') {
    free(host_text);
    return connect_error(TINTA_TLS_INVALID_HOST);
  }
  ca_text = copy_text(ca_file, ca_len);
  if (ca_text == NULL) {
    free(host_text);
    return connect_error(TINTA_TLS_INVALID_CA_FILE);
  }
  alpn_text = copy_text(alpn, alpn_len);
  if (alpn_text == NULL) {
    free(ca_text);
    free(host_text);
    return connect_error(TINTA_TLS_INVALID_ALPN);
  }
  accept_text = copy_text(accept, accept_len);
  if (accept_text == NULL) {
    free(alpn_text);
    free(ca_text);
    free(host_text);
    return connect_error(TINTA_TLS_INVALID_ALPN);
  }
  if (!build_alpn(alpn_text, &alpn_wire, &alpn_wire_len)) {
    free(accept_text);
    free(alpn_text);
    free(ca_text);
    free(host_text);
    return connect_error(TINTA_TLS_INVALID_ALPN);
  }

  ctx = prepare_context(ca_text, &ctx_kind);
  if (ctx == NULL) {
    free(alpn_wire);
    free(accept_text);
    free(alpn_text);
    free(ca_text);
    free(host_text);
    return connect_error(ctx_kind);
  }

  pthread_once(&sigpipe_once, ignore_sigpipe);
  fd = connect_socket(host_text, port, timeout_ms, &kind);
  if (fd < 0) {
    SSL_CTX_free(ctx);
    result = connect_error(kind);
  } else {
    result = tls_upgrade_fd(ctx, fd, host_text, alpn_wire, alpn_wire_len,
                            accept_text, allow_no_alpn, timeout_ms);
  }
  free(alpn_wire);
  free(accept_text);
  free(alpn_text);
  free(ca_text);
  free(host_text);
  return result;
}

tinta_tls_connect_result tinta_tls_connect_adopted(
    int64_t tcp_handle, const char *host, size_t host_len, const char *ca_file,
    size_t ca_len, const char *alpn, size_t alpn_len, int timeout_ms) {
  char *host_text = NULL;
  char *ca_text = NULL;
  char *alpn_text = NULL;
  unsigned char *alpn_wire = NULL;
  unsigned int alpn_wire_len = 0;
  SSL_CTX *ctx = NULL;
  int ctx_kind = TINTA_TLS_OK;
  tinta_tcp_status detached;
  tinta_tls_connect_result result;
  int fd = -1;

  if (host_len == 0 || host_len > TINTA_TLS_MAX_HOST) {
    return connect_error(TINTA_TLS_INVALID_HOST);
  }
  if (timeout_ms <= 0 || timeout_ms > TINTA_TLS_MAX_TIMEOUT) {
    return connect_error(TINTA_TLS_INVALID_TIMEOUT);
  }
  if (ca_len > TINTA_TLS_MAX_PATH || alpn_len > TINTA_TLS_MAX_ALPN) {
    return connect_error(TINTA_TLS_INPUT_TOO_LARGE);
  }

  host_text = copy_text(host, host_len);
  if (host_text == NULL || host_text[0] == '\0') {
    free(host_text);
    return connect_error(TINTA_TLS_INVALID_HOST);
  }
  ca_text = copy_text(ca_file, ca_len);
  if (ca_text == NULL) {
    free(host_text);
    return connect_error(TINTA_TLS_INVALID_CA_FILE);
  }
  alpn_text = copy_text(alpn, alpn_len);
  if (alpn_text == NULL) {
    free(ca_text);
    free(host_text);
    return connect_error(TINTA_TLS_INVALID_ALPN);
  }
  if (!build_alpn(alpn_text, &alpn_wire, &alpn_wire_len)) {
    free(alpn_text);
    free(ca_text);
    free(host_text);
    return connect_error(TINTA_TLS_INVALID_ALPN);
  }

  ctx = prepare_context(ca_text, &ctx_kind);
  if (ctx == NULL) {
    free(alpn_wire);
    free(alpn_text);
    free(ca_text);
    free(host_text);
    return connect_error(ctx_kind);
  }

  detached = tinta_tcp_detach_fd(tcp_handle, &fd);
  if (!detached.ok) {
    SSL_CTX_free(ctx);
    free(alpn_wire);
    free(alpn_text);
    free(ca_text);
    free(host_text);
    return connect_error(detached.kind == TINTA_TCP_CLOSED
                             ? TINTA_TLS_CLOSED
                             : TINTA_TLS_BACKEND_FAILURE);
  }

  result = tls_upgrade_fd(ctx, fd, host_text, alpn_wire, alpn_wire_len,
                          "http/1.1", 1, timeout_ms);
  free(alpn_wire);
  free(alpn_text);
  free(ca_text);
  free(host_text);
  return result;
}

tinta_tls_status tinta_tls_read_measure(size_t max_bytes) {
  size_t needed = 0;
  if (max_bytes == 0 || max_bytes > TINTA_TLS_MAX_IO) {
    return error_status(TINTA_TLS_INVALID_ARGUMENT);
  }
  if (!hex_size(max_bytes, &needed)) {
    return error_status(TINTA_TLS_INPUT_TOO_LARGE);
  }
  return ok_status(needed);
}

tinta_tls_read_result tinta_tls_read(int64_t handle, size_t max_bytes,
                                     int timeout_ms, char *out, size_t cap) {
  tinta_tls_slot *slot = NULL;
  unsigned char *buffer = NULL;
  size_t needed = 0;
  long long deadline;
  int eof = 0;
  int received = 0;
  int kind = TINTA_TLS_OK;
  tinta_tls_read_result result;

  if (max_bytes == 0 || max_bytes > TINTA_TLS_MAX_IO) {
    return read_error(TINTA_TLS_INVALID_ARGUMENT);
  }
  if (timeout_ms <= 0 || timeout_ms > TINTA_TLS_MAX_TIMEOUT) {
    return read_error(TINTA_TLS_INVALID_TIMEOUT);
  }
  if (!hex_size(max_bytes, &needed)) {
    return read_error(TINTA_TLS_INPUT_TOO_LARGE);
  }
  if (out == NULL || cap < needed) {
    return read_error(TINTA_TLS_BACKEND_FAILURE);
  }
  slot = slot_acquire(handle);
  if (slot == NULL) return read_error(TINTA_TLS_CLOSED);
  buffer = (unsigned char *)malloc(max_bytes);
  if (buffer == NULL) {
    slot_release(slot);
    return read_error(TINTA_TLS_BACKEND_FAILURE);
  }

  pthread_mutex_lock(&slot->lock);
  if (slot->closed) {
    pthread_mutex_unlock(&slot->lock);
    free(buffer);
    slot_release(slot);
    return read_error(TINTA_TLS_CLOSED);
  }
  deadline = monotonic_ms() + (long long)timeout_ms;
  for (;;) {
    int ssl_error;
    int ready;
    ERR_clear_error();
    received = SSL_read(slot->ssl, buffer, (int)max_bytes);
    if (received > 0) break;
    ssl_error = SSL_get_error(slot->ssl, received);
    if (ssl_error == SSL_ERROR_ZERO_RETURN) {
      eof = 1;
      received = 0;
      break;
    }
    ready = wait_ssl(ssl_error, slot->fd, deadline);
    if (ready == 1) continue;
    kind = ready == 0 ? TINTA_TLS_TIMEOUT : TINTA_TLS_IO_FAILURE;
    break;
  }
  pthread_mutex_unlock(&slot->lock);

  if (kind != TINTA_TLS_OK) {
    free(buffer);
    slot_release(slot);
    ERR_clear_error();
    return read_error(kind);
  }
  if (!hex_write(buffer, (size_t)received, out, cap)) {
    free(buffer);
    slot_release(slot);
    ERR_clear_error();
    return read_error(TINTA_TLS_BACKEND_FAILURE);
  }
  result = read_ok((size_t)received * 2 + 1, eof);
  free(buffer);
  slot_release(slot);
  ERR_clear_error();
  return result;
}

tinta_tls_write_result tinta_tls_write(int64_t handle, const char *data,
                                       size_t data_len, int timeout_ms) {
  tinta_tls_slot *slot = NULL;
  size_t offset = 0;
  long long deadline;
  int kind = TINTA_TLS_OK;

  if (data_len > TINTA_TLS_MAX_IO) {
    return write_error(TINTA_TLS_INPUT_TOO_LARGE);
  }
  if (timeout_ms <= 0 || timeout_ms > TINTA_TLS_MAX_TIMEOUT) {
    return write_error(TINTA_TLS_INVALID_TIMEOUT);
  }
  if (data_len > 0 && data == NULL) {
    return write_error(TINTA_TLS_INVALID_ARGUMENT);
  }
  slot = slot_acquire(handle);
  if (slot == NULL) return write_error(TINTA_TLS_CLOSED);
  pthread_mutex_lock(&slot->lock);
  if (slot->closed) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return write_error(TINTA_TLS_CLOSED);
  }
  if (data_len == 0) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return write_ok(0);
  }
  deadline = monotonic_ms() + (long long)timeout_ms;
  while (offset < data_len) {
    size_t remaining = data_len - offset;
    int chunk = remaining > (size_t)INT_MAX ? INT_MAX : (int)remaining;
    int written;
    int ssl_error;
    int ready;

    ERR_clear_error();
    written = SSL_write(slot->ssl, data + offset, chunk);
    if (written > 0) {
      offset += (size_t)written;
      continue;
    }
    ssl_error = SSL_get_error(slot->ssl, written);
    ready = wait_ssl(ssl_error, slot->fd, deadline);
    if (ready == 1) continue;
    kind = ready == 0 ? TINTA_TLS_TIMEOUT : TINTA_TLS_IO_FAILURE;
    break;
  }
  pthread_mutex_unlock(&slot->lock);
  slot_release(slot);
  ERR_clear_error();
  if (kind != TINTA_TLS_OK) {
    tinta_tls_write_result failure = write_error(kind);
    failure.written = offset;
    return failure;
  }
  return write_ok(offset);
}

tinta_tls_status tinta_tls_close(int64_t handle) {
  tinta_tls_slot *slot = slot_begin_close(handle);
  if (slot == NULL) return error_status(TINTA_TLS_CLOSED);
  pthread_mutex_lock(&slot->lock);
  if (!slot->closed) {
    ERR_clear_error();
    (void)SSL_shutdown(slot->ssl);
    stream_free(slot);
    ERR_clear_error();
  }
  pthread_mutex_unlock(&slot->lock);
  slot_release(slot);
  return ok_status(0);
}
