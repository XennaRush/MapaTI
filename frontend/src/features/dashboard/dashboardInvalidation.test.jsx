import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AppProviders } from '../../app/AppProviders.jsx';
import { createApiClient } from '../../services/api/client.js';
import { createIncidentsBackend, storedIncident, technician } from '../../test/incidentsBackend.js';
import { BASE_URL, createElementsBackend, createFetchMock, createTestQueryClient, element, jsonResponse, summaryBody } from '../../test/utils.jsx';
import { useChangeElementStatus, useCreateElement, useUpdateElement } from '../elements/useElements.js';
import {
  useAssignTechnician,
  useCreateIncident,
  useDeleteIncident,
  useIncidentTransition,
  useUnassignTechnician,
  useUpdateIncident,
} from '../incidents/useIncidents.js';
import { useChangeTechnicianActive, useCreateTechnician, useUpdateTechnician } from '../technicians/useTechnicians.js';
import { dashboardKeys } from './dashboardKeys.js';

/*
 * Cada escritura que puede cambiar las métricas marca el resumen del panel
 * como obsoleto (sección 9 de la especificación). Las mutaciones se ejecutan
 * contra los backends simulados de las pruebas, con el resumen ya en caché.
 */

const EL = element({ id: '0e000000-0000-4000-8000-000000000001', name: 'NAS-01' });
const TECH = technician();
const OTHER = technician({ id: '7e000000-0000-4000-8000-000000000002', name: 'Beto Ruiz', email: 'beto@example.test' });
const INC = storedIncident({ elementId: EL.id, technicianId: TECH.id });

function setup({ failWith } = {}) {
  const elements = createElementsBackend([EL]);
  const incidents = createIncidentsBackend({ elements: elements.items, incidents: [INC], technicians: [TECH, OTHER] });
  const fetchMock = createFetchMock({
    '*': (url, init) => {
      if ((init.method ?? 'GET') !== 'GET' && failWith) return jsonResponse(failWith, { status: 'error', message: 'Simulado.' });
      return url.pathname.startsWith('/api/elements') ? elements.handler(url, init) : incidents.handler(url, init);
    },
  });
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(dashboardKeys.summary, summaryBody().data);
  const apiClient = createApiClient({ baseUrl: BASE_URL, fetchImpl: fetchMock });
  const wrapper = ({ children }) => <AppProviders apiClient={apiClient} queryClient={queryClient}>{children}</AppProviders>;
  return { queryClient, wrapper, fetchMock };
}

const stale = (queryClient) => queryClient.getQueryState(dashboardKeys.summary).isInvalidated;

async function run(useHook, vars, options) {
  const ctx = setup(options);
  const { result } = renderHook(() => useHook(), { wrapper: ctx.wrapper });
  expect(stale(ctx.queryClient)).toBe(false);
  await act(async () => { await result.current.mutateAsync(vars).catch(() => {}); });
  return ctx;
}

const CASES = [
  ['Elements: crear', useCreateElement, { name: 'Router-02', kind: 'router' }],
  ['Elements: editar', useUpdateElement, { id: EL.id, changes: { name: 'NAS-02' } }],
  ['Elements: desactivar', useChangeElementStatus, { id: EL.id, action: 'deactivate' }],
  ['Incidents: crear', useCreateIncident, { title: 'Nuevo', severity: 'low', elementId: EL.id }],
  ['Incidents: editar', useUpdateIncident, { id: INC.id, changes: { title: 'Otro título' } }],
  ['Incidents: iniciar', useIncidentTransition, { id: INC.id, action: 'start' }],
  ['Incidents: reasignar', useAssignTechnician, { id: INC.id, technicianId: OTHER.id }],
  ['Incidents: desasignar', useUnassignTechnician, { id: INC.id }],
  ['Incidents: eliminar', useDeleteIncident, { id: INC.id }],
  ['Technicians: crear', useCreateTechnician, { name: 'Carla Díaz', email: 'carla@example.test' }],
  ['Technicians: editar', useUpdateTechnician, { id: TECH.id, changes: { name: 'Ana P.' } }],
  ['Technicians: desactivar', useChangeTechnicianActive, { id: TECH.id, action: 'deactivate' }],
];

describe('invalidación del resumen del panel', () => {
  it.each(CASES)('%s: éxito -> resumen obsoleto', async (_name, useHook, vars) => {
    const { queryClient, fetchMock } = await run(useHook, vars);
    expect(fetchMock.requests().some((r) => r.method !== 'GET')).toBe(true);
    expect(stale(queryClient)).toBe(true);
  });

  it('resolver, cerrar y reactivar (rechazadas con 409 por el estado del doble) también invalidan', async () => {
    for (const [useHook, vars] of [
      [useIncidentTransition, { id: INC.id, action: 'resolve' }],
      [useIncidentTransition, { id: INC.id, action: 'close' }],
      [useChangeElementStatus, { id: EL.id, action: 'reactivate' }],
      [useChangeTechnicianActive, { id: TECH.id, action: 'reactivate' }],
    ]) {
      const { queryClient } = await run(useHook, vars, { failWith: 409 });
      expect(stale(queryClient)).toBe(true);
    }
  });

  it('error incierto (409 o 404): resumen obsoleto; 400 (nada cambió): se conserva', async () => {
    expect(stale((await run(useUpdateIncident, { id: INC.id, changes: { title: 'x' } }, { failWith: 409 })).queryClient)).toBe(true);
    expect(stale((await run(useCreateTechnician, { name: 'X', email: 'x@example.test' }, { failWith: 404 })).queryClient)).toBe(true);
    expect(stale((await run(useCreateElement, { name: 'X', kind: 'server' }, { failWith: 400 })).queryClient)).toBe(false);
  });

  it('las mutaciones no se reintentan: una sola petición de escritura aunque falle', async () => {
    const { fetchMock } = await run(useAssignTechnician, { id: INC.id, technicianId: OTHER.id }, { failWith: 503 });
    expect(fetchMock.requests().filter((r) => r.method !== 'GET')).toHaveLength(1);
  });
});
