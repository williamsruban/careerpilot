import { STAGE_LABEL, type Stage } from '@/lib/reminders'

const ORDER: { stage: Stage; tone: string }[] = [
  { stage: 'SAVED', tone: 'dead' },
  { stage: 'PREPARING', tone: 'prep' },
  { stage: 'READY', tone: 'active' },
  { stage: 'APPLIED', tone: 'quiet' },
  { stage: 'SCREENING', tone: 'go' },
  { stage: 'INTERVIEW', tone: 'go' },
  { stage: 'OFFER', tone: 'go' },
]

/**
 * One row of stages, widths in real proportion, labels aligned to the same
 * widths. A stage with no applications keeps a small slot so its "0" is still
 * readable, and is drawn as an empty slot rather than pretending to be active.
 */
const MIN_SHARE = 6 // percent, so a zero-count label never collapses

function sharesFor(counts: Record<string, number>): number[] {
  const weights = ORDER.map(({ stage }) => counts[stage] ?? 0)
  const total = weights.reduce((sum, value) => sum + value, 0)

  const raw = weights.map((value) => (total === 0 ? 100 / ORDER.length : (value / total) * 100))
  const floored = raw.map((share) => Math.max(share, MIN_SHARE))
  const flooredTotal = floored.reduce((sum, share) => sum + share, 0)

  return floored.map((share) => (share / flooredTotal) * 100)
}

export function Funnel({ counts }: { counts: Record<string, number> }) {
  const open = ORDER.reduce((sum, entry) => sum + (counts[entry.stage] ?? 0), 0)
  const shares = sharesFor(counts)

  return (
    <section className="funnel" aria-label="Pipeline by stage">
      <div className="panel-head" style={{ marginBottom: '0.7rem' }}>
        <h2>Where your applications are</h2>
        <span className="hint">{open} open</span>
      </div>

      <div className="funnel-bar">
        {ORDER.map(({ stage, tone }, index) => {
          const count = counts[stage] ?? 0
          return (
            <div
              key={stage}
              className="funnel-seg"
              data-tone={count === 0 ? 'empty' : tone}
              style={{ width: `${shares[index]}%` }}
              title={`${STAGE_LABEL[stage]}: ${count}`}
            />
          )
        })}
      </div>

      <div className="funnel-labels">
        {ORDER.map(({ stage }, index) => (
          <div key={stage} className="funnel-label" style={{ width: `${shares[index]}%` }}>
            <b>{counts[stage] ?? 0}</b>
            <span>{STAGE_LABEL[stage]}</span>
          </div>
        ))}
      </div>
    </section>
  )
}
