export const ROLES = [
  'CUSTOMER',
  'PHARMACY_OWNER',
  'PHARMACY_MANAGER',
  'PHARMACIST',
  'INVENTORY_STAFF',
  'DELIVERY_PARTNER',
  'CUSTOMER_SUPPORT',
  'PLATFORM_ADMIN',
  'COMPLIANCE_ADMIN',
] as const;
export type RoleName = (typeof ROLES)[number];

export const PERMISSIONS = [
  'catalogue.read',
  'order.create',
  'order.read.own',
  'order.cancel.own',
  'prescription.upload',
  'prescription.read.own',
  'prescription.review',
  'prescription.read.pharmacy',
  'inventory.read',
  'inventory.adjust',
  'listing.manage',
  'order.read.pharmacy',
  'order.accept',
  'order.reject',
  'order.prepare',
  'order.refund.request',
  'refund.approve',
  'pharmacy.manage.staff',
  'pharmacy.approve',
  'whatsapp.manage',
  'delivery.read.assigned',
  'delivery.update',
  'refill.manage.own',
  'support.manage',
  'audit.view',
  'security.view',
  'admin.orders.view',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const P = (...p: Permission[]) => p;
export const ROLE_PERMISSIONS: Record<RoleName, Permission[]> = {
  CUSTOMER: P(
    'catalogue.read',
    'order.create',
    'order.read.own',
    'order.cancel.own',
    'prescription.upload',
    'prescription.read.own',
    'refill.manage.own',
  ),
  // Pharmacy Owner manages operations, inventory, and prescription review in the unified workspace.
  PHARMACY_OWNER: P(
    'catalogue.read',
    'inventory.read',
    'inventory.adjust',
    'listing.manage',
    'order.read.pharmacy',
    'order.accept',
    'order.reject',
    'order.prepare',
    'order.refund.request',
    'pharmacy.manage.staff',
    'prescription.read.pharmacy',
    'prescription.review',
    'whatsapp.manage',
  ),
  PHARMACY_MANAGER: P(
    'catalogue.read',
    'inventory.read',
    'inventory.adjust',
    'listing.manage',
    'order.read.pharmacy',
    'order.accept',
    'order.reject',
    'order.prepare',
  ),
  // Legacy verified pharmacist role retained for existing DB records and audit trails.
  PHARMACIST: P(
    'catalogue.read',
    'prescription.review',
    'prescription.read.pharmacy',
    'order.read.pharmacy',
  ),
  INVENTORY_STAFF: P('catalogue.read', 'inventory.read', 'inventory.adjust'),
  DELIVERY_PARTNER: P('delivery.read.assigned', 'delivery.update'),
  CUSTOMER_SUPPORT: P('support.manage', 'admin.orders.view'),
  PLATFORM_ADMIN: P(
    'pharmacy.approve',
    'admin.orders.view',
    'audit.view',
    'security.view',
    'refund.approve',
    'support.manage',
  ),
  COMPLIANCE_ADMIN: P('pharmacy.approve', 'audit.view', 'security.view'),
};
export const PRIVILEGED_ROLES: RoleName[] = [
  'PLATFORM_ADMIN',
  'COMPLIANCE_ADMIN',
  'PHARMACY_OWNER',
];
export const PHARMACY_SCOPED_ROLES: RoleName[] = [
  'PHARMACY_OWNER',
  'PHARMACY_MANAGER',
  'PHARMACIST',
  'INVENTORY_STAFF',
];

export const hasPermission = (roles: RoleName[], perm: Permission): boolean =>
  roles.some((r) => ROLE_PERMISSIONS[r]?.includes(perm));
