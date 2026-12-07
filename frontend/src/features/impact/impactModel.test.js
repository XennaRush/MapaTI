import { describe, expect, it } from 'vitest';

import {
  classifyLoaded,
  describeResult,
  impactLookup,
  impactRole,
  inactiveWarning,
  mapWithImpact,
  roleText,
  splitByType,
  summarizeImpact,
  truncatedWarning,
} from './impactModel.js';

const F = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const a = (id, name, depth) => ({ id, name, kind: 'server', depth, impactType: depth === 1 ? 'direct' : 'indirect' });
const A = a('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'A', 1);
const B = a('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'B', 2);
const C = a('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'C', 1);
const D = a('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'D', 4);
const result = (affected, extra = {}) => ({ elementId: F, analyzed: true, affected, depthLimit: 10, truncated: false, warnings: [], ...extra });
const INACTIVE = { elementId: F, analyzed: false, affected: [], depthLimit: 10, truncated: null, warnings: [{ code: 'ELEMENT_INACTIVE', message: 'm' }] };
const node = (id, name = id) => ({ id, name, kind: 'server', status: 'active' });

describe('impactModel', () => {
  it('splitByType separa directos e indirectos conservando el orden del backend', () => {
    expect(splitByType([A, C, B, D])).toEqual({ direct: [A, C], indirect: [B, D] });
  });

  it('summarizeImpact: totales, profundidad máxima encontrada y límite; null si no se analizó', () => {
    expect(summarizeImpact(result([A, C, B, D]))).toEqual({ total: 4, direct: 2, indirect: 2, maxDepth: 4, depthLimit: 10, truncated: false });
    expect(summarizeImpact(result([]))).toEqual({ total: 0, direct: 0, indirect: 0, maxDepth: 0, depthLimit: 10, truncated: false });
    expect(summarizeImpact(result([A], { truncated: true })).truncated).toBe(true);
    expect(summarizeImpact(INACTIVE)).toBeNull();
    expect(summarizeImpact(undefined)).toBeNull();
  });

  it('advertencias por código', () => {
    expect(inactiveWarning(INACTIVE)).toEqual({ code: 'ELEMENT_INACTIVE', message: 'm' });
    expect(truncatedWarning(INACTIVE)).toBeNull();
    expect(truncatedWarning(result([], { warnings: [{ code: 'IMPACT_TRUNCATED', message: 't' }] }))).toEqual({ code: 'IMPACT_TRUNCATED', message: 't' });
  });

  it('impactLookup indexa por UUID; null sin análisis ejecutado', () => {
    expect(impactLookup(result([A, B]))).toEqual({
      analyzedId: F,
      byId: { [A.id]: { impactType: 'direct', depth: 1 }, [B.id]: { impactType: 'indirect', depth: 2 } },
    });
    expect(impactLookup(INACTIVE)).toBeNull();
    expect(impactLookup(null)).toBeNull();
  });

  it('impactRole: analizado, directo, indirecto o sin impacto; null sin overlay', () => {
    const lookup = impactLookup(result([A, B]));
    expect(impactRole(lookup, F)).toBe('analyzed');
    expect(impactRole(lookup, A.id)).toBe('direct');
    expect(impactRole(lookup, B.id)).toBe('indirect');
    expect(impactRole(lookup, C.id)).toBe('none');
    expect(impactRole(null, A.id)).toBeNull();
  });

  it('impactRole identifica por UUID, nunca por nombre', () => {
    const lookup = impactLookup(result([A]));
    // Otro elemento con el mismo nombre que A no hereda su clasificación.
    expect(impactRole(lookup, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')).toBe('none');
  });

  it('classifyLoaded separa afectados dentro y fuera del mapa, con ids y profundidades, sin crear nodos', () => {
    const nodes = { [F]: node(F), [A.id]: node(A.id, 'A'), [D.id]: node(D.id, 'D'), [C.id + 'x']: node('otro', 'C') };
    const out = classifyLoaded(result([A, C, B, D]), nodes);
    expect(out.direct).toEqual([A.id]);
    expect(out.indirect).toEqual([D.id]);
    expect(out.outsideIds).toEqual([C.id, B.id]);
    expect(out.depthById).toEqual({ [A.id]: 1, [C.id]: 1, [B.id]: 2, [D.id]: 4 });
    expect(out.inMap).toEqual([A, D]);
    expect(out.outside).toEqual([C, B]);
    expect(out.analyzedInMap).toBe(true);
    expect(Object.keys(nodes)).toHaveLength(4);
  });

  it('classifyLoaded sin análisis: listas vacías', () => {
    expect(classifyLoaded(INACTIVE, {})).toMatchObject({ inMap: [], outside: [], direct: [], indirect: [], analyzedInMap: false });
    expect(classifyLoaded(null, {})).toMatchObject({ inMap: [], outside: [], analyzedInMap: false });
  });

  it('textos: clasificación y resumen para la región viva', () => {
    expect(roleText('analyzed')).toBe('Elemento analizado');
    expect(roleText('direct', 1)).toBe('Impacto directo · Nivel 1');
    expect(roleText('indirect', 3)).toBe('Impacto indirecto · Nivel 3');
    expect(roleText('none')).toBe('Sin impacto detectado');
    expect(roleText(null)).toBeNull();
    expect(describeResult(result([A, B]), 'NAS')).toBe('Análisis de impacto de «NAS»: 2 elementos afectados (1 directo, 1 indirecto).');
    expect(describeResult(result([A], { truncated: true }), 'NAS')).toBe('Análisis de impacto de «NAS»: 1 elemento afectado (1 directo, 0 indirectos). Resultado parcial: límite de 10 niveles.');
    expect(describeResult(result([]), 'NAS')).toBe('Análisis de impacto de «NAS»: ningún elemento afectado.');
    expect(describeResult(INACTIVE, 'NAS')).toBe('No se ejecutó el análisis de «NAS»: el elemento está inactivo.');
  });

  it('mapWithImpact construye la URL del mapa con rootId e impactId', () => {
    expect(mapWithImpact(F)).toBe(`/relationships?rootId=${F}&impactId=${F}`);
    expect(mapWithImpact(F, A.id)).toBe(`/relationships?rootId=${F}&impactId=${A.id}`);
  });
});
