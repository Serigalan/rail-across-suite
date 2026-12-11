//! The two suspensions, integrated along a way in time (RK4).
//!
//! The coach (`coach`), as Kall (1939) takes a bogie coach apart: each bogie
//! is led by the track elastically — the track, the wheelsets and the bogie
//! frame give way under the guiding force —, so it does not take a step of
//! the lateral acceleration at once but swings into it at its own frequency;
//! the body hangs on the two bogies' air springs and sways, yaws and rolls.
//! In the frame of the track, outwards positive, ā_i and φ̈_i the lateral
//! acceleration at the rail and the roll acceleration at bogie i (front f,
//! rear r, the pivot distance L apart; a bogie rolls with the mean of its
//! wheelsets, so a kink of a cant ramp turns it over its wheelbase):
//!
//!   bogie i    m_B ÿ_i = m_B (ā_i + h_B φ̈_i) − k_g y_i − c_g ẏ_i + F_i
//!   sway       m_K ÿ   = m_K (ā + h_K φ̈) − (F_f + F_r)
//!   yaw        I_Z χ̈   = I_Z ((ā_f + h_K φ̈_f) − (ā_r + h_K φ̈_r)) / L − (F_f − F_r) L / 2
//!   roll       I_S θ̈ + c_φ θ̇ + (k_φ − m_K g d) θ − d (F_f + F_r) = I_S φ̈
//!
//! y_i the bogie's lateral shift against the track (k_g, c_g its guidance),
//! y the body's at its centre, χ its yaw as the difference of its shifts
//! over the pivots per metre, θ its roll against the track; ā and φ̈ the
//! means of the two bogies'. Each air spring carries half the lateral
//! stiffness and damping: F_i = k_y/2 δ_i + c_y/2 δ̇_i, its travel
//! δ_i = y ± χ L/2 − d θ − y_i (d the centre of gravity above the springs'
//! plane). The track takes at bogie i Y_i = k_g y_i + c_g ẏ_i.
//!
//! What a passenger feels over a pivot is what holds the body there, per
//! mass, and the share of gravity its roll against the track tilts sideways:
//! a_K,f/r = (F_f + F_r) / m_K ± (F_f − F_r) L² / (4 I_Z) + g θ, its jerk the
//! same of Ḟ_i and θ̇. Kall reads it over the pivots: a body whose radius of
//! gyration in yaw is near half the pivot distance takes each bogie's step
//! there almost whole, as if the other pivot were not there, where at its
//! centre it arrives as two halves. A step of the lateral acceleration is no
//! step there: the bogie swings into it, the springs and dampers spread it
//! further, over times set by their frequencies, not by the vehicle's length —
//! the jerk felt grows with the step, not with the speed. The body's own roll
//! acceleration, ψ̈ = θ̈ − φ̈, is read at its centre of gravity, h_K ψ̈.
//!
//! The wagon (`wagon`): it rolls on its primary springs about a pole h_P
//! above the rail, l = h − h_P below its centre of gravity, with the
//! friction dampers stood in for by a damping ratio:
//!
//!   θ̈ + 2ζω θ̇ + ω² θ = m l (ā + h_P φ̈) / I_P + φ̈,   I_P = m (i² + l²)
//!
//! and Y = m (ā + h φ̈) − m l θ̈.

/// The coach's parameters in SI units.
pub struct CoachModel {
    pub body: f64,
    pub bogies: f64,
    pub h_body: f64,
    pub h_bogies: f64,
    pub h_springs: f64,
    /// radius of gyration about the long axis [m] squared times the body's mass
    pub inertia: f64,
    /// the body's moment of inertia in yaw [kg m²]
    pub yaw_inertia: f64,
    /// the distance of the pivots [m]
    pub pivots: f64,
    pub k_y: f64,
    pub k_phi: f64,
    pub c_y: f64,
    pub c_phi: f64,
    /// each bogie's guidance: lateral stiffness [N/m] and damping [Ns/m]
    pub k_g: f64,
    pub c_g: f64,
}

/// The wagon's parameters in SI units.
pub struct WagonModel {
    pub mass: f64,
    pub h: f64,
    pub h_pole: f64,
    pub gyration: f64,
    pub frequency: f64,
    pub damping: f64,
}

/// What a suspension gives at a station: the lateral force on the track [N]
/// and that of the rigid vehicle (the coach's at its bogie putting in more,
/// the wagon's all of it), the springs' lateral travel [m]; for the coach the
/// lateral acceleration a passenger feels in the body [m/s²] and its jerk
/// [m/s³] over the pivot where they are larger, and the body's roll
/// acceleration at its centre of gravity [m/s²].
#[derive(Clone, Copy, Debug, Default)]
pub struct Response {
    pub force: f64,
    pub force_rigid: f64,
    pub travel: f64,
    pub felt: f64,
    pub jerk: f64,
    pub roll_acceleration: f64,
}

const G: f64 = 9.81;
/// The longest step of the integration [s]: a fifth of the quickest
/// suspension's period is far below what RK4 needs.
const MAX_DT: f64 = 0.02;

/// Of two values the one larger in amount.
fn larger(a: f64, b: f64) -> f64 {
    if b.abs() > a.abs() { b } else { a }
}

/// Integrates `rhs` over the inputs `u` at the stations, linear between
/// them, `dt[i]` the time from station i to i + 1, in steps of `max_dt` at
/// most, and answers what `out` reads of each state.
fn integrate<const N: usize, const K: usize>(
    u: &[[f64; K]],
    dt: &[f64],
    max_dt: f64,
    rhs: impl Fn(&[f64; N], &[f64; K]) -> [f64; N],
    out: impl Fn(&[f64; N], &[f64; K]) -> Response,
) -> Vec<Response> {
    let mut s = [0.0; N];
    let mut res = Vec::with_capacity(u.len());
    let add = |s: &[f64; N], k: &[f64; N], h: f64| {
        let mut r = *s;
        for i in 0..N {
            r[i] += h * k[i];
        }
        r
    };
    for i in 0..u.len() {
        res.push(out(&s, &u[i]));
        if i + 1 == u.len() {
            break;
        }
        let total = dt[i].max(0.0);
        let n = (total / max_dt).ceil().max(1.0) as usize;
        let h = total / n as f64;
        for k in 0..n {
            let at = |f: f64| {
                let t = (k as f64 + f) / n as f64;
                let mut v = [0.0; K];
                for j in 0..K {
                    v[j] = u[i][j] + (u[i + 1][j] - u[i][j]) * t;
                }
                v
            };
            let (u0, um, u1) = (at(0.0), at(0.5), at(1.0));
            let k1 = rhs(&s, &u0);
            let k2 = rhs(&add(&s, &k1, h / 2.0), &um);
            let k3 = rhs(&add(&s, &k2, h / 2.0), &um);
            let k4 = rhs(&add(&s, &k3, h), &u1);
            for j in 0..N {
                s[j] += h / 6.0 * (k1[j] + 2.0 * k2[j] + 2.0 * k3[j] + k4[j]);
            }
        }
    }
    res
}

/// The coach along a way: at each station the inputs at its two bogies,
/// [ā_f, ā_r, φ̈_f, φ̈_r].
pub fn coach(m: &CoachModel, u: &[[f64; 4]], dt: &[f64]) -> Vec<Response> {
    let d = m.h_body - m.h_springs;
    let k_th = m.k_phi - m.body * G * d;
    let mb = (m.bogies / 2.0).max(1.0);
    let (ks, cs) = (m.k_y / 2.0, m.c_y / 2.0);
    let half = m.pivots / 2.0;
    let lever = m.pivots * m.pivots / (4.0 * m.yaw_inertia.max(1.0));
    // state: y, ẏ, χ, χ̇, θ, θ̇, y_f, ẏ_f, y_r, ẏ_r
    struct Acc {
        f: [f64; 2],
        yc: f64,
        chi: f64,
        th: f64,
        bogie: [f64; 2],
    }
    let accel = |s: &[f64; 10], u: &[f64; 4]| -> Acc {
        let (y, vy, chi, vchi, th, vth) = (s[0], s[1], s[2], s[3], s[4], s[5]);
        let side = [half, -half];
        let mut f = [0.0; 2];
        for i in 0..2 {
            let delta = y + side[i] * chi - d * th - s[6 + 2 * i];
            let vdelta = vy + side[i] * vchi - d * vth - s[7 + 2 * i];
            f[i] = ks * delta + cs * vdelta;
        }
        let (a, p) = ((u[0] + u[1]) / 2.0, (u[2] + u[3]) / 2.0);
        let yc = a + m.h_body * p - (f[0] + f[1]) / m.body;
        let chi_acc = ((u[0] + m.h_body * u[2]) - (u[1] + m.h_body * u[3])) / m.pivots - (f[0] - f[1]) * half / m.yaw_inertia.max(1.0);
        let th_acc = p + (-m.c_phi * vth - k_th * th + d * (f[0] + f[1])) / m.inertia;
        let mut bogie = [0.0; 2];
        for i in 0..2 {
            bogie[i] = u[i] + m.h_bogies * u[2 + i] + (-m.k_g * s[6 + 2 * i] - m.c_g * s[7 + 2 * i] + f[i]) / mb;
        }
        Acc {
            f,
            yc,
            chi: chi_acc,
            th: th_acc,
            bogie,
        }
    };
    let rhs = |s: &[f64; 10], u: &[f64; 4]| {
        let a = accel(s, u);
        [s[1], a.yc, s[3], a.chi, s[5], a.th, s[7], a.bogie[0], s[9], a.bogie[1]]
    };
    let out = |s: &[f64; 10], u: &[f64; 4]| {
        let a = accel(s, u);
        let side = [half, -half];
        let mut travel = 0.0;
        let mut force = 0.0;
        let mut rigid = 0.0;
        let mut df = [0.0; 2];
        for i in 0..2 {
            travel = larger(travel, s[0] + side[i] * s[2] - d * s[4] - s[6 + 2 * i]);
            force = larger(force, m.k_g * s[6 + 2 * i] + m.c_g * s[7 + 2 * i]);
            rigid = larger(rigid, (mb + m.body / 2.0) * u[i] + (mb * m.h_bogies + m.body / 2.0 * m.h_body) * u[2 + i]);
            let vdelta = s[1] + side[i] * s[3] - d * s[5] - s[7 + 2 * i];
            let adelta = a.yc + side[i] * a.chi - d * a.th - a.bogie[i];
            df[i] = ks * vdelta + cs * adelta;
        }
        let felt = |f: [f64; 2], g: f64, sign: f64| (f[0] + f[1]) / m.body + sign * (f[0] - f[1]) * lever + g;
        Response {
            force,
            force_rigid: rigid,
            travel,
            felt: larger(felt(a.f, G * s[4], 1.0), felt(a.f, G * s[4], -1.0)),
            jerk: larger(felt(df, G * s[5], 1.0), felt(df, G * s[5], -1.0)),
            roll_acceleration: m.h_body * (a.th - (u[2] + u[3]) / 2.0),
        }
    };
    // a fifth of the bogie's period at most
    let wb = (m.k_g / mb).sqrt();
    let max_dt = if wb > 0.0 { MAX_DT.min(1.0 / wb) } else { MAX_DT };
    integrate::<10, 4>(u, dt, max_dt, rhs, out)
}

/// The wagon along a way: at each station [ā, φ̈], the means of its bogies'.
pub fn wagon(m: &WagonModel, u: &[[f64; 2]], dt: &[f64]) -> Vec<Response> {
    let l = m.h - m.h_pole;
    let i_s = m.mass * m.gyration * m.gyration;
    let i_p = i_s + m.mass * l * l;
    let w = 2.0 * std::f64::consts::PI * m.frequency;
    let accel = |s: &[f64; 2], u: &[f64; 2]| {
        let drive = m.mass * l * (u[0] + m.h_pole * u[1]) / i_p + u[1];
        drive - 2.0 * m.damping * w * s[1] - w * w * s[0]
    };
    let rhs = |s: &[f64; 2], u: &[f64; 2]| [s[1], accel(s, u)];
    let out = |s: &[f64; 2], u: &[f64; 2]| {
        let tdd = accel(s, u);
        Response {
            force: m.mass * (u[0] + m.h * u[1]) - m.mass * l * tdd,
            force_rigid: m.mass * (u[0] + m.h * u[1]),
            travel: l * s[0],
            felt: 0.0,
            jerk: 0.0,
            roll_acceleration: 0.0,
        }
    };
    integrate::<2, 2>(u, dt, MAX_DT, rhs, out)
}
