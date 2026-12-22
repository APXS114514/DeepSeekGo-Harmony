import clsx from 'clsx'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  IconCameraOutline16,
  IconGlobeLanguageOutline14,
  IconKeyboardOutline16,
  IconMicOutline16,
  IconPaperclipOutline16,
  IconPhotoOutline16,
  IconSendOutline16,
  IconStopFill16,
  IconThinkOutline14,
} from '../base/icons.js'
import { setSearch, setThinking, useSettings } from '../../services/settings.js'
import { useIsMobile } from '../../app/viewport.js'
import {
  carryDraftToNewChat,
  sendMessage,
  stopReply,
  useChatStore,
} from '../../services/chat/store.js'
import { getVisibleMessages } from '../../services/chat/branches.js'
import {
  CHAT_SYSTEM_PROMPT,
  estimateContext,
  getHistoryContext,
  matchesRejectedDraft,
  textTokens,
} from '../../services/chat/context.js'
import { getProactiveChartSystemPrompt } from '../../services/localInfo.js'
import { buildSystemPrompt, usePersonalization } from '../../services/personalization.js'
import {
  addDraftFiles,
  EMPTY_DRAFT,
  getDraft,
  hasDraft,
  PRIVATE_DRAFT,
  uploadedFile,
  removeDraftAttachment,
  retryDraftAttachment,
  setDraftText,
  useDrafts,
} from '../../services/chat/drafts.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import {
  chooseDeviceToolsSheet,
  DeviceStatus,
  scanDeviceDocument,
  triggerDeviceHaptic,
  useDeviceFeatures,
} from '../../services/harmony.js'
import { IconButton } from '../base/IconButton.js'
import { Menu } from '../base/Menu.js'
import { Tooltip } from '../base/Tooltip.js'
import { ensureApiKey } from '../settings/settingsDialogState.js'
import { DragMask, useFileDrop } from './DragMask.js'
import { showToast } from '../base/toastState.js'
import { ACCEPT, useUploads } from '../../services/attachments.js'
import { DraftAttachments } from './DraftAttachments.js'
import { ContextNotice } from './ContextNotice.js'
import { useVoiceInput } from './useVoiceInput.js'
import { useHarmonyVoiceInput } from './useHarmonyVoiceInput.js'
import { useScanText } from './useScanText.js'
import { clearComposerAction, useComposerAction } from './composerAction.js'
import { VoiceButton } from './VoiceButton.js'
import { HoldToSpeak } from './HoldToSpeak.js'
import { Spectrum } from './Spectrum.js'
import { useTranslate } from '../../i18n/index.js'
import styles from './ChatInput.module.css'

/** 鸿蒙版使用系统离线语音识别，网页版录音后调用转写接口。 */
const useChatVoiceInput = __HARMONY_APP__ ? useHarmonyVoiceInput : useVoiceInput
const EMPTY_CONTEXT = getHistoryContext([])

/** 输入框：自适应高度的文本框 + 文件 + 深度思考与智能搜索开关 + 语音输入 + 发送 / 停止 */
export const ChatInput = memo(function ChatInput({ sessionId }: { sessionId: string | null }) {
  // 切换目标时释放录音、转写和 DOM 状态；文字与附件由草稿服务保留。
  return <Input key={sessionId === null ? 'new' : `session:${sessionId}`} sessionId={sessionId} />
})

const Input = ({ sessionId }: { sessionId: string | null }) => {
  const t = useTranslate()
  const incognito = useChatStore((state) => state.incognito)
  const draftKey = sessionId === null && incognito ? PRIVATE_DRAFT : sessionId
  const draft = useDrafts((state) => state.drafts.get(draftKey) ?? EMPTY_DRAFT)
  const { text, attachments } = draft
  const hasInput = text.trim() !== '' || attachments.length > 0
  const [voiceMode, setVoiceMode] = useState(false)
  const setText = (value: string) => setDraftText(draftKey, value)
  const uploadsReady = useUploads((state) =>
    attachments.every(({ id }) => uploadedFile(state.tasks[id]) !== null)
  )
  const streaming = useChatStore(
    (state) => sessionId !== null && Object.hasOwn(state.streaming, sessionId)
  )
  const session = useChatStore((state) =>
    sessionId !== null && !state.streaming[sessionId] ? state.sessionCache[sessionId] : undefined
  )
  const history = useMemo(
    () => (session ? getHistoryContext(getVisibleMessages(session)) : EMPTY_CONTEXT),
    [session]
  )
  const locale = useSettings((state) => state.locale)
  const proactiveCharts = useSettings((state) => state.proactiveCharts)
  const personalization = usePersonalization()
  const memory = session
    ? session.ephemeral
      ? false
      : (session.memorySnapshot ?? true)
    : !incognito
  const systemTokens = useMemo(() => {
    const extra = proactiveCharts ? getProactiveChartSystemPrompt(locale) : undefined
    return textTokens(buildSystemPrompt(CHAT_SYSTEM_PROMPT, { memory, extra }, personalization))
  }, [personalization, memory, proactiveCharts, locale])
  const thinking = useSettings((state) => state.thinking)
  const search = useSettings((state) => state.search)
  const generation = useSettings((state) => state.generation)
  const estimate = useMemo(
    () => estimateContext(history, draft, systemTokens, thinking, generation.maxTokens),
    [history, draft, systemTokens, thinking, generation.maxTokens]
  )
  const rejectedDraft = matchesRejectedDraft(draft, history.rejected, {
    thinking,
    search,
    generation,
  })
  const showRejected = rejectedDraft || (history.rejected !== null && !hasDraft(draft))
  const attachmentCount = hasDraft(draft)
    ? attachments.length
    : (history.rejected?.question.files.length ?? 0)
  const [carrying, setCarrying] = useState(false)
  const importingHistory = useChatStore((state) => state.importingHistory !== false)
  const isMobile = useIsMobile()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const attachmentMenuRef = useRef<{ open: () => void }>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const draggingSelection = useRef(false)
  const togglesRef = useRef<HTMLDivElement>(null)
  const pendingAction = useComposerAction((state) => state.pending)
  const pendingActionSeq = useComposerAction((state) => state.seq)
  const featuresReady = useDeviceFeatures((state) => state.ready)
  const scanSupported = useDeviceFeatures((state) => state.scan)
  const documentScan = useDeviceFeatures((state) => state.documentScan)
  const remoteImages = useDeviceFeatures((state) => state.remoteImages)
  const scanningDocument = useRef(false)
  const [documentBusy, setDocumentBusy] = useState(false)
  const [remoteBusy, setRemoteBusy] = useState(false)
  const immersiveUi = useDeviceFeatures((state) => state.immersiveUi)
  const immersiveLight = useSettings((state) => state.immersiveLight)
  const activeRef = useRef(true)
  const sheetOpeningRef = useRef(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [attachmentMenuMode, setAttachmentMenuMode] = useState<'attachment' | 'scan'>('attachment')

  useEffect(() => {
    activeRef.current = true
    return () => {
      activeRef.current = false
    }
  }, [])

  useLayoutEffect(() => {
    const toggles = togglesRef.current
    if (!toggles) {
      return
    }

    const updateLabels = () => {
      toggles.classList.remove(styles.collapsedToggles)
      toggles.classList.toggle(styles.collapsedToggles, toggles.scrollWidth > toggles.clientWidth)
    }

    updateLabels()
    const observer = new ResizeObserver(updateLabels)
    observer.observe(toggles)
    return () => observer.disconnect()
  }, [t])

  const acceptFiles = (files: File[]) => {
    if (files.length === 0 || useChatStore.getState().importingHistory || !ensureApiKey()) {
      return
    }
    const error = addDraftFiles(draftKey, files, useSettings.getState().apiKey ?? '')
    if (error) {
      showToast(error)
    }
  }
  const retryFile = useCallback(
    (id: string) => {
      if (!useChatStore.getState().importingHistory && ensureApiKey()) {
        retryDraftAttachment(draftKey, id, useSettings.getState().apiKey ?? '')
      }
    },
    [draftKey]
  )
  const removeFile = useCallback(
    (id: string) => {
      if (!useChatStore.getState().importingHistory) {
        removeDraftAttachment(draftKey, id)
      }
    },
    [draftKey]
  )
  const dragging = useFileDrop(acceptFiles)

  /** 转写或识字结果插入到光标处，并把光标移到插入内容之后 */
  const insertText = (inserted: string) => {
    setVoiceMode(false)
    const textarea = textareaRef.current
    const current = getDraft(draftKey).text
    const start = textarea?.selectionStart ?? current.length
    const end = textarea?.selectionEnd ?? current.length
    setText(current.slice(0, start) + inserted + current.slice(end))
    requestAnimationFrame(() => {
      textarea?.focus({ preventScroll: true })
      textarea?.setSelectionRange(start + inserted.length, start + inserted.length)
    })
  }
  const voice = useChatVoiceInput((transcript) => {
    if (__HARMONY_APP__) {
      const current = getDraft(draftKey).text
      setText(current ? `${current}\n${transcript}` : transcript)
      setVoiceMode(false)
    } else {
      insertText(transcript)
    }
  })
  const holdVoice = 'start' in voice && voice.available && voiceMode && !hasInput && !streaming
  const cancelVoice = voice.cancel
  const recording = voice.status === 'recording'
  const listening = __HARMONY_APP__ && voice.status !== 'idle'
  const openWebScanMenu = useCallback(() => {
    setAttachmentMenuMode('scan')
    attachmentMenuRef.current?.open()
  }, [])
  const scan = useScanText({
    disabled: importingHistory || listening,
    onText: insertText,
    onOpenWebSourceMenu: openWebScanMenu,
  })
  const chooseScanSource = scan.chooseSource

  const scanFrameRef = useRef(0)
  const scanDocumentRef = useRef<() => Promise<void>>()

  useEffect(() => () => cancelAnimationFrame(scanFrameRef.current), [])

  useEffect(() => {
    if (!__HARMONY_APP__ || !pendingAction || !featuresReady || importingHistory) {
      return
    }
    clearComposerAction(pendingActionSeq)
    if (pendingAction === 'voice') {
      if ('start' in voice && voice.available && !streaming) {
        if (!hasInput) {
          textareaRef.current?.blur()
          setVoiceMode(true)
        }
      } else if (!voice.available) {
        showToast({ key: 'shortcutVoiceUnavailable' })
      }
    } else if (pendingAction === 'scan-document') {
      if (documentScan) {
        void scanDocumentRef.current?.()
      } else {
        showToast({ key: 'shortcutDocumentUnavailable' })
      }
    } else if (pendingAction === 'scan') {
      if (scanSupported) {
        cancelAnimationFrame(scanFrameRef.current)
        scanFrameRef.current = requestAnimationFrame(() => {
          scanFrameRef.current = 0
          void chooseScanSource()
        })
      } else {
        showToast({ key: 'shortcutScanUnavailable' })
      }
    }
  }, [
    chooseScanSource,
    documentScan,
    featuresReady,
    hasInput,
    importingHistory,
    pendingAction,
    pendingActionSeq,
    scanSupported,
    streaming,
    voice,
  ])

  useEffect(() => {
    if (voiceMode && (hasInput || streaming || !voice.available)) {
      cancelVoice()
      setVoiceMode(false)
    }
  }, [cancelVoice, hasInput, streaming, voice.available, voiceMode])

  // 欢迎页导入后会话 ID 不变，不能依赖卸载取消语音；订阅开始事件也覆盖快速完成的导入。
  useEffect(
    () =>
      useChatStore.subscribe((state, previous) => {
        if (state.importingHistory && !previous.importingHistory) {
          cancelVoice()
        }
      }),
    [cancelVoice]
  )

  // 移动端录音时用频谱替代输入框内容；鸿蒙版改为实时显示识别文字

  // 排队、上传中或上传失败的附件都留在输入框，全部上传成功后才能发送
  const canSend =
    !importingHistory &&
    !streaming &&
    !rejectedDraft &&
    !carrying &&
    voice.status === 'idle' &&
    hasInput &&
    uploadsReady

  const carryingRef = useRef(false)
  const carryDraft = async () => {
    if (sessionId === null || carryingRef.current) {
      return
    }
    carryingRef.current = true
    setCarrying(true)
    try {
      if (!(await carryDraftToNewChat(sessionId))) {
        showToast({ key: 'contextCarryFailed' })
      }
    } finally {
      carryingRef.current = false
      if (activeRef.current) {
        setCarrying(false)
      }
    }
  }

  const hasAttachmentMenu = __HARMONY_APP__ && (scanSupported || documentScan || remoteImages)
  const busy = scan.busy || documentBusy
  const scanDocument = async (remote = false) => {
    if (
      !(remote ? remoteImages : documentScan) ||
      scanningDocument.current ||
      scan.isBusy() ||
      listening ||
      importingHistory ||
      !ensureApiKey()
    ) {
      return
    }
    const key = useSettings.getState().apiKey
    scanningDocument.current = true
    setDocumentBusy(true)
    setRemoteBusy(remote)
    try {
      const { status, files } = await scanDeviceDocument(
        remote
          ? {
              title: t('remoteImages'),
              hint: t('remoteImagesHint'),
              pick: t('remoteImagesPick'),
              accept: t('remoteImagesAccept'),
              cancel: t('cancel'),
            }
          : undefined
      )
      if (!activeRef.current || status === DeviceStatus.cancelled) {
        return
      }
      const state = useChatStore.getState()
      const current = state.activeId === null && state.incognito ? PRIVATE_DRAFT : state.activeId
      if (status === DeviceStatus.tooLarge) {
        showToast({ key: remote ? 'remoteImagesTooLarge' : 'documentTooLarge' })
      } else if (
        status !== DeviceStatus.ok ||
        current !== draftKey ||
        state.importingHistory ||
        useSettings.getState().apiKey !== key
      ) {
        showToast({ key: remote ? 'remoteImagesFailed' : 'documentScanFailed' })
      } else {
        acceptFiles(files)
      }
    } finally {
      scanningDocument.current = false
      if (activeRef.current) {
        setDocumentBusy(false)
        setRemoteBusy(false)
      }
    }
  }
  scanDocumentRef.current = scanDocument
  const useNativeSheet = hasAttachmentMenu && immersiveUi && immersiveLight

  const openFilePicker = () => {
    if (ensureApiKey()) {
      fileInputRef.current?.click()
    }
  }

  const openAttachmentSheet = async () => {
    if (
      importingHistory ||
      listening ||
      sheetOpeningRef.current ||
      scanningDocument.current ||
      scan.isBusy()
    ) {
      return
    }
    sheetOpeningRef.current = true
    setSheetOpen(true)
    triggerDeviceHaptic('menu')
    const selected = await chooseDeviceToolsSheet({
      title: t('addAttachment'),
      sections: [
        {
          title: '',
          items: [
            { key: 'upload', label: t('uploadImageOrFile'), icon: 'file' },
            ...(remoteImages
              ? [{ key: 'remote-images', label: t('remoteImages'), icon: 'album' }]
              : []),
            ...(documentScan
              ? [
                  {
                    key: 'scan-document',
                    label: t('documentScan'),
                    description: t('documentScanHint'),
                    icon: 'camera',
                  },
                ]
              : []),
            ...(scanSupported
              ? [
                  { key: 'scan-camera', label: t('harmonyScanCamera'), icon: 'camera' },
                  { key: 'scan-album', label: t('harmonyScanAlbum'), icon: 'album' },
                ]
              : []),
          ],
        },
      ],
      cancel: t('cancel'),
    })
    sheetOpeningRef.current = false
    if (!activeRef.current) {
      return
    }
    setSheetOpen(false)
    if (selected === 'upload') {
      openFilePicker()
    } else if (selected === 'scan-document') {
      void scanDocument()
    } else if (selected === 'remote-images') {
      void scanDocument(true)
    } else if (selected === 'scan-camera') {
      void scan.scan('camera')
    } else if (selected === 'scan-album') {
      void scan.scan('album')
    } else if (selected === 'unavailable') {
      setAttachmentMenuMode('attachment')
      attachmentMenuRef.current?.open()
    }
  }

  const textScanOptions = scanSupported
    ? [
        {
          key: 'scan-camera',
          label: t('harmonyScanCamera'),
          icon: <IconCameraOutline16 />,
          onSelect: () => void scan.scan('camera'),
        },
        {
          key: 'scan-album',
          label: t('harmonyScanAlbum'),
          icon: <IconPhotoOutline16 />,
          onSelect: () => void scan.scan('album'),
        },
      ]
    : []
  const attachmentMenuOptions =
    attachmentMenuMode === 'scan'
      ? textScanOptions
      : [
          {
            key: 'upload',
            label: t('uploadImageOrFile'),
            icon: <IconPaperclipOutline16 />,
            onSelect: openFilePicker,
          },
          ...(remoteImages
            ? [
                {
                  key: 'remote-images',
                  label: t('remoteImages'),
                  icon: <IconPhotoOutline16 />,
                  onSelect: () => void scanDocument(true),
                },
              ]
            : []),
          ...(documentScan
            ? [
                {
                  key: 'scan-document',
                  label: t('documentScan'),
                  icon: <IconCameraOutline16 />,
                  onSelect: () => void scanDocument(),
                },
              ]
            : []),
          ...textScanOptions,
        ]

  const send = () => {
    if (!canSend || !ensureApiKey() || !sendMessage(draftKey)) {
      return
    }
    stopReadAloud()
    if (isMobile) {
      textareaRef.current?.blur()
    } else {
      textareaRef.current?.focus()
    }
  }

  const composer = (
    <div
      className={clsx(styles.wrapper, sessionId === null ? styles.home : styles.session)}
      data-voice-active={voice.status === 'idle' ? undefined : ''}
      onDragOver={
        __HARMONY_APP__
          ? (event) => {
              const types = event.dataTransfer.types
              if (
                !types.includes('Files') &&
                (types.includes('text/plain') || types.includes('text/uri-list'))
              ) {
                event.preventDefault()
              }
            }
          : undefined
      }
      onDrop={
        __HARMONY_APP__
          ? (event) => {
              const data = event.dataTransfer
              if (draggingSelection.current || data.types.includes('Files')) {
                return
              }
              const value =
                data.getData('text/plain') ||
                data
                  .getData('text/uri-list')
                  .split(/\r?\n/)
                  .filter((line) => line && !line.startsWith('#'))
                  .join('\n')
              if (value) {
                event.preventDefault()
                if (!useChatStore.getState().importingHistory && voice.status === 'idle') {
                  insertText(value)
                }
              }
            }
          : undefined
      }
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          textareaRef.current?.focus({ preventScroll: true })
        }
      }}
    >
      <DraftAttachments items={attachments} onRetry={retryFile} onRemove={removeFile} />
      <div className={styles.textareaWrapper} hidden={holdVoice}>
        <textarea
          ref={textareaRef}
          className={clsx(
            styles.textarea,
            ((recording && isMobile) || listening) && styles.textareaHidden
          )}
          placeholder={t('chatInputPlaceholderChat')}
          rows={__HARMONY_APP__ ? 1 : 2}
          enterKeyHint={__HARMONY_APP__ ? 'enter' : undefined}
          // 鸿蒙宽屏也可能使用软键盘，打开已有对话时等用户主动进入输入框。
          autoFocus={!isMobile && (!__HARMONY_APP__ || sessionId === null)}
          disabled={importingHistory}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onDragStart={
            __HARMONY_APP__
              ? () => {
                  draggingSelection.current = true
                }
              : undefined
          }
          onDragEnd={
            __HARMONY_APP__
              ? () => {
                  draggingSelection.current = false
                }
              : undefined
          }
          onMouseDown={(event) => {
            // 首次点击时手动聚焦，避免 Safari 把整个页面滚到输入框位置。
            if (isMobile && event.button === 0 && document.activeElement !== event.currentTarget) {
              event.preventDefault()
              event.currentTarget.focus({ preventScroll: true })
            }
          }}
          onKeyDown={(event) => {
            if (
              event.key !== 'Enter' ||
              event.shiftKey ||
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229
            ) {
              return
            }
            if (__HARMONY_APP__ && !event.ctrlKey && !event.metaKey) {
              // ArkWeb 的软键盘也会产生 Enter。手机和平板把普通回车留给多行编辑。
              const physicalEnter = event.code === 'Enter' || event.code === 'NumpadEnter'
              if (
                !useDeviceFeatures.getState().keyboard ||
                !physicalEnter ||
                document.body.hasAttribute('data-soft-keyboard')
              ) {
                return
              }
            }
            event.preventDefault()
            send()
          }}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files)
            if (files.length > 0) {
              event.preventDefault()
              acceptFiles(files)
            }
          }}
        />
        {'getAnalyser' in voice && recording && isMobile ? (
          <Spectrum getAnalyser={voice.getAnalyser} />
        ) : null}
        <div className={styles.mirror} aria-hidden>
          {`${text}\n`}
        </div>
      </div>
      {holdVoice ? (
        <HoldToSpeak
          status={voice.status}
          transcript={voice.transcript}
          disabled={importingHistory}
          start={() => {
            stopReadAloud()
            void voice.start()
          }}
          finish={voice.finish}
          cancel={voice.cancel}
        />
      ) : null}
      <div className={styles.functionRow}>
        {/* 深度思考 / 智能搜索开关，tooltip 在按钮上方 */}
        <div ref={togglesRef} className={styles.toggles}>
          <Tooltip content={t('deactivatedThinkTooltip')}>
            <button
              type="button"
              className={clsx(styles.toggle, thinking && styles.selected)}
              aria-label={t('thinkingSwitch')}
              aria-pressed={thinking}
              onClick={() => setThinking(!thinking)}
            >
              <IconThinkOutline14 />
              <span className={styles.toggleLabel}>{t('thinkingSwitch')}</span>
            </button>
          </Tooltip>
          <Tooltip content={t('deactivatedSearchTooltip')}>
            <button
              type="button"
              className={clsx(styles.toggle, search && styles.selected)}
              aria-label={t('search')}
              aria-pressed={search}
              onClick={() => setSearch(!search)}
            >
              <IconGlobeLanguageOutline14 />
              <span className={styles.toggleLabel}>{t('search')}</span>
            </button>
          </Tooltip>
        </div>
        <div className={styles.right}>
          {'toggle' in voice ? (
            <VoiceButton
              status={voice.status}
              disabled={!voice.available}
              seconds={voice.seconds}
              onClick={() => {
                if (
                  voice.status !== 'idle' ||
                  (!useChatStore.getState().importingHistory && ensureApiKey())
                ) {
                  void voice.toggle()
                }
              }}
            />
          ) : null}
          {hasAttachmentMenu ? (
            <Menu
              controlRef={attachmentMenuRef}
              disableNative
              onOpenChange={(isOpen) => {
                if (!isOpen) {
                  setAttachmentMenuMode('attachment')
                }
              }}
              options={attachmentMenuOptions}
            >
              {({ open, toggle }) => (
                <IconButton
                  size="m"
                  tone="primary"
                  icon={
                    busy ? (
                      <span className={styles.attachBusy} aria-hidden />
                    ) : (
                      <IconPaperclipOutline16 />
                    )
                  }
                  tooltip={
                    documentBusy
                      ? t(remoteBusy ? 'remoteImages' : 'documentScan')
                      : scan.busy
                        ? t('harmonyScanBusy')
                        : t('addAttachment')
                  }
                  aria-expanded={open || sheetOpen || scan.choosing}
                  aria-haspopup={useNativeSheet && !open ? 'dialog' : 'menu'}
                  aria-busy={busy || undefined}
                  disabled={importingHistory || listening}
                  onClick={() => {
                    if (
                      importingHistory ||
                      listening ||
                      sheetOpeningRef.current ||
                      scanningDocument.current ||
                      scan.isBusy()
                    ) {
                      return
                    }
                    if (open) {
                      toggle()
                    } else if (useNativeSheet) {
                      void openAttachmentSheet()
                    } else {
                      setAttachmentMenuMode('attachment')
                      toggle()
                    }
                  }}
                />
              )}
            </Menu>
          ) : (
            <IconButton
              size="m"
              tone="primary"
              icon={<IconPaperclipOutline16 />}
              tooltip={t('uploadFile')}
              disabled={importingHistory || listening}
              onClick={openFilePicker}
            />
          )}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            accept={ACCEPT}
            onChange={(event) => {
              acceptFiles(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
          {streaming && sessionId ? (
            <button
              type="button"
              className={styles.sendButton}
              aria-label={t('chatInputStopButtonTooltip')}
              onClick={() => {
                stopReadAloud()
                stopReply(sessionId)
              }}
            >
              <IconStopFill16 />
            </button>
          ) : __HARMONY_APP__ && !hasInput ? (
            voice.available ? (
              <IconButton
                className={styles.primarySlot}
                size="m"
                tone="primary"
                icon={holdVoice ? <IconKeyboardOutline16 /> : <IconMicOutline16 />}
                tooltip={t(holdVoice ? 'holdVoiceKeyboard' : 'holdVoiceToggle')}
                disabled={importingHistory}
                onClick={(event) => {
                  if (holdVoice) {
                    voice.cancel()
                    setVoiceMode(false)
                    requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }))
                  } else {
                    textareaRef.current?.blur()
                    setVoiceMode(true)
                    if (event.detail === 0) {
                      const composer = event.currentTarget.closest(`.${styles.wrapper}`)
                      requestAnimationFrame(() =>
                        composer
                          ?.querySelector<HTMLElement>(`.${styles.holdToSpeak}`)
                          ?.focus({ preventScroll: true })
                      )
                    }
                  }
                }}
              />
            ) : null
          ) : (
            <button
              type="button"
              className={clsx(styles.sendButton, !canSend && styles.disabled)}
              aria-label={t('send')}
              aria-disabled={!canSend}
              onClick={send}
            >
              <IconSendOutline16 />
            </button>
          )}
        </div>
      </div>
      {dragging ? <DragMask /> : null}
    </div>
  )

  return (
    <>
      {!streaming && voice.status === 'idle' && (estimate.near || showRejected) ? (
        <ContextNotice
          estimate={estimate}
          rejected={showRejected}
          canCarry={
            sessionId !== null &&
            history.hasHistory &&
            (estimate.over || showRejected) &&
            (hasDraft(draft) || history.rejected !== null) &&
            !importingHistory
          }
          attachmentCount={attachmentCount}
          usage={history.lastUsage}
          carrying={carrying}
          onCarry={() => void carryDraft()}
        />
      ) : null}
      {composer}
    </>
  )
}
