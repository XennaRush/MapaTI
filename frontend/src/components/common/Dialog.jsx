import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

import styles from './common.module.css';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Diálogo modal accesible (base de ConfirmDialog y de los diálogos con formulario).
 *
 * - role="dialog" (o "alertdialog" para confirmaciones), aria-modal, título y
 *   descripción enlazados.
 * - Al abrir, el foco pasa a `initialFocusRef` (o al primer control) y vuelve
 *   al elemento que lo tenía al cerrar.
 * - Tab y Mayús+Tab circulan dentro del diálogo; Escape llama a `onDismiss`
 *   salvo con `dismissDisabled` (operación en curso).
 */
export function Dialog({
  open,
  title,
  role = 'dialog',
  initialFocusRef,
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

  useEffect(() => {
    if (!open) return undefined;
    const previouslyFocused = document.activeElement;
    const target = initialFocusRef?.current ?? dialogRef.current?.querySelector(FOCUSABLE);
    target?.focus();
    return () => {
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) previouslyFocused.focus();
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
