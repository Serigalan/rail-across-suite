// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The noise study of a variant (decision 0016), a model of the suite's own —
//! simple and open to the eye, no proof after a standard:
//!
//! - [`emission`] the level a train sends out along the track, as one heard
//!   25 m away: a base level for a train of 100 m an hour at 100 km/h with
//!   disc brakes, more for block brakes, a longer train, more trains and more
//!   speed, more in a tight curve, more where the train runs with a cant
//!   deficiency or excess.
//! - [`study`] the trains' runs laid onto the tracks every few metres, the
//!   emission of every stretch summed over the directions and groups that run
//!   there, by day and by night; from every stretch to every receiver the level
//!   falling with the distance, nothing from a stretch a noise barrier stands
//!   between; the levels judged by the limits of the receiver's use.
//! - [`settings`] the assumptions, all proposals that may be set.

// `!(a > b)` is not `a <= b` where a value may be NaN: a setting that is no
// number falls back to its default.
#![allow(clippy::neg_cmp_op_on_partial_ord)]

pub mod emission;
pub mod settings;
pub mod study;
