// The Kapazitäts-Sim's own symbols, on the suite's 24-unit grid in the current
// colour (the rail draws them white).

const Svg = ({ children }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {children}
  </svg>
)

/** The tool's mark: a gauge over the track — as public/favicon.svg and the start page draw it. */
export const LogoIcon = () => (
  <Svg>
    <path d="M4.5 15.5a7.5 7.5 0 0 1 15 0M12 15.5l4-4.25M2.5 19h19" />
    <path d="M6.5 11.1l1 .75M12 8v1.25M17.5 11.1l-1 .75" strokeOpacity="0.55" />
  </Svg>
)
/** A stretch: two stations and the line between them. */
export const StretchIcon = () => <Svg><path d="M2 12h20" /><path d="M4 8v8M20 8v8" /><path d="M8 12l2-3h4l2 3" strokeOpacity="0.55" /></Svg>
/** A station: its tracks side by side. */
export const StationIcon = () => <Svg><path d="M2 8h20M2 16h20" /><path d="M6 8c3 0 3 8 6 8M18 8c-3 0-3 8-6 8" strokeOpacity="0.55" /></Svg>
/** The study: what is looked at. */
export const StudyIcon = () => <Svg><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5L21 21" /></Svg>
/** The way back to the suite. */
export const HomeIcon = () => <Svg><path d="M3 11l9-7 9 7" /><path d="M5 10v10h14V10" /></Svg>
export const SettingsIcon = () => <Svg><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></Svg>
