/** How long after a reload of this kind another is not tried [ms]: the error is then not a stale build. */
const RETRY_MS = 60 * 1000
const KEY = 'ra-stale-build-reload'

/**
 * Load the page again when a part of it that it loads later cannot be had
 * (Vite's `vite:preloadError`): a deploy has replaced the build the open page
 * came from, and its files went with it after a while. The page then comes
 * from the new build — once a minute at most, so that a part that is missing
 * for another reason does not reload the page over and over. A page with
 * unsaved work asks first, as on any leaving (useUnloadGuard).
 */
export function reloadOnStaleBuild(win = window) {
  win.addEventListener('vite:preloadError', (event) => {
    let last = 0
    try { last = Number(win.sessionStorage.getItem(KEY)) || 0 } catch { /* no storage: reload anyway */ }
    if (Date.now() - last < RETRY_MS) return
    event.preventDefault()
    try { win.sessionStorage.setItem(KEY, String(Date.now())) } catch { /* no storage */ }
    win.location.reload()
  })
}
