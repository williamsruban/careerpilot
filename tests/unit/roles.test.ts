import { describe, expect, it } from 'vitest'
import {
  ADMIN_ROLES,
  ALL_ROLES,
  canGrantRole,
  isAccountRole,
  isAdminRole,
  isSuperAdmin,
} from '@/lib/roles'

describe('role hierarchy', () => {
  it('separates plans from roles', () => {
    expect([...ADMIN_ROLES]).toEqual(['ADMIN', 'SUPER_ADMIN'])
    expect([...ALL_ROLES]).toEqual(['USER', 'ADMIN', 'SUPER_ADMIN'])
    expect(isAccountRole('PRO')).toBe(false)
  })

  it('recognises only the three account roles', () => {
    expect(isAccountRole('USER')).toBe(true)
    expect(isAccountRole('ADMIN')).toBe(true)
    expect(isAccountRole('SUPER_ADMIN')).toBe(true)
    expect(isAccountRole('ROOT')).toBe(false)
    expect(isAccountRole(null)).toBe(false)
  })

  it('treats ADMIN and SUPER_ADMIN as admins', () => {
    expect(isAdminRole('ADMIN')).toBe(true)
    expect(isAdminRole('SUPER_ADMIN')).toBe(true)
    expect(isAdminRole('USER')).toBe(false)
  })

  it('makes the seeded owner a super admin implicitly', () => {
    expect(isSuperAdmin({ id: 'owner', role: 'USER' })).toBe(true)
    expect(isSuperAdmin({ id: 'someone', role: 'SUPER_ADMIN' })).toBe(true)
    expect(isSuperAdmin({ id: 'someone', role: 'ADMIN' })).toBe(false)
  })

  it('only a super admin can grant the super admin role', () => {
    expect(canGrantRole({ id: 'a', role: 'ADMIN' }, 'SUPER_ADMIN')).toBe(false)
    expect(canGrantRole({ id: 'owner', role: 'ADMIN' }, 'SUPER_ADMIN')).toBe(true)
    expect(canGrantRole({ id: 'a', role: 'SUPER_ADMIN' }, 'SUPER_ADMIN')).toBe(true)
    expect(canGrantRole({ id: 'a', role: 'ADMIN' }, 'ADMIN')).toBe(true)
    expect(canGrantRole({ id: 'a', role: 'USER' }, 'USER')).toBe(true)
  })
})
