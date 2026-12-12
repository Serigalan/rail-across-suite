import { describe, expect, it, vi } from 'vitest'
import { reloadOnStaleBuild } from './staleBuild.js'

function fakeWindow() {
  const store = new Map()
  const win = new EventTarget()
  win.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }
  win.location = { reload: vi.fn() }
  return win
}
const preloadError = () => new Event('vite:preloadError', { cancelable: true })

describe('a part of the page that cannot be loaded after a deploy', () => {
  it('loads the page again, from the new build', () => {
    const win = fakeWindow()
    reloadOnStaleBuild(win)
    const e = preloadError()
    win.dispatchEvent(e)
    expect(win.location.reload).toHaveBeenCalledTimes(1)
    expect(e.defaultPrevented).toBe(true)
  })

  it('does not reload again within a minute: then the error is passed on', () => {
    const win = fakeWindow()
    reloadOnStaleBuild(win)
    win.dispatchEvent(preloadError())
    const again = preloadError()
    win.dispatchEvent(again)
    expect(win.location.reload).toHaveBeenCalledTimes(1)
    expect(again.defaultPrevented).toBe(false)
  })
})
