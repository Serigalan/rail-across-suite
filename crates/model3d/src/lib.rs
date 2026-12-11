// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The 3D model of a variant (decision 0018): what the map shows when the 3D
//! view is on, and what the IFC export writes — one model, computed once.
//!
//! Every track becomes its axis in space (alignment, gradient, cant), the two
//! rails swept along it in their profile, turned by the cant, the sleepers
//! every 0.6 m and the ballast bed; beside it the platforms, buffer stops,
//! signals, catenary masts with their cantilevers, the contact wires between
//! their suspension points, noise barriers, retaining walls and bridge decks.
//! Each is a triangle mesh in a frame: Web Mercator around the project for the
//! map ([`frame::Frame::Mercator`]), the project's plane for the file
//! ([`frame::Frame::Plane`]). The file adds each track's alignment as IFC 4.3
//! states it — horizontal, vertical and cant segments with their design
//! parameters — beside a polyline of its axis.

pub mod alignment;
pub mod along;
mod base64;
pub mod frame;
pub mod ifc;
pub mod mesh;
pub mod scene;
mod step;

pub use ifc::write_ifc;
pub use scene::{model_scene, scene_json};
