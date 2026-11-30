export const PIPELINE_STAGES = [
  'SAVED',
  'SCORED',
  'PREPARING',
  'READY',
  'APPLIED',
  'SCREENING',
  'INTERVIEW',
  'OFFER',
  'REJECTED',
  'WITHDRAWN',
] as const

export type Stage = (typeof PIPELINE_STAGES)[number]

export const STAGE_LABEL: Record<Stage, string> = {
  SAVED: 'Saved',
  SCORED: 'Scored',
  PREPARING: 'Preparing',
  READY: 'Ready to apply',
  APPLIED: 'Applied',
  SCREENING: 'Screening',
  INTERVIEW: 'Interview',
  OFFER: 'Offer',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
}

/** The stages that mean a human on the other side has responded. */
export const RESPONDED_STAGES: Stage[] = ['SCREENING', 'INTERVIEW', 'OFFER']

/** How many days to wait before the next nudge, per stage. */
export const FOLLOW_UP_DAYS: Record<Stage, number | null> = {
  SAVED: 2,
  SCORED: 2,
  PREPARING: 3,
  READY: 2,
  APPLIED: 7,
  SCREENING: 5,
  INTERVIEW: 2,
  OFFER: 3,
  REJECTED: null,
  WITHDRAWN: null,
}

export function nextActionFor(stage: Stage, from = new Date()): Date | null {
  const days = FOLLOW_UP_DAYS[stage]
  if (days === null) return null
  const next = new Date(from)
  next.setDate(next.getDate() + days)
  return next
}

export function isOverdue(nextActionAt: Date | null | undefined, now = new Date()): boolean {
  if (!nextActionAt) return false
  return nextActionAt.getTime() < now.getTime()
}

export const FOLLOW_UP_TEXT: Record<Stage, string> = {
  SAVED: 'Score it and decide whether it is worth preparing an application.',
  SCORED: 'Draft the letter, then move it to ready.',
  PREPARING: 'Finish the letter and your answers.',
  READY: 'Apply, then move it to applied.',
  APPLIED: 'Nudge the recruiter if there is no reply.',
  SCREENING: 'Prepare for the screening call.',
  INTERVIEW: 'Send a short thank-you note and confirm the next step.',
  OFFER: 'Ask your questions, then decide.',
  REJECTED: 'Close it out and note what to change next time.',
  WITHDRAWN: 'Nothing due. It is closed.',
}
