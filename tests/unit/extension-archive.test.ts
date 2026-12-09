import { describe, expect, it } from 'vitest'
import {
  buildExtensionZip,
  crc32,
  extensionEntries,
  extensionManifest,
  zipStore,
} from '@/lib/extension/archive'
import { canUseExtension } from '@/lib/extension/access'

describe('crc32', () => {
  it('matches the standard checksum', () => {
    expect(crc32(Buffer.from('hello'))).toBe(0x3610a686)
    expect(crc32(Buffer.alloc(0))).toBe(0)
  })
})

describe('zipStore', () => {
  it('writes local, central and end records that name the entry', () => {
    const zip = zipStore([{ name: 'manifest.json', data: Buffer.from('{"manifest_version":3}') }])

    expect(zip.readUInt32LE(0)).toBe(0x04034b50)
    const end = zip.length - 22
    expect(zip.readUInt32LE(end)).toBe(0x06054b50)
    expect(zip.readUInt16LE(end + 10)).toBe(1)
    expect(zip.includes(Buffer.from('manifest.json'))).toBe(true)
  })
})

describe('extension archive', () => {
  it('packs the files Chrome needs at the archive root', () => {
    const names = extensionEntries().map((entry) => entry.name)
    expect(names).toEqual(
      expect.arrayContaining(['manifest.json', 'popup.html', 'popup.js', 'content.js', 'engine.js']),
    )

    const zip = buildExtensionZip()
    expect(zip.byteLength).toBeGreaterThan(1000)
    expect(zip.includes(Buffer.from('manifest.json'))).toBe(true)
  })

  it('reads the version from the manifest', () => {
    expect(extensionManifest().version).toMatch(/^\d+\.\d+\.\d+$/)
  })
})

describe('canUseExtension', () => {
  it('is included with Pro', () => {
    expect(canUseExtension('PRO', { id: 'customer', role: 'USER' })).toBe(true)
  })

  it('is locked on Free for a normal customer', () => {
    expect(canUseExtension('FREE', { id: 'customer', role: 'USER' })).toBe(false)
  })

  it('keeps access for admins and the seeded owner', () => {
    expect(canUseExtension('FREE', { id: 'admin', role: 'ADMIN' })).toBe(true)
    expect(canUseExtension('FREE', { id: 'owner', role: 'USER' })).toBe(true)
  })
})
