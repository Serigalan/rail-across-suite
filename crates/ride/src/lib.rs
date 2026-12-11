// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The physical figures of a layout (decision 0015): the alignment judged by
//! what a vehicle meets on it, not by its elements' lengths and radii.
//!
//! - [`routes`] finds every way a train can run over the net, each one
//!   different from the others at one switch at least, in both directions; a
//!   way ends at a free track end, or 500 m into a track another way already
//!   runs along in the same direction.
//! - [`line`] lays a way out as one run of elements: curvature, cant and the
//!   design speed along it, in the direction it is run.
//! - [`evaluate`] reads the figures along a way, with the speeds a train
//!   reaches there (the running time simulation's, handed in), and finds where
//!   they pass their limits: for the reference coach the lateral acceleration
//!   and its steps, the jerk and the roll acceleration in its body as the
//!   suspension passes them on, the roll rate and angle, the lateral force with
//!   its suspension swinging and the travel of its secondary springs; for the reference wagon the twist a
//!   cant ramp puts into the track, the lateral acceleration of a slow and of
//!   a fast freight train, and its lateral force.
//! - [`dynamics`] holds the two suspensions: the coach's body swaying and
//!   rolling on its air springs over two bogies the track leads elastically,
//!   the wagon rolling on its primary springs.
//! - [`settings`] the vehicles and the limits, all proposals that may be set.

// `!(a > b)` is not `a <= b` where a value may be NaN: a setting that is no
// number falls back to its default, as the JavaScript reads it.
#![allow(clippy::neg_cmp_op_on_partial_ord)]

pub mod dynamics;
pub mod evaluate;
pub mod line;
pub mod routes;
pub mod settings;
pub mod vmax;
