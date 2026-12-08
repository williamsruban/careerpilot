/**
 * Role hierarchy. Roles are an account property, never derived from a plan:
 * a Pro customer is still a USER and an Admin can be on the Free plan.
 *
 * SUPER_ADMIN may manage plans, plan versions and other administrators.
 * ADMIN may moderate jobs and view accounts. Both pass `requireAdmin`.
 */
export const ADMIN_ROLES = ['ADMIN', 'SUPER_ADMIN'] as const
export const ALL_ROLES = ['USER', 'ADMIN', 'SUPER_ADMIN'] as const

export type AdminRole = (typeof ADMIN_ROLES)[number]
export type AccountRole = (typeof ALL_ROLES)[number]

export function isAccountRole(value: unknown): value is AccountRole {
  return typeof value === 'string' && (ALL_ROLES as readonly string[]).includes(value)
}

export function isAdminRole(value: unknown): value is AdminRole {
  return typeof value === 'string' && (ADMIN_ROLES as readonly string[]).includes(value)
}

/** The seeded passphrase owner is always a super admin, even before a migration
 * rewrites its role. This keeps the operator from locking themselves out. */
export function isSuperAdmin(user: { id: string; role: string }): boolean {
  return user.id === 'owner' || user.role === 'SUPER_ADMIN'
}

/** Only a super admin may grant or revoke the super admin role. */
export function canGrantRole(actor: { id: string; role: string }, role: AccountRole): boolean {
  if (role !== 'SUPER_ADMIN') return true
  return isSuperAdmin(actor)
}
