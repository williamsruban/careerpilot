import { HttpError } from '@/lib/http'

/**
 * Turns an uploaded resume file into plain text.
 *
 * PDF and DOCX are parsed locally: no upload to a third party and no model.
 * `unpdf` and `mammoth` are imported lazily so the rest of the app does not pay
 * for them at startup.
 */

export const MAX_RESUME_BYTES = 5 * 1024 * 1024

export const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export interface ResumeFile {
  name: string
  type: string
  bytes: Uint8Array
}

function extensionOf(name: string): string {
  const index = name.lastIndexOf('.')
  return index === -1 ? '' : name.slice(index + 1).toLowerCase()
}

/**
 * Only these MIME types are stored. The browser-supplied type is not trusted:
 * an HTML file uploaded as `text/html` is stored as plain text, so an inline
 * preview can never execute markup on the app origin.
 */
export function normalizeResumeMimeType(name: string, type: string): string {
  const ext = extensionOf(name)
  if (ext === 'pdf' || type === 'application/pdf') return 'application/pdf'
  if (ext === 'docx' || type.includes('wordprocessingml.document')) return DOCX_MIME
  if (['txt', 'md', 'markdown', 'text'].includes(ext) || type.startsWith('text/')) {
    return 'text/plain'
  }
  return 'application/octet-stream'
}

/**
 * The content type used when a file is rendered in the in-app viewer. DOCX and
 * any unexpected stored type fall back to a download-only octet stream; HTML
 * can never be served inline even if it was stored by an older build.
 */
export function inlineResumeMimeType(stored: string): string {
  const base = stored.split(';')[0]?.trim().toLowerCase() ?? ''
  if (base === 'application/pdf') return 'application/pdf'
  if (base.startsWith('text/')) return 'text/plain; charset=utf-8'
  return 'application/octet-stream'
}

export async function extractResumeText(file: ResumeFile): Promise<string> {
  if (file.bytes.byteLength === 0) {
    throw new HttpError(400, 'That file is empty.')
  }
  if (file.bytes.byteLength > MAX_RESUME_BYTES) {
    throw new HttpError(413, 'Resume files must be 5 MB or smaller.')
  }

  const ext = extensionOf(file.name)

  if (ext === 'pdf' || file.type === 'application/pdf') {
    const { extractText } = await import('unpdf')
    const result = await extractText(file.bytes, { mergePages: true })
    return result.text
  }

  if (ext === 'docx' || file.type.includes('wordprocessingml.document')) {
    const mammoth = await import('mammoth')
    const result = await mammoth.extractRawText({ buffer: Buffer.from(file.bytes) })
    return result.value
  }

  if (['txt', 'md', 'markdown', 'text'].includes(ext) || file.type.startsWith('text/')) {
    return new TextDecoder('utf-8', { fatal: false }).decode(file.bytes)
  }

  if (ext === 'doc') {
    throw new HttpError(
      415,
      'Legacy .doc files are not supported. Save the resume as PDF or DOCX and upload it again.',
    )
  }

  throw new HttpError(415, 'Upload a PDF, DOCX, TXT or Markdown resume, or paste the text instead.')
}
