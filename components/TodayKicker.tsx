'use client'

import { useEffect, useState } from 'react'

/**
 * Renders the date in the owner's time zone on the server, then keeps it
 * honest in a tab that stays open across midnight. The first render is the
 * server string, so hydration matches and nothing flickers.
 */
export function TodayKicker({ initial, timeZone }: { initial: string; timeZone: string }) {
  const [label, setLabel] = useState(initial)

  useEffect(() => {
    const tick = () => {
      const next = new Intl.DateTimeFormat('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone,
      }).format(new Date())
      setLabel((current) => (current === next ? current : next))
    }

    tick()
    const timer = window.setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [timeZone])

  return <span>{label}</span>
}
