'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

interface CheckoutResponse {
  keyId: string
  orderId: string
  amount: number
  currency: string
  name: string
  description: string
  prefill: { name: string; email: string }
}

interface RazorpayInstance {
  open: () => void
  on: (event: string, handler: (payload: unknown) => void) => void
}

type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayInstance

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor
  }
}

let scriptPromise: Promise<boolean> | null = null

function loadCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false)
  if (window.Razorpay) return Promise.resolve(true)
  if (scriptPromise) return scriptPromise

  scriptPromise = new Promise((resolve) => {
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.async = true
    script.onload = () => resolve(Boolean(window.Razorpay))
    script.onerror = () => resolve(false)
    document.body.appendChild(script)
  })
  return scriptPromise
}

export function UpgradeButton({
  offerId,
  label,
  tone = 'accent',
}: {
  offerId: 'PRO_MONTHLY' | 'PRO_YEARLY'
  label: string
  tone?: 'accent' | 'secondary'
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function start() {
    setBusy(true)
    setError('')

    try {
      const response = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ offerId }),
      })
      const data = (await response.json().catch(() => ({}))) as Partial<CheckoutResponse> & {
        error?: string
      }
      if (!response.ok || !data.orderId || !data.keyId) {
        setError(data.error ?? 'Could not start checkout.')
        return
      }

      const loaded = await loadCheckoutScript()
      if (!loaded || !window.Razorpay) {
        setError('Could not load Razorpay Checkout. Check your connection and try again.')
        return
      }

      const checkout = new window.Razorpay({
        key: data.keyId,
        amount: data.amount,
        currency: data.currency,
        name: data.name,
        description: data.description,
        order_id: data.orderId,
        prefill: data.prefill,
        theme: { color: '#1f6f5c' },
        handler: async (payment: unknown) => {
          const callback = payment as {
            razorpay_order_id: string
            razorpay_payment_id: string
            razorpay_signature: string
          }
          try {
            const verify = await fetch('/api/billing/verify', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(callback),
            })
            const result = (await verify.json().catch(() => ({}))) as { error?: string }
            if (!verify.ok) {
              setError(result.error ?? 'The payment could not be verified. Contact support.')
              return
            }
            router.refresh()
          } catch {
            setError('The payment was taken but verification failed. Contact support.')
          } finally {
            setBusy(false)
          }
        },
        modal: {
          ondismiss: () => setBusy(false),
        },
      })

      checkout.on('payment.failed', (payload: unknown) => {
        const description = (
          payload as { error?: { description?: string } }
        )?.error?.description
        setError(description ?? 'The payment failed. Nothing was charged.')
      })

      checkout.open()
    } catch {
      setError('Could not reach the app. Is the server running?')
      setBusy(false)
    }
  }

  return (
    <div>
      <button
        type="button"
        className={tone === 'accent' ? 'btn accent' : 'btn secondary'}
        onClick={start}
        disabled={busy}
      >
        {busy ? 'Opening checkout…' : label}
      </button>
      {error ? (
        <p className="error" role="alert" style={{ marginTop: '0.6rem' }}>
          {error}
        </p>
      ) : null}
    </div>
  )
}
