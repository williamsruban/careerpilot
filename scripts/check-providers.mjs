/**
 * Read-only provider check.
 *
 *   npm run providers:check
 *
 * Validates the Resend and Razorpay credentials without charging, creating an
 * order, or sending email. It never prints a key or a raw error body.
 */
import { config } from 'dotenv'

config({ path: '.env', quiet: true })

const keyId = (process.env.RAZORPAY_KEY_ID ?? '').trim()
const keySecret = (process.env.RAZORPAY_KEY_SECRET ?? '').trim()
const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET ?? '').trim()
const resendKey = (process.env.RESEND_API_KEY ?? '').trim()
const mailFrom = (process.env.MAIL_FROM ?? '').trim()
const sendTest = process.argv.includes('--send-test')

let failed = false

async function checkRazorpay() {
  if (!keyId || !keySecret) {
    console.log('SKIP  Razorpay: keys are not set')
    return
  }

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64')
  try {
    const response = await fetch('https://api.razorpay.com/v1/orders?count=1', {
      headers: { authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) {
      failed = true
      console.log(`FAIL  Razorpay: authentication returned HTTP ${response.status}`)
      return
    }
    const data = await response.json()
    const mode = keyId.startsWith('rzp_test_') ? 'Test Mode' : 'LIVE keys (app will refuse them)'
    console.log(`OK    Razorpay: authenticated in ${mode}; ${data.count ?? 0} order(s) visible`)
    if (!keyId.startsWith('rzp_test_')) failed = true
  } catch {
    failed = true
    console.log('FAIL  Razorpay: could not reach the API')
  }

  console.log(
    webhookSecret
      ? `OK    Razorpay webhook secret: set (${webhookSecret.length} chars)`
      : 'FAIL  Razorpay webhook secret: missing; the webhook will answer 503',
  )
  if (!webhookSecret) failed = true
}

async function checkResend() {
  if (!resendKey) {
    console.log('SKIP  Resend: key is not set')
    return
  }

  try {
    const response = await fetch('https://api.resend.com/domains', {
      headers: { authorization: `Bearer ${resendKey}` },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) {
      if (response.status !== 401) {
        failed = true
        console.log(`FAIL  Resend: key rejected with HTTP ${response.status}`)
        return
      }

      // A sending-only key cannot read /domains. Prove it with the documented
      // test recipient instead of declaring the key invalid.
      if (!sendTest) {
        console.log(
          'WARN  Resend: /domains returned 401 (normal for a sending-only key); rerun with --send-test',
        )
        return
      }

      const from = mailFrom || 'CareerPilot <onboarding@resend.dev>'
      const sent = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${resendKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: ['delivered@resend.dev'],
          subject: 'CareerPilot provider check',
          text: 'This is a one-off provider check. No account action is required.',
        }),
        signal: AbortSignal.timeout(15_000),
      })
      if (sent.ok) {
        console.log('OK    Resend: sending-only key accepted a test message')
        return
      }
      if (sent.status === 403) {
        console.log(
          'WARN  Resend: key is valid but the sender/recipient is restricted. Verify a domain and set MAIL_FROM.',
        )
        return
      }
      failed = true
      console.log(`FAIL  Resend: test send returned HTTP ${sent.status}`)
      return
    }

    const data = await response.json()
    const domains = data.data ?? []
    const verified = domains.filter((domain) => domain.status === 'verified')
    console.log(`OK    Resend: key accepted; ${domains.length} domain(s), ${verified.length} verified`)
    for (const domain of verified) {
      console.log(`      verified domain: ${domain.name}`)
    }
    if (verified.length === 0) {
      console.log(
        'WARN  Resend: no verified domain. onboarding@resend.dev only delivers to the account owner.',
      )
    }
    console.log(`      MAIL_FROM: ${mailFrom || 'not set'}`)
  } catch {
    failed = true
    console.log('FAIL  Resend: could not reach the API')
  }
}

await Promise.all([checkRazorpay(), checkResend()])
if (failed) process.exitCode = 1
