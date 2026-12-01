export const metadata = { title: 'Terms — CareerPilot' }

export default function TermsPage() {
  return (
    <div className="login-shell">
      <div className="login-card" style={{ maxWidth: '42rem' }}>
        <h1>Terms and conditions</h1>
        <p className="sub">The short version of what you agree to when you create an account.</p>

        <div className="prose">
          <p>
            CareerPilot stores the job postings, resumes and applications you add so it can score
            matches and track your search. Your workspace is private to your account.
          </p>
          <p>
            You are responsible for the accuracy of the information you enter and for keeping your
            password safe. Do not upload someone else&apos;s resume or personal data without their
            permission.
          </p>
          <p>
            Paid plans are billed through Razorpay. Limits are shown on the pricing page and in the
            app; unused quota does not roll over.
          </p>
          <p>
            You can delete your data from the app. Deleting your account removes your rows; anonymised
            aggregate counts may remain.
          </p>
          <p>
            The service is provided as-is. CareerPilot does not guarantee interviews or job offers.
          </p>
        </div>

        <p className="small muted" style={{ marginTop: '1.2rem' }}>
          <a href="/register">Back to sign-up</a>
        </p>
      </div>
    </div>
  )
}
