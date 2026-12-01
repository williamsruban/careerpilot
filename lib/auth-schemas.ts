import { z } from 'zod'

/**
 * Request schemas for the account routes. Keeping them here lets the same
 * rules be tested without spinning up Next.js.
 */

const email = z.string().trim().toLowerCase().email('Enter a valid email address.').max(200)

const password = z
  .string()
  .min(10, 'Use at least 10 characters.')
  .max(200, 'That password is too long.')

export const registerSchema = z
  .object({
    name: z.string().trim().min(2, 'Enter your full name.').max(200),
    email,
    password,
    confirmPassword: z.string().min(1, 'Confirm your password.').max(200),
    // Accepting the terms is required; the timestamp is stored server-side.
    acceptTerms: z.boolean().refine((value) => value === true, {
      message: 'Accept the terms to continue.',
    }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  })

export const passphraseLoginSchema = z.object({
  passphrase: z.string().min(1, 'Enter the passphrase.').max(500),
  rememberMe: z.boolean().optional().default(false),
})

export const emailLoginSchema = z.object({
  email,
  password: z.string().min(1, 'Enter your password.').max(200),
  rememberMe: z.boolean().optional().default(false),
})

export const loginSchema = z.union([passphraseLoginSchema, emailLoginSchema])

export const forgotPasswordSchema = z.object({ email })

export const resetPasswordSchema = z
  .object({
    token: z.string().min(20, 'This reset link is invalid or has expired.').max(200),
    password,
    confirmPassword: z.string().min(1, 'Confirm your password.').max(200),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  })

export const resendVerificationSchema = z.object({ email })

export type RegisterInput = z.infer<typeof registerSchema>
export type LoginInput = z.infer<typeof loginSchema>
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>
