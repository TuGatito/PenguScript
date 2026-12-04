/* SPDX-License-Identifier: Apache-2.0 */

/*
 * Servidor TLS local para las pruebas de `sello-tls`.
 *
 * Escucha en 127.0.0.1 con un puerto efímero, imprime `port=<n>` y atiende
 * conexiones en serie. Tras el handshake envía una línea con el SNI, el ALPN y
 * la versión negociados, y después hace eco de todo lo que recibe. No forma
 * parte del paquete publicado; es un fixture de pruebas.
 */

#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif

#include <arpa/inet.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

#include <openssl/err.h>
#include <openssl/ssl.h>

static int write_all(SSL *ssl, const char *data, size_t length) {
  size_t offset = 0;
  while (offset < length) {
    int written = SSL_write(ssl, data + offset, (int)(length - offset));
    if (written <= 0) return 0;
    offset += (size_t)written;
  }
  return 1;
}

static int alpn_select(SSL *ssl, const unsigned char **out,
                       unsigned char *outlen, const unsigned char *in,
                       unsigned int inlen, void *arg) {
  static const unsigned char protocols[] = {
      2, 'h', '2', 8, 'h', 't', 't', 'p', '/', '1', '.', '1'};
  (void)ssl;
  (void)arg;
  if (SSL_select_next_proto((unsigned char **)out, outlen, protocols,
                            sizeof(protocols), in, inlen) ==
      OPENSSL_NPN_NEGOTIATED) {
    return SSL_TLSEXT_ERR_OK;
  }
  return SSL_TLSEXT_ERR_NOACK;
}

static void serve(SSL *ssl) {
  const char *sni = SSL_get_servername(ssl, TLSEXT_NAMETYPE_host_name);
  const unsigned char *alpn = NULL;
  unsigned int alpn_len = 0;
  char header[512];
  char buffer[16384];
  int length;

  SSL_get0_alpn_selected(ssl, &alpn, &alpn_len);
  snprintf(header, sizeof(header), "sni=%s alpn=%.*s version=%s\n",
           sni == NULL ? "-" : sni, alpn == NULL ? 1 : (int)alpn_len,
           alpn == NULL ? "-" : (const char *)alpn, SSL_get_version(ssl));
  if (!write_all(ssl, header, strlen(header))) return;

  for (;;) {
    int error_code;
    length = SSL_read(ssl, buffer, sizeof(buffer));
    if (length > 0) {
      if (!write_all(ssl, buffer, (size_t)length)) return;
      continue;
    }
    error_code = SSL_get_error(ssl, length);
    if (error_code == SSL_ERROR_WANT_READ ||
        error_code == SSL_ERROR_WANT_WRITE) {
      continue;
    }
    if (error_code == SSL_ERROR_ZERO_RETURN) return;
    return;
  }
}

int main(int argc, char **argv) {
  SSL_CTX *ctx = NULL;
  int listener = -1;
  struct sockaddr_in address;
  socklen_t address_len = sizeof(address);

  if (argc != 3) {
    fprintf(stderr, "uso: %s <cert.pem> <key.pem>\n", argv[0]);
    return 2;
  }
  signal(SIGPIPE, SIG_IGN);
  ctx = SSL_CTX_new(TLS_server_method());
  if (ctx == NULL) return 1;
  if (SSL_CTX_set_min_proto_version(ctx, TLS1_2_VERSION) != 1) return 1;
  if (SSL_CTX_set_max_proto_version(ctx, TLS1_3_VERSION) != 1) return 1;
  if (SSL_CTX_use_certificate_chain_file(ctx, argv[1]) != 1) return 1;
  if (SSL_CTX_use_PrivateKey_file(ctx, argv[2], SSL_FILETYPE_PEM) != 1) return 1;
  if (SSL_CTX_check_private_key(ctx) != 1) return 1;
  SSL_CTX_set_alpn_select_cb(ctx, alpn_select, NULL);

  listener = socket(AF_INET, SOCK_STREAM, 0);
  if (listener < 0) return 1;
  memset(&address, 0, sizeof(address));
  address.sin_family = AF_INET;
  address.sin_port = htons(0);
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  if (bind(listener, (struct sockaddr *)&address, sizeof(address)) != 0) {
    return 1;
  }
  if (listen(listener, 8) != 0) return 1;
  if (getsockname(listener, (struct sockaddr *)&address, &address_len) != 0) {
    return 1;
  }
  printf("port=%d\n", (int)ntohs(address.sin_port));
  fflush(stdout);

  for (;;) {
    int client = accept(listener, NULL, NULL);
    SSL *ssl;
    if (client < 0) continue;
    ssl = SSL_new(ctx);
    if (ssl == NULL) {
      close(client);
      continue;
    }
    if (SSL_set_fd(ssl, client) == 1 && SSL_accept(ssl) == 1) {
      serve(ssl);
    }
    SSL_shutdown(ssl);
    SSL_free(ssl);
    close(client);
    ERR_clear_error();
  }
}
