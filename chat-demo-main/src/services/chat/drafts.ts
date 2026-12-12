import { create } from 'zustand'
import type { TranslationMessage } from '../../i18n/index.js'
import { createId } from '../../utils/id.js'
import {
  cancelUpload,
  isImage,
  resolveMimeType,
  reuseUploadedAttachment,
  uploadAttachment,
  validateFiles,
  type UploadTask,
} from '../attachments.js'
import type { FileAttachment } from './types.js'

export type DraftAttachment = {
  /** 本地标识，也是 IndexedDB 原件与上传任务的 key */
  id: string
  file: File
  isImage: boolean
  previewUrl: string | null
}

export type Draft = { text: string; attachments: DraftAttachment[] }

export const EMPTY_DRAFT: Draft = { text: '', attachments: [] }

/** 新对话草稿仅存于内存。普通用 null，无痕用独立符号，已有会话用 ID。 */
export const PRIVATE_DRAFT = Symbol('incognito')
export type DraftKey = string | null | typeof PRIVATE_DRAFT

export const useDrafts = create<{ drafts: Map<DraftKey, Draft> }>(() => ({
  drafts: new Map(),
}))

export const getDraft = (sessionId: DraftKey): Draft =>
  useDrafts.getState().drafts.get(sessionId) ?? EMPTY_DRAFT

export const hasDraft = ({ text, attachments }: Draft) => text.length > 0 || attachments.length > 0

const updateDraft = (sessionId: DraftKey, update: (draft: Draft) => Draft) =>
  useDrafts.setState((state) => {
    const draft = update(state.drafts.get(sessionId) ?? EMPTY_DRAFT)
    const drafts = new Map(state.drafts)
    if (hasDraft(draft)) {
      drafts.set(sessionId, draft)
    } else {
      drafts.delete(sessionId)
    }
    return { drafts }
  })

export const setDraftText = (sessionId: DraftKey, text: string) =>
  updateDraft(sessionId, (draft) => ({ ...draft, text }))

const upload = (attachment: DraftAttachment, apiKey: string) => {
  // 上传任务负责记录错误，输入框的附件卡片展示失败及重试入口。
  void uploadAttachment(
    apiKey,
    attachment.id,
    attachment.file,
    attachment.file.name,
    attachment.isImage
  ).catch(() => {})
}

/** 拒绝后恢复原始输入，避免覆盖生成期间新写的草稿。 */
export const restoreSentDraft = (sessionId: string, submitted: Draft) => {
  if (!hasDraft(getDraft(sessionId))) {
    updateDraft(sessionId, () => ({
      text: submitted.text,
      attachments: submitted.attachments.map((attachment) => ({
        ...attachment,
        previewUrl: attachment.isImage ? URL.createObjectURL(attachment.file) : null,
      })),
    }))
  }
}

/** 撤回上一轮后恢复提问文字和附件到输入框；若输入框已有未发草稿则保留并合并。 */
export const restoreRecalledDraft = (sessionId: string, recalled: Draft) => {
  updateDraft(sessionId, (existing) => {
    if (!hasDraft(existing)) {
      return recalled
    }
    const text =
      recalled.text && existing.text
        ? `${recalled.text}\n\n${existing.text}`
        : recalled.text || existing.text
    return {
      text,
      attachments: [...recalled.attachments, ...existing.attachments],
    }
  })
}

/** 根据本地原件还原历史附件，通常可直接复用已上传的服务端文件。 */
export const makeMessageDraft = (
  text: string,
  files: { metadata: FileAttachment; blob: Blob }[],
  apiKey: string
): Draft => ({
  text,
  attachments: files.map(({ metadata, blob }) => {
    const file = new File([blob], metadata.name, { type: metadata.mimeType || blob.type })
    const attachment = {
      id: createId(),
      file,
      isImage: metadata.isImage,
      previewUrl: metadata.isImage ? URL.createObjectURL(file) : null,
    }
    if (metadata.serverId) {
      reuseUploadedAttachment(attachment.id, metadata.serverId, metadata.imageSizeChecked)
    } else {
      upload(attachment, apiKey)
    }
    return attachment
  }),
})

/** 同时移交草稿和预览，不触发取消上传。 */
export const transferDraft = (source: string, destination: DraftKey, draft: Draft) =>
  useDrafts.setState((state) => {
    const drafts = new Map(state.drafts)
    if (drafts.get(source) === draft) {
      drafts.delete(source)
    }
    drafts.set(destination, draft)
    return { drafts }
  })

/** 整批校验通过后才创建预览和开始上传。 */
export const addDraftFiles = (
  sessionId: DraftKey,
  files: File[],
  apiKey: string
): TranslationMessage | null => {
  if (files.length === 0) {
    return null
  }
  const error = validateFiles(files, getDraft(sessionId).attachments.length)
  if (error) {
    return error
  }
  const added = files.map((file): DraftAttachment => {
    const image = isImage(resolveMimeType(file))
    return {
      id: createId(),
      file,
      isImage: image,
      previewUrl: image ? URL.createObjectURL(file) : null,
    }
  })
  updateDraft(sessionId, (draft) => ({ ...draft, attachments: [...draft.attachments, ...added] }))
  added.forEach((attachment) => upload(attachment, apiKey))
  return null
}

export const retryDraftAttachment = (sessionId: DraftKey, attachmentId: string, apiKey: string) => {
  const attachment = getDraft(sessionId).attachments.find((item) => item.id === attachmentId)
  if (attachment) {
    upload(attachment, apiKey)
  }
}

export const uploadedFile = (task: UploadTask | undefined) =>
  task?.status === 'done' && task.serverId ? task : null

export const prepareDraftMessage = (draft: Draft, tasks: Record<string, UploadTask>) => {
  const text = draft.text.trim()
  if (!text && draft.attachments.length === 0) {
    return null
  }
  const files: (FileAttachment & { serverId: string; blob: Blob })[] = []
  for (const attachment of draft.attachments) {
    const task = uploadedFile(tasks[attachment.id])
    if (!task) {
      return null
    }
    files.push({
      id: attachment.id,
      serverId: task.serverId,
      imageSizeChecked: task.imageSizeChecked,
      name: attachment.file.name,
      size: attachment.file.size,
      isImage: attachment.isImage,
      mimeType: resolveMimeType(attachment.file),
      blob: attachment.file,
    })
  }
  return { text, files }
}

const releaseAttachment = (attachment: DraftAttachment, cancel: boolean) => {
  if (cancel) {
    cancelUpload(attachment.id)
  }
  if (attachment.previewUrl) {
    URL.revokeObjectURL(attachment.previewUrl)
  }
}

export const removeDraftAttachment = (sessionId: DraftKey, attachmentId: string) => {
  const attachment = getDraft(sessionId).attachments.find((item) => item.id === attachmentId)
  if (!attachment) {
    return
  }
  releaseAttachment(attachment, true)
  updateDraft(sessionId, (draft) => ({
    ...draft,
    attachments: draft.attachments.filter((item) => item.id !== attachmentId),
  }))
}

/** 发送成功后原件与 serverId 已交给会话，释放预览但保留上传完成态。 */
/** 发送后会话接管上传结果，仅释放预览；删除草稿时同时取消上传。 */
export const clearDraft = (key: DraftKey, cancelUploads = true) => {
  const draft = getDraft(key)
  if (draft === EMPTY_DRAFT) {
    return
  }
  draft.attachments.forEach((attachment) => releaseAttachment(attachment, cancelUploads))
  updateDraft(key, () => EMPTY_DRAFT)
}

export const clearAllDrafts = () => {
  for (const draft of useDrafts.getState().drafts.values()) {
    draft.attachments.forEach((attachment) => releaseAttachment(attachment, true))
  }
  useDrafts.setState({ drafts: new Map() })
}
