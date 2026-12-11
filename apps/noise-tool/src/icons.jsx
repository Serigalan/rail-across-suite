// The Noise-Study-Tool's own symbols, on the suite's 24-unit grid in the current
// colour (the rail draws them white).

const Svg = ({ children }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {children}
  </svg>
)

/** The tool's mark: a source by the track, its sound in arcs, a noise barrier, the house behind it — as public/favicon.svg and the start page draw it. */
export const LogoIcon = () => (
  <Svg>
    <circle cx="5.5" cy="17" r="1.3" fill="currentColor" stroke="none" />
    <path d="M8.2 14.8a3.5 3.5 0 0 1 0 4.4M10.5 12.8a6.5 6.5 0 0 1 0 8.4" />
    <rect x="13" y="6" width="2.5" height="15" rx=".5" />
    <path d="M18 21v-4l2.25-2 2.25 2v4" />
  </Svg>
)
/** The trains by direction: two arrows, one each way, over a track. */
export const TrainsIcon = () => <Svg><path d="M3 9h16M15 5l4 4-4 4" /><path d="M21 17H5M9 13l-4 4 4 4" /></Svg>
/** A building to be protected: a house with a point on it. */
export const ReceiverIcon = () => <Svg><path d="M3 11.5L12 4l9 7.5" /><path d="M5.5 9.5V20h13V9.5" /><circle cx="12" cy="14.5" r="2" fill="currentColor" stroke="none" /></Svg>
/** The result: levels as bars against a limit. */
export const ResultIcon = () => <Svg><path d="M3 8h18" strokeDasharray="2 2" /><path d="M6 20v-7M10 20V5M14 20v-9M18 20v-5" /></Svg>
/** The assumptions: a formula's sigma. */
export const AssumptionsIcon = () => <Svg><path d="M18 5H6l6 7-6 7h12" /></Svg>
/** The plan export: a printer, as the Layout-Tool's rail has it. */
export const PlanIcon = () => <Svg><path d="M6 9V3h12v6" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><path d="M6 14h12v8H6z" /></Svg>
export const SettingsIcon = () => <Svg><path d="M3 6 H7 M11 6 H21 M3 12 H14 M18 12 H21 M3 18 H5 M9 18 H21" /><circle cx="9" cy="6" r="2" /><circle cx="16" cy="12" r="2" /><circle cx="7" cy="18" r="2" /></Svg>
export const HomeIcon = () => <Svg><path d="M2 11.5L12 3l10 8.5" /><path d="M16 6.4V3.5h2.5v5" /><path d="M5 9v10.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V9" /></Svg>
