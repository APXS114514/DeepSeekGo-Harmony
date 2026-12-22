import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { useTranslate } from '../../i18n/index.js'
import { renderShareImage, type ShareContent, type ShareFormat } from '../../services/chat/share.js'
import {
  DeviceStatus,
  shareDeviceContent,
  shareNearby,
  useDeviceFeatures,
} from '../../services/harmony.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import styles from './ShareDialog.module.css'

let shareSerial = 0
const useShare = create<{ content: ShareContent | null; serial: number }>(() => ({
  content: null,
  serial: 0,
}))
export const openShare = (content: ShareContent) =>
  useShare.setState({ content, serial: ++shareSerial })
export const closeShare = () => useShare.setState({ content: null })

const SharePreview = ({ content }: { content: ShareContent }) => {
  const t = useTranslate()
  const [format, setFormat] = useState<ShareFormat>('text')
  const knock = useDeviceFeatures((s) => s.knockShare)
  const gesture = useDeviceFeatures((s) => s.gestureShare)
  const [method, setMethod] = useState<'system' | 'knock' | 'gesture'>('system')
  const [ready, setReady] = useState(false)
  const transfer = useRef<AbortController | null>(null)
  const nearby = method !== 'system'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<
    'shareFailed' | 'shareImageTooLong' | 'shareTooLarge' | 'shareNearbyUnavailable' | null
  >(null)
  const active = useRef(true)
  const sending = useRef(false)
  useEffect(() => {
    active.current = true
    const hide = () => {
      if (document.visibilityState !== 'visible') {
        transfer.current?.abort()
      }
    }
    document.addEventListener('visibilitychange', hide)
    return () => {
      active.current = false
      transfer.current?.abort()
      document.removeEventListener('visibilitychange', hide)
    }
  }, [])

  useEffect(() => {
    if ((method === 'knock' && !knock) || (method === 'gesture' && !gesture)) {
      transfer.current?.abort()
      setMethod('system')
    }
  }, [knock, gesture, method])

  const send = async () => {
    if (sending.current) {
      return
    }
    sending.current = true
    const controller = new AbortController()
    if (nearby) {
      transfer.current = controller
    }
    setReady(false)
    setBusy(true)
    setError(null)
    try {
      let data: ArrayBuffer
      if (format === 'image') {
        const image = await renderShareImage(content.text)
        if (!active.current || controller.signal.aborted) {
          return
        }
        if (!image) {
          setError('shareImageTooLong')
          return
        }
        data = await image.arrayBuffer()
      } else {
        data = new TextEncoder().encode(content[format]).buffer
      }
      if (!active.current || controller.signal.aborted) {
        return
      }
      const status =
        method === 'system'
          ? await shareDeviceContent(format, data)
          : await shareNearby(method, format, data, controller.signal, () => setReady(true))
      if (!active.current || controller.signal.aborted) {
        return
      }
      if (status === DeviceStatus.ok) {
        closeShare()
      } else if (nearby && status === DeviceStatus.unsupported) {
        setError('shareNearbyUnavailable')
      } else if (status !== DeviceStatus.cancelled) {
        setError(status === DeviceStatus.tooLarge ? 'shareTooLarge' : 'shareFailed')
      }
    } catch {
      if (active.current) {
        setError('shareFailed')
      }
    } finally {
      sending.current = false
      transfer.current = null
      if (active.current) {
        setReady(false)
        setBusy(false)
      }
    }
  }

  return (
    <Modal
      title={t('sharePreview')}
      closable={!busy || nearby}
      className={styles.dialog}
      mainClassName={styles.main}
      onClose={() => {
        if (!busy || nearby) {
          transfer.current?.abort()
          closeShare()
        }
      }}
      footer={
        busy && nearby ? (
          <Button variant="outlined" data-glass="capsule" onClick={() => transfer.current?.abort()}>
            {t('cancel')}
          </Button>
        ) : (
          <Button variant="primary" data-glass="accent" disabled={busy} onClick={() => void send()}>
            {t(nearby ? 'shareNearbyStart' : 'shareAction')}
          </Button>
        )
      }
    >
      {(knock || gesture) && (
        <label className={styles.format}>
          {t('shareMethod')}
          <select
            data-glass="capsule"
            value={method}
            disabled={busy}
            onChange={(event) => {
              const next = event.currentTarget.value
              if (next === 'system' || next === 'knock' || next === 'gesture') {
                setMethod(next)
                setError(null)
              }
            }}
          >
            <option value="system">{t('shareSystem')}</option>
            {knock && <option value="knock">{t('shareKnock')}</option>}
            {gesture && <option value="gesture">{t('shareGesture')}</option>}
          </select>
        </label>
      )}
      <label className={styles.format}>
        {t('shareFormat')}
        <select
          data-glass="capsule"
          value={format}
          disabled={busy}
          onChange={(event) => {
            const next = event.currentTarget.value
            if (next === 'text' || next === 'markdown' || next === 'image') {
              setFormat(next)
              setError(null)
            }
          }}
        >
          <option value="text">{t('shareText')}</option>
          <option value="markdown">Markdown</option>
          <option value="image">{t('shareImage')}</option>
        </select>
      </label>
      {nearby && (
        <p className={styles.hint} role="status">
          {busy
            ? ready
              ? t(method === 'gesture' ? 'shareGestureReady' : 'shareKnockReady')
              : t('sharePreparing')
            : t('shareNearbyHint', {
                file: format === 'image' ? 'PNG' : format === 'markdown' ? 'MD' : 'TXT',
              })}
        </p>
      )}
      <pre className={styles.preview} tabIndex={0} aria-label={t('sharePreviewBody')}>
        {format === 'markdown' ? content.markdown : content.text}
      </pre>
      {error ? <p role="alert">{t(error)}</p> : null}
    </Modal>
  )
}

export const ShareDialog = () => {
  const content = useShare((state) => state.content)
  const serial = useShare((state) => state.serial)
  return content ? <SharePreview key={serial} content={content} /> : null
}
