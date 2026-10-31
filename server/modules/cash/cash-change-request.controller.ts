import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { cashChangeRequestService } from './cash-change-request.service';
import type { AuthRequest } from '../../middleware/auth.middleware';
import { requireOwnerAdmin } from '../../middleware/auth.middleware';

const router = Router();

const uuidSchema = z.string().uuid('Identifiant UUID invalide');

function handleError(res: Response, err: unknown): void {
  const e = err as Error & { status?: number };
  const status = e.status ?? 500;
  res.status(status).json({
    ok: false,
    error: status === 500 ? 'Internal server error' : e.message,
  });
}

const statusFilterSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional();

const reviewSchema = z
  .object({
    reviewNote: z.string().max(500).optional(),
  })
  .strict();

// GET /api/cash-change-requests
router.get('/', requireOwnerAdmin, (req: Request, res: Response) => {
  const statusRaw = typeof req.query.status === 'string' ? req.query.status : undefined;
  const cashAccountIdRaw =
    typeof req.query.cashAccountId === 'string' ? req.query.cashAccountId : undefined;
  const limitRaw = typeof req.query.limit === 'string' ? req.query.limit : undefined;

  const statusParsed = statusFilterSchema.safeParse(statusRaw);
  if (!statusParsed.success) {
    res.status(400).json({ ok: false, error: 'status invalide (PENDING|APPROVED|REJECTED)' });
    return;
  }
  if (cashAccountIdRaw) {
    const idParsed = uuidSchema.safeParse(cashAccountIdRaw);
    if (!idParsed.success) {
      res.status(400).json({ ok: false, error: 'cashAccountId UUID invalide' });
      return;
    }
  }

  const limit = limitRaw ? parseInt(limitRaw, 10) : undefined;
  if (limitRaw && (!Number.isFinite(limit) || (limit as number) < 1)) {
    res.status(400).json({ ok: false, error: 'limit invalide' });
    return;
  }

  cashChangeRequestService
    .listRequests({
      status: statusParsed.data,
      cashAccountId: cashAccountIdRaw,
      limit,
    })
    .then((requests) => res.json({ ok: true, requests }))
    .catch((err: unknown) => handleError(res, err));
});

// GET /api/cash-change-requests/:requestId
router.get('/:requestId', requireOwnerAdmin, (req: Request, res: Response) => {
  const idParsed = uuidSchema.safeParse(req.params.requestId);
  if (!idParsed.success) {
    res.status(400).json({ ok: false, error: 'requestId UUID invalide' });
    return;
  }

  cashChangeRequestService
    .getRequestById(idParsed.data)
    .then((request) => {
      if (!request) {
        res.status(404).json({ ok: false, error: 'Demande introuvable' });
        return;
      }
      res.json({ ok: true, request });
    })
    .catch((err: unknown) => handleError(res, err));
});

// POST /api/cash-change-requests/:requestId/approve
router.post('/:requestId/approve', requireOwnerAdmin, (req: Request, res: Response) => {
  const idParsed = uuidSchema.safeParse(req.params.requestId);
  if (!idParsed.success) {
    res.status(400).json({ ok: false, error: 'requestId UUID invalide' });
    return;
  }

  const parsed = reviewSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    const msg = parsed.error.issues
      .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
      .join('; ');
    res.status(400).json({ ok: false, error: msg });
    return;
  }

  const actor = (req as AuthRequest).user;
  if (!actor) {
    res.status(401).json({ ok: false, error: 'Unauthorized' });
    return;
  }

  cashChangeRequestService
    .approveRequest(idParsed.data, parsed.data, actor)
    .then((request) => res.json({ ok: true, request }))
    .catch((err: unknown) => handleError(res, err));
});

// POST /api/cash-change-requests/:requestId/reject
router.post('/:requestId/reject', requireOwnerAdmin, (req: Request, res: Response) => {
  const idParsed = uuidSchema.safeParse(req.params.requestId);
  if (!idParsed.success) {
    res.status(400).json({ ok: false, error: 'requestId UUID invalide' });
    return;
  }

  const parsed = reviewSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    const msg = parsed.error.issues
      .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
      .join('; ');
    res.status(400).json({ ok: false, error: msg });
    return;
  }

  const actor = (req as AuthRequest).user;
  if (!actor) {
    res.status(401).json({ ok: false, error: 'Unauthorized' });
    return;
  }

  cashChangeRequestService
    .rejectRequest(idParsed.data, parsed.data, actor)
    .then((request) => res.json({ ok: true, request }))
    .catch((err: unknown) => handleError(res, err));
});

export default router;
