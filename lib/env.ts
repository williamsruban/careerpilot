import { z } from 'zod'

const schema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required (see .env.example)'),
  DB_DRIVER: z.enum(['sqlite', 'libsql']).default('sqlite'),
  APP_PASSPHRASE_HASH: z
    .string()
    .min(1, 'APP_PASSPHRASE_HASH is empty. Run: npm run passphrase -- "your passphrase"'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  EMBEDDINGS: z.enum(['auto', 'on', 'off']).default('auto'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  // Password reset and email verification links. Set APP_URL in production so
  // links never depend on the request's Host header.
  APP_URL: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().trim().url().optional(),
  ),
  /// Resend (https://resend.com) API key. Server-only.
  RESEND_API_KEY: z.string().trim().optional(),
  /// Verified sender, e.g. "CareerPilot <hello@yourdomain.com>".
  MAIL_FROM: z.string().trim().optional(),
  /// When "true", registration sends a verification link and unverified
  /// accounts cannot sign in. Default false so a deployment without a mail
  /// provider still accepts sign-ups.
  REQUIRE_EMAIL_VERIFICATION: z.enum(['true', 'false']).default('false'),

  // Billing. All server-only; none of these may reach the browser.
  RAZORPAY_KEY_ID: z.string().trim().optional(),
  RAZORPAY_KEY_SECRET: z.string().trim().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().trim().optional(),
  // Rupee overrides for lib/billing/plans.ts. Invalid values fall back there.
  CAREERPILOT_PRO_MONTHLY_PRICE: z.string().trim().optional(),
  CAREERPILOT_PRO_YEARLY_PRICE: z.string().trim().optional(),
})

export type Env = z.infer<typeof schema>

let cached: Env | null = null

/**
 * Parsed once per process. Kept lazy so that importing a pure module (the
 * matcher, the normaliser, a unit test) never requires a configured .env.
 */
export function getEnv(): Env {
  if (cached) return cached
  const parsed = schema.safeParse(process.env)
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`CareerPilot is not configured:\n${detail}\n\nCopy .env.example to .env first.`)
  }
  cached = parsed.data
  return cached
}

/** True when the app is running where the filesystem is not writable (Vercel). */
export function isServerless(): boolean {
  return process.env.VERCEL === '1' || process.env.AWS_LAMBDA_FUNCTION_NAME !== undefined
}
