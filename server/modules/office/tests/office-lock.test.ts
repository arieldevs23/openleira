import assert from 'node:assert/strict';
import test from 'node:test';

import {
  hashLockPassword,
  hasValidUnlockToken,
  issueUnlockToken,
  verifyLockPassword,
} from '@/modules/office/services/office-lock.service.js';

test('a lock hash is salted and only matches its own password', () => {
  const first = hashLockPassword('@Rahasia123');
  const second = hashLockPassword('@Rahasia123');
  assert.notEqual(first, second);
  assert.equal(first.includes('@Rahasia123'), false);
  assert.equal(verifyLockPassword('@Rahasia123', first), true);
  assert.equal(verifyLockPassword('@rahasia123', first), false);
  assert.equal(verifyLockPassword('@Rahasia123', 'not-a-hash'), false);
});

test('an unlock token opens only its own workspace, and only until it expires', () => {
  const now = 1_000_000;
  const { token, expiresAt } = issueUnlockToken('office-a', now);
  assert.equal(hasValidUnlockToken('office-a', [token], now), true);
  assert.equal(hasValidUnlockToken('office-b', [token], now), false);
  assert.equal(hasValidUnlockToken('office-a', [token], expiresAt + 1), false);
  assert.equal(hasValidUnlockToken('office-a', [token.replace(`.${expiresAt}.`, `.${expiresAt + 99_999}.`)], now), false);
  assert.equal(hasValidUnlockToken('office-a', ['garbage', ''], now), false);
});
