-- The export file of a point cloud and what a cloud brought from a container.
--
-- The export file: its points thinned to one per 5 mm voxel,
-- as LAZ, made with its levels (`export.laz` beside the tiles), for a
-- `.railacross` container to carry. `export` says what it holds as JSON —
-- `{ "points", "bytes", "voxel", "pointFormat" }` —, empty where a cloud has
-- none: one prepared before this step, or one whose export failed.
ALTER TABLE point_cloud ADD COLUMN export TEXT NOT NULL DEFAULT '';

-- A cloud read from a `.railacross` container (`import_info`, JSON, empty for
-- an upload of a delivery): for one saved compressed, its Draco parts —
-- `parts` (their bytes, back to back in the uploaded file) and `draco` (their
-- layout) — until the preparation has made a LAZ file of them in the uploaded
-- file's place (then `from: "draco"`; `format` is 'laz' from the start, what
-- is prepared: its CHECK stays as it is); and the transformation in force
-- where it had one (`transform`: `{ matrix, crs }`), set once it is ready.
ALTER TABLE point_cloud ADD COLUMN import_info TEXT NOT NULL DEFAULT '';
