import { useCallback, useEffect, useMemo, useState } from 'react'
import { keepLanguage, keptLanguage, LANGUAGES } from '@rail-across/ui'
import { TEXTS } from './i18n'
import { Logo, ModuleIcon } from './icons'
import { WELCOME_TEXTS } from './welcomeTexts'

/** Where the source code lies (Cargo.toml's repository). */
const SOURCE = 'https://github.com/Serigalan/rail-across-suite'

/** Where the local version starts (decision 0028): the suite under /local/, its server in the browser. */
const LOCAL = '/local/'

/** The modules and tools as the front page lists them: [id, the start page's text key]. */
const EDITORS = [
  ['layout', 'tool_layout'], ['signalling', 'tool_signalling'], ['civil', 'tool_civil'],
  ['catenary', 'tool_catenary'], ['noise', 'tool_noise'], ['vehicles', 'module_vehicles'],
]
const SIMULATIONS = [['timetable', 'module_timetable'], ['capacitySim', 'module_capacitySim'], ['constructionSim', 'module_constructionSim']]

/** The carousel's pictures (public/welcome/, each 2000 × 1030: the screen cut at the bottom to 1900 × 930, a white border of 50 around it), each with its caption's key in the front page's texts. */
const SLIDES = [
  ['/welcome/timetable.png', 'slide_timetable'],
  ['/welcome/layout.webp', 'slide_layout'],
  ['/welcome/signalling.png', 'slide_signalling'],
  ['/welcome/cloud3d.webp', 'slide_cloud3d'],
]

/** How long a picture stays before the next, in ms. */
const SLIDE_MS = 6000

/**
 * The front page of Rail-Across (decision 0028): what the suite is and the way
 * into its local version, pictures of it, its modules, and what the online
 * version adds. Shown at the root to whoever is not signed in
 * (deploy/templates/Caddyfile), and under /welcome/ to everybody; whoever is
 * signed in is offered the suite instead of signing in.
 */
export default function WelcomePage() {
  const [language, setLanguage] = useState(keptLanguage)
  const [signedIn, setSignedIn] = useState(false)
  const w = WELCOME_TEXTS[language]
  const s = TEXTS[language]
  useEffect(() => {
    document.documentElement.lang = language
    document.title = w.title
  }, [language, w.title])
  useEffect(() => {
    let alive = true
    fetch('/api/me', { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then(res => { if (alive) setSignedIn(res.ok) }, () => {})
    return () => { alive = false }
  }, [])
  const choose = (l) => { keepLanguage(l); setLanguage(l) }
  const online = signedIn ? { href: '/', label: w.to_suite } : { href: '/sign-in/', label: w.sign_in }
  const cards = useMemo(() => ({
    editors: EDITORS.map(([id, key]) => ({ id, name: s[key], text: w.module_texts[id] })),
    simulations: SIMULATIONS.map(([id, key]) => ({ id, name: s[key], text: w.module_texts[id] })),
  }), [s, w])
  const slides = useMemo(() => SLIDES.map(([src, key]) => ({ src, caption: w[key] })), [w])

  return (
    <div className="wl">
      <header className="wl-nav">
        <div className="wl-nav-inner">
          <a className="wl-brand" href="#top" aria-label="Rail-Across"><Logo className="wl-logo" /></a>
          <nav className="wl-links">
            <a href="#modules">{w.nav_modules}</a>
            <a href="#online">{w.nav_online}</a>
          </nav>
          <div className="wl-nav-end">
            <div className="wl-language">
              {LANGUAGES.map(l => (
                <button key={l} type="button" className={l === language ? 'wl-current' : ''} aria-pressed={l === language} onClick={() => choose(l)}>
                  {l.toUpperCase()}
                </button>
              ))}
            </div>
            <a className="ui-btn" href={online.href}>{online.label}</a>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="wl-hero">
          <div className="wl-hero-text">
            <p className="wl-eyebrow">{w.hero_eyebrow}</p>
            <h1>{w.hero_title}</h1>
            <p className="wl-lead">{w.hero_text}</p>
            <div className="wl-actions">
              <a className="ui-btn ui-btn-primary wl-big" href={LOCAL}>{w.start_local}</a>
            </div>
            <p className="wl-hint">{w.start_local_hint}</p>
          </div>
          <Carousel slides={slides} w={w} />
        </section>

        <section className="wl-section" id="modules">
          <h2>{w.modules_title}</h2>
          <p className="wl-section-text">{w.modules_text}</p>
          <h3 className="wl-group">{w.editors}</h3>
          <ul className="wl-cards">{cards.editors.map(c => <ModuleCard key={c.id} {...c} />)}</ul>
          <h3 className="wl-group">{w.simulations}</h3>
          <ul className="wl-cards">{cards.simulations.map(c => <ModuleCard key={c.id} {...c} />)}</ul>
        </section>

        <section className="wl-section wl-band" id="online">
          <div className="wl-band-inner">
            <h2>{w.online_title}</h2>
            <p className="wl-section-text">{w.online_lead}</p>
            <ul className="wl-points">{w.online_points.map(p => <li key={p}>{p}</li>)}</ul>
            <a className="ui-btn wl-big" href={online.href}>{signedIn ? w.to_suite : w.start_online}</a>
          </div>
        </section>
      </main>

      <footer className="wl-footer">
        <Logo className="wl-footer-logo" />
        <nav className="wl-links">
          <a href="#modules">{w.nav_modules}</a>
          <a href="#online">{w.nav_online}</a>
          <a href={LOCAL}>{w.start_local}</a>
          <a href={SOURCE} target="_blank" rel="noopener">{w.nav_source}</a>
        </nav>
        <p>© 2026 Rail-Across-Suite contributors · {w.footer}</p>
      </footer>
    </div>
  )
}

function ModuleCard({ id, name, text }) {
  return (
    <li className="wl-card">
      <span className="wl-card-icon"><ModuleIcon id={id} /></span>
      <h4>{name}</h4>
      <p>{text}</p>
    </li>
  )
}

/**
 * Pictures of the suite, one at a time: they change by themselves every few
 * seconds — not while the pointer or the focus is on them, nor where the
 * browser asks for less motion — and by the arrows, the dots and the arrow
 * keys. A click opens the picture whole.
 */
function Carousel({ slides, w }) {
  const [current, setCurrent] = useState(0)
  const [held, setHeld] = useState(false)
  const count = slides.length
  const go = useCallback((i) => setCurrent((i + count) % count), [count])
  useEffect(() => {
    if (held || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined
    const timer = setTimeout(() => go(current + 1), SLIDE_MS)
    return () => clearTimeout(timer)
  }, [current, held, go])
  const onKey = (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(current - 1) }
    if (e.key === 'ArrowRight') { e.preventDefault(); go(current + 1) }
  }

  return (
    <figure
      className="wl-carousel" aria-roledescription="carousel" aria-label={w.carousel}
      onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)} onBlur={() => setHeld(false)} onKeyDown={onKey}
    >
      <div className="wl-slides">
        {slides.map((slide, i) => (
          <a
            key={slide.src} href={slide.src} target="_blank" rel="noopener"
            className={`wl-slide${i === current ? ' wl-slide-current' : ''}`}
            aria-hidden={i !== current} tabIndex={i === current ? 0 : -1}
          >
            <img src={slide.src} alt={slide.caption} decoding="async" />
          </a>
        ))}
        <button type="button" className="wl-arrow wl-arrow-back" aria-label={w.slide_back} onClick={() => go(current - 1)}>‹</button>
        <button type="button" className="wl-arrow wl-arrow-next" aria-label={w.slide_next} onClick={() => go(current + 1)}>›</button>
      </div>
      <figcaption className="wl-carousel-foot">
        <span aria-live="polite">{slides[current].caption}</span>
        <span className="wl-dots">
          {slides.map((slide, i) => (
            <button
              key={slide.src} type="button" className={i === current ? 'wl-dot-current' : ''}
              aria-label={`${i + 1} / ${count}: ${slide.caption}`} aria-current={i === current} onClick={() => go(i)}
            />
          ))}
        </span>
      </figcaption>
    </figure>
  )
}
