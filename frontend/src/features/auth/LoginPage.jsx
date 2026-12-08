import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Navigate, useSearchParams } from 'react-router';

import { Icon, LogoMark } from '../../components/common/Icon.jsx';
import { Notice } from '../../components/common/Notice.jsx';
import common from '../../components/common/common.module.css';
import styles from './auth.module.css';
import { loginUrl, safeReturnTo } from './returnTo.js';
import { removeProtectedData } from './session.js';
import { useSession } from './useSession.js';

/**
 * Mensajes de /login?error=… (códigos públicos del backend, ver
 * docs/arquitectura/api-autenticacion.md). Un código desconocido usa el genérico.
 */
export const LOGIN_ERRORS = Object.freeze({
  not_configured: {
    title: 'Inicio de sesión no disponible',
    text: 'El proveedor de identidad no está configurado en el servidor. Consulte docs/seguridad/auth0-setup-v1.md.',
  },
  not_registered: {
    title: 'Acceso no autorizado',
    text: 'Su identidad no está registrada en MapaTI. Solicite a un administrador que habilite su cuenta.',
  },
  account_disabled: {
    title: 'Cuenta desactivada',
    text: 'Su cuenta de MapaTI está desactivada. Contacte con un administrador.',
  },
  provider_unavailable: {
    title: 'Proveedor no disponible',
    text: 'No se pudo contactar con el proveedor de identidad. Inténtelo de nuevo más tarde.',
  },
  unavailable: {
    title: 'Servicio no disponible',
    text: 'No se pudo completar el inicio de sesión. Inténtelo de nuevo más tarde.',
  },
  auth_failed: {
    title: 'No se pudo iniciar sesión',
    text: 'La solicitud de inicio de sesión no es válida o caducó. Vuelva a intentarlo.',
  },
});

/**
 * Pantalla de acceso (/login). No tiene formulario: el botón navega a
 * /auth/login y la autenticación ocurre en Auth0.
 */
export function LoginPage() {
  const [params] = useSearchParams();
  const queryClient = useQueryClient();
  const session = useSession();
  const returnTo = safeReturnTo(params.get('returnTo'));
  const errorCode = params.get('error');
  const error = errorCode ? (LOGIN_ERRORS[errorCode] ?? LOGIN_ERRORS.auth_failed) : null;

  // Sin sesión no deben quedar datos de una sesión anterior en la caché.
  useEffect(() => {
    removeProtectedData(queryClient);
  }, [queryClient]);

  if (session.data) return <Navigate to={returnTo} replace />;

  return (
    <div className={styles.screen}>
      <main className={styles.panel}>
        <div className={styles.brand}>
          <LogoMark size={40} />
          <div>
            <h1 className={styles.title}>MapaTI</h1>
            <p className={styles.tagline}>Infraestructura e impacto</p>
          </div>
        </div>
        <p className={styles.description}>
          Modelado de la infraestructura tecnológica y análisis del impacto de incidentes. Inicie sesión con su cuenta de la organización para continuar.
        </p>
        {error && <Notice tone="danger" title={error.title}>{error.text}</Notice>}
        <a className={`${common.button} ${common.buttonPrimary} ${styles.loginButton}`} href={loginUrl(returnTo)}>
          <Icon name="technicians" size={16} />
          Iniciar sesión
        </a>
        <p className={styles.hint}>La autenticación la realiza el proveedor de identidad (Auth0). MapaTI no solicita ni almacena contraseñas.</p>
      </main>
    </div>
  );
}
