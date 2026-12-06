import { createContext, useContext } from 'react';

/**
 * El cliente HTTP se inyecta por contexto: la aplicación lo crea una vez con
 * la URL configurada (main.jsx) y las pruebas pasan uno con un fetch simulado.
 */
const ApiClientContext = createContext(null);

export function ApiClientProvider({ client, children }) {
  return <ApiClientContext.Provider value={client}>{children}</ApiClientContext.Provider>;
}

export function useApiClient() {
  const client = useContext(ApiClientContext);
  if (!client) throw new Error('useApiClient requiere ApiClientProvider.');
  return client;
}
