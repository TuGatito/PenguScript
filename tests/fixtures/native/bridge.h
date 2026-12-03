#pragma once

#define BRIDGE_VERSION 3
#define BRIDGE_NAME "puente"

typedef struct BridgePoint {
  float x;
  float y;
} BridgePoint;

typedef union BridgeValue {
  int entero;
  double real;
} BridgeValue;

typedef struct BridgeState {
  BridgePoint punto;
  BridgeValue valor;
  unsigned int activo : 1;
  unsigned int nivel : 3;
  char etiqueta[8];
} BridgeState;

typedef void (*BridgeCallback)(BridgeState *estado, int codigo);

int bridge_llenar(char *destino, int capacidad);
int bridge_medir(const char *texto);
BridgePoint bridge_punto(float x, float y);
int bridge_registrar(BridgeCallback callback, BridgeState *estado);
