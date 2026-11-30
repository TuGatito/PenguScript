#ifndef PREINCLUDE_BASE_H
#define PREINCLUDE_BASE_H

typedef struct Camera3D {
    float x, y, z;
} Camera3D;

// Alias de un tipo de la misma cabecera: al reutilizarla con --base debe
// cualificarse con el tipo destino (base::Camera3D), no con el alias.
typedef Camera3D Camera;

#endif
