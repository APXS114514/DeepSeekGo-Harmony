import { create } from 'zustand'
import type { Session } from './types.js'
import { showToast } from '../../components/base/toastState.js'

/** 只记 ID 和文件夹名，收藏正文仍从会话读取，避免复制或保留已删除的内容。 */
export type Organizer = {
  pinned: string[]
  folders: string[]
  assigned: Record<string, string>
  favorites: Record<string, string[]>
}

const key = 'chat-demo:organizer'
const empty = (): Organizer => ({ pinned: [], folders: [], assigned: {}, favorites: {} })

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((s): s is string => typeof s === 'string' && s.length > 0))]
    : []

const normalize = (input: Partial<Organizer> | null): Organizer => {
  if (!input || typeof input !== 'object') {
    return empty()
  }
  const folders = strings(input.folders).filter((name) => name.trim() && name.length <= 60)
  const known = new Set(folders)
  return {
    pinned: strings(input.pinned),
    folders,
    assigned: Object.fromEntries(
      Object.entries(input.assigned ?? {}).filter(([, name]) => known.has(name))
    ),
    favorites: Object.fromEntries(
      Object.entries(input.favorites ?? {})
        .map(([id, items]) => [id, strings(items)] as const)
        .filter(([, items]) => items.length > 0)
    ),
  }
}

const read = (): Organizer => {
  try {
    return normalize(JSON.parse(localStorage.getItem(key) ?? 'null'))
  } catch {
    return empty()
  }
}

export const useOrganizer = create<Organizer>(() => read())
export const getOrganizer = useOrganizer.getState

const save = (patch: Partial<Organizer>) => {
  const next = { ...getOrganizer(), ...patch }
  useOrganizer.setState(next)
  try {
    localStorage.setItem(key, JSON.stringify(next))
  } catch {
    showToast({ key: 'organizerSaveFailed', type: 'error' })
  }
}

export const restoreOrganizer = (value: Organizer, mode: 'merge' | 'replace') => {
  const incoming = normalize(value)
  const current = getOrganizer()
  save(
    mode === 'replace'
      ? incoming
      : {
          pinned: [...new Set([...current.pinned, ...incoming.pinned])],
          folders: [...new Set([...current.folders, ...incoming.folders])],
          assigned: { ...current.assigned, ...incoming.assigned },
          favorites: { ...current.favorites, ...incoming.favorites },
        }
  )
}

export const removeOrganizerSessions = (ids: string[]) => {
  const { pinned, assigned, favorites } = getOrganizer()
  const removed = new Set(ids)
  const retained = ([id]: [string, unknown]) => !removed.has(id)
  save({
    pinned: pinned.filter((id) => !removed.has(id)),
    assigned: Object.fromEntries(Object.entries(assigned).filter(retained)),
    favorites: Object.fromEntries(Object.entries(favorites).filter(retained)),
  })
}

export const togglePin = (id: string) => {
  const { pinned } = getOrganizer()
  save({ pinned: pinned.includes(id) ? pinned.filter((item) => item !== id) : [id, ...pinned] })
}

export const moveChats = (ids: string[], folder: string) => {
  const { folders, assigned } = getOrganizer()
  const next = new Map(Object.entries(assigned))
  const name = folder.trim()
  if (name.length > 60) {
    return
  }
  for (const id of ids) {
    if (name) {
      next.set(id, name)
    } else {
      next.delete(id)
    }
  }
  save({
    folders: !name || folders.includes(name) ? folders : [...folders, name],
    assigned: Object.fromEntries(next),
  })
}

export const removeFolder = (folder: string) => {
  const { folders, assigned } = getOrganizer()
  save({
    folders: folders.filter((name) => name !== folder),
    assigned: Object.fromEntries(Object.entries(assigned).filter(([, name]) => name !== folder)),
  })
}

const setFavorites = (sessionId: string, items: string[]) => {
  const favorites = new Map(Object.entries(getOrganizer().favorites))
  if (items.length) {
    favorites.set(sessionId, items)
  } else {
    favorites.delete(sessionId)
  }
  save({ favorites: Object.fromEntries(favorites) })
}

export const favoriteIds = (data: Pick<Organizer, 'favorites'>, id: string) =>
  Object.hasOwn(data.favorites, id) ? data.favorites[id] : []

export const toggleFavorite = (sessionId: string, messageId: string) => {
  const ids = favoriteIds(getOrganizer(), sessionId)
  setFavorites(
    sessionId,
    ids.includes(messageId) ? ids.filter((id) => id !== messageId) : [messageId, ...ids]
  )
}

export const pruneFavorites = (session: Session) => {
  const ids = favoriteIds(getOrganizer(), session.id)
  if (!ids.length) {
    return
  }
  const retained = new Set(session.messages.map((message) => message.id))
  setFavorites(
    session.id,
    ids.filter((id) => retained.has(id))
  )
}
