import { useRef } from 'react';

import { Dialog } from './Dialog.jsx';
import styles from './common.module.css';

/**
 * Diálogo modal de confirmación (role="alertdialog"), sobre <Dialog>.
 *
 * - El foco pasa al botón de cancelar al abrir (la opción segura) y vuelve al
 *   elemento que lo tenía al cerrar o, si ya no existe o `preferFallbackFocus`
 *   anuncia que va a desaparecer, a `fallbackFocusRef` (ver Dialog).
 * - Tab y Mayús+Tab circulan dentro del diálogo; Escape cancela.
 * - Mientras `pending`, ambos botones se deshabilitan y Escape no cierra:
 *   la operación no puede repetirse ni abandonarse a medias.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  pendingLabel,
  cancelLabel = 'Cancelar',
  tone = 'danger',
  pending = false,
  onConfirm,
  onCancel,
  fallbackFocusRef,
  preferFallbackFocus = false,
}) {
  const cancelRef = useRef(null);
  return (
    <Dialog
      open={open}
      title={title}
      role="alertdialog"
      initialFocusRef={cancelRef}
      fallbackFocusRef={fallbackFocusRef}
      preferFallbackFocus={preferFallbackFocus}
      onDismiss={onCancel}
      dismissDisabled={pending}
      busy={pending}
      footer={(
        <>
          <button ref={cancelRef} type="button" className={styles.button} onClick={onCancel} disabled={pending}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`${styles.button} ${tone === 'danger' ? styles.buttonDanger : styles.buttonPrimary}`}
            onClick={onConfirm}
            disabled={pending}
          >
            {pending && pendingLabel ? pendingLabel : confirmLabel}
          </button>
        </>
      )}
    >
      {children}
    </Dialog>
  );
}
