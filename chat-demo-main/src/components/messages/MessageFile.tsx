import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { getFileExt, useUploads } from '../../services/attachments.js'
import { loadFile } from '../../services/chat/db.js'
import type { FileAttachment } from '../../services/chat/types.js'
import { DeviceStatus, saveDeviceFile, useDeviceFeatures } from '../../services/harmony.js'
import { IconPhotoErrorFill20, IconRefreshOutline16 } from '../base/icons.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { Tooltip } from '../base/Tooltip.js'
import { FileCard } from '../files/FileCard.js'
import styles from './MessageFile.module.css'

const ACTIVE_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/xml',
  'application/xml',
  'text/javascript',
  'application/javascript',
])

const ACTIVE_EXTS = new Set(['html', 'htm', 'xhtml', 'xht', 'svg', 'svgz', 'xml'])

const isActiveContent = (name: string, mimeType: string) => {
  const mime = mimeType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  return ACTIVE_MIMES.has(mime) || ACTIVE_EXTS.has(getFileExt(name))
}

/** HTML / SVG 等活动类型禁止直接导航到同源 blob: 标签页，改为以二进制流触发下载。 */
const downloadBlobSafely = (blob: Blob, name: string) => {
  const safeBlob = new Blob([blob], { type: 'application/octet-stream' })
  const objectUrl = URL.createObjectURL(safeBlob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = name || 'attachment'
  anchor.rel = 'noreferrer'
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
}

type LoadedFile = { id: string; url: string | null; blob: Blob | null }

/** 原件从 IndexedDB 读出并生成本地地址；undefined 表示加载中，null 表示原件缺失。 */
const useFileAsset = (id: string) => {
  const [fileAsset, setFileAsset] = useState<LoadedFile | null>(null)
  useEffect(() => {
    let objectUrl: string | null = null
    let cancelled = false
    loadFile(id)
      .then((blob) => {
        if (!cancelled) {
          objectUrl = blob ? URL.createObjectURL(blob) : null
          setFileAsset({ id, url: objectUrl, blob: blob ?? null })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFileAsset({ id, url: null, blob: null })
        }
      })
    return () => {
      cancelled = true
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [id])
  return fileAsset?.id === id ? fileAsset : undefined
}

/** 历史或失效附件的补传状态：只在还没有 serverId 时显示 */
const useUploadState = (file: FileAttachment) =>
  useUploads((state) => {
    if (file.serverId) {
      return null
    }
    const task = state.tasks[file.id]
    return task?.status === 'uploading' || task?.status === 'error' ? task : null
  })

/**
 * 消息里的附件：
 * - 图片：纯图片显示 120×120 缩略图，与文件混排时为 64×64；上传中显示 loading 蒙层，
 *   上传失败显示品牌色描边 + 中心重试图标（可重试）或 photo-error 图标（不可重试）。
 * - 文件：显示文件卡片。
 */
export const MessageFile = ({
  file,
  onRetry,
}: {
  file: FileAttachment
  /** 本条消息补传失败且可重试时提供 */
  onRetry: (() => void) | null
}) => {
  const t = useTranslate()
  const asset = useFileAsset(file.id)
  const url = asset ? asset.url : undefined
  const blob = asset?.blob ?? null
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const savingRef = useRef(false)
  const canDeviceSave = useDeviceFeatures((state) => state.save)
  const upload = useUploadState(file)
  const uploading = upload?.status === 'uploading'
  const failed = upload?.status === 'error'
  const retryable = failed && upload.retryable
  const errorText = failed ? t(upload.error.key, upload.error.params) : undefined

  const retry = retryable ? onRetry : null
  const active = isActiveContent(file.name, blob?.type || file.mimeType)

  if (file.isImage && url !== null) {
    const preview = url ? (
      failedUrl === url ? (
        <span className={styles.failedIcon} role="img" aria-label={file.name}>
          <IconPhotoErrorFill20 />
        </span>
      ) : (
        <img src={url} alt={file.name} onError={() => setFailedUrl(url)} />
      )
    ) : null

    // 上传中：本地原件已在 IndexedDB，先垫在蒙层下显示，避免只有一块灰色占位
    if (uploading) {
      return (
        <div className={clsx(styles.image, styles.imageThumb)} title={file.name}>
          {preview}
          <div className={styles.overlay}>
            <span className={styles.spinner} />
          </div>
        </div>
      )
    }

    // 「上传失败」只显示状态，其余原因写在图片底部的渐变上
    const reason =
      errorText && errorText !== t('uploadFileStatusFailed') ? (
        <span className={styles.reason}>{errorText}</span>
      ) : null

    // 上传失败不可重试：保留缩略图，底部渐变显示原因
    if (failed && !retry) {
      return (
        <div
          className={clsx(styles.image, styles.imageThumb)}
          title={errorText}
          aria-label={errorText}
        >
          {preview ?? (
            <span className={styles.failedIcon}>
              <IconPhotoErrorFill20 />
            </span>
          )}
          {reason}
        </div>
      )
    }

    // 上传失败可重试：缩略图 + 红色描边 + 蒙层重试图标，原因在底部
    if (failed && retry) {
      const retryLabel = t('uploadRetry', { message: errorText ?? t('uploadFileStatusFailed') })
      return (
        <Tooltip content={retryLabel}>
          <button
            type="button"
            className={clsx(styles.image, styles.imageThumb, styles.retryImage)}
            aria-label={retryLabel}
            onClick={retry}
          >
            {preview}
            <div className={clsx(styles.overlay, styles.retryOverlay)}>
              <IconRefreshOutline16 />
            </div>
            {reason}
          </button>
        </Tooltip>
      )
    }

    // 正常态：鸿蒙端和活动类型图片使用应用内弹窗预览，避免 ArkWeb 拦截或同源 blob 执行脚本
    if (!url) {
      return <div className={styles.image} />
    }
    if (__HARMONY_APP__ || active) {
      return (
        <>
          <button
            type="button"
            className={clsx(styles.image, styles.imageThumb)}
            title={file.name}
            aria-label={file.name}
            onClick={() => setPreviewOpen(true)}
          >
            {preview}
          </button>
          {previewOpen ? (
            <Modal
              title={file.name}
              closable
              className={styles.previewModal}
              mainClassName={styles.previewMain}
              onClose={() => setPreviewOpen(false)}
            >
              <img className={styles.previewImage} src={url} alt={file.name} />
            </Modal>
          ) : null}
        </>
      )
    }
    return (
      <a
        className={clsx(styles.image, styles.imageThumb)}
        href={url}
        target="_blank"
        rel="noreferrer"
        title={file.name}
      >
        {preview}
      </a>
    )
  }

  const openDocument =
    url && blob && !upload
      ? __HARMONY_APP__
        ? canDeviceSave
          ? async () => {
              if (savingRef.current) {
                return
              }
              savingRef.current = true
              const status = await saveDeviceFile(file.name, blob)
              savingRef.current = false
              if (status !== DeviceStatus.cancelled) {
                showToast({ key: status === DeviceStatus.ok ? 'harmonySaveDone' : 'harmonySaveFailed' })
              }
            }
          : undefined
        : () => {
            if (active) {
              downloadBlobSafely(blob, file.name)
            } else {
              window.open(url, '_blank', 'noreferrer')
            }
          }
      : undefined

  return (
    <FileCard
      name={file.name}
      size={file.size}
      status={uploading ? 'uploading' : failed ? 'error' : 'done'}
      error={errorText}
      onRetry={retry ?? undefined}
      onOpen={openDocument}
    />
  )
}
