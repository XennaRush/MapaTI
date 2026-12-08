/**
 * Navegación fuera de la aplicación (página del proveedor de identidad). En
 * un objeto para que las pruebas puedan sustituirla sin navegar de verdad.
 */
export const browser = {
  assign(url) {
    window.location.assign(url);
  },
};
