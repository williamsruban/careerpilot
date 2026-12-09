'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

/**
 * The account menu in the top-right corner. It replaces the old sidebar
 * footer: the avatar is the trigger, and sign out lives in the menu.
 */
export function ProfileMenu({
  name,
  initials,
  email,
}: {
  name: string
  initials: string
  email?: string | null
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return

    function onPointer(event: PointerEvent) {
      if (wrap.current && !wrap.current.contains(event.target as Node)) setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }

    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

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
    <div className="profile-menu" ref={wrap}>
      <button
        type="button"
        className="profile-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="avatar" aria-hidden="true">
          {initials}
        </span>
        <span className="profile-trigger-name">{name}</span>
        <span className="profile-caret" aria-hidden="true">
          ▾
        </span>
      </button>

      {open ? (
        <div className="profile-dropdown" role="menu">
          <div className="who">
            <span className="avatar" aria-hidden="true">
              {initials}
            </span>
            <span className="who-text">
              <strong>{name}</strong>
              {email ? <span className="profile-email">{email}</span> : null}
            </span>
          </div>

          <Link href="/profile" role="menuitem" onClick={() => setOpen(false)}>
            My profile
          </Link>
          <Link href="/settings" role="menuitem" onClick={() => setOpen(false)}>
            Settings
          </Link>
          <button type="button" role="menuitem" onClick={signOut} disabled={busy}>
            {busy ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      ) : null}
    </div>
  )
}
