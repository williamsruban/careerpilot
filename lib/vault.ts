/**
 * The answer vault. These keys are the contract between the dashboard, the
 * extension and the CLI. Adding a key here makes it fillable everywhere.
 */
export const VAULT_FIELDS = [
  { key: 'firstName', label: 'First name', hint: 'Given name', type: 'text' },
  { key: 'lastName', label: 'Last name', hint: 'Family name', type: 'text' },
  { key: 'preferredName', label: 'Preferred name', hint: 'Optional. Left blank means the first name is used.', type: 'text' },
  { key: 'email', label: 'Email', hint: 'The address you actually read', type: 'email' },
  { key: 'phone', label: 'Phone', hint: 'Include the country code', type: 'text' },
  { key: 'city', label: 'City', hint: 'Current location', type: 'text' },
  { key: 'linkedin', label: 'LinkedIn URL', hint: 'Your profile, not a job', type: 'text' },
  { key: 'github', label: 'GitHub URL', hint: 'Optional', type: 'text' },
  { key: 'portfolio', label: 'Portfolio URL', hint: 'Optional', type: 'text' },
  { key: 'noticePeriod', label: 'Notice period', hint: 'For example: 30 days', type: 'text' },
  { key: 'currentCtc', label: 'Current CTC', hint: 'For example: 18 LPA', type: 'text' },
  { key: 'expectedCtc', label: 'Expected CTC', hint: 'For example: 26 LPA', type: 'text' },
  { key: 'workAuthorization', label: 'Work authorization', hint: 'For example: Indian citizen, no sponsorship needed', type: 'text' },
  { key: 'relocate', label: 'Relocation', hint: 'For example: Open to Chennai and Bengaluru', type: 'text' },
  { key: 'startAvailability', label: 'Available from', hint: 'A date, if you have one', type: 'text' },
  { key: 'whyCompany', label: 'Why this company', hint: 'One or two sentences you can reuse', type: 'text' },
] as const

export type VaultKey = (typeof VAULT_FIELDS)[number]['key']

export const VAULT_KEYS = VAULT_FIELDS.map((field) => field.key) as string[]
