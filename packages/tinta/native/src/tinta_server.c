/* SPDX-License-Identifier: MIT */

/*
 * tinta_server.c — servidor TCP/HTTP en claro sobre sockets POSIX.
 *
 * El shim solo liga, escucha, acepta y transporta bytes. El parser HTTP/1.1,
 * los límites, el framing y la construcción de respuestas viven en
 * PenguScript. Los descriptores se guardan en una tabla con generación: un
 * identificador inventado no se desreferencia.
 *
 * No hay TLS servidor, hilos, event loop, pool, HTTP/2 ni HTTP/3. Una
 * instancia mantiene, como máximo, una conexión aceptada a la vez.
 */

#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif

#include "tinta_server.h"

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

#define TINTA_SERVER_MAX_IO ((size_t)16 * 1024 * 1024)
#define TINTA_SERVER_MAX_HOST 255
#define TINTA_SERVER_MAX_TIMEOUT 600000
#define TINTA_SERVER_MAX_BACKLOG 1024

enum {
  TINTA_SERVER_SLOT_LISTENER = 1,
  TINTA_SERVER_SLOT_CONNECTION = 2
};

typedef struct tinta_server_slot {
  int fd;
  int kind;
  int closed;
  int closing;
  int used;
  uint32_t generation;
  size_t index;
  size_t refs;
  pthread_mutex_t lock;
} tinta_server_slot;

static pthread_mutex_t registry_lock = PTHREAD_MUTEX_INITIALIZER;
static tinta_server_slot **registry_slots = NULL;
static size_t registry_count = 0;
static size_t registry_capacity = 0;
static uint32_t registry_generation = 1;

static pthread_once_t sigpipe_once = PTHREAD_ONCE_INIT;

static void ignore_sigpipe(void) {
  signal(SIGPIPE, SIG_IGN);
}

static tinta_server_status ok_status(size_t needed) {
  tinta_server_status status;
  status.ok = 1;
  status.kind = TINTA_SERVER_OK;
  status.needed = needed;
  return status;
}

static tinta_server_status error_status(int kind) {
  tinta_server_status status;
  status.ok = 0;
  status.kind = kind;
  status.needed = 0;
  return status;
}

static tinta_server_bind_result bind_error(int kind) {
  tinta_server_bind_result result;
  result.ok = 0;
  result.kind = kind;
  result.handle = 0;
  result.port = 0;
  return result;
}

static tinta_server_accept_result accept_error(int kind) {
  tinta_server_accept_result result;
  result.ok = 0;
  result.kind = kind;
  result.handle = 0;
  result.timed_out = 0;
  return result;
}

static tinta_server_accept_result accept_timeout(void) {
  tinta_server_accept_result result;
  result.ok = 1;
  result.kind = TINTA_SERVER_OK;
  result.handle = 0;
  result.timed_out = 1;
  return result;
}

static tinta_server_read_result read_error(int kind) {
  tinta_server_read_result result;
  result.ok = 0;
  result.kind = kind;
  result.needed = 0;
  result.eof = 0;
  return result;
}

static tinta_server_read_result read_ok(size_t needed, int eof) {
  tinta_server_read_result result;
  result.ok = 1;
  result.kind = TINTA_SERVER_OK;
  result.needed = needed;
  result.eof = eof;
  return result;
}

static tinta_server_write_result write_error(int kind) {
  tinta_server_write_result result;
  result.ok = 0;
  result.kind = kind;
  result.written = 0;
  return result;
}

static tinta_server_write_result write_ok(size_t written) {
  tinta_server_write_result result;
  result.ok = 1;
  result.kind = TINTA_SERVER_OK;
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
    if ((entry.revents & (events | POLLERR | POLLHUP | POLLNVAL)) != 0) return 1;
  }
}

static int register_slot(int fd, int kind, int64_t *handle) {
  tinta_server_slot *slot = NULL;
  size_t index = 0;
  uint32_t generation;
  int found = 0;

  pthread_mutex_lock(&registry_lock);
  while (index < registry_count) {
    tinta_server_slot *candidate = registry_slots[index];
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
      tinta_server_slot **grown =
          (tinta_server_slot **)realloc(registry_slots, next * sizeof(*grown));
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
    slot = (tinta_server_slot *)calloc(1, sizeof(*slot));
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
  slot->fd = fd;
  slot->kind = kind;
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

static tinta_server_slot *slot_acquire(int64_t handle, int kind) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation = (uint32_t)(bits >> 32);
  uint32_t index = (uint32_t)bits;
  tinta_server_slot *slot = NULL;

  if (handle <= 0 || generation == 0) return NULL;
  pthread_mutex_lock(&registry_lock);
  if ((size_t)index < registry_count) {
    slot = registry_slots[index];
    if (slot != NULL && slot->used && slot->generation == generation &&
        !slot->closing && slot->kind == kind) {
      slot->refs += 1;
    } else {
      slot = NULL;
    }
  }
  pthread_mutex_unlock(&registry_lock);
  return slot;
}

static tinta_server_slot *slot_begin_close(int64_t handle) {
  uint64_t bits = (uint64_t)handle;
  uint32_t generation = (uint32_t)(bits >> 32);
  uint32_t index = (uint32_t)bits;
  tinta_server_slot *slot = NULL;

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

static void slot_release(tinta_server_slot *slot) {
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

static void slot_close_fd(tinta_server_slot *slot) {
  if (slot->fd >= 0) {
    if (slot->kind == TINTA_SERVER_SLOT_CONNECTION) {
      shutdown(slot->fd, SHUT_RDWR);
    }
    close(slot->fd);
    slot->fd = -1;
  }
  slot->closed = 1;
}

/* Extrae el puerto local de un socket ligado. */
static int local_port(int fd) {
  struct sockaddr_storage address;
  socklen_t length = sizeof(address);

  if (getsockname(fd, (struct sockaddr *)&address, &length) != 0) return -1;
  if (address.ss_family == AF_INET) {
    const struct sockaddr_in *ipv4 = (const struct sockaddr_in *)&address;
    return (int)ntohs(ipv4->sin_port);
  }
  if (address.ss_family == AF_INET6) {
    const struct sockaddr_in6 *ipv6 = (const struct sockaddr_in6 *)&address;
    return (int)ntohs(ipv6->sin6_port);
  }
  return -1;
}

static int bind_listener(const char *host, int port, int backlog,
                         int *kind_out, int *port_out) {
  struct addrinfo hints;
  struct addrinfo *results = NULL;
  struct addrinfo *candidate;
  char service[16];
  int saw_address_in_use = 0;
  int saw_bind_failure = 0;

  snprintf(service, sizeof(service), "%d", port);
  memset(&hints, 0, sizeof(hints));
  hints.ai_family = AF_UNSPEC;
  hints.ai_socktype = SOCK_STREAM;
  hints.ai_protocol = IPPROTO_TCP;
  hints.ai_flags = AI_PASSIVE;
  if (getaddrinfo(host, service, &hints, &results) != 0) {
    *kind_out = TINTA_SERVER_INVALID_HOST;
    return -1;
  }
  candidate = results;
  while (candidate != NULL) {
    int fd = socket(candidate->ai_family, candidate->ai_socktype,
                    candidate->ai_protocol);
    int enabled = 1;
    if (fd < 0) {
      saw_bind_failure = 1;
      candidate = candidate->ai_next;
      continue;
    }
    (void)setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &enabled, sizeof(enabled));
    if (bind(fd, candidate->ai_addr, candidate->ai_addrlen) != 0) {
      if (errno == EADDRINUSE) saw_address_in_use = 1;
      else saw_bind_failure = 1;
      close(fd);
      candidate = candidate->ai_next;
      continue;
    }
    if (listen(fd, backlog) != 0) {
      saw_bind_failure = 1;
      close(fd);
      candidate = candidate->ai_next;
      continue;
    }
    if (!set_nonblocking(fd)) {
      close(fd);
      saw_bind_failure = 1;
      candidate = candidate->ai_next;
      continue;
    }
    *port_out = local_port(fd);
    if (*port_out <= 0) {
      close(fd);
      saw_bind_failure = 1;
      candidate = candidate->ai_next;
      continue;
    }
    freeaddrinfo(results);
    return fd;
  }
  freeaddrinfo(results);
  if (saw_address_in_use) *kind_out = TINTA_SERVER_ADDRESS_IN_USE;
  else if (saw_bind_failure) *kind_out = TINTA_SERVER_BIND_FAILED;
  else *kind_out = TINTA_SERVER_BIND_FAILED;
  return -1;
}

tinta_server_bind_result tinta_server_bind(const char *host, size_t host_len,
                                           int port, int backlog) {
  char *host_text = NULL;
  int kind = TINTA_SERVER_BIND_FAILED;
  int local = 0;
  int fd;
  int64_t handle = 0;
  tinta_server_bind_result result;

  if (host_len == 0 || host_len > TINTA_SERVER_MAX_HOST) {
    return bind_error(TINTA_SERVER_INVALID_HOST);
  }
  if (port < 0 || port > 65535) {
    return bind_error(TINTA_SERVER_INVALID_PORT);
  }
  if (backlog <= 0 || backlog > TINTA_SERVER_MAX_BACKLOG) {
    return bind_error(TINTA_SERVER_INVALID_ARGUMENT);
  }
  host_text = copy_text(host, host_len);
  if (host_text == NULL || host_text[0] == '\0') {
    free(host_text);
    return bind_error(TINTA_SERVER_INVALID_HOST);
  }
  pthread_once(&sigpipe_once, ignore_sigpipe);
  fd = bind_listener(host_text, port, backlog, &kind, &local);
  free(host_text);
  if (fd < 0) return bind_error(kind);
  if (!register_slot(fd, TINTA_SERVER_SLOT_LISTENER, &handle)) {
    close(fd);
    return bind_error(TINTA_SERVER_BACKEND_FAILURE);
  }
  result.ok = 1;
  result.kind = TINTA_SERVER_OK;
  result.handle = handle;
  result.port = local;
  return result;
}

tinta_server_accept_result tinta_server_accept(int64_t handle, int timeout_ms) {
  tinta_server_slot *slot = NULL;
  long long deadline;
  tinta_server_accept_result result;

  if (timeout_ms <= 0 || timeout_ms > TINTA_SERVER_MAX_TIMEOUT) {
    return accept_error(TINTA_SERVER_INVALID_TIMEOUT);
  }
  slot = slot_acquire(handle, TINTA_SERVER_SLOT_LISTENER);
  if (slot == NULL) return accept_error(TINTA_SERVER_CLOSED);

  pthread_mutex_lock(&slot->lock);
  if (slot->closed) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return accept_error(TINTA_SERVER_CLOSED);
  }
  deadline = monotonic_ms() + (long long)timeout_ms;
  for (;;) {
    int ready = wait_fd(slot->fd, POLLIN, deadline);
    int fd;
    int64_t connection = 0;
    if (ready == 0) {
      pthread_mutex_unlock(&slot->lock);
      slot_release(slot);
      return accept_timeout();
    }
    if (ready < 0) {
      pthread_mutex_unlock(&slot->lock);
      slot_release(slot);
      return accept_error(TINTA_SERVER_ACCEPT_FAILED);
    }
    fd = accept(slot->fd, NULL, NULL);
    if (fd < 0) {
      if (errno == EINTR) continue;
      if (errno == EAGAIN || errno == EWOULDBLOCK) continue;
      pthread_mutex_unlock(&slot->lock);
      slot_release(slot);
      return accept_error(TINTA_SERVER_ACCEPT_FAILED);
    }
    if (!set_nonblocking(fd)) {
      close(fd);
      pthread_mutex_unlock(&slot->lock);
      slot_release(slot);
      return accept_error(TINTA_SERVER_BACKEND_FAILURE);
    }
    if (!register_slot(fd, TINTA_SERVER_SLOT_CONNECTION, &connection)) {
      close(fd);
      pthread_mutex_unlock(&slot->lock);
      slot_release(slot);
      return accept_error(TINTA_SERVER_BACKEND_FAILURE);
    }
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    result.ok = 1;
    result.kind = TINTA_SERVER_OK;
    result.handle = connection;
    result.timed_out = 0;
    return result;
  }
}

tinta_server_status tinta_server_read_measure(size_t max_bytes) {
  size_t needed = 0;
  if (max_bytes == 0 || max_bytes > TINTA_SERVER_MAX_IO) {
    return error_status(TINTA_SERVER_INVALID_ARGUMENT);
  }
  if (!hex_size(max_bytes, &needed)) {
    return error_status(TINTA_SERVER_INPUT_TOO_LARGE);
  }
  return ok_status(needed);
}

tinta_server_read_result tinta_server_read(int64_t handle, size_t max_bytes,
                                           int timeout_ms, char *out,
                                           size_t cap) {
  tinta_server_slot *slot = NULL;
  unsigned char *buffer = NULL;
  size_t needed = 0;
  long long deadline;
  int eof = 0;
  ssize_t received = 0;
  int kind = TINTA_SERVER_OK;
  tinta_server_read_result result;

  if (max_bytes == 0 || max_bytes > TINTA_SERVER_MAX_IO) {
    return read_error(TINTA_SERVER_INVALID_ARGUMENT);
  }
  if (timeout_ms <= 0 || timeout_ms > TINTA_SERVER_MAX_TIMEOUT) {
    return read_error(TINTA_SERVER_INVALID_TIMEOUT);
  }
  if (!hex_size(max_bytes, &needed)) {
    return read_error(TINTA_SERVER_INPUT_TOO_LARGE);
  }
  if (out == NULL || cap < needed) {
    return read_error(TINTA_SERVER_BACKEND_FAILURE);
  }
  slot = slot_acquire(handle, TINTA_SERVER_SLOT_CONNECTION);
  if (slot == NULL) return read_error(TINTA_SERVER_CLOSED);
  buffer = (unsigned char *)malloc(max_bytes);
  if (buffer == NULL) {
    slot_release(slot);
    return read_error(TINTA_SERVER_BACKEND_FAILURE);
  }

  pthread_mutex_lock(&slot->lock);
  if (slot->closed) {
    pthread_mutex_unlock(&slot->lock);
    free(buffer);
    slot_release(slot);
    return read_error(TINTA_SERVER_CLOSED);
  }
  deadline = monotonic_ms() + (long long)timeout_ms;
  for (;;) {
    int ready = wait_fd(slot->fd, POLLIN, deadline);
    if (ready == 0) {
      kind = TINTA_SERVER_TIMEOUT;
      break;
    }
    if (ready < 0) {
      kind = TINTA_SERVER_IO_FAILURE;
      break;
    }
    received = recv(slot->fd, buffer, max_bytes, 0);
    if (received > 0) break;
    if (received == 0) {
      eof = 1;
      break;
    }
    if (errno == EINTR) continue;
    if (errno == EAGAIN || errno == EWOULDBLOCK) continue;
    kind = (errno == ECONNRESET || errno == EPIPE) ? TINTA_SERVER_CLOSED
                                                   : TINTA_SERVER_IO_FAILURE;
    break;
  }
  pthread_mutex_unlock(&slot->lock);

  if (kind != TINTA_SERVER_OK) {
    free(buffer);
    slot_release(slot);
    return read_error(kind);
  }
  if (!hex_write(buffer, (size_t)received, out, cap)) {
    free(buffer);
    slot_release(slot);
    return read_error(TINTA_SERVER_BACKEND_FAILURE);
  }
  result = read_ok((size_t)received * 2 + 1, eof);
  free(buffer);
  slot_release(slot);
  return result;
}

tinta_server_write_result tinta_server_write(int64_t handle, const char *data,
                                             size_t data_len, int timeout_ms) {
  tinta_server_slot *slot = NULL;
  size_t offset = 0;
  long long deadline;
  int kind = TINTA_SERVER_OK;

  if (data_len > TINTA_SERVER_MAX_IO) {
    return write_error(TINTA_SERVER_INPUT_TOO_LARGE);
  }
  if (timeout_ms <= 0 || timeout_ms > TINTA_SERVER_MAX_TIMEOUT) {
    return write_error(TINTA_SERVER_INVALID_TIMEOUT);
  }
  if (data_len > 0 && data == NULL) {
    return write_error(TINTA_SERVER_INVALID_ARGUMENT);
  }
  slot = slot_acquire(handle, TINTA_SERVER_SLOT_CONNECTION);
  if (slot == NULL) return write_error(TINTA_SERVER_CLOSED);
  pthread_mutex_lock(&slot->lock);
  if (slot->closed) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return write_error(TINTA_SERVER_CLOSED);
  }
  if (data_len == 0) {
    pthread_mutex_unlock(&slot->lock);
    slot_release(slot);
    return write_ok(0);
  }
  deadline = monotonic_ms() + (long long)timeout_ms;
  while (offset < data_len) {
    ssize_t written;
    int ready;
#ifdef MSG_NOSIGNAL
    written = send(slot->fd, data + offset, data_len - offset, MSG_NOSIGNAL);
#else
    written = send(slot->fd, data + offset, data_len - offset, 0);
#endif
    if (written > 0) {
      offset += (size_t)written;
      continue;
    }
    if (written < 0 && errno == EINTR) continue;
    if (written < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
      ready = wait_fd(slot->fd, POLLOUT, deadline);
      if (ready == 1) continue;
      kind = ready == 0 ? TINTA_SERVER_TIMEOUT : TINTA_SERVER_IO_FAILURE;
      break;
    }
    kind = (errno == EPIPE || errno == ECONNRESET) ? TINTA_SERVER_CLOSED
                                                   : TINTA_SERVER_IO_FAILURE;
    break;
  }
  pthread_mutex_unlock(&slot->lock);
  slot_release(slot);
  if (kind != TINTA_SERVER_OK) {
    tinta_server_write_result failure = write_error(kind);
    failure.written = offset;
    return failure;
  }
  return write_ok(offset);
}

tinta_server_status tinta_server_close(int64_t handle) {
  tinta_server_slot *slot = slot_begin_close(handle);
  if (slot == NULL) return error_status(TINTA_SERVER_CLOSED);
  pthread_mutex_lock(&slot->lock);
  if (!slot->closed) slot_close_fd(slot);
  pthread_mutex_unlock(&slot->lock);
  slot_release(slot);
  return ok_status(0);
}
