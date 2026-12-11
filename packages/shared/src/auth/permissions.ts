import type { MembershipRole } from './roles.js';

/**
 * Every server-side permission. The API checks these with @RequirePermission;
 * the web app reads them only to hide controls. Add new permissions in the
 * phase that introduces the feature.
 */
export const PERMISSIONS = [
  'tenant:read',
  'staff:read',
  'staff:create',
  'staff:reset-password',
  'catalog:read',
  'catalog:write',
  'stock:read',
  'stock:write',
  'sale:create',
  'sale:read',
  'sale:void',
  'sale:credit-override',
  'customer:read',
  'customer:write',
  'customer:credit-limit',
  'due:collect',
  'report:read',
  'report:run',
  'report:settings',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Readonly<Record<MembershipRole, readonly Permission[]>> = {
  owner: [
    'tenant:read',
    'staff:read',
    'staff:create',
    'staff:reset-password',
    'catalog:read',
    'catalog:write',
    'stock:read',
    'stock:write',
    'sale:create',
    'sale:read',
    'sale:void',
    'sale:credit-override',
    'customer:read',
    'customer:write',
    'customer:credit-limit',
    'due:collect',
    'report:read',
    'report:run',
    'report:settings',
  ],
  // Stock changes, voids, credit limits and overrides are "manager and above".
  manager: [
    'tenant:read',
    'staff:read',
    'catalog:read',
    'catalog:write',
    'stock:read',
    'stock:write',
    'sale:create',
    'sale:read',
    'sale:void',
    'sale:credit-override',
    'customer:read',
    'customer:write',
    'customer:credit-limit',
    'due:collect',
    // Managers read reports; running one (it emails the owner) and the schedule are the owner's.
    'report:read',
  ],
  // Cashiers sell and read products, stock and sales; they cannot change stock
  // directly or void a sale.
  // They add customers at the counter and collect dues, but cannot set credit limits.
  cashier: [
    'tenant:read',
    'catalog:read',
    'stock:read',
    'sale:create',
    'sale:read',
    'customer:read',
    'customer:write',
    'due:collect',
  ],
};

export function permissionsFor(role: MembershipRole): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(role: MembershipRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
