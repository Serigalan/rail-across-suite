// The start of the local version (local-start.html): the service worker set up, then the page asked for from it.
// A file of its own, not inline: the suite's Content-Security-Policy runs scripts of the site only.
(function () {
  var TEXTS = {
    de: { title: 'Rail-Across startet lokal …', text: 'Die lokale Version läuft ganz in diesem Browser. Ihre Daten bleiben auf diesem Gerät.', back: 'Zur Startseite', none: 'Dieser Browser kann die lokale Version nicht ausführen (keine Service Worker, etwa im privaten Fenster).', failed: 'Die lokale Version konnte nicht starten: ' },
    en: { title: 'Rail-Across is starting locally …', text: 'The local version runs entirely in this browser. Your data stays on this device.', back: 'To the front page', none: 'This browser cannot run the local version (no service workers, as in a private window).', failed: 'The local version could not start: ' },
  }
  var kept = null
  try { kept = localStorage.getItem('rail-across-language') } catch (e) { /* none kept */ }
  var lang = kept === 'de' || kept === 'en' ? kept : ((navigator.language || 'de').toLowerCase().indexOf('de') === 0 ? 'de' : 'en')
  var t = TEXTS[lang]
  document.documentElement.lang = lang
  document.getElementById('title').textContent = t.title
  document.getElementById('text').textContent = t.text
  document.getElementById('back').textContent = t.back
  function fail(message) {
    var el = document.getElementById('error')
    el.textContent = message
    el.hidden = false
  }
  if (!('serviceWorker' in navigator)) { fail(t.none); return }
  // Once the worker answers this page, the page asked for comes from it.
  navigator.serviceWorker.addEventListener('controllerchange', function () { location.reload() })
  navigator.serviceWorker.register('/local/local-sw.js', { scope: '/local/' })
    .then(function () { return navigator.serviceWorker.ready })
    .then(function (registration) {
      // The browser is asked to keep the data, not to drop it when space runs short.
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {})
      if (navigator.serviceWorker.controller) location.reload()
      // A worker active already (this page loaded past it, by a forced reload) takes the page.
      else registration.active.postMessage({ type: 'claim' })
    })
    .catch(function (err) { fail(t.failed + (err && err.message ? err.message : err)) })
})()
