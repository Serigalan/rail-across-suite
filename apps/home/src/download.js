import { CONTAINER_TYPE, fileText, openContainer, toContainer } from '@rail-across/core/document'

/** A file rail-across-1.0 saved by the browser, as its container `.railacross` (decision 0002). */
export function download(file, fileName) {
  const url = URL.createObjectURL(new Blob([toContainer(file)], { type: CONTAINER_TYPE }))
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName })
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/** A chosen file's JSON text: the file a container holds, or a JSON file as it is. */
export const chosenText = async (file) => fileText(new Uint8Array(await file.arrayBuffer()))

/**
 * A chosen file as `{ name, text, container }`: its JSON text, and where it is
 * a container, the container read in place (openContainer) — its clouds
 * uploaded from it later, a slice at a time, a file of gigabytes never read whole.
 */
export async function chosenFile(file) {
  const container = await openContainer(file)
  return { name: file.name, text: container ? container.text : await chosenText(file), container }
}

/** Have the browser save what `url` gives (a container made on the server), as it comes. */
export function downloadUrl(url) {
  const a = Object.assign(document.createElement('a'), { href: url })
  a.click()
}

/** What the file pickers take: containers, and JSON files as before. */
export const FILE_ACCEPT = '.railacross,.json,application/json'
