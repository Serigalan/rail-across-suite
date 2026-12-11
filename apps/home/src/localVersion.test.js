import { describe, it, expect } from 'vitest'
import { databaseFileName, isDatabase } from './localVersion'

describe('the local version\'s data (decision 0028)', () => {
  it('is saved under the day it was saved', () => {
    expect(databaseFileName(new Date('2026-12-08T10:00:00Z'))).toBe('rail-across-lokal-2026-12-08.sqlite')
  })

  it('is loaded only from an SQLite database', () => {
    const sqlite = new TextEncoder().encode('SQLite format 3\u0000 and the rest')
    expect(isDatabase(sqlite)).toBe(true)
    expect(isDatabase(new TextEncoder().encode('{"format":"rail-across-1.0"}'))).toBe(false)
    expect(isDatabase(new Uint8Array(4))).toBe(false)
  })
})
