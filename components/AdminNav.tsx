import Link from 'next/link'

const ADMIN_LINKS = [
  { href: '/admin', label: 'Overview' },
  { href: '/admin/users', label: 'Users' },
  { href: '/admin/plans', label: 'Plans' },
  { href: '/admin/plan-versions', label: 'Plan versions' },
  { href: '/admin/subscriptions', label: 'Subscriptions' },
  { href: '/admin/payments', label: 'Payments' },
  { href: '/admin/jobs', label: 'Platform jobs' },
  { href: '/admin/job-moderation', label: 'Moderation' },
  { href: '/admin/sharing', label: 'Sharing' },
  { href: '/admin/audit', label: 'Audit logs' },
  { href: '/admin/settings', label: 'Settings' },
]

export function AdminNav({ current, superAdmin }: { current: string; superAdmin: boolean }) {
  const links = superAdmin
    ? ADMIN_LINKS
    : ADMIN_LINKS.filter(
        (link) =>
          link.href !== '/admin/plans' &&
          link.href !== '/admin/plan-versions' &&
          link.href !== '/admin/settings',
      )

  return (
    <nav className="panel" aria-label="Administration" style={{ marginBottom: '1rem' }}>
      <ul className="nav" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
        {links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              className={current === link.href ? 'btn small' : 'btn ghost small'}
              aria-current={current === link.href ? 'page' : undefined}
            >
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
