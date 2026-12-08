# Configuración de Auth0 para MapaTI (V1)

**Estado: configuración manual pendiente.** El código de Authentication Foundation V1 está implementado y probado con un proveedor OIDC **simulado**. Todavía no se ha creado ninguna aplicación ni usuario en Auth0 y **no se ha probado el inicio de sesión real con Auth0**. Esta guía describe los pasos que tiene que hacer quien administre el tenant.

Contexto: `auth-architecture-v1.md` (diseño BFF), `docs/arquitectura/api-autenticacion.md` (rutas y respuestas), `docs/modelo-datos/modelo-grafo-v0.4.md` (`UserAccount`).

> Los nombres de menús de Auth0 Dashboard pueden cambiar con el tiempo. Si alguno no coincide, buscar la opción equivalente en la documentación oficial de Auth0.

## 1. Qué necesita MapaTI

| Elemento | Valor |
|---|---|
| Tipo de aplicación | **Regular Web Application** (cliente confidencial: el backend guarda el *Client Secret*) |
| Flujo | Authorization Code + PKCE (S256), con `state` y `nonce` |
| Ámbitos | `openid profile` (no se pide `email`) |
| Autenticación en el *token endpoint* | Client Secret (Post): la usa `openid-client` por defecto |
| Firma del ID token | RS256 (predeterminada en Auth0); el backend verifica la firma con el JWKS del tenant |
| Origen de la aplicación (desarrollo) | `http://localhost:5173` (Vite reenvía `/api` y `/auth` al backend) |
| URL de retorno (desarrollo) | `http://localhost:5173/auth/callback` |
| Destino tras cerrar sesión (desarrollo) | `http://localhost:5173/login` |

El navegador **nunca** habla con el backend en `localhost:3000`: todo pasa por el origen del frontend. Por eso la URL de retorno es la de Vite, no la del backend.

## 2. Crear la aplicación

1. Entrar en Auth0 Dashboard con el tenant de **desarrollo** (no usar un tenant de producción para la demostración).
2. **Applications → Applications → Create Application**.
3. Nombre: p. ej. `MapaTI (desarrollo)`. Tipo: **Regular Web Applications**. Crear.
4. En la pestaña **Settings**:
   - Anotar **Domain**, **Client ID** y **Client Secret** (se usan en el §4; no se comparten ni se copian a ningún archivo versionado).
   - **Allowed Callback URLs**: `http://localhost:5173/auth/callback`
   - **Allowed Logout URLs**: `http://localhost:5173/login`
   - **Allowed Web Origins** y **Allowed Origins (CORS)**: dejar vacíos (el navegador no llama a Auth0 desde JavaScript).
   - Guardar.
5. En **Settings → Advanced Settings**:
   - **Grant Types**: debe estar marcado **Authorization Code**. Se puede desmarcar *Implicit* y *Refresh Token* (MapaTI no los usa).
   - **OAuth → JSON Web Token (JWT) Signature Algorithm**: `RS256`. **OIDC Conformant**: activado.
6. En la pestaña **Credentials** (o equivalente): **Authentication Method** = **Client Secret (Post)**.

## 3. Cierre de sesión OIDC (RP-Initiated Logout)

MapaTI usa el `end_session_endpoint` publicado en el descubrimiento OIDC (`https://<dominio>/.well-known/openid-configuration`) si existe. Si no aparece, usa el endpoint de Auth0 `https://<dominio>/v2/logout`, en el **mismo dominio del emisor configurado** y con destino fijo (`/login`).

Para usar el cierre de sesión OIDC estándar:

1. **Settings** del tenant (menú de configuración del tenant) → **Advanced**.
2. Activar **RP-Initiated Logout End Session Endpoint Discovery** (en tenants recientes suele estar activado por defecto).
3. Comprobar en el navegador que `https://<dominio>/.well-known/openid-configuration` incluye `end_session_endpoint`.

En ambos casos el destino es `http://localhost:5173/login`, que debe figurar en **Allowed Logout URLs**. Como MapaTI no guarda el ID token, la petición de cierre no lleva `id_token_hint`: Auth0 puede pedir al usuario que confirme el cierre. Aunque el cierre en Auth0 falle, la sesión de MapaTI ya está destruida.

## 4. Configurar `backend/.env`

Editar `backend/.env` **en la propia máquina** (es un archivo local que no se versiona; no hay que compartir sus valores con nadie, tampoco con el agente de implementación). Partir de `backend/.env.example` y completar:

```dotenv
FRONTEND_ORIGIN=http://localhost:5173

AUTH0_ISSUER=https://<Domain de la aplicación>/
AUTH0_CLIENT_ID=<Client ID>
AUTH0_CLIENT_SECRET=<Client Secret>
AUTH0_CALLBACK_URL=http://localhost:5173/auth/callback
```

Reglas que comprueba el backend al arrancar (`backend/src/config/auth-config.js`):

- `AUTH0_ISSUER`: URL `https` del dominio, con barra final, tal como aparece en el claim `iss` (p. ej. `https://mapati-dev.eu.auth0.com/`).
- `AUTH0_CALLBACK_URL`: exactamente `<FRONTEND_ORIGIN>/auth/callback`, en el mismo origen que `FRONTEND_ORIGIN`.
- `FRONTEND_ORIGIN`: un origen sin ruta (es también el origen permitido para las escrituras, `APP_ORIGIN`).
- **Desarrollo** (`NODE_ENV` distinto de `production`): si falta o es inválida alguna variable, el backend arranca, escribe un aviso con los **nombres** de las variables (nunca sus valores) y `/auth/login` lleva a `/login?error=not_configured` («Inicio de sesión no disponible»). Toda la API sigue exigiendo sesión.
- **Producción** (`NODE_ENV=production`): cualquier variable ausente o inválida **impide el arranque**; además `FRONTEND_ORIGIN` debe ser `https`.

Reiniciar el backend después de editar `.env`.

## 5. Usuarios de prueba y registro en MapaTI

Una identidad de Auth0 solo entra en MapaTI si existe su `UserAccount` activa. No hay alta automática.

1. En Auth0: **User Management → Users → Create User** (conexión *Username-Password-Authentication* u otra). Opcional y recomendable: en **Authentication → Database → (conexión) → Settings**, activar **Disable Sign Ups** para que nadie pueda registrarse por su cuenta.
2. Abrir el usuario creado y copiar su **user_id** (p. ej. `auth0|65f…`): es el `subject`.
3. Con el **backend detenido** (el script se niega a escribir si el backend responde en el puerto configurado), en `backend/`:

   ```bash
   # Simulación: valida y muestra la operación, sin conectar ni escribir.
   npm run users:create -- --subject "auth0|65f…" --role admin --display-name "Administrador MapaTI"

   # Registro real.
   npm run users:create -- --subject "auth0|65f…" --role admin --display-name "Administrador MapaTI" --apply
   ```

   - El `issuer` sale de `AUTH0_ISSUER`; no se acepta por línea de comandos.
   - La primera cuenta debe ser `admin` (siempre debe existir al menos un administrador activo).
   - Una identidad ya registrada se informa como conflicto, sin duplicarla ni cambiar su rol.
   - `--display-name` no puede ser un email. En cada inicio de sesión, el nombre se actualiza desde el claim `name` (o `nickname` si `name` es un email, como ocurre por defecto con los usuarios de base de datos de Auth0).
4. Antes del primer registro en una base nueva, ejecutar `npm run db:init` para crear las restricciones de `UserAccount` (campaña de migración pendiente, `modelo-grafo-v0.4.md`, §7).

## 6. Comprobación manual (pendiente)

La campaña completa (preflight, esquema, cuentas, autenticación, permisos y auditoría) está en `docs/pruebas/integracion-seguridad-v1.md`. Resumen mínimo:

Con el backend y el frontend en marcha (`npm run dev` en cada uno) y `http://localhost:5173` abierto:

1. Sin sesión, cualquier página lleva a `/login`.
2. «Iniciar sesión» abre la página de Auth0; tras autenticarse, se vuelve a la página pedida y la barra superior muestra el nombre y el rol.
3. Un usuario de Auth0 sin `UserAccount` vuelve a `/login` con «Acceso no autorizado».
4. «Cerrar sesión» pasa por Auth0 y termina en `/login`; volver atrás no muestra datos.

## 7. Producción (fuera del alcance académico)

No exponer MapaTI fuera de un entorno local de confianza antes de completar RBAC (fase 2). Para un despliegue futuro: aplicación y tenant separados; `https://<dominio>/auth/callback` y `https://<dominio>/login` en las URL permitidas; `NODE_ENV=production` (cookies `Secure` con prefijo `__Host-`); proxy inverso que sirva el frontend y reenvíe `/api` y `/auth` al backend sin alterar `Origin`; secretos en el gestor del alojamiento.
