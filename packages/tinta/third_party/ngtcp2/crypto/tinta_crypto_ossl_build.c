/* SPDX-License-Identifier: MIT */
/*
 * Unidad de compilación del backend OpenSSL de ngtcp2 1.26.0.
 *
 * El plan nativo de tinta compila todas las fuentes con el mismo comando y no
 * admite flags por archivo. OpenSSL >= 3.5 expone la API QUIC TLS
 * (SSL_set_quic_tls_cbs) que ngtcp2_crypto_ossl necesita. En toolchains
 * anteriores esta unidad queda vacía y tinta_h3.c responde
 * `http3_unsupported`; el resto de tinta sigue compilando.
 */
#include <openssl/opensslv.h>

#if OPENSSL_VERSION_NUMBER >= 0x30500000L
#  include "ossl/ossl.c"
#  include "shared.c"
#endif
