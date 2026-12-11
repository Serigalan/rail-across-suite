// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Every way a train can run over the net (`findRideRoutes`).
//!
//! A way starts at a free track end and runs into the net, over switches
//! along their routes, links and joints (`tracks_on_from`). Where it may go on
//! more than one way, each is followed: every way found differs from the
//! others at one switch at least. A way ends
//!
//! - at a free track end (`free`),
//! - where it can only run onto a track it has run along already (`loop`),
//! - 500 m into a track that a way found before runs along in the same
//!   direction (`covered`) — the 500 m kept, so that what happens where it
//!   joins is still read in full; a track shorter than that is run along
//!   whole, and the way goes on behind it.
//!
//! The direction counts: a track run along one way is still free the other
//! way, and each direction of a way is a way of its own, found from the
//! other end. What no way from a free end reaches — a ring — is started from
//! the first track not run along yet, until every track is run along in both
//! directions or the most ways are found.

use std::collections::{HashMap, HashSet};

use rail_across_js::js_string;
use rail_across_track::heights::track_length;
use rail_across_track::switch_model::{port_end, port_track_id, ports_of, switch_route_ports};
use rail_across_track::topology::tracks_on_from;
use serde_json::{Value, json};

/// A stretch of one track a way runs along, from `start` to `end` (up where end > start).
#[derive(Clone, Debug, PartialEq)]
pub struct Piece {
    pub track_id: String,
    pub start: f64,
    pub end: f64,
}

/// A way: its pieces in running order, what it passes between two of them
/// (the switch and its route, where one joins them), and why it ends.
#[derive(Clone, Debug)]
pub struct Route {
    pub pieces: Vec<Piece>,
    pub junctions: Vec<Option<(String, String)>>,
    pub end: &'static str,
}

impl Route {
    pub fn to_json(&self) -> Value {
        json!({
            "pieces": self.pieces.iter().map(|p| json!({ "trackId": p.track_id, "start": p.start, "end": p.end })).collect::<Vec<_>>(),
            "junctions": self.junctions.iter().map(|j| match j {
                Some((sw, route)) => json!({ "switchId": sw, "route": route }),
                None => Value::Null,
            }).collect::<Vec<_>>(),
            "end": self.end,
        })
    }

    pub fn from_json(v: &Value) -> Route {
        let pieces = v
            .get("pieces")
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .map(|p| Piece {
                        track_id: js_string(p.get("trackId")),
                        start: p.get("start").and_then(Value::as_f64).unwrap_or(0.0),
                        end: p.get("end").and_then(Value::as_f64).unwrap_or(0.0),
                    })
                    .collect()
            })
            .unwrap_or_default();
        Route {
            pieces,
            junctions: vec![],
            end: "free",
        }
    }
}

/// What the search found, and whether it stopped at the most ways.
pub struct Found {
    pub routes: Vec<Route>,
    pub truncated: bool,
}

const UP: bool = true;

struct Net<'a> {
    tracks: &'a [Value],
    switches: &'a [Value],
    ids: Vec<Value>,
    index: HashMap<String, usize>,
    lengths: Vec<f64>,
}

impl<'a> Net<'a> {
    fn new(tracks: &'a [Value], switches: &'a [Value]) -> Net<'a> {
        let ids: Vec<Value> = tracks.iter().map(|t| t.get("id").cloned().unwrap_or(Value::Null)).collect();
        let index = ids.iter().enumerate().map(|(i, id)| (js_string(Some(id)), i)).collect();
        let lengths = tracks.iter().map(track_length).collect();
        Net {
            tracks,
            switches,
            ids,
            index,
            lengths,
        }
    }

    /// The (track, direction) a train runs on into, leaving `t` the way `up`.
    fn next(&self, t: usize, up: bool) -> Vec<(usize, bool)> {
        self.onto(t, if up { "END" } else { "BEGIN" })
    }

    fn onto(&self, t: usize, endpoint: &str) -> Vec<(usize, bool)> {
        tracks_on_from(&self.ids[t], endpoint, self.tracks, self.switches)
            .into_iter()
            .filter_map(|(id, ep)| self.index.get(&js_string(Some(&id))).map(|&i| (i, ep == "BEGIN")))
            .collect()
    }

    /// The switch and its route joining the end of `a` run `up_a` to the start of `b` run `up_b`.
    fn junction(&self, a: usize, up_a: bool, b: usize, up_b: bool) -> Option<(String, String)> {
        let (ida, ea) = (js_string(Some(&self.ids[a])), if up_a { "END" } else { "BEGIN" });
        let (idb, eb) = (js_string(Some(&self.ids[b])), if up_b { "BEGIN" } else { "END" });
        for sw in self.switches {
            let ports = ports_of(sw);
            let holds = |id: &str, ep: &str| {
                ports
                    .iter()
                    .map(|(p, _)| *p)
                    .find(|p| port_track_id(sw, p) == Some(id) && port_end(sw, p) == Some(ep))
            };
            let (Some(pa), Some(pb)) = (holds(&ida, ea), holds(&idb, eb)) else {
                continue;
            };
            let kind = sw.get("kind").and_then(Value::as_str);
            let route = switch_route_ports(kind)
                .into_iter()
                .find(|(_, r)| r.contains(&pa) && r.contains(&pb))
                .map(|(name, _)| name.to_string())
                .unwrap_or_else(|| "link".to_string());
            let id = sw.get("switchId").or_else(|| sw.get("id"));
            return Some((js_string(id), route));
        }
        None
    }
}

struct Search<'a> {
    net: Net<'a>,
    cover: f64,
    max: usize,
    covered: HashSet<(usize, bool)>,
    routes: Vec<Route>,
    truncated: bool,
}

impl Search<'_> {
    fn piece(&self, t: usize, up: bool, run: f64) -> Piece {
        let len = self.net.lengths[t];
        let run = run.min(len);
        let (start, end) = if up { (0.0, run) } else { (len, len - run) };
        Piece {
            track_id: js_string(Some(&self.net.ids[t])),
            start,
            end,
        }
    }

    fn emit(&mut self, path: &[(usize, bool, f64)], end: &'static str) {
        if self.routes.len() >= self.max {
            self.truncated = true;
            return;
        }
        let pieces = path.iter().map(|&(t, up, run)| self.piece(t, up, run)).collect();
        let junctions = path.windows(2).map(|w| self.net.junction(w[0].0, w[0].1, w[1].0, w[1].1)).collect();
        for &(t, up, _) in path {
            self.covered.insert((t, up));
        }
        self.routes.push(Route { pieces, junctions, end });
    }

    fn walk(&mut self, path: &mut Vec<(usize, bool, f64)>, on_path: &mut HashSet<(usize, bool)>) {
        if self.truncated {
            return;
        }
        let &(t, up, _) = path.last().expect("a way has a first track");
        let next = self.net.next(t, up);
        if next.is_empty() {
            self.emit(path, "free");
            return;
        }
        let open: Vec<(usize, bool)> = next.into_iter().filter(|n| !on_path.contains(n)).collect();
        if open.is_empty() {
            self.emit(path, "loop");
            return;
        }
        for (t2, up2) in open {
            if self.truncated {
                return;
            }
            let len = self.net.lengths[t2];
            if self.covered.contains(&(t2, up2)) && len >= self.cover {
                path.push((t2, up2, self.cover));
                self.emit(path, "covered");
                path.pop();
                continue;
            }
            path.push((t2, up2, len));
            on_path.insert((t2, up2));
            self.walk(path, on_path);
            on_path.remove(&(t2, up2));
            path.pop();
        }
    }

    fn start(&mut self, t: usize, up: bool) {
        let mut path = vec![(t, up, self.net.lengths[t])];
        let mut on_path = HashSet::from([(t, up)]);
        self.walk(&mut path, &mut on_path);
    }
}

/// Every way over the net of `tracks` and `switches` (as the store holds
/// them), at most `max`; `cover` how far a way runs along a track already run
/// along before it ends [m].
pub fn find_routes(tracks: &[Value], switches: &[Value], cover: f64, max: usize) -> Found {
    let net = Net::new(tracks, switches);
    let n = net.tracks.len();
    let mut search = Search {
        net,
        cover,
        max,
        covered: HashSet::new(),
        routes: vec![],
        truncated: false,
    };
    // From every free end, into its track.
    for t in 0..n {
        if !(search.net.lengths[t] > 0.0) {
            continue;
        }
        for up in [UP, !UP] {
            let entry = if up { "BEGIN" } else { "END" };
            if search.net.onto(t, entry).is_empty() {
                search.start(t, up);
            }
        }
    }
    // What no free end leads to: from the first track not run along yet.
    loop {
        if search.truncated {
            break;
        }
        let rest = (0..n)
            .filter(|&t| search.net.lengths[t] > 0.0)
            .flat_map(|t| [(t, UP), (t, !UP)])
            .find(|k| !search.covered.contains(k));
        let Some((t, up)) = rest else { break };
        let before = search.routes.len();
        search.start(t, up);
        if search.routes.len() == before {
            // nothing found from it (cannot happen with a track of a length); never loop on it
            search.covered.insert((t, up));
        }
    }
    Found {
        routes: search.routes,
        truncated: search.truncated,
    }
}
