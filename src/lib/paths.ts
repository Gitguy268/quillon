/** Paths from the Rust side always use forward slashes, also on Windows. */
export const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1)
export const dirName = (p: string) => p.slice(0, Math.max(p.lastIndexOf('/'), 0))
export const isInside = (root: string, p: string) => p === root || p.startsWith(root.endsWith('/') ? root : root + '/')
export const join = (root: string, rel: string) => (root.endsWith('/') ? root : root + '/') + rel
export const relativeTo = (root: string, p: string) => (isInside(root, p) ? p.slice(root.length).replace(/^\//, '') : p)

export function toUri(path: string) {
  const parts = path.split('/').map((s, i) => (i === 0 && /^[A-Za-z]:$/.test(s) ? s : encodeURIComponent(s)))
  return 'file://' + (path.startsWith('/') ? '' : '/') + parts.join('/')
}

/** Servers differ in what they encode and in the case of a drive letter; this evens it out. */
export function fromUri(uri: string) {
  const p = decodeURIComponent(uri.replace(/^file:\/\//, ''))
  return /^\/[A-Za-z]:/.test(p) ? p[1].toUpperCase() + p.slice(2) : p
}
