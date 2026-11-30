import type { Metadata } from 'next'
import { Anybody, Instrument_Sans } from 'next/font/google'
import './globals.css'

const display = Anybody({
  subsets: ['latin'],
  axes: ['wdth'],
  variable: '--font-display',
  display: 'swap',
})

const body = Instrument_Sans({
  subsets: ['latin'],
  variable: '--font-body',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'CareerPilot AI',
  description: 'A single-user job-search cockpit: score roles, prepare applications, autofill forms, track the funnel.',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  )
}
