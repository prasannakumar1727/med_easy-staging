// Browser E2E (Playwright library). Requires API on :4000 and web on :3000 with seeded DEV data.
// Providers are MOCKED (sandbox payments, simulated WhatsApp); this does not test any real integration.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright'); // globally provided in this sandbox; in your repo: pnpm add -Dw playwright
import assert from 'node:assert/strict';

const BASE = process.env.E2E_BASE ?? 'http://localhost:3000';
const PASSWORD = 'DevPassw0rd!x';
const browser = await chromium.launch();
const results = [];
const step = async (name, fn) => {
  try {
    await fn();
    results.push(['PASS', name]);
  } catch (e) {
    results.push(['FAIL', name, e.message.split('\n')[0]]);
  }
};

async function login(page, email) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
const ctx = await browser.newContext();
const page = await ctx.newPage();
const uniq = `e2e${Date.now()}@demo.medeasy.test`;

await step('web CSP uses per-response nonces without unsafe-inline scripts', async () => {
  const response = await page.goto(`${BASE}/login`);
  const csp = response?.headers()['content-security-policy'] ?? '';
  assert.match(csp, /script-src[^;]*'nonce-[A-Za-z0-9+/]+=*'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.equal(await page.locator('script:not([src]):not([nonce])').count(), 0);
});

await step('registration validates, then creates an account', async () => {
  await page.goto(`${BASE}/register`);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByText('Enter your name').waitFor();
  await page.getByLabel('Full name').fill('E2E Tester');
  await page.getByLabel('Email').fill(uniq);
  await page.getByLabel('Password').fill('a-long-passphrase-1');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL('**/login');
});
await step('customer logs in and searches medicines', async () => {
  await login(page, 'customer1@demo.medeasy.test');
  await page.waitForURL(`${BASE}/`);
  await page.getByLabel('Search').fill('vitamin');
  await page.getByText('Demo Vitamin C 500mg (fictional)').waitFor();
});
await step('product details -> cart -> checkout creates a pending-payment order', async () => {
  await page.getByText('Demo Vitamin C 500mg (fictional)').click();
  await page.getByRole('button', { name: 'Add to cart' }).first().click();
  await page.waitForURL('**/cart');
  await page.getByRole('button', { name: 'Confirm order' }).click();
  await page.waitForURL(/\/orders\//);
  await page.getByText('pending payment').first().waitFor();
});
await step('sandbox payment can be started but does NOT mark the order paid', async () => {
  await page.getByRole('button', { name: 'Start sandbox payment' }).click();
  await page.getByText(/Awaiting provider confirmation/).waitFor();
  assert.ok(await page.getByText('Payment status: pending').isVisible());
});
await step('order tracking and orders list render', async () => {
  await page.goto(`${BASE}/orders`);
  await page.getByText('pending payment').first().waitFor();
});
await step(
  'chronic refill page shows the not-medical-advice notice and requires consent',
  async () => {
    await page.goto(`${BASE}/refills`);
    await page
      .getByText(/not medical advice/)
      .first()
      .waitFor();
    assert.equal(await page.getByRole('button', { name: 'Create reminder' }).isDisabled(), true);
  },
);
await step('customer cannot open the pharmacy order list (backend authorisation)', async () => {
  const r = await page.request.get(`${BASE}/api/v1/pharmacy/orders`);
  assert.equal(r.status(), 403);
});
const owner = await (await browser.newContext()).newPage();
await step(
  'pharmacy owner sees dashboard, inventory and WhatsApp "simulated/not configured" state',
  async () => {
    await login(owner, 'owner.a@demo.medeasy.test');
    await owner.waitForURL('**/pharmacy');
    await owner.getByText('Incoming orders').waitFor();
    await owner.goto(`${BASE}/pharmacy/inventory`);
    await owner.getByText('DEMO-B1').first().waitFor();
    await owner.goto(`${BASE}/pharmacy/whatsapp`);
    await owner
      .getByText(/Simulated|Not configured/)
      .first()
      .waitFor();
  },
);
await step('sign out ends the session', async () => {
  await page.goto(`${BASE}/`);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL('**/login');
  const r = await page.request.get(`${BASE}/api/v1/orders`);
  assert.equal(r.status(), 401);
});
await browser.close();
for (const r of results) console.log(r.join(' | '));
process.exit(results.some((r) => r[0] === 'FAIL') ? 1 : 0);
