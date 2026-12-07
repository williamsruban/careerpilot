'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useState } from 'react'

const LINKS = [
  { href: '/overview', label: 'Overview', key: 'overview' },
  { href: '/jobs', label: 'Jobs', key: 'jobs' },
  { href: '/pipeline', label: 'Pipeline', key: 'pipeline' },
  { href: '/resumes', label: 'Resumes', key: 'resumes' },
  { href: '/interview', label: 'Interview prep', key: 'interview' },
  { href: '/alerts', label: 'Alerts', key: 'alerts' },
  { href: '/insights', label: 'Insights', key: 'insights' },
  { href: '/pricing', label: 'Plans', key: 'pricing' },
  { href: '/profile', label: 'Profile', key: 'profile' },
  { href: '/vault', label: 'Answer vault', key: 'vault' },
  { href: '/autofill', label: 'Autofill', key: 'autofill' },
  { href: '/settings', label: 'Settings', key: 'settings' },
  { href: '/admin', label: 'Admin', key: 'admin', adminOnly: true },
]

export function Rail({
  counts,
  name,
  initials,
  isAdmin = false,
}: {
  counts: Record<string, number | undefined>
  name: string
  initials: string
  isAdmin?: boolean
}) {
  const pathname = usePathname()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const links = LINKS.filter((link) => !link.adminOnly || isAdmin)

  async function signOut() {
    setBusy(true)
    try {
      await fetch('/api/auth/logout', { method: 'POST' })
      router.replace('/login')
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <aside className="rail">
      <Link href="/overview" className="wordmark">
        CareerPilot <span>AI</span>
      </Link>

      <nav aria-label="Main">
        <ul className="nav">
          {links.map((link) => {
            const active = pathname === link.href || pathname.startsWith(`${link.href}/`)
            const count = counts[link.key]
            return (
              <li key={link.href}>
                <Link href={link.href} aria-current={active ? 'page' : undefined}>
                  {link.label}
                  {count !== undefined && count > 0 ? <span className="count">{count}</span> : null}
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>

      <div className="rail-foot">
        <div className="who">
          <span className="avatar" aria-hidden="true">
            {initials}
          </span>
          <span className="who-text">{name}</span>
        </div>
        <button type="button" className="btn ghost small" onClick={signOut} disabled={busy}>
          <span className="signout-label">{busy ? 'Signing out…' : 'Sign out'}</span>
          <span className="sr">Sign out</span>
        </button>
      </div>
    </aside>
  )
}
