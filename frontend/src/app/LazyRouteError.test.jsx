import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createElementsBackend, renderApp } from '../test/utils.jsx';

/*
 * Fallo al descargar el fragmento de incidentes (red caída o versión nueva
 * publicada): el import dinámico se rechaza con el error del navegador.
 */
vi.mock('../features/incidents/IncidentsRoutes.js', () => {
  throw new TypeError('Failed to fetch dynamically imported module: http://internal.example/assets/IncidentsRoutes-abc123.js');
});

afterEach(() => vi.restoreAllMocks());

describe('Error al cargar una ruta diferida', () => {
  it('se muestra dentro del layout, sin el texto interno, con «Reintentar», y el resto de la aplicación sigue funcionando', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const user = userEvent.setup();
    renderApp('/incidents', { routes: { '*': createElementsBackend([]).handler } });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('No se pudo cargar esta sección');
    expect(alert).toHaveTextContent('No se pudo descargar el código de esta sección');
    expect(alert).not.toHaveTextContent('internal.example');
    expect(within(alert).getByRole('button', { name: 'Reintentar' })).toBeEnabled();
    const nav = screen.getByRole('navigation', { name: 'Navegación principal' });
    expect(screen.getByRole('group', { name: 'Estado de conexión' })).toBeInTheDocument();

    await user.click(within(nav).getByRole('link', { name: /^Elementos/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Elementos' })).toBeInTheDocument();
    expect(screen.queryByText('No se pudo cargar esta sección')).not.toBeInTheDocument();
  });

  it('una navegación interna que falla muestra el error en la sección, no una página en blanco', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const user = userEvent.setup();
    renderApp('/', { routes: { '*': createElementsBackend([]).handler } });
    await screen.findByRole('heading', { level: 1, name: 'Panel de MapaTI' });
    await user.click(within(screen.getByRole('navigation', { name: 'Navegación principal' })).getByRole('link', { name: /^Incidentes/ }));
    expect(await screen.findByText('No se pudo cargar esta sección')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Navegación principal' })).toBeInTheDocument();
  });
});
