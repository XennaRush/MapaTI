import { Router } from 'express';

/**
 * Rutas HTTP de Element. Solo traducen HTTP <-> servicio: la validación y la
 * lógica están en el servicio. Express 5 envía al middleware centralizado los
 * errores de los manejadores async, así que aquí no se capturan.
 *
 * Respuesta correcta: { status: 'ok', data: <elemento> } y, en el listado,
 * { status: 'ok', data: [<elementos>], pagination: {...} }.
 */
export function createElementsRouter(elementService) {
  const router = Router();

  router.get('/', async (req, res) => {
    const { items, pagination } = await elementService.listElements(req.query);
    res.json({ status: 'ok', data: items, pagination });
  });

  router.post('/', async (req, res) => {
    const element = await elementService.createElement(req.body);
    res.status(201).location(`${req.baseUrl}/${element.id}`).json({ status: 'ok', data: element });
  });

  router.get('/:id', async (req, res) => {
    const element = await elementService.getElementById(req.params.id);
    res.json({ status: 'ok', data: element });
  });

  return router;
}
