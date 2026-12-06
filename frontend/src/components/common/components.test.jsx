import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { useRef, useState } from 'react';

import { formatDateTime, formatDuration, kindLabel } from '../../utils/format.js';
import { ConfirmDialog } from './ConfirmDialog.jsx';
import { Dialog } from './Dialog.jsx';
import { Notice } from './Notice.jsx';
import { Pagination } from './Pagination.jsx';
import { ElementStatusBadge } from './StatusBadge.jsx';
import { EmptyState, ErrorState } from './ViewStates.jsx';

const pagination = (o) => ({ page: 1, limit: 20, total: 0, totalPages: 0, hasNextPage: false, hasPreviousPage: false, ...o });

describe('Pagination', () => {
  it('rango mostrado y botones según el backend', async () => {
    const onPageChange = vi.fn();
    render(<Pagination pagination={pagination({ page: 2, limit: 20, total: 45, totalPages: 3, hasNextPage: true, hasPreviousPage: true })} itemCount={20} onPageChange={onPageChange} />);
    expect(screen.getByText('Mostrando 21–40 de 45')).toBeInTheDocument();
    expect(screen.getByText('Página 2 de 3')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Página siguiente' }));
    await userEvent.click(screen.getByRole('button', { name: 'Página anterior' }));
    expect(onPageChange.mock.calls).toEqual([[3], [1]]);
  });

  it('sin resultados: total 0, página 1 de 1, botones deshabilitados', () => {
    render(<Pagination pagination={pagination()} itemCount={0} onPageChange={() => {}} />);
    expect(screen.getByText('0 en total')).toBeInTheDocument();
    expect(screen.getByText('Página 1 de 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Página siguiente' })).toBeDisabled();
  });

  it('disabled bloquea ambos botones', () => {
    render(<Pagination pagination={pagination({ page: 2, total: 60, totalPages: 3, hasNextPage: true, hasPreviousPage: true })} itemCount={20} onPageChange={() => {}} disabled />);
    expect(screen.getByRole('button', { name: 'Página siguiente' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Página anterior' })).toBeDisabled();
  });
});

describe('Estados de vista', () => {
  it('ErrorState muestra el mensaje y llama a onRetry', async () => {
    const onRetry = vi.fn();
    render(<ErrorState error={{ message: 'Fallo X' }} onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Fallo X');
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('ErrorState sin onRetry no ofrece reintento; retrying deshabilita', () => {
    const { rerender } = render(<ErrorState error={{ message: 'x' }} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    rerender(<ErrorState error={{ message: 'x' }} onRetry={() => {}} retrying />);
    expect(screen.getByRole('button', { name: 'Reintentando…' })).toBeDisabled();
  });

  it('EmptyState no es una alerta', () => {
    render(<EmptyState title="Vacío" description="Nada aquí" />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Nada aquí')).toBeInTheDocument();
  });
});

describe('Notice', () => {
  it('los errores son alertas; el resto, estado', () => {
    const { rerender } = render(<Notice tone="danger" title="Fallo">Detalle</Notice>);
    expect(screen.getByRole('alert')).toHaveTextContent('FalloDetalle');
    rerender(<Notice tone="success" title="Hecho" />);
    expect(screen.getByRole('status')).toHaveTextContent('Hecho');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('muestra los detalles y se puede cerrar', async () => {
    const onDismiss = vi.fn();
    render(<Notice tone="warning" title="Aviso" details={['Primera', 'Segunda']} onDismiss={onDismiss} />);
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Primera', 'Segunda']);
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar aviso' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});

describe('ElementStatusBadge y formato', () => {
  it('etiquetas en español de los valores del modelo', () => {
    render(<><ElementStatusBadge status="active" /><ElementStatusBadge status="inactive" /></>);
    expect(screen.getByText('Activo')).toBeInTheDocument();
    expect(screen.getByText('Inactivo')).toBeInTheDocument();
    expect(kindLabel('access_point')).toBe('Punto de acceso');
    expect(kindLabel('desconocido')).toBe('desconocido');
  });

  it('formatDateTime acepta los nueve decimales del backend y rechaza valores inválidos', () => {
    expect(formatDateTime('2026-12-05T10:30:00.123456789Z')).toBe(formatDateTime('2026-12-05T10:30:00.123Z'));
    expect(formatDateTime('2026-12-05T10:30:00.123Z')).not.toBeNull();
    expect(formatDateTime('no-fecha')).toBeNull();
    expect(formatDateTime(undefined)).toBeNull();
  });

  it('formatDuration', () => {
    expect(formatDuration(45)).toBe('45 s');
    expect(formatDuration(125)).toBe('2 min');
    expect(formatDuration(3725)).toBe('1 h 2 min');
    expect(formatDuration(90000)).toBe('1 d 1 h');
    expect(formatDuration(-1)).toBeNull();
  });
});

/** Abre un diálogo desde un botón que, opcionalmente, desaparece mientras está abierto. */
function DialogHost({ confirm = false, pending = false, removeOpener = false, withFallback = true, preferFallback = false, onCancel = () => {} }) {
  const [open, setOpen] = useState(false);
  const [openerVisible, setOpenerVisible] = useState(true);
  const fallbackRef = useRef(null);
  const close = () => {
    onCancel();
    if (removeOpener) setOpenerVisible(false);
    setOpen(false);
  };
  return (
    <>
      <h2 tabIndex={-1} ref={fallbackRef}>Destino</h2>
      {openerVisible && <button type="button" onClick={() => setOpen(true)}>Abrir</button>}
      {confirm ? (
        <ConfirmDialog open={open} title="Confirmar" confirmLabel="Aceptar" pending={pending} onConfirm={() => {}} onCancel={close} fallbackFocusRef={withFallback ? fallbackRef : undefined} preferFallbackFocus={preferFallback}>
          <p>Texto</p>
        </ConfirmDialog>
      ) : (
        <Dialog open={open} title="Formulario" onDismiss={close} fallbackFocusRef={withFallback ? fallbackRef : undefined}
          footer={<button type="button" onClick={close}>Cerrar</button>}>
          <input aria-label="Campo" />
        </Dialog>
      )}
    </>
  );
}

describe('Dialog y ConfirmDialog', () => {
  it('ConfirmDialog: foco en Cancelar, Tab y Mayús+Tab circulan, Escape cierra y el foco vuelve al botón', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<DialogHost confirm onCancel={onCancel} />);
    const opener = screen.getByRole('button', { name: 'Abrir' });
    await user.click(opener);
    const dialog = screen.getByRole('alertdialog', { name: 'Confirmar' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleDescription('Texto');
    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Aceptar' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Aceptar' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('ConfirmDialog en curso: botones deshabilitados y Escape no cierra', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<DialogHost confirm pending onCancel={onCancel} />);
    await user.click(screen.getByRole('button', { name: 'Abrir' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Aceptar' })).toBeDisabled();
    dialog.focus();
    await user.keyboard('{Escape}');
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('si el control que abrió el diálogo desaparece, el foco pasa a fallbackFocusRef', async () => {
    const user = userEvent.setup();
    render(<DialogHost confirm removeOpener />);
    await user.click(screen.getByRole('button', { name: 'Abrir' }));
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('button', { name: 'Abrir' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Destino' })).toHaveFocus();
  });

  it('con el control todavía presente se prefiere a fallbackFocusRef', async () => {
    const user = userEvent.setup();
    render(<DialogHost />);
    const opener = screen.getByRole('button', { name: 'Abrir' });
    await user.click(opener);
    expect(screen.getByRole('textbox', { name: 'Campo' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(opener).toHaveFocus();
  });

  it('preferFallbackFocus: el foco va al destino alternativo aunque el control siga presente', async () => {
    const user = userEvent.setup();
    render(<DialogHost confirm preferFallback />);
    await user.click(screen.getByRole('button', { name: 'Abrir' }));
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.getByRole('button', { name: 'Abrir' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Destino' })).toHaveFocus();
  });

  it('sin fallbackFocusRef y sin el control original, el foco no se mueve a ningún sitio inesperado', async () => {
    const user = userEvent.setup();
    render(<DialogHost removeOpener withFallback={false} />);
    await user.click(screen.getByRole('button', { name: 'Abrir' }));
    await user.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Destino' })).not.toHaveFocus();
  });
});
