// @rail-across/pointcloud/local — the browser's local version's clouds
// (decision 0030): where they lie in the origin's private file system, how
// much room they take, and their preparation in a worker. Unlike the package's
// main face this part is the browser's: OPFS, workers, FileReaderSync.

export { indexFile, localCloudBytes, localCloudFolder, localSpace, tilesFile } from './localClouds.js'
export { prepareLocalCloud } from './prepare.js'
