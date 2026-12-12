import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { requireOwnerAdmin } from '../../middleware/auth.middleware';
import { operationsHistoryService } from './operations-history.service';

const router = Router();

const querySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  chairId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

// GET /api/operations-history — OWNER/ADMIN only (prod owner account is ADMIN), not ASSISTANT
router.get('/', requireOwnerAdmin, (req: Request, res: Response) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: 'Paramètres invalides' });
    return;
  }

  operationsHistoryService
    .list(parsed.data)
    .then((data) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...data });
    })
    .catch(() => {
      res.status(500).json({ ok: false, error: 'Impossible de charger l’historique' });
    });
});

export default router;
