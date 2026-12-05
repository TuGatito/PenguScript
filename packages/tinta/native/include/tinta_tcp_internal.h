/* SPDX-License-Identifier: MIT */

#ifndef TINTA_TCP_INTERNAL_H
#define TINTA_TCP_INTERNAL_H

#include "tinta_tcp.h"

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Frontera interna entre `tinta_tcp.c` y `tinta_tls.c`. No forma parte de la
 * API pública ni de los `.d.pengu` generados.
 *
 * Transfiere el descriptor de un handle TCP conectado al llamador. La
 * operación marca el handle como cerrado y lo retira del registro **sin**
 * cerrar el descriptor: a partir de este punto el llamador (el shim TLS) es
 * su único dueño y debe cerrarlo o entregarlo a OpenSSL. Un handle inventado,
 * ya cerrado o ya transferido devuelve `TINTA_TCP_CLOSED` y no escribe
 * `fd_out`.
 */
tinta_tcp_status tinta_tcp_detach_fd(int64_t handle, int *fd_out);

#ifdef __cplusplus
}
#endif

#endif
