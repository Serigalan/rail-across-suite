// The suite's project server, same origin as the page: the session is an
// HttpOnly cookie the browser sends by itself, and every writing request says
// it carries JSON (the server refuses it otherwise). The start page holds what
// is the suite's — signing in and out, the password, the users and their
// rights — and the projects of the infrastructure: creating, importing and
// exporting them — their timetables in a file beside —, who works on them,
// their variants. What a tool does with a
// variant — working on it, its history, comparing, merging — is the tool's.
//
// Revisions travel as infra-data-1.0 documents; a project's record goes out as one
// here (projectDocument) and comes back through the core's door
// (parseProjectsPayload), as in every module.
import { parseProjectsPayload, projectDocument } from '@rail-across/core/project'

const BASE = import.meta.env?.VITE_RA_API ?? '/api'

class ApiError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
    this.code = code
  }
}

async function request(method, path, body) {
  let res
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      credentials: 'same-origin',
      headers: method === 'GET' ? { accept: 'application/json' } : { 'content-type': 'application/json', accept: 'application/json' },
      // A request that says it carries JSON carries some: the server reads an empty body as malformed.
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    })
  } catch {
    throw new ApiError(0, 'offline')
  }
  if (res.status === 204) return null
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'generic')
  return data
}

const enc = encodeURIComponent

/**
 * A new project's record as its document. It has no id yet — the server
 * gives it one; until then it goes under a stand-in.
 */
const withDocument = (body) => (body?.payload
  ? { ...body, payload: projectDocument({ id: 'new', ...body.payload }) }
  : body)

export const api = {
  /** The user signed in, or null. */
  me: () => request('GET', '/me').then(r => r.user, err => { if (err.status === 401) return null; throw err }),
  login: (login, password) => request('POST', '/login', { login, password }).then(r => r.user),
  logout: () => request('POST', '/logout', {}),
  changePassword: (current, next) => request('POST', '/me/password', { current, next }),

  // The projects and their variants.
  projects: () => request('GET', '/projects').then(r => r.projects ?? []),
  createProject: (body) => request('POST', '/projects', withDocument(body)),
  patchProject: (id, body) => request('PATCH', `/projects/${enc(id)}`, body),
  deleteProject: (id) => request('DELETE', `/projects/${enc(id)}`),
  /** A template copied as a project of one's own: { project, projectId, variantId, revisionId, timetables }. */
  copyProject: (id, body) => request('POST', `/projects/${enc(id)}/copy`, body),
  branch: (projectId, body) => request('POST', `/projects/${enc(projectId)}/variants`, body),
  patchVariant: (id, body) => request('PATCH', `/variants/${enc(id)}`, body),
  /** A variant's head: { variant, revision, payload } — the payload as the record it holds. */
  head: (variantId) => request('GET', `/variants/${enc(variantId)}/head`)
    .then(r => ({ ...r, payload: parseProjectsPayload(r.payload).projects[0] })),
  members: (projectId) => request('GET', `/projects/${enc(projectId)}/members`),
  addMember: (projectId, userId) => request('POST', `/projects/${enc(projectId)}/members`, { userId }),
  removeMember: (projectId, userId) => request('DELETE', `/projects/${enc(projectId)}/members/${enc(userId)}`),
  searchUsers: (q) => request('GET', `/users?q=${enc(q)}`),
  uploadImage: (mime, data) => request('PUT', '/blobs', { mime, data }),
  /** A project's timetables, for its file of them: { timetables, mayEdit }. */
  timetables: (projectId) => request('GET', `/projects/${enc(projectId)}/timetables`),
  /** Timetables ({ name, data }) of a file added to a project, all or none: { timetables }. */
  importTimetables: (projectId, timetables) => request('POST', `/projects/${enc(projectId)}/timetables/import`, { timetables }),

  // The project's point clouds, as far as the start page deals with them: in
  // and out of its container.
  /** The project's clouds: { clouds, mayEdit }. */
  clouds: (projectId) => request('GET', `/projects/${enc(projectId)}/clouds`),
  createCloud: (projectId, body) => request('POST', `/projects/${enc(projectId)}/clouds`, body),
  completeCloud: (projectId, cloudId) => request('POST', `/projects/${enc(projectId)}/clouds/${enc(cloudId)}/complete`),
  deleteCloud: (projectId, cloudId) => request('DELETE', `/projects/${enc(projectId)}/clouds/${enc(cloudId)}`),
  /** In the browser's local version: a cloud the page prepared, with what its row then says of its levels (decision 0030). */
  cloudReady: (projectId, cloudId, ready) => request('POST', `/projects/${enc(projectId)}/clouds/${enc(cloudId)}/ready`, ready),
  /** A transformation of a cloud, `{ matrix, crs }`, in force from now on. */
  addCloudTransform: (projectId, cloudId, body) => request('POST', `/projects/${enc(projectId)}/clouds/${enc(cloudId)}/transforms`, body),
  /** A piece of a cloud's file at `offset`, with its SHA-256: { received }, the server's mark (also where it already had it). */
  async uploadCloudPiece(projectId, cloudId, offset, bytes, sha256) {
    let res
    try {
      res = await fetch(`${BASE}/projects/${enc(projectId)}/clouds/${enc(cloudId)}/raw?offset=${offset}`, {
        method: 'PUT', credentials: 'same-origin', body: bytes,
        headers: { 'content-type': 'application/octet-stream', 'x-olt-upload': '1', 'x-olt-sha256': sha256, accept: 'application/json' },
      })
    } catch {
      throw new ApiError(0, 'offline')
    }
    const data = await res.json().catch(() => ({}))
    if (res.ok) return data
    if (res.status === 409 && Number.isInteger(data.received)) return { received: data.received }
    throw new ApiError(res.status, data.error ?? 'generic')
  },
  /**
   * The project's container with its clouds, asked of the server with `file`
   * (rail-across-1.0) — the clouds as their LAZ export files, or `compressed`
   * as Draco. Its jobs make it: { container: { id, status: 'queued', clouds, encoding } }.
   */
  makeContainer: (projectId, body) => request('POST', `/projects/${enc(projectId)}/container`, body),
  /** How far a container asked for is: { container: { status, progress, bytes, error } }. */
  container: (projectId, id) => request('GET', `/projects/${enc(projectId)}/container/${enc(id)}`),
  /** Where a made container is downloaded from, saved under `name`. */
  containerUrl: (projectId, id, name) => `${BASE}/projects/${enc(projectId)}/container/${enc(id)}/file?name=${enc(name)}`,

  // The user administration (admins only).
  users: () => request('GET', '/admin/users').then(r => r.users ?? []),
  createUser: (body) => request('POST', '/admin/users', body),
  patchUser: (id, body) => request('PATCH', `/admin/users/${enc(id)}`, body),
  cloudAdmin: () => request('GET', '/admin/clouds'),
  /** Where the browser downloads the whole database from, a copy made then (admins only). */
  backupUrl: () => `${BASE}/admin/backup`,
}

/** A picture the server keeps, by its hash. */
export const blobUrl = (hash) => (hash ? `${BASE}/blobs/${enc(hash)}` : null)
