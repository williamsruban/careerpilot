import { HttpError } from '@/lib/http'

/**
 * Turns an uploaded resume file into plain text.
 *
 * PDF and DOCX are parsed locally: no upload to a third party and no model.
 * `unpdf` and `mammoth` are imported lazily so the rest of the app does not pay
 * for them at startup.
 */

export const MAX_RESUME_BYTES = 5 * 1024 * 1024

export interface ResumeFile {
  name: string
  type: string
  bytes: Uint8Array
}

function extensionOf(name: string): string {
  const index = name.lastIndexOf('.')
  return index === -1 ? '' : name.slice(index + 1).toLowerCase()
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
