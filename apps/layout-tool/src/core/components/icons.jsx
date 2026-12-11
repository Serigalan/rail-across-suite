import { PALETTE } from '../styles/palette'
// ── Panel menu icons ────────────────────────────────────────────────────────
//
// One rule for every icon a panel button carries (AP 4.3): 16 × 16, currentColor,
// one stroke width (1.5), one node radius (1.5) — and a drawing that stays
// inside the box, nodes fully visible. The rule lives on the svg root and in
// IconNode, not in each drawing: a drawing states its geometry and nothing
// else. The sidebar icons below follow a rule of their own (SidebarIcon);
// these follow the button wherever it renders them. Both rules are enforced by
// icons.test.js over every icon named there.

const MENU_ICON_SIZE = 16
const MENU_ICON_STROKE = 1.5
const MENU_ICON_NODE = 1.5

// A filled node — the endpoint of a route. No stroke of its own: the stroke
// width belongs to the line that ends here, not to the dot marking it. A
// secondary route (a parallel being created) keeps the same radius and says
// so with opacity alone.
const IconNode = ({ cx, cy, opacity }) => (
  <circle cx={cx} cy={cy} r={MENU_ICON_NODE} fill="currentColor" opacity={opacity} />
)

const MenuIcon = ({ children }) => (
  <svg width={MENU_ICON_SIZE} height={MENU_ICON_SIZE} viewBox={`0 0 ${MENU_ICON_SIZE} ${MENU_ICON_SIZE}`}
    fill="none" stroke="currentColor" strokeWidth={MENU_ICON_STROKE} strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false"
  >
    {children}
  </svg>
)

// The back button every panel carries — one drawing instead of five copies of
// the same one.
export const BackIcon = () => (
  <MenuIcon>
    <path d="M10 3 L5 8 L10 13" />
  </MenuIcon>
)

// The search beside a panel's heading (PanelHeading, decision 330): a magnifier.
export const SearchIcon = () => (
  <MenuIcon>
    <path d="M11.5 7 A4.5 4.5 0 1 1 2.5 7 A4.5 4.5 0 1 1 11.5 7" />
    <path d="M10.5 10.5 L14 14" />
  </MenuIcon>
)

// Commit and Cancel at a dialog's foot, when the bar is too narrow for their
// words (CommitBar): a tick and a cross.
export const ConfirmIcon = () => (
  <MenuIcon>
    <path d="M3 8.5 L6.5 12 L13 4.5" />
  </MenuIcon>
)

export const CancelIcon = () => (
  <MenuIcon>
    <path d="M4 4 L12 12" />
    <path d="M12 4 L4 12" />
  </MenuIcon>
)

// Create element panel
export const CreateLineIcon = () => (
  <MenuIcon>
    <path d="M8 14 V2" />
    <IconNode cx={8} cy={14} />
    <IconNode cx={8} cy={2} />
  </MenuIcon>
)

export const CreateArcIcon = () => (
  <MenuIcon>
    <path d="M2 14 A12 12 0 0 1 14 2" />
    <IconNode cx={2} cy={14} />
    <IconNode cx={14} cy={2} />
  </MenuIcon>
)

// A parallel element: the existing one solid, the one being created as the
// ghost below it.
export const CreateParallelIcon = () => (
  <MenuIcon>
    <path d="M2 5 H14" />
    <path d="M2 11 H14" opacity="0.55" />
    <IconNode cx={2} cy={5} />
    <IconNode cx={14} cy={5} />
    <IconNode cx={2} cy={11} opacity="0.55" />
    <IconNode cx={14} cy={11} opacity="0.55" />
  </MenuIcon>
)

// A parallel track: a chain of elements (the joint is a node) and its ghost.
export const CreateParallelTrackIcon = () => (
  <MenuIcon>
    <path d="M2 5 L8 5 L14 3.5" />
    <path d="M2 11 L8 11 L14 9.5" opacity="0.55" />
    <IconNode cx={2} cy={5} />
    <IconNode cx={8} cy={5} />
    <IconNode cx={14} cy={3.5} />
    <IconNode cx={2} cy={11} opacity="0.55" />
    <IconNode cx={8} cy={11} opacity="0.55" />
    <IconNode cx={14} cy={9.5} opacity="0.55" />
  </MenuIcon>
)

// A buffer stop at the end of a track: the track up to the buffer face, the
// bar across it, the body behind, and the brake length beyond, fainter.
export const BufferStopIcon = () => (
  <MenuIcon>
    <path d="M2 8 H8" />
    <path d="M8 4 V12" />
    <path d="M8 6 H11 V10 H8" />
    <path d="M11 8 H14" opacity="0.55" />
    <IconNode cx={2} cy={8} />
  </MenuIcon>
)

// A boundary of the planning area: the track drawn up to a bar, running on beyond it undrawn.
export const BoundaryIcon = () => (
  <MenuIcon>
    <path d="M2 8 H9" />
    <path d="M9 3 V13" />
    <path d="M11 8 H14" strokeDasharray="1.5 1.5" opacity="0.55" />
    <IconNode cx={2} cy={8} />
  </MenuIcon>
)

// Connect element panel — the piece that joins two existing ends.
export const ConnectStraightIcon = () => (
  <MenuIcon>
    <path d="M8 14 V2" />
    <IconNode cx={8} cy={14} />
    <IconNode cx={8} cy={2} />
  </MenuIcon>
)

export const ConnectCurvedIcon = () => (
  <MenuIcon>
    <path d="M2 14 A10 10 0 0 1 11 5" />
    <IconNode cx={2} cy={14} />
    <IconNode cx={11} cy={5} />
  </MenuIcon>
)

// Connect switch panel
// A turnout laid into an existing track: the track runs through, the branch
// leaves it.
export const SwitchOnTrackIcon = () => (
  <MenuIcon>
    <path d="M1 11 H15" />
    <path d="M6 11 L14.475 4.265" />
    <IconNode cx={6} cy={11} />
  </MenuIcon>
)

// A turnout laid into a track whose branch runs on into another track's end:
// the track through, the branch, and the track it meets, fainter.
export const SwitchConnectTrackIcon = () => (
  <MenuIcon>
    <path d="M1 12 H15" />
    <path d="M4 12 L9 8" />
    <path d="M9 8 Q11.5 6 15 5" opacity="0.55" />
    <IconNode cx={4} cy={12} />
    <IconNode cx={9} cy={8} />
  </MenuIcon>
)

// A switch connection: two branches, joined by a middle element — the S.
export const SwitchConnectionIcon = () => (
  <MenuIcon>
    <path d="M2 13 A6 6 0 0 1 8 8 A6 6 0 0 0 14 3" />
    <IconNode cx={2} cy={13} />
    <IconNode cx={14} cy={3} />
  </MenuIcon>
)

// The extended one: the crossover's own symbol with a small plus in its free corner.
export const SwitchConnectionExtendedIcon = () => (
  <MenuIcon>
    <path d="M2 13 A6 6 0 0 1 8 8 A6 6 0 0 0 14 3" />
    <IconNode cx={2} cy={13} />
    <IconNode cx={14} cy={3} />
    <path d="M4 1.5 V6.5 M1.5 4 H6.5" />
  </MenuIcon>
)

// Edit element panel
export const EditLengthIcon = () => (
  <MenuIcon>
    <path d="M8 2 V14 M5 2 H11 M5 14 H11" />
  </MenuIcon>
)

export const DeleteElementIcon = () => (
  <MenuIcon>
    <path d="M3 4 H13 M6 4 V2 H10 V4 M5 4 V13 H11 V4" />
  </MenuIcon>
)

// Split element — one line cut in two, the cut a short stroke across it.
export const SplitElementIcon = () => (
  <MenuIcon>
    <path d="M2 10 H6.5 M9.5 10 H14 M8 4 V13" />
    <IconNode cx={2} cy={10} />
    <IconNode cx={14} cy={10} />
  </MenuIcon>
)

export const EditTracksIcon = () => (
  <MenuIcon>
    <path d="M2 4 Q5 2 8 4 Q11 6 14 4" />
    <path d="M2 9 Q5 7 8 9 Q11 11 14 9" />
  </MenuIcon>
)

// The only shapes in the set that fill instead of stroke: bars read as rows
// of properties, and a stroked bar at this size is a hollow box.
export const EditPropertiesIcon = () => (
  <MenuIcon>
    <rect x="2" y="4" width="12" height="2" rx="1" fill="currentColor" stroke="none" />
    <rect x="2" y="8" width="8" height="2" rx="1" fill="currentColor" stroke="none" />
    <rect x="2" y="12" width="10" height="2" rx="1" fill="currentColor" stroke="none" />
  </MenuIcon>
)

export const ChangeDirectionIcon = () => (
  <MenuIcon>
    <path d="M2 5 H11 M8 2 L11 5 L8 8" />
    <path d="M14 11 H5 M8 8 L5 11 L8 14" />
  </MenuIcon>
)

// Tracks gathered under one line or station: the bracket that holds them.
export const AssignTracksIcon = () => (
  <MenuIcon>
    <path d="M4 3 H2 V13 H4" />
    <path d="M7 4 H14 M7 8 H14 M7 12 H14" />
  </MenuIcon>
)

// A route: from its start over a turn to where it is heading.
export const RouteIcon = () => (
  <MenuIcon>
    <path d="M2 12 H6 L10 4 H14" />
    <path d="M11.5 1.5 L14 4 L11.5 6.5" />
    <circle cx="2" cy="12" r="1.5" fill="currentColor" />
  </MenuIcon>
)

// Which tracks the map shows: an eye.
export const TrackVisibilityIcon = () => (
  <MenuIcon>
    <path d="M2 8 Q8 2 14 8 Q8 14 2 8 Z" />
    <circle cx="8" cy="8" r="1.5" fill="currentColor" />
  </MenuIcon>
)

// A track shifted as a whole: the track, and the arrow it is moved along.
export const MoveTrackIcon = () => (
  <MenuIcon>
    <path d="M2 13 H9" />
    <path d="M6 10 L13 3 M9 3 H13 V7" />
  </MenuIcon>
)

export const DeleteTrackIcon = () => (
  <MenuIcon>
    <path d="M3 4 H13 M6 4 V2 H10 V4 M5 4 V13 H11 V4" />
  </MenuIcon>
)

// A switch being deleted: the route that stays, the branch that goes, and the
// cross that says so.
export const DeleteSwitchIcon = () => (
  <MenuIcon>
    <path d="M2 12 H14 M6 12 Q10 12 14 6" />
    <path d="M3 3 L7 7 M7 3 L3 7" />
  </MenuIcon>
)

// Regelwerk — "§", MathJax's own render of it. Not a MenuIcon: a formula glyph is
// filled type, not a 16×16 stroke drawing, and forcing it into that mould would
// have stopped it looking like the thing it names. Exempted from the AP 4.3 rule
// in icons.test.js the same way OverlayThumbnail is — sized in `ex`, so it
// scales with the button's own font-size instead of carrying a fixed pixel size.
export const RulebookIcon = () => (
  <svg width="1ex" height="2.149ex" viewBox="0 -750 442 950" aria-hidden="true"
    className="icon-glyph icon-glyph-paragraph">
    <g stroke="currentColor" fill="currentColor" strokeWidth={0}>
      <text fontSize={884} fontFamily="serif">§</text>
    </g>
  </svg>
)

// Optimize track panel — the alignment as it is, and the optimized variant as
// the dashed ghost of it.
export const OptimizeTrackModeIcon = () => (
  <MenuIcon>
    <path d="M1 15 Q2 6 8 3 Q12 1 15 1" />
    <path d="M3.5 15 Q4.5 8.5 9 5.5 Q12 3.8 15 3.8" strokeDasharray="2.5 1.5" opacity="0.6" />
  </MenuIcon>
)

export const OptimizeElementModeIcon = () => (
  <MenuIcon>
    <path d="M2 14 A12 12 0 0 1 14 2" />
    <path d="M4.5 13 A10.5 10.5 0 0 1 13 4.5" strokeDasharray="2 1.5" opacity="0.6" />
    <IconNode cx={2} cy={14} />
    <IconNode cx={14} cy={2} />
  </MenuIcon>
)

// An alignment fitted through measured axis points (AP 12.5).
export const AxisFitModeIcon = () => (
  <MenuIcon>
    <path d="M1 13 L6 13 Q11 13 12.5 8.5 Q13.5 5 14 1.5" />
    <IconNode cx={3.5} cy={11.4} />
    <IconNode cx={8.5} cy={14.2} />
    <IconNode cx={14.2} cy={9} />
    <IconNode cx={11.8} cy={4} />
  </MenuIcon>
)

// The bands of a track under each other: the curvature's trapezoid over a
// level line, and the speed's steps below.
export const BandsIcon = () => (
  <MenuIcon>
    <path d="M1 5 H4 L6 2 H10 L12 5 H15" />
    <path d="M1 9 H15" />
    <path d="M1 12 H6 V14 H11 V12 H15" />
  </MenuIcon>
)

// A crossing laid into an existing track: the track runs through it, the cross
// route crosses it — the crossing kinds' counterpart of the turnout on a track.
export const CrossingOnTrackIcon = () => (
  <MenuIcon>
    <path d="M1 8 H15" />
    <path d="M4 2 L12 14" />
    <IconNode cx={8} cy={8} />
  </MenuIcon>
)

// A crossing laid into a track whose cross route runs on into another track's
// end on one side: the track through, the cross route, and the track it meets.
export const CrossingConnectTrackIcon = () => (
  <MenuIcon>
    <path d="M1 9 H15" />
    <path d="M4 14 L10 4" />
    <path d="M10 4 Q12 2.5 14.5 2" opacity="0.55" />
    <IconNode cx={7} cy={9} />
    <IconNode cx={10} cy={4} />
  </MenuIcon>
)

// A turnout in detail: the main track and the branch on their sleepers.
export const SwitchDetailIcon = () => (
  <MenuIcon>
    <path d="M1 12 H15" />
    <path d="M4 12 L14 5" />
    <path d="M6 9 V14.5 M9 7 V14.5 M12 5 V14.5" opacity="0.55" />
  </MenuIcon>
)

// A link: two track ends and the node between them. The gap is the drawing —
// a link has no length, and nothing runs between the ends but the node itself.
export const SwitchLinkIcon = () => (
  <MenuIcon>
    <path d="M1 8 H5" />
    <path d="M11 8 H15" />
    <IconNode cx={8} cy={8} />
  </MenuIcon>
)

// Two elements joined by an arc — the splice tool's menu button, the menu
// counterpart of the sidebar's SpliceElementIcon.
export const SpliceJoinIcon = () => (
  <MenuIcon>
    <path d="M4 15 V11 A7 7 0 0 1 11 4 H15" />
    <IconNode cx={4} cy={11} />
    <IconNode cx={11} cy={4} />
  </MenuIcon>
)

// Ground heights read in: a terrain line, an arrow coming down onto it — the
// height profile's page "Höhendaten laden".
export const TerrainLoadIcon = () => (
  <MenuIcon>
    <path d="M1 14 L5 10 L8 12 L12 7 L15 9" />
    <path d="M8 1 V8" />
    <path d="M5.5 5.5 L8 8 L10.5 5.5" />
  </MenuIcon>
)

// A road's cross section: the formation level, the lanes marked on it, a slope
// down either side — the road panel's "Fahrbahn und Böschung".
export const RoadSectionIcon = () => (
  <MenuIcon>
    <path d="M1 13 L5 7 H11 L15 13" />
    <path d="M8 7 V9.5" />
    <IconNode cx={5} cy={7} />
    <IconNode cx={11} cy={7} />
  </MenuIcon>
)

// Earthwork: the ground's line, an embankment rising over it and a cutting
// below it — the road panel's "Erdbauwerk berechnen".
export const EarthworkIcon = () => (
  <MenuIcon>
    <path d="M1 10 H15" strokeDasharray="1.5 2" />
    <path d="M1 10 L3 5 H7 L8 10" />
    <path d="M8 10 L9 14 H13 L15 10" />
  </MenuIcon>
)

// A bridge over a track: the deck, its two walls, the track passing under —
// the road panel's "Brücke anlegen".
export const RoadBridgeIcon = () => (
  <MenuIcon>
    <path d="M1 5 H15" />
    <path d="M3.5 5 V14 M12.5 5 V14" />
    <path d="M1 12 H15" strokeDasharray="1.5 2" />
  </MenuIcon>
)

// A crossover between two tracks, its connection rising from one to the other —
// the height profile's page "Weichenbereich bearbeiten".
export const TurnoutAreaIcon = () => (
  <MenuIcon>
    <path d="M1 12 H15" />
    <path d="M1 4 H15" />
    <path d="M4 12 L12 4" />
    <IconNode cx={4} cy={12} />
    <IconNode cx={12} cy={4} />
  </MenuIcon>
)

// A stretch reconnected: the two ends that stay, the old axis between them
// dashed and the new connection drawn through — the reconnect tool's menu button.
export const ReconnectIcon = () => (
  <MenuIcon>
    <path d="M1.5 12 H4" />
    <path d="M12 4 H14.5" />
    <path d="M4 12 L12 4" strokeDasharray="1.5 2" />
    <path d="M4 12 C9 12 7 4 12 4" />
    <IconNode cx={4} cy={12} />
    <IconNode cx={12} cy={4} />
  </MenuIcon>
)

// Shift values: the reference axis dashed, the track beside it, and the
// offset between them marked across — the check panel's menu button.
export const ShiftValuesIcon = () => (
  <MenuIcon>
    <path d="M1.5 11 H14.5" strokeDasharray="1.5 2" />
    <path d="M1.5 6 C6 6 10 4 14.5 4" />
    <path d="M5 6 V11" />
    <path d="M11 4.5 V11" />
  </MenuIcon>
)

// The physical figures: a curve with an arrow pushing outwards, as the
// lateral acceleration does on a vehicle in it.
export const RideIcon = () => (
  <MenuIcon>
    <path d="M1.5 13 C6 13 10 10 12.5 3" />
    <path d="M7 10 L11 12.5" />
    <path d="M9.4 13.2 L11 12.5 L10.6 10.8" />
  </MenuIcon>
)

// The data exchange's formats, each a page of its own. Tracks in and out: a
// track, a straight running into an arc, its two ends marked.
export const TracksExchangeIcon = () => (
  <MenuIcon>
    <path d="M2.5 13 H7 C10 13 12 10 13.5 3" />
    <IconNode cx={2.5} cy={13} />
    <IconNode cx={13.5} cy={3} />
  </MenuIcon>
)

// Verm.ESN: a surveyed axis — the points measured along it, each a cross.
export const VermEsnIcon = () => (
  <MenuIcon>
    <path d="M2.5 12.5 C7 11.5 10 8.5 13.5 3.5" strokeDasharray="1.5 2" />
    <path d="M1.5 11 L4 13.5 M4 11 L1.5 13.5" />
    <path d="M6.5 8.5 L9 11 M9 8.5 L6.5 11" />
    <path d="M12 2 L14.5 4.5 M14.5 2 L12 4.5" />
  </MenuIcon>
)

// RailJSON: the braces of a JSON document.
export const RailJsonIcon = () => (
  <MenuIcon>
    <path d="M6 2 C4.5 2 4.5 3 4.5 4.5 V6.5 C4.5 7.5 3.5 8 2.5 8 C3.5 8 4.5 8.5 4.5 9.5 V11.5 C4.5 13 4.5 14 6 14" />
    <path d="M10 2 C11.5 2 11.5 3 11.5 4.5 V6.5 C11.5 7.5 12.5 8 13.5 8 C12.5 8 11.5 8.5 11.5 9.5 V11.5 C11.5 13 11.5 14 10 14" />
  </MenuIcon>
)

// An Access database (MDB): the cylinder a database is drawn as.
export const MdbIcon = () => (
  <MenuIcon>
    <path d="M3 4 C3 2 13 2 13 4 C13 6 3 6 3 4 Z" />
    <path d="M3 4 V12 C3 14 13 14 13 12 V4" />
    <path d="M3 8 C3 10 13 10 13 8" />
  </MenuIcon>
)

// An island platform from above: the two tracks along it, the platform
// between them with its ends ramped to a point.
export const NewPlatformIcon = () => (
  <MenuIcon>
    <path d="M1.5 3 H14.5" />
    <path d="M1.5 13 H14.5" />
    <path d="M4.5 6 H11.5 L13.5 8 L11.5 10 H4.5 L2.5 8 Z" fill="currentColor" fillOpacity={0.35} />
  </MenuIcon>
)

// A point cloud: the scan of an embankment in cross section — its surface in
// full points, the returns from inside it and from above fainter. Points, not
// nodes: small squares, as a scan shows them.
const CLOUD_POINTS = [
  ...[[1.7, 12.6], [3, 12.2], [4.4, 11.4], [5.4, 9.8], [6.3, 8.2], [7.6, 7.4], [9, 7.6], [10.4, 7.3], [11.6, 8.4], [12.5, 10], [13.4, 11.5], [14.3, 12.4]].map(p => [...p, 1]),
  ...[[3.6, 13.8], [6.2, 13.4], [8.6, 13.9], [11, 13.3], [13.2, 13.9], [7.2, 10.6], [9.6, 10.9], [8.4, 9.2]].map(p => [...p, 0.5]),
  ...[[4, 6.4], [11.8, 5], [8.2, 4.2]].map(p => [...p, 0.35]),
]
export const PointCloudIcon = () => (
  <MenuIcon>
    {CLOUD_POINTS.map(([x, y, opacity]) => (
      <rect key={`${x},${y}`} x={x - 0.8} y={y - 0.8} width="1.6" height="1.6" fill="currentColor" stroke="none" opacity={opacity} />
    ))}
  </MenuIcon>
)

// A layer preview, not a menu icon: it shows the overlays in the colours
// they are drawn in on the map, so it carries those colours instead of
// currentColor and its own frame. It lives here for the same reason as every
// other drawing — the panels compose, they do not draw.
export const OverlayThumbnail = ({ kmColor, kmOtherColor, kmJumpColor }) => (
  <svg className="layer-thumbnail" viewBox="0 0 60 45" aria-hidden="true">
    <rect width="60" height="45" fill={PALETTE.iconBackground} />
    <line x1="5" y1="41" x2="55" y2="23" stroke={kmOtherColor ?? PALETTE.kmLineOther} strokeWidth="1.4" strokeDasharray="3 2" />
    <line x1="5" y1="29" x2="55" y2="9" stroke={kmColor ?? PALETTE.kmLine} strokeWidth="1.6" />
    {[[5, 29], [17.5, 24], [42.5, 14], [55, 9]].map(([x, y]) => (
      <circle key={x} cx={x} cy={y} r="1.9" fill={kmColor ?? PALETTE.kmLine} stroke={PALETTE.white} strokeWidth="0.7" />
    ))}
    <circle cx="30" cy="19" r="2.4" fill={kmJumpColor ?? PALETTE.kmJump} stroke={PALETTE.white} strokeWidth="0.8" />
  </svg>
)

// ── Sidebar icons ────────────────────────────────────────────────────────────
//
// One rule for the primary sidebar, the counterpart of the menu icon rule
// above: drawn on a 24 grid, shown at 20 px, one stroke width (2), round ends,
// nodes as filled dots of radius 2. White, because the sidebar and the info
// panel always put them on the primary colour.
const SIDEBAR_ICON_SIZE = 20
const SIDEBAR_ICON_STROKE = 2
const SIDEBAR_ICON_NODE = 2

const SidebarNode = ({ cx, cy }) => (
  <circle cx={cx} cy={cy} r={SIDEBAR_ICON_NODE} fill="currentColor" stroke="none" />
)

const SidebarIcon = ({ children }) => (
  <svg width={SIDEBAR_ICON_SIZE} height={SIDEBAR_ICON_SIZE} viewBox="0 0 24 24" color="white"
    fill="none" stroke="currentColor" strokeWidth={SIDEBAR_ICON_STROKE} strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false"
  >
    {children}
  </svg>
)

// Platforms — the platform between two tracks seen from above, its edges along them.
export const PlatformsIcon = () => (
  <SidebarIcon>
    <path d="M1.5 4.5 H22.5 M1.5 19.5 H22.5" />
    <path d="M3.5 8.5 H20.5 V15.5 H3.5 Z" fill="currentColor" fillOpacity={0.3} />
  </SidebarIcon>
)

// Road axes — a road running into the distance: its edges, the dashed line between its lanes.
export const RoadAxisIcon = () => (
  <SidebarIcon>
    <path d="M9.5 2.5 L2.5 21.5 M14.5 2.5 L21.5 21.5" />
    <path d="M12 3.5 V6.5 M12 10 V13.5 M12 17 V21" />
  </SidebarIcon>
)

// Bridges — an arch bridge from the side: its deck running out on both sides, the piers and the arch between them.
export const BridgeIcon = () => (
  <SidebarIcon>
    <path d="M1.5 7.5 H22.5" />
    <path d="M7 7.5 V20.5 M17 7.5 V20.5" />
    <path d="M7 20.5 A5 10 0 0 1 17 20.5" />
    <path d="M1.5 8 A5.5 12 0 0 1 7 20.5 M22.5 8 A5.5 12 0 0 0 17 20.5" strokeOpacity={0.6} />
  </SidebarIcon>
)

// Retaining walls — in cross section: the wall on its foot, the earth it holds up behind it.
export const RetainingWallIcon = () => (
  <SidebarIcon>
    <path d="M1.5 5.5 H9 V20.5 H1.5 Z" fill="currentColor" fillOpacity={0.3} stroke="none" />
    <path d="M1.5 5.5 H9 V20.5 H16.5 M9 20.5 H22.5" />
    <path d="M6.5 5.5 V18" strokeOpacity={0.6} />
  </SidebarIcon>
)

// Noise barriers — the panels between their posts beside the track.
export const NoiseBarrierIcon = () => (
  <SidebarIcon>
    <path d="M3.5 5.5 H20.5 V16.5 H3.5 Z" fill="currentColor" fillOpacity={0.3} />
    <path d="M3.5 5 V19 M9.2 5.5 V16.5 M14.8 5.5 V16.5 M20.5 5 V19" />
    <path d="M1.5 20.5 H22.5" />
  </SidebarIcon>
)

// Layers — a folded map: the panel is first of all where the basemap is picked.
export const LayerIcon = () => (
  <SidebarIcon>
    <path d="M3 6 L9 3.5 L15 6 L21 3.5 V18 L15 20.5 L9 18 L3 20.5 Z" />
    <path d="M9 3.5 V18 M15 6 V20.5" />
  </SidebarIcon>
)

// Topology — as the diagram draws it: tracks as edges, the switch a circle.
export const TopologyIcon = () => (
  <SidebarIcon>
    <path d="M3 16 H8.5 M13.5 16 H21 M12.8 14.2 L19 6" />
    <circle cx="11" cy="16" r="2.5" />
    <SidebarNode cx={3} cy={16} />
    <SidebarNode cx={21} cy={16} />
    <SidebarNode cx={19} cy={6} />
  </SidebarIcon>
)

// Create element — an arc between its two nodes, and the cross that says new.
export const PlaceIcon = () => (
  <SidebarIcon>
    <path d="M4 20 Q6 9 20 8" />
    <SidebarNode cx={4} cy={20} />
    <SidebarNode cx={20} cy={8} />
    <path d="M6 2.5 V8.5 M3 5.5 H9" />
  </SidebarIcon>
)

// Project settings — the project's sheet with its folded corner, and the
// lines it says about the project.
export const ProjectSettingsIcon = () => (
  <SidebarIcon>
    <path d="M5 3 H14 L19 8 V21 H5 Z" />
    <path d="M14 3 V8 H19" />
    <path d="M8.5 12.5 H15.5 M8.5 16.5 H15.5" />
  </SidebarIcon>
)

// Settings — sliders, kept apart from the tool icons around them.
export const SettingsIcon = () => (
  <SidebarIcon>
    <path d="M3 6 H7 M11 6 H21 M3 12 H14 M18 12 H21 M3 18 H5 M9 18 H21" />
    <circle cx="9" cy="6" r="2" />
    <circle cx="16" cy="12" r="2" />
    <circle cx="7" cy="18" r="2" />
  </SidebarIcon>
)

// The 3D viewer's model — a sleeper and two rails on it, seen in perspective.
export const ModelIcon = () => (
  <SidebarIcon>
    <path d="M2.5 15.5 L12 10.5 L21.5 15.5 L12 20.5 Z" fill="currentColor" fillOpacity={0.3} />
    <path d="M6 4 L9.5 18.5 M18 4 L14.5 18.5" />
  </SidebarIcon>
)

// Point clouds — points scattered over a cloud's outline.
export const CloudsIcon = () => (
  <SidebarIcon>
    <path d="M6.5 18.5 A4 4 0 0 1 6 10.5 A6 6 0 0 1 17.5 9 A4.75 4.75 0 0 1 17.5 18.5 Z" />
    <SidebarNode cx={9} cy={14.5} />
    <SidebarNode cx={12.5} cy={12.5} />
    <SidebarNode cx={15.5} cy={15} />
  </SidebarIcon>
)

// The camera — its body, the lens, the finder on top.
export const CameraIcon = () => (
  <SidebarIcon>
    <path d="M3 8 H7.5 L9 5.5 H15 L16.5 8 H21 V19 H3 Z" />
    <circle cx="12" cy="13.5" r="3.5" />
  </SidebarIcon>
)

// Measuring — a ruler with its marks.
export const MeasureIcon = () => (
  <SidebarIcon>
    <path d="M2.5 15.5 L15.5 2.5 L21.5 8.5 L8.5 21.5 Z" />
    <path d="M6.5 11.5 L9 14 M9.5 8.5 L11 10 M12.5 5.5 L15 8" />
  </SidebarIcon>
)

// Re-referencing — two crosshairs, one moved onto the other.
export const ReferenceIcon = () => (
  <SidebarIcon>
    <circle cx="15" cy="9" r="5" />
    <path d="M15 2 V5 M15 13 V16 M8 9 H11 M19 9 H22" />
    <path d="M3 21 L9.5 14.5 M3 16.5 V21 H7.5" />
  </SidebarIcon>
)

// Share links — three points joined, as a link is passed on.
export const ShareIcon = () => (
  <SidebarIcon>
    <circle cx="18" cy="5.5" r="2.5" />
    <circle cx="6" cy="12" r="2.5" />
    <circle cx="18" cy="18.5" r="2.5" />
    <path d="M8.2 10.8 L15.8 6.7 M8.2 13.2 L15.8 17.3" />
  </SidebarIcon>
)

// Home — the house as before, now as an outline: roof, chimney, body.
export const HomeIcon = () => (
  <SidebarIcon>
    <path d="M2 11.5 L12 3 L22 11.5" />
    <path d="M16 6.4 V3.5 H18.5 V8.5" />
    <path d="M5 9 V19.5 A1.5 1.5 0 0 0 6.5 21 H17.5 A1.5 1.5 0 0 0 19 19.5 V9" />
  </SidebarIcon>
)

export const EditElementIcon = () => (
  <SidebarIcon>
    <path d="M16.5 3.5 a2.3 2.3 0 0 1 3.25 3.25 L7.5 19 L2.5 20.5 L4 15.5 Z" />
    <path d="M14.5 5.5 L17.75 8.75" />
  </SidebarIcon>
)

// Data exchange — both ways: import and export.
export const DataExchangeIcon = () => (
  <SidebarIcon>
    <path d="M4 8 H20 M16 4 L20 8 L16 12" />
    <path d="M20 16 H4 M8 12 L4 16 L8 20" />
  </SidebarIcon>
)

// The app's mark, as the start page draws it — an alignment of a straight, a
// transition and an arc leaving the straight, its elements' ends marked — but
// for the sidebar's 28 px: thick lines in currentColor, the primary colour.
export const LogoIcon = ({ className }) => (
  <svg viewBox="2 6 44 34" className={className} aria-hidden="true">
    <g fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 36H44" strokeOpacity="0.45" strokeDasharray="3 4.5" />
      <path d="M4 36H17C25 36 28 31 31 25C34 18 37 13 44 11" />
    </g>
    <circle cx="17" cy="36" r="3.4" fill="currentColor" />
    <circle cx="31" cy="25" r="3.4" fill="currentColor" />
  </svg>
)

// The Civil-Tool's mark: an arch bridge, its deck running out on both sides —
// as public/civil-favicon.svg draws it small, without its railing.
export const CivilLogoIcon = ({ className }) => (
  <svg viewBox="2 6 44 34" className={className} aria-hidden="true">
    <path d="M4 12H44M13 12V38M35 12V38M13 38A11 25 0 0 1 35 38M4 13A9 25 0 0 1 13 38M44 13A9 25 0 0 0 35 38"
      fill="none" stroke="currentColor" strokeWidth="3.2" />
  </svg>
)

// Switches — the through track, and the branch leaving it for the parallel one.
export const ConnectSwitchIcon = () => (
  <SidebarIcon>
    <path d="M2 18 H22" />
    <path d="M6 18 C11 18 12 8 17 8 H22" />
    <SidebarNode cx={6} cy={18} />
  </SidebarIcon>
)

// Splice — two offset track ends, and the dashed piece that will join them.
export const SpliceElementIcon = () => (
  <SidebarIcon>
    <path d="M2 18 H7 M17 6 H22" />
    <path d="M7 18 C12 18 12 6 17 6" strokeDasharray="2.5 2.6" />
    <SidebarNode cx={7} cy={18} />
    <SidebarNode cx={17} cy={6} />
  </SidebarIcon>
)

export const ExternalLinkIcon = ({ color = 'currentColor', size = 14 }) => (
  <svg className="no-shrink" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
    <polyline points="15 3 21 3 21 9" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
    <line x1="10" y1="14" x2="21" y2="3" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

// Language — Font Awesome Free 7.3.1 "language" (CC BY 4.0), filled, on the
// colour of whatever it sits in.
export const LanguageIcon = ({ size = 18 }) => (
  <svg className="no-shrink" width={size} height={size} viewBox="0 0 640 640" fill="currentColor" aria-hidden="true">
    <path d="M192 64C209.7 64 224 78.3 224 96L224 128L352 128C369.7 128 384 142.3 384 160C384 177.7 369.7 192 352 192L342.4 192L334 215.1C317.6 260.3 292.9 301.6 261.8 337.1C276 345.9 290.8 353.7 306.2 360.6L356.6 383L418.8 243C423.9 231.4 435.4 224 448 224C460.6 224 472.1 231.4 477.2 243L605.2 531C612.4 547.2 605.1 566.1 589 573.2C572.9 580.3 553.9 573.1 546.8 557L526.8 512L369.3 512L349.3 557C342.1 573.2 323.2 580.4 307.1 573.2C291 566 283.7 547.1 290.9 531L330.7 441.5L280.3 419.1C257.3 408.9 235.3 396.7 214.5 382.7C193.2 399.9 169.9 414.9 145 427.4L110.3 444.6C94.5 452.5 75.3 446.1 67.4 430.3C59.5 414.5 65.9 395.3 81.7 387.4L116.2 370.1C132.5 361.9 148 352.4 162.6 341.8C148.8 329.1 135.8 315.4 123.7 300.9L113.6 288.7C102.3 275.1 104.1 254.9 117.7 243.6C131.3 232.3 151.5 234.1 162.8 247.7L173 259.9C184.5 273.8 197.1 286.7 210.4 298.6C237.9 268.2 259.6 232.5 273.9 193.2L274.4 192L64.1 192C46.3 192 32 177.7 32 160C32 142.3 46.3 128 64 128L160 128L160 96C160 78.3 174.3 64 192 64zM448 334.8L397.7 448L498.3 448L448 334.8z" />
  </svg>
)

// The signed-in user (Font Awesome Free 7.3.1 "user", CC BY 4.0, fontawesome.com).
// Its outline is drawn 48 units wide; the stroke of 16 brings it to the 64 of
// the language icon beside it.
export const UserIcon = ({ size = 18 }) => (
  <svg className="no-shrink" width={size} height={size} viewBox="0 0 640 640" fill="currentColor"
    stroke="currentColor" strokeWidth={16} strokeLinejoin="round" aria-hidden="true">
    <path d="M240 192C240 147.8 275.8 112 320 112C364.2 112 400 147.8 400 192C400 236.2 364.2 272 320 272C275.8 272 240 236.2 240 192zM448 192C448 121.3 390.7 64 320 64C249.3 64 192 121.3 192 192C192 262.7 249.3 320 320 320C390.7 320 448 262.7 448 192zM144 544C144 473.3 201.3 416 272 416L368 416C438.7 416 496 473.3 496 544L496 552C496 565.3 506.7 576 520 576C533.3 576 544 565.3 544 552L544 544C544 446.8 465.2 368 368 368L272 368C174.8 368 96 446.8 96 544L96 552C96 565.3 106.7 576 120 576C133.3 576 144 565.3 144 552L144 544z" />
  </svg>
)

export const UndoIcon = () => (
  <SidebarIcon>
    <path d="M9 14 L4 9 L9 4" />
    <path d="M4 9 H14.5 A5.5 5.5 0 0 1 14.5 20 H11" />
  </SidebarIcon>
)

/** The steps that can be undone and redone: a clock with its hand turning back. */
export const HistoryIcon = () => (
  <SidebarIcon>
    <path d="M4 12 A8 8 0 1 0 6.3 6.3" />
    <path d="M2.8 6.6 H6.6 V2.8" />
    <path d="M12 7.5 V12 L15 14" />
  </SidebarIcon>
)

/** The undo arrow, mirrored. */
export const RedoIcon = () => (
  <SidebarIcon>
    <path d="M15 14 L20 9 L15 4" />
    <path d="M20 9 H9.5 A5.5 5.5 0 0 0 9.5 20 H13" />
  </SidebarIcon>
)

// Check — a clipboard with its tick: the rules the design is held to (R10.7).
export const CheckIcon = () => (
  <SidebarIcon>
    <path d="M9 4 H6 A2 2 0 0 0 4 6 V20 A2 2 0 0 0 6 22 H18 A2 2 0 0 0 20 20 V6 A2 2 0 0 0 18 4 H15" />
    <path d="M9 2 H15 V6 H9 Z" />
    <path d="M8 14 L11 17 L16 11" />
  </SidebarIcon>
)

// Plan export — the printer the drawing goes out through.
export const PlanExportIcon = () => (
  <SidebarIcon>
    <path d="M6 9 V3 H18 V9" />
    <path d="M6 18 H4 A2 2 0 0 1 2 16 V11 A2 2 0 0 1 4 9 H20 A2 2 0 0 1 22 11 V16 A2 2 0 0 1 20 18 H18" />
    <path d="M6 14 H18 V22 H6 Z" />
  </SidebarIcon>
)

// The cross-section panel: a track in cross section — the ballast bed, the
// sleeper and its two rails — under the dashed clearance gauge it is held to.
export const CrossSectionIcon = () => (
  <SidebarIcon>
    <path d="M1.5 21 H22.5" />
    <path d="M4 21 L7.5 17 H16.5 L20 21" fill="currentColor" fillOpacity={0.3} />
    <rect x="6.5" y="15.5" width="11" height="1.5" fill="currentColor" stroke="none" />
    <rect x="8.2" y="13" width="1.6" height="2.5" fill="currentColor" stroke="none" />
    <rect x="14.2" y="13" width="1.6" height="2.5" fill="currentColor" stroke="none" />
    <path d="M5 15.5 V8 L8.5 3.5 H15.5 L19 8 V15.5" strokeDasharray="2.2 1.8" />
  </SidebarIcon>
)

// Elevation profile — the gradient over the ground line, its grade changes as
// nodes.
export const ElevationIcon = () => (
  <SidebarIcon>
    <path d="M3 20 H21" />
    <path d="M3 16 L8 11 L12 13 L17 6 L21 9" />
    <SidebarNode cx={8} cy={11} />
    <SidebarNode cx={12} cy={13} />
    <SidebarNode cx={17} cy={6} />
  </SidebarIcon>
)
