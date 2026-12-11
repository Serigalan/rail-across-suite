-- How a cloud's export file is kept, chosen when it is uploaded: 'laz' (the
-- points thinned to 5 mm voxels, every attribute, `export.laz`) or 'draco'
-- ("save compressed": the same points as Draco parts, back to back in
-- `export.drc` — 1 mm, intensity and colour on a byte, no GPS time or classes;
-- `export` says their sizes and layout). The container carries each cloud as
-- it is kept; `project_container.encoding` says 'draco' where every cloud it
-- carries goes so, else 'laz'.
ALTER TABLE point_cloud ADD COLUMN export_encoding TEXT NOT NULL DEFAULT 'laz' CHECK (export_encoding IN ('laz', 'draco'));
