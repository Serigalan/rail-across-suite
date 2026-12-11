// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Road axes (Straßenachsen) of the civil layer, drawn in the Civil-Tool
//! (decision 0027): an axis keeps its design elements and gradient as a track
//! does; either side of it lie its lanes, beyond them its edges, and from
//! the edge a slope runs at 1:n down to the ground (fill, Damm) or up to it
//! (cut, Einschnitt). The earthwork is worked out section by section against
//! the ground's heights and summed by the average of the end areas
//! (`packages/core/src/road`).

#![allow(clippy::neg_cmp_op_on_partial_ord)]

pub mod bridge;
pub mod record;
pub mod section;
