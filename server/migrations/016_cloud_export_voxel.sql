-- The resolution a cloud's export file is kept at, chosen when it is uploaded:
-- the edge of the voxel it keeps one point of [m] (5 mm before there was a
-- choice), or 0 for every point of the delivery.
ALTER TABLE point_cloud ADD COLUMN export_voxel REAL NOT NULL DEFAULT 0.005;
