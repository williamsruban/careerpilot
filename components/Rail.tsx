'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

const PRIMARY = [
  { href: '/overview', label: 'Overview', key: 'overview' },
  { href: '/resumes', label: 'My Resume', key: 'resumes' },
  { href: '/profile', label: 'My Profile', key: 'profile' },
  { href: '/jobs/discover', label: 'Discover Jobs', key: 'discover' },
  { href: '/matches', label: 'Job Matches', key: 'matches' },
  { href: '/jobs/shared', label: 'Shared Jobs', key: 'shared' },
  { href: '/jobs', label: 'My Jobs', key: 'jobs' },
  { href: '/pipeline', label: 'Applications', key: 'pipeline' },
  { href: '/subscription', label: 'Subscription', key: 'subscription' },
  { href: '/settings', label: 'Settings', key: 'settings' },
]

const TOOLS = [
  { href: '/interview', label: 'Interview prep', key: 'interview' },
  { href: '/extension', label: 'Browser extension', key: 'extension' },
  { href: '/alerts', label: 'Alerts', key: 'alerts' },
  { href: '/insights', label: 'Insights', key: 'insights' },
  { href: '/vault', label: 'Answer vault', key: 'vault' },
  { href: '/autofill', label: 'Autofill', key: 'autofill' },
]

export function Rail({
  counts,
  isAdmin = false,
}: {
  counts: Record<string, number | undefined>
  isAdmin?: boolean
}) {
  const pathname = usePathname()

  function renderLinks(links: typeof PRIMARY) {
    return links.map((link) => {
      // /jobs must not light up while a more specific /jobs/* page is open.
      const active =
        link.href === '/jobs'
          ? pathname === '/jobs' || /^\/jobs\/[^/]+$/.test(pathname)
          : pathname === link.href || pathname.startsWith(`${link.href}/`)
      const count = counts[link.key]
      return (
        <li key={link.href}>
          <Link href={link.href} aria-current={active ? 'page' : undefined}>
            {link.label}
            {count !== undefined && count > 0 ? <span className="count">{count}</span> : null}
          </Link>
        </li>
      )
    })
  }

  return (
    <aside className="rail">
      <Link href="/overview" className="wordmark">
        CareerPilot <span>AI</span>
      </Link>

      <nav aria-label="Main">
        <ul className="nav">{renderLinks(PRIMARY)}</ul>
      </nav>

      <nav aria-label="Tools" className="rail-tools">
        <p className="rail-label">Tools</p>
        <ul className="nav">{renderLinks(TOOLS)}</ul>
      </nav>

      {isAdmin ? (
        <nav aria-label="Administration">
          <ul className="nav">
            <li>
              <Link href="/admin" aria-current={pathname.startsWith('/admin') ? 'page' : undefined}>
                Admin
              </Link>
            </li>
          </ul>
        </nav>
      ) : null}
    </aside>
  )
}
