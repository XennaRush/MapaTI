import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { formatDateTime, formatDuration, kindLabel } from '../../utils/format.js';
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
