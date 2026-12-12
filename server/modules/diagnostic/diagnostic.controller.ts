import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { requireOwner } from '../../middleware/auth.middleware';
import { diagnosticService } from './diagnostic.service';

const router = Router();

const querySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  chairId: z.string().uuid().optional(),
  networkDays: z.coerce.number().int().optional(),
});

/** GET /api/diagnostic — OWNER only, read-only health + anomaly snapshot. */
router.get('/', requireOwner, (req: Request, res: Response) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: 'Paramètres invalides' });
    return;
  }
  const networkDays = parsed.data.networkDays === 30 ? 30 : 7;

  diagnosticService
    .getSnapshot({ ...parsed.data, networkDays })
    .then((data) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...data });
    })
    .catch(() => {
      res.status(500).json({ ok: false, error: 'Impossible de charger le diagnostic' });
    });
});

export default router;
