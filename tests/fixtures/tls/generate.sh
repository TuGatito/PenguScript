#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Regenera los certificados de prueba del servidor TLS de `tinta`.
#
# No se ejecuta durante las pruebas ni forma parte del paquete publicado. Los
# certificados son material de prueba, no de producción.
set -eu
cd "$(dirname "$0")"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

openssl req -x509 -newkey rsa:2048 -sha256 -nodes \
  -keyout "$tmp/ca-key.pem" -out ca.pem -days 36500 \
  -subj "/CN=PenguScript Test CA/O=PenguScript Test" \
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

openssl x509 -req -in "$tmp/server.csr" -CA ca.pem -CAkey "$tmp/ca-key.pem" \
  -CAcreateserial -out server.pem -days 36500 -sha256 \
  -extfile "$tmp/server.ext" >/dev/null 2>&1

openssl req -newkey rsa:2048 -sha256 -nodes \
  -keyout client-key.pem -out "$tmp/client.csr" \
  -subj "/CN=client/O=PenguScript Test" >/dev/null 2>&1

printf '%s\n' \
  "basicConstraints=critical,CA:FALSE" \
  "keyUsage=critical,digitalSignature,keyEncipherment" \
  "extendedKeyUsage=clientAuth" > "$tmp/client.ext"

openssl x509 -req -in "$tmp/client.csr" -CA ca.pem -CAkey "$tmp/ca-key.pem" \
  -CAcreateserial -out client.pem -days 36500 -sha256 \
  -extfile "$tmp/client.ext" >/dev/null 2>&1

openssl req -x509 -newkey rsa:2048 -sha256 -nodes \
  -keyout "$tmp/wrong-ca-key.pem" -out wrong-ca.pem -days 36500 \
  -subj "/CN=PenguScript Wrong Test CA/O=PenguScript Test" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" >/dev/null 2>&1

chmod 644 ca.pem server.pem server-key.pem client.pem client-key.pem wrong-ca.pem
