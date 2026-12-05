#!/bin/sh
# SPDX-License-Identifier: MIT
# Regenera el certificado caducado de las pruebas de TLS cliente de `tinta`.
#
# No se ejecuta durante las pruebas ni forma parte del paquete publicado. Los
# certificados son material de prueba, no de producción.
set -eu
cd "$(dirname "$0")"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

openssl req -x509 -newkey rsa:2048 -sha256 -nodes \
  -keyout ca-key.pem -out ca.pem -days 36500 \
  -subj "/CN=PenguScript Expired Test CA/O=PenguScript Test" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" >/dev/null 2>&1

openssl req -newkey rsa:2048 -sha256 -nodes \
  -keyout server-key.pem -out "$tmp/server.csr" \
  -subj "/CN=localhost/O=PenguScript Test" >/dev/null 2>&1

printf '%s\n' \
  "subjectAltName=DNS:localhost" \
  "basicConstraints=critical,CA:FALSE" \
  "keyUsage=critical,digitalSignature,keyEncipherment" \
  "extendedKeyUsage=serverAuth" > "$tmp/server.ext"

openssl x509 -req -in "$tmp/server.csr" -CA ca.pem -CAkey ca-key.pem \
  -CAcreateserial -out server.pem -sha256 \
  -not_before 20200101000000Z -not_after 20210101000000Z \
  -extfile "$tmp/server.ext" >/dev/null 2>&1

rm -f ca-key.pem ca.srl
chmod 644 ca.pem server.pem server-key.pem
