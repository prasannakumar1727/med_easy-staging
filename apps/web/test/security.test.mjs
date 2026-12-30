import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createContentSecurityPolicy, createNonce } from '../src/lib/security/csp.mjs';

test('production CSP uses a nonce and does not allow inline scripts or styles', () => {
  const nonce = createNonce();
  const policy = createContentSecurityPolicy(nonce);

  assert.match(nonce, /^[A-Za-z0-9+/]+={0,2}$/);
  assert.ok(policy.includes(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`));
  assert.match(policy, /style-src[^;]*'nonce-/);
  assert.doesNotMatch(policy, /script-src[^;]*unsafe-inline/);
  assert.doesNotMatch(policy, /style-src[^;]*unsafe-inline/);
  assert.doesNotMatch(policy, /unsafe-eval/);
  assert.ok(policy.includes("frame-src 'self' blob:"));
  assert.ok(policy.includes("object-src 'none'"));
});

test('development CSP only enables eval needed by the development bundler', () => {
  const policy = createContentSecurityPolicy('dGVzdC1ub25jZQ==', true);

  assert.match(policy, /script-src[^;]*unsafe-eval/);
  assert.doesNotMatch(policy, /script-src[^;]*unsafe-inline/);
});
