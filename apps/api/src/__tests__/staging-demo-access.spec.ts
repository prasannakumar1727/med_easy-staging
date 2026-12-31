import { demoAdminEnabled, demoAdminMayCall, retiredDemoLogin } from '../common/demo-admin';

describe('staging demo access', () => {
  it('retires pharmacist and inventory logins in staging only', () => {
    for (const email of ['pharmacist03@demo.medeasy.test', 'inventory01@demo.medeasy.test']) {
      expect(retiredDemoLogin({ NODE_ENV: 'staging' }, email)).toBe(true);
      expect(retiredDemoLogin({ NODE_ENV: 'test' }, email)).toBe(false);
    }
    expect(retiredDemoLogin({ NODE_ENV: 'staging' }, 'owner01@demo.medeasy.test')).toBe(false);
  });

  it('keeps the demo admin staging-only and read-only', () => {
    expect(demoAdminEnabled({ NODE_ENV: 'production', STAGING_DEMO_ADMIN_ENABLED: 'true' })).toBe(
      false,
    );
    expect(demoAdminMayCall('GET', '/api/v1/admin/settlements')).toBe(true);
    expect(demoAdminMayCall('GET', '/api/v1/admin/onboarding')).toBe(true);
    expect(demoAdminMayCall('POST', '/api/v1/admin/settlements/pharmacy/x/settle')).toBe(false);
    expect(demoAdminMayCall('GET', '/api/v1/admin/notifications')).toBe(true);
    expect(demoAdminMayCall('POST', '/api/v1/admin/notifications/x/retry')).toBe(false);
    expect(demoAdminMayCall('GET', '/api/v1/admin/reports/orders.csv')).toBe(false);
  });
});
