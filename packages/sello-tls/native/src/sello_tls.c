/* SPDX-License-Identifier: Apache-2.0 */

/*
 * sello_tls.c — cliente TLS bloqueante sobre OpenSSL 3.
 *
 * El shim posee los SSL_CTX, SSL y sockets. PenguScript recibe un identificador
 * opaco que se valida contra una tabla interna con contador de generación y de
 * referencias: un identificador inventado no se desreferencia. La memoria de
 * salida la posee el shim o se copia a un buffer del llamador; nunca se expone
 * un puntero nativo en la API pública.
 *
 * Es código nativo: no promete memoria segura ni sustituye a las garantías de
 * OpenSSL. La verificación del certificado y del nombre siempre está activa.
 */

#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif

#include "sello_tls.h"

#include <arpa/inet.h>
#include <errno.h>
#include <limits.h>
#include <netdb.h>
#include <netinet/in.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/types.h>
#include <unistd.h>

#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/opensslv.h>
#include <openssl/pem.h>
#include <openssl/ssl.h>
#include <openssl/x509.h>
#include <openssl/x509_vfy.h>

#define SELLO_TLS_MAX_IO ((size_t)16 * 1024 * 1024)
#define SELLO_TLS_MAX_HOST 255
#define SELLO_TLS_MAX_PATH 4096
#define SELLO_TLS_MAX_ALPN_TEXT 4096

typedef struct sello_tls_slot {
  SSL_CTX *ctx;
  SSL *ssl;
  int fd;
  int closed;
  int closing;
  int used;
  uint32_t generation;
  size_t index;
  unsigned long refs;
  pthread_mutex_t lock;
} sello_tls_slot;

static pthread_mutex_t registry_lock = PTHREAD_MUTEX_INITIALIZER;
static sello_tls_slot **registry_slots = NULL;
static size_t registry_count = 0;
static size_t registry_capacity = 0;
static uint32_t registry_generation = 1;

static pthread_once_t sigpipe_once = PTHREAD_ONCE_INIT;

static void ignore_sigpipe(void) {
  signal(SIGPIPE, SIG_IGN);
}

static sello_tls_status ok_status(size_t needed) {
  sello_tls_status status;
  status.ok = 1;
  status.kind = SELLO_TLS_OK;
  status.needed = needed;
  return status;
}

static sello_tls_status error_status(int kind) {
  sello_tls_status status;
  status.ok = 0;
  status.kind = kind;
  status.needed = 0;
  return status;
}

static sello_tls_connect_result connect_error(int kind) {
  sello_tls_connect_result result;
  result.ok = 0;
  result.kind = kind;
  result.handle = 0;
  return result;
}

static sello_tls_read_result read_error(int kind) {
  sello_tls_read_result result;
  result.ok = 0;
  result.kind = kind;
  result.needed = 0;
  result.eof = 0;
  return result;
}

static sello_tls_read_result read_ok(size_t needed, int eof) {
  sello_tls_read_result result;
  result.ok = 1;
  result.kind = SELLO_TLS_OK;
  result.needed = needed;
  result.eof = eof;
  return result;
}

static sello_tls_write_result write_error(int kind) {
  sello_tls_write_result result;
  result.ok = 0;
  result.kind = kind;
  result.written = 0;
  return result;
}

static sello_tls_write_result write_ok(size_t written) {
  sello_tls_write_result result;
  result.ok = 1;
  result.kind = SELLO_TLS_OK;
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
  /* Cada coma se sustituye por un prefijo de longitud: cabe en length + 1. */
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

static int connect_socket(const char *host, int port) {
  struct addrinfo hints;
  struct addrinfo *results = NULL;
  struct addrinfo *candidate;
  char service[16];
  int fd = -1;

  snprintf(service, sizeof(service), "%d", port);
  memset(&hints, 0, sizeof(hints));
  hints.ai_family = AF_UNSPEC;
  hints.ai_socktype = SOCK_STREAM;
  hints.ai_protocol = IPPROTO_TCP;
  if (getaddrinfo(host, service, &hints, &results) != 0) return -1;
  candidate = results;
  while (candidate != NULL) {
    fd = socket(candidate->ai_family, candidate->ai_socktype,
                candidate->ai_protocol);
    if (fd >= 0) {
      if (connect(fd, candidate->ai_addr, candidate->ai_addrlen) == 0) break;
      close(fd);
      fd = -1;
    }
    candidate = candidate->ai_next;
  }
  freeaddrinfo(results);
  return fd;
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
  SSL_CTX_set_options(ctx, SSL_OP_NO_COMPRESSION);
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
    return SELLO_TLS_HOSTNAME_MISMATCH;
  }
  return SELLO_TLS_CERTIFICATE_VERIFICATION;
}

static int register_stream(SSL_CTX *ctx, SSL *ssl, int fd, int64_t *handle) {
  sello_tls_slot *slot = NULL;
  size_t index = 0;
  uint32_t generation = 0;
  int found = 0;

  pthread_mutex_lock(&registry_lock);
  while (index < registry_count) {
    sello_tls_slot *candidate = registry_slots[index];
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
      sello_tls_slot **grown =
          (sello_tls_slot **)realloc(registry_slots, next * sizeof(*grown));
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
    slot = (sello_tls_slot *)calloc(1, sizeof(*slot));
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

static sello_tls_slot *slot_acquire(int64_t handle) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation = (uint32_t)(bits >> 32);
  uint32_t index = (uint32_t)bits;
  sello_tls_slot *slot = NULL;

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

static sello_tls_slot *slot_begin_close(int64_t handle) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation = (uint32_t)(bits >> 32);
  uint32_t index = (uint32_t)bits;
  sello_tls_slot *slot = NULL;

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

static void slot_release(sello_tls_slot *slot) {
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

static void stream_free(sello_tls_slot *slot) {
  if (slot->ssl != NULL) {
    SSL_free(slot->ssl);
    slot->ssl = NULL;
  }
  if (slot->fd >= 0) {
    close(slot->fd);
    slot->fd = -1;
  }
  if (slot->ctx != NULL) {
    SSL_CTX_free(slot->ctx);
    slot->ctx = NULL;
  }
  slot->closed = 1;
}

int sello_tls_backend_major(void) {
  return OPENSSL_VERSION_MAJOR;
}

const char *sello_tls_backend_version(void) {
  return OpenSSL_version(OPENSSL_VERSION);
}

sello_tls_connect_result sello_tls_connect(const char *host, size_t host_len,
                                           int port, const char *ca_file,
                                           size_t ca_len, const char *alpn,
                                           size_t alpn_len) {
  sello_tls_connect_result failure;
  SSL_CTX *ctx = NULL;
  SSL *ssl = NULL;
  char *host_text = NULL;
  char *ca_text = NULL;
  char *alpn_text = NULL;
  unsigned char *alpn_wire = NULL;
  unsigned int alpn_wire_len = 0;
  int fd = -1;
  int64_t handle = 0;
  long verify_result;

  if (host_len == 0 || host_len > SELLO_TLS_MAX_HOST) {
    return connect_error(SELLO_TLS_INVALID_HOST);
  }
  if (port <= 0 || port > 65535) {
    return connect_error(SELLO_TLS_INVALID_PORT);
  }
  if (ca_len > SELLO_TLS_MAX_PATH) {
    return connect_error(SELLO_TLS_INPUT_TOO_LARGE);
  }
  if (alpn_len > SELLO_TLS_MAX_ALPN_TEXT) {
    return connect_error(SELLO_TLS_INPUT_TOO_LARGE);
  }

  host_text = copy_text(host, host_len);
  if (host_text == NULL || host_text[0] == '\0') {
    free(host_text);
    return connect_error(SELLO_TLS_INVALID_HOST);
  }
  ca_text = copy_text(ca_file, ca_len);
  if (ca_text == NULL) {
    free(host_text);
    return connect_error(SELLO_TLS_INVALID_CA_FILE);
  }
  alpn_text = copy_text(alpn, alpn_len);
  if (alpn_text == NULL) {
    free(host_text);
    free(ca_text);
    return connect_error(SELLO_TLS_INVALID_ALPN);
  }
  if (!build_alpn(alpn_text, &alpn_wire, &alpn_wire_len)) {
    free(host_text);
    free(ca_text);
    free(alpn_text);
    return connect_error(SELLO_TLS_INVALID_ALPN);
  }

  pthread_once(&sigpipe_once, ignore_sigpipe);
  ERR_clear_error();
  ctx = SSL_CTX_new(TLS_client_method());
  if (ctx == NULL) {
    failure = connect_error(SELLO_TLS_BACKEND_FAILURE);
    goto done;
  }
  if (!configure_context(ctx, ca_text)) {
    failure = connect_error(SELLO_TLS_INVALID_CA_FILE);
    goto done;
  }
  ssl = SSL_new(ctx);
  if (ssl == NULL) {
    failure = connect_error(SELLO_TLS_BACKEND_FAILURE);
    goto done;
  }
  fd = connect_socket(host_text, port);
  if (fd < 0) {
    failure = connect_error(SELLO_TLS_CONNECT_FAILED);
    goto done;
  }
  if (SSL_set_fd(ssl, fd) != 1) {
    failure = connect_error(SELLO_TLS_BACKEND_FAILURE);
    goto done;
  }
  if (!set_peer_name(ssl, host_text)) {
    failure = connect_error(SELLO_TLS_INVALID_HOST);
    goto done;
  }
  if (!is_ip_literal(host_text)) {
    if (SSL_set_tlsext_host_name(ssl, host_text) != 1) {
      failure = connect_error(SELLO_TLS_BACKEND_FAILURE);
      goto done;
    }
  }
  if (alpn_wire_len > 0 &&
      SSL_set_alpn_protos(ssl, alpn_wire, alpn_wire_len) != 0) {
    failure = connect_error(SELLO_TLS_INVALID_ALPN);
    goto done;
  }

  ERR_clear_error();
  if (SSL_connect(ssl) != 1) {
    verify_result = SSL_get_verify_result(ssl);
    if (verify_result != X509_V_OK) {
      failure = connect_error(certificate_error_kind(verify_result));
    } else {
      failure = connect_error(SELLO_TLS_HANDSHAKE_FAILED);
    }
    goto done;
  }

  if (!register_stream(ctx, ssl, fd, &handle)) {
    failure = connect_error(SELLO_TLS_BACKEND_FAILURE);
    goto done;
  }
  ctx = NULL;
  ssl = NULL;
  fd = -1;
  failure.ok = 1;
  failure.kind = SELLO_TLS_OK;
  failure.handle = handle;

done:
  if (ssl != NULL) SSL_free(ssl);
  if (fd >= 0) close(fd);
  if (ctx != NULL) SSL_CTX_free(ctx);
  free(alpn_wire);
  free(alpn_text);
  free(ca_text);
  free(host_text);
  ERR_clear_error();
  return failure;
}

sello_tls_status sello_tls_read_measure(size_t max_bytes) {
  size_t needed = 0;
  if (max_bytes == 0 || max_bytes > SELLO_TLS_MAX_IO) {
    return error_status(SELLO_TLS_INVALID_ARGUMENT);
  }
  if (!hex_size(max_bytes, &needed)) {
    return error_status(SELLO_TLS_INPUT_TOO_LARGE);
  }
  return ok_status(needed);
}

sello_tls_read_result sello_tls_read(int64_t handle, size_t max_bytes,
                                     char *out, size_t cap) {
  sello_tls_slot *slot = NULL;
  unsigned char *buffer = NULL;
  size_t needed = 0;
  int eof = 0;
  int received = 0;
  int error_code;
  sello_tls_read_result result;

  if (max_bytes == 0 || max_bytes > SELLO_TLS_MAX_IO) {
    return read_error(SELLO_TLS_INVALID_ARGUMENT);
  }
  if (!hex_size(max_bytes, &needed)) {
    return read_error(SELLO_TLS_INPUT_TOO_LARGE);
  }
  if (out == NULL || cap < needed) {
    return read_error(SELLO_TLS_BACKEND_FAILURE);
  }
  slot = slot_acquire(handle);
  if (slot == NULL) return read_error(SELLO_TLS_CLOSED);
  buffer = (unsigned char *)malloc(max_bytes);
  if (buffer == NULL) {
    slot_release(slot);
    return read_error(SELLO_TLS_BACKEND_FAILURE);
  }

  pthread_mutex_lock(&slot->lock);
  if (slot->closed) {
    pthread_mutex_unlock(&slot->lock);
    free(buffer);
    slot_release(slot);
    return read_error(SELLO_TLS_CLOSED);
  }
  ERR_clear_error();
  for (;;) {
    received = SSL_read(slot->ssl, buffer, (int)max_bytes);
    if (received > 0) break;
    error_code = SSL_get_error(slot->ssl, received);
    if (error_code == SSL_ERROR_WANT_READ || error_code == SSL_ERROR_WANT_WRITE) {
      continue;
    }
    if (error_code == SSL_ERROR_ZERO_RETURN) {
      eof = 1;
      received = 0;
      break;
    }
    pthread_mutex_unlock(&slot->lock);
    free(buffer);
    slot_release(slot);
    ERR_clear_error();
    return read_error(SELLO_TLS_IO_FAILURE);
  }
  pthread_mutex_unlock(&slot->lock);

  if (!hex_write(buffer, (size_t)received, out, cap)) {
    free(buffer);
    slot_release(slot);
    return read_error(SELLO_TLS_BACKEND_FAILURE);
  }
  result = read_ok((size_t)received * 2 + 1, eof);
  free(buffer);
  slot_release(slot);
  ERR_clear_error();
  return result;
}

sello_tls_write_result sello_tls_write(int64_t handle, const char *data,
                                       size_t data_len) {
  sello_tls_slot *slot = NULL;
  size_t offset = 0;
  int written = 0;
  int error_code;

  if (data_len > SELLO_TLS_MAX_IO) {
    return write_error(SELLO_TLS_INPUT_TOO_LARGE);
  }
  if (data_len > 0 && data == NULL) {
    return write_error(SELLO_TLS_INVALID_ARGUMENT);
  }

  slot = slot_acquire(handle);
  if (slot == NULL) return write_error(SELLO_TLS_CLOSED);
  pthread_mutex_lock(&slot->lock);
  if (slot->closed) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return write_error(SELLO_TLS_CLOSED);
  }
  if (data_len == 0) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return write_ok(0);
  }
  ERR_clear_error();
  while (offset < data_len) {
    size_t remaining = data_len - offset;
    int chunk = remaining > (size_t)INT_MAX ? INT_MAX : (int)remaining;
    written = SSL_write(slot->ssl, data + offset, chunk);
    if (written > 0) {
      offset += (size_t)written;
      continue;
    }
    error_code = SSL_get_error(slot->ssl, written);
    if (error_code == SSL_ERROR_WANT_READ || error_code == SSL_ERROR_WANT_WRITE) {
      continue;
    }
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    ERR_clear_error();
    return write_error(SELLO_TLS_IO_FAILURE);
  }
  pthread_mutex_unlock(&slot->lock);
  slot_release(slot);
  ERR_clear_error();
  return write_ok(offset);
}

sello_tls_status sello_tls_close(int64_t handle) {
  sello_tls_slot *slot = slot_begin_close(handle);
  if (slot == NULL) return error_status(SELLO_TLS_CLOSED);
  pthread_mutex_lock(&slot->lock);
  if (!slot->closed) {
    ERR_clear_error();
    SSL_shutdown(slot->ssl);
    stream_free(slot);
    ERR_clear_error();
  }
  pthread_mutex_unlock(&slot->lock);
  slot_release(slot);
  return ok_status(0);
}

/* Devuelve una copia del certificado del par en PEM. */
static int peer_pem(int64_t handle, char **out, size_t *length) {
  sello_tls_slot *slot = slot_acquire(handle);
  X509 *certificate = NULL;
  BIO *bio = NULL;
  char *buffer = NULL;
  char *copy = NULL;
  long size = 0;

  *out = NULL;
  *length = 0;
  if (slot == NULL) return SELLO_TLS_CLOSED;
  pthread_mutex_lock(&slot->lock);
  if (slot->closed) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return SELLO_TLS_CLOSED;
  }
  certificate = SSL_get1_peer_certificate(slot->ssl);
  if (certificate == NULL) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return SELLO_TLS_BACKEND_FAILURE;
  }
  bio = BIO_new(BIO_s_mem());
  if (bio == NULL) {
    X509_free(certificate);
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return SELLO_TLS_BACKEND_FAILURE;
  }
  if (PEM_write_bio_X509(bio, certificate) != 1) {
    BIO_free(bio);
    X509_free(certificate);
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return SELLO_TLS_BACKEND_FAILURE;
  }
  size = BIO_get_mem_data(bio, &buffer);
  if (size <= 0) {
    BIO_free(bio);
    X509_free(certificate);
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return SELLO_TLS_BACKEND_FAILURE;
  }
  copy = (char *)malloc((size_t)size + 1);
  if (copy == NULL) {
    BIO_free(bio);
    X509_free(certificate);
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return SELLO_TLS_BACKEND_FAILURE;
  }
  memcpy(copy, buffer, (size_t)size);
  copy[size] = '\0';
  BIO_free(bio);
  X509_free(certificate);
  pthread_mutex_unlock(&slot->lock);
  slot_release(slot);
  *out = copy;
  *length = (size_t)size;
  return SELLO_TLS_OK;
}

sello_tls_status sello_tls_peer_certificate_measure(int64_t handle) {
  char *pem = NULL;
  size_t length = 0;
  int kind = peer_pem(handle, &pem, &length);
  if (kind != SELLO_TLS_OK) return error_status(kind);
  free(pem);
  return ok_status(length + 1);
}

sello_tls_status sello_tls_peer_certificate_write(int64_t handle, char *out,
                                                  size_t cap) {
  char *pem = NULL;
  size_t length = 0;
  int kind = peer_pem(handle, &pem, &length);
  if (kind != SELLO_TLS_OK) return error_status(kind);
  if (out == NULL || cap < length + 1) {
    free(pem);
    return error_status(SELLO_TLS_BACKEND_FAILURE);
  }
  memcpy(out, pem, length);
  out[length] = '\0';
  free(pem);
  return ok_status(length + 1);
}

static int peer_fingerprint(int64_t handle, char *out, size_t cap) {
  sello_tls_slot *slot = slot_acquire(handle);
  X509 *certificate = NULL;
  unsigned char digest[EVP_MAX_MD_SIZE];
  unsigned int digest_len = 0;
  int kind = SELLO_TLS_OK;

  if (slot == NULL) return SELLO_TLS_CLOSED;
  pthread_mutex_lock(&slot->lock);
  if (slot->closed) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return SELLO_TLS_CLOSED;
  }
  certificate = SSL_get1_peer_certificate(slot->ssl);
  if (certificate == NULL) {
    kind = SELLO_TLS_BACKEND_FAILURE;
  } else if (X509_digest(certificate, EVP_sha256(), digest, &digest_len) != 1 ||
             digest_len != 32) {
    kind = SELLO_TLS_BACKEND_FAILURE;
  } else if (out == NULL || cap < 65 ||
             !hex_write(digest, digest_len, out, cap)) {
    kind = SELLO_TLS_BACKEND_FAILURE;
  }
  if (certificate != NULL) X509_free(certificate);
  pthread_mutex_unlock(&slot->lock);
  slot_release(slot);
  return kind;
}

sello_tls_status sello_tls_peer_fingerprint_measure(int64_t handle) {
  char ignored[65];
  int kind = peer_fingerprint(handle, ignored, sizeof(ignored));
  if (kind != SELLO_TLS_OK) return error_status(kind);
  return ok_status(65);
}

sello_tls_status sello_tls_peer_fingerprint_write(int64_t handle, char *out,
                                                  size_t cap) {
  int kind = peer_fingerprint(handle, out, cap);
  if (kind != SELLO_TLS_OK) return error_status(kind);
  return ok_status(65);
}

static int alpn_copy(int64_t handle, char *out, size_t cap) {
  sello_tls_slot *slot = slot_acquire(handle);
  const unsigned char *data = NULL;
  unsigned int length = 0;

  if (slot == NULL) return SELLO_TLS_CLOSED;
  pthread_mutex_lock(&slot->lock);
  if (slot->closed) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return SELLO_TLS_CLOSED;
  }
  SSL_get0_alpn_selected(slot->ssl, &data, &length);
  if (out == NULL || cap < (size_t)length + 1) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return SELLO_TLS_BACKEND_FAILURE;
  }
  if (length > 0) memcpy(out, data, length);
  out[length] = '\0';
  pthread_mutex_unlock(&slot->lock);
  slot_release(slot);
  return SELLO_TLS_OK;
}

sello_tls_status sello_tls_alpn_measure(int64_t handle) {
  sello_tls_slot *slot = slot_acquire(handle);
  const unsigned char *data = NULL;
  unsigned int length = 0;
  size_t needed;

  (void)data;
  if (slot == NULL) return error_status(SELLO_TLS_CLOSED);
  pthread_mutex_lock(&slot->lock);
  if (slot->closed) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return error_status(SELLO_TLS_CLOSED);
  }
  SSL_get0_alpn_selected(slot->ssl, &data, &length);
  pthread_mutex_unlock(&slot->lock);
  slot_release(slot);
  needed = (size_t)length + 1;
  return ok_status(needed);
}

sello_tls_status sello_tls_alpn_write(int64_t handle, char *out, size_t cap) {
  int kind = alpn_copy(handle, out, cap);
  if (kind != SELLO_TLS_OK) return error_status(kind);
  return ok_status(strlen(out) + 1);
}

static int version_copy(int64_t handle, char *out, size_t cap) {
  sello_tls_slot *slot = slot_acquire(handle);
  const char *version;
  size_t length;

  if (slot == NULL) return SELLO_TLS_CLOSED;
  pthread_mutex_lock(&slot->lock);
  if (slot->closed) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return SELLO_TLS_CLOSED;
  }
  version = SSL_get_version(slot->ssl);
  length = strlen(version);
  if (out == NULL || cap < length + 1) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return SELLO_TLS_BACKEND_FAILURE;
  }
  memcpy(out, version, length + 1);
  pthread_mutex_unlock(&slot->lock);
  slot_release(slot);
  return SELLO_TLS_OK;
}

sello_tls_status sello_tls_version_measure(int64_t handle) {
  sello_tls_slot *slot = slot_acquire(handle);
  size_t needed;

  if (slot == NULL) return error_status(SELLO_TLS_CLOSED);
  pthread_mutex_lock(&slot->lock);
  if (slot->closed) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return error_status(SELLO_TLS_CLOSED);
  }
  needed = strlen(SSL_get_version(slot->ssl)) + 1;
  pthread_mutex_unlock(&slot->lock);
  slot_release(slot);
  return ok_status(needed);
}

sello_tls_status sello_tls_version_write(int64_t handle, char *out,
                                         size_t cap) {
  int kind = version_copy(handle, out, cap);
  if (kind != SELLO_TLS_OK) return error_status(kind);
  return ok_status(strlen(out) + 1);
}
