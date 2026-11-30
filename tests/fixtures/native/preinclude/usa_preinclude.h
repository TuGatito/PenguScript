#pragma once

// No incluye base.h: da por hecho que el consumidor la pre-incluye con
// `-include`, como rcamera.h y raygui.h esperan raylib.h.
Camera camera_identity(void);
float camera_x(Camera camera);
