import { afterEach, describe, it, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { inLocalVersion, OnlineOnly, onlineOnly, onlineOnlyText } from './index.js'

const at = (pathname) => vi.stubGlobal('location', { pathname })
const html = (el) => renderToStaticMarkup(el)

describe('the local version (decision 0028)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is the suite under /local/', () => {
    at('/local/layout/'); expect(inLocalVersion()).toBe(true)
    at('/local'); expect(inLocalVersion()).toBe(true)
    at('/layout/'); expect(inLocalVersion()).toBe(false)
    at('/localhost/'); expect(inLocalVersion()).toBe(false)
  })

  it('shows what only the online version has greyed out, out of reach, with a note', () => {
    at('/layout/')
    expect(html(<OnlineOnly><button type="button">Hochladen</button></OnlineOnly>)).toBe('<button type="button">Hochladen</button>')
    at('/local/layout/')
    const greyed = html(<OnlineOnly><button type="button">Hochladen</button></OnlineOnly>)
    expect(greyed).toContain('class="ui-online-only-body" inert="" aria-disabled="true"><button type="button">Hochladen</button>')
    expect(greyed).toMatch(/<p class="ui-online-only-note">(Nur in der Online-Version|Online version only)<\/p>/)
    const Upload = onlineOnly(() => <span>Upload</span>)
    expect(html(<Upload />)).toContain('ui-online-only')
    expect([onlineOnlyText('de').only, onlineOnlyText('en').only]).toEqual(['Nur in der Online-Version', 'Online version only'])
  })
})
