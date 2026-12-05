/* SPDX-License-Identifier: MIT */

/*
 * Envoltorio de compilación para nghttp2 1.71.0.
 *
 * La release oficial espera un `config.h` generado por configure/CMake que
 * define `HAVE_ARPA_INET_H` y `HAVE_NETINET_IN_H`; sin esos macros,
 * `nghttp2_net.h` no declara `htonl`/`ntohl` y esas unidades no compilan en un
 * build directo. El árbol upstream se conserva intacto: este archivo solo
 * aporta las declaraciones POSIX que el `config.h` oficial habría activado y
 * compila las dos unidades afectadas (`nghttp2_helper.c` y
 * `nghttp2_hd_huffman.c`) como una sola unidad normal.
 */

#include <arpa/inet.h>
#include <netinet/in.h>

#include "lib/nghttp2_helper.c"
#include "lib/nghttp2_hd_huffman.c"
