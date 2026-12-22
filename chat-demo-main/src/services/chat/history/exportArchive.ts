import { getOrganizer } from '../organizer.js'
import type { BackupOptions } from '../backup.js'
import { backupProfile } from './profile.js'
import * as db from '../db.js'
import type { Session } from '../types.js'
import { EXPORT_FORMAT_VERSION, type Manifest, type SessionIndexEntry } from './format.js'
import { INDEX_PATH, MANIFEST_PATH, USER_PATH, imagePath, sessionPath } from './paths.js'
import { toIndexEntry, toSessionFile } from './toArchive.js'
import { writeArchive } from './zipWriter.js'

const json = (value: unknown) => new Blob([JSON.stringify(value)], { type: 'application/json' })

/**
 * 按导出格式生成 ZIP：manifest → 全部会话 JSON → index → 全部图片。user.json 只保存文件夹和用户明确选择的个性化信息。
 * 默认只写出图片原件，可选文档原件。
 */
export const exportArchive = async (
  sessions: Iterable<Session> | AsyncIterable<Session>,
  loadFile: (sessionId: string, id: string) => Promise<Blob | undefined> = (_, id) =>
    db.loadFile(id),
  options: BackupOptions = {}
): Promise<Blob> => {
  const organizer = getOrganizer()
  const manifest: Manifest = { export_format_version: EXPORT_FORMAT_VERSION, deepseek_go: 1 }
  const entries = [{ name: MANIFEST_PATH, blob: json(manifest) }]
  entries.push({
    name: USER_PATH,
    blob: json({
      folders: organizer.folders,
      ...(options.profile ? { profile: backupProfile() } : {}),
    }),
  })
  const fileEntries: { name: string; blob: Blob }[] = []
  const index: SessionIndexEntry[] = []
  const originals = new Map<string, Blob | undefined>()
  for await (const session of sessions) {
    for (const message of session.messages) {
      if (message.role === 'user') {
        for (const file of message.files) {
          if ((file.isImage || options.documents) && !originals.has(file.id)) {
            originals.set(file.id, await loadFile(session.id, file.id))
          }
        }
      }
    }
    const files = new Map<string, Blob>()
    const data = toSessionFile(
      session,
      ({ id, name, isImage }) => {
        const blob = originals.get(id)
        if (!blob || (!isImage && !options.documents)) {
          return null
        }
        const path = imagePath(session.id, id, name)
        files.set(path, blob)
        return path
      },
      organizer
    )
    entries.push({ name: sessionPath(session.id), blob: json(data) })
    for (const [name, blob] of files) {
      fileEntries.push({ name, blob })
    }
    index.push(toIndexEntry(data))
  }
  entries.push({ name: INDEX_PATH, blob: json(index) })
  return writeArchive(entries.concat(fileEntries), options.limit)
}
