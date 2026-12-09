import type { PlanKey } from '@/lib/billing/plans'
import { isAdminRole, isSuperAdmin } from '@/lib/roles'

/**
 * The Chrome extension is part of Pro. Admins keep access so support can
 * reproduce what a customer sees, and the seeded owner is never locked out.
 */
export function canUseExtension(
  plan: PlanKey,
  user: { id: string; role: string },
): boolean {
  return plan === 'PRO' || isSuperAdmin(user) || isAdminRole(user.role)
}
