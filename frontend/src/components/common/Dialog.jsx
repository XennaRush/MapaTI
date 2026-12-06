import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

import styles from './common.module.css';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Diálogo modal accesible (base de ConfirmDialog y de los diálogos con formulario).
 *
 * - role="dialog" (o "alertdialog" para confirmaciones), aria-modal, título y
 *   descripción enlazados.
 * - Al abrir, el foco pasa a `initialFocusRef` (o al primer control). Al
 *   cerrar vuelve al elemento que lo tenía, si sigue en el documento. Si ya
 *   no está, pasa a `fallbackFocusRef`, si se indicó; sin alternativa, el foco
 *   no se mueve.
 * - `preferFallbackFocus`: quien abrió el diálogo sabe que ese elemento va a
 *   desaparecer (p. ej. la fila que se acaba de eliminar, que se retira al
 *   releer el listado, después de cerrar): el foco va directamente a
 *   `fallbackFocusRef`. Se lee al cerrar.
 * - Tab y Mayús+Tab circulan dentro del diálogo; Escape llama a `onDismiss`
 *   salvo con `dismissDisabled` (operación en curso).
 */
export function Dialog({
  open,
  title,
  role = 'dialog',
  initialFocusRef,
  fallbackFocusRef,
  preferFallbackFocus = false,
  onDismiss,
  dismissDisabled = false,
  busy = false,
  wide = false,
  footer,
  children,
}) {
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useRef(null);
  // Valores vigentes al cerrar (el efecto solo se ejecuta al abrir y cerrar).
  const closing = useRef({ fallbackFocusRef, preferFallbackFocus });
  closing.current = { fallbackFocusRef, preferFallbackFocus };

  useEffect(() => {
    if (!open) return undefined;
    const previouslyFocused = document.activeElement;
    const target = initialFocusRef?.current ?? dialogRef.current?.querySelector(FOCUSABLE);
    target?.focus();
    return () => {
      const { fallbackFocusRef: fallback, preferFallbackFocus: preferFallback } = closing.current;
      const previousAvailable = previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected;
      const fallbackNode = fallback?.current;
      if (fallbackNode && (preferFallback || !previousAvailable)) fallbackNode.focus();
      else if (previousAvailable) previouslyFocused.focus();
    };
    // Solo al abrir y cerrar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (!dismissDisabled) onDismiss();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = [...dialogRef.current.querySelectorAll(FOCUSABLE)];
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div className={styles.dialogBackdrop}>
      <div
        ref={dialogRef}
        className={`${styles.dialog} ${wide ? styles.dialogWide : ''}`}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        aria-busy={busy}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className={styles.dialogTitle}>{title}</h2>
        <div id={bodyId} className={styles.dialogBody}>{children}</div>
        {footer && <div className={styles.dialogActions}>{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
