/**
 * Access rules for Historique: OWNER and ADMIN may read; ASSISTANT may not.
 * Mirrors isOwnerOrAdmin / requireOwnerAdmin used by GET /api/operations-history
 * and the /historique AuthGuard.
 */
import assert from 'node:assert/strict';

type Role = 'OWNER' | 'ADMIN' | 'ASSISTANT';

function isOwnerOrAdmin(role: Role | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN';
}

assert.equal(isOwnerOrAdmin('OWNER'), true);
assert.equal(isOwnerOrAdmin('ADMIN'), true);
assert.equal(isOwnerOrAdmin('ASSISTANT'), false);
assert.equal(isOwnerOrAdmin(undefined), false);

console.log('operations-history.access.test.ts: ok');
