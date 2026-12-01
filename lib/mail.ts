import { getEnv } from './env'

/**
 * Server-only email. Resend is the configured provider.
 *
 * In development a missing RESEND_API_KEY logs the message (including the
 * action link) to the server console so registration and reset can be exercised
 * without an inbox. Production refuses to pretend it sent anything.
 */

export interface MailMessage {
  to: string
  subject: string
  text: string
  html?: string
}

export interface MailResult {
  delivered: boolean
  /** The rendered text when the dev console fallback was used. */
  preview?: string
}

function fromAddress(fallback = 'CareerPilot <onboarding@resend.dev>'): string {
  return getEnv().MAIL_FROM?.trim() || fallback
}

/** The public origin for links. Set APP_URL in production. */
export function appUrl(fallbackOrigin?: string): string {
  const configured = getEnv().APP_URL
  const base = configured || fallbackOrigin || 'http://localhost:3000'
  return base.replace(/\/+$/, '')
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function actionEmail(input: {
  heading: string
  body: string
  label: string
  url: string
}): { text: string; html: string } {
  const text = [
    input.heading,
    '',
    input.body,
    '',
    `${input.label}: ${input.url}`,
    '',
    'If you did not request this, you can ignore this email.',
  ].join('\n')

  const html = [
    `<h1>${escapeHtml(input.heading)}</h1>`,
    `<p>${escapeHtml(input.body)}</p>`,
    `<p><a href="${escapeHtml(input.url)}">${escapeHtml(input.label)}</a></p>`,
    '<p>If you did not request this, you can ignore this email.</p>',
  ].join('')

  return { text, html }
}

export async function sendMail(message: MailMessage): Promise<MailResult> {
  const env = getEnv()

  if (!env.RESEND_API_KEY) {
    if (env.NODE_ENV === 'production') {
      throw new Error('Email is not configured: set RESEND_API_KEY and MAIL_FROM.')
    }
    console.info(
      `[mail:dev] to=${message.to} subject=${message.subject}\n${message.text}`,
    )
    return { delivered: false, preview: message.text }
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      from: fromAddress(),
      to: [message.to],
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    }),
  })

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(
      `Resend rejected the message (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ''}`,
    )
  }

  return { delivered: true }
}
