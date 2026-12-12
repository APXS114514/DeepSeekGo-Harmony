import { showToast } from '../components/base/toastState.js'
import { closeHistorySearch } from '../components/historySearch/HistorySearch.js'
import { closeSearchPanel } from '../components/search/searchPanelState.js'
import { closeSettings, ensureApiKey } from '../components/settings/settingsDialogState.js'
import { closeShare } from '../components/share/ShareDialog.js'
import { closeMobileSider } from '../components/sider/mobileSiderState.js'
import { addDraftFiles, getDraft, setDraftText } from '../services/chat/drafts.js'
import { newChat, setIncognito, useChatStore } from '../services/chat/store.js'
import type { SharedContent } from '../services/harmony.js'
import { useSettings } from '../services/settings.js'

const decodeFile = (name: string, data: string): File | null => {
  try {
    const binary = atob(data)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index)
    }
    return new File([bytes], name)
  } catch {
    return null
  }
}

/**
 * 其他应用分享来的内容放进新对话的草稿：文字接在已有草稿后面，图片和文档作为附件上传。
 * 只填入不发送，用户确认后再发。
 */
export const receiveSharedContent = ({ items, skipped }: SharedContent) => {
  if (useChatStore.getState().importingHistory) {
    showToast({ key: 'harmonyShareBusy' })
    return
  }
  const paragraphs: string[] = []
  const files: File[] = []
  let failed = skipped
  for (const item of items) {
    if (item.kind === 'text') {
      const text = item.text.trim()
      if (text) {
        paragraphs.push(text)
      }
    } else {
      const file = decodeFile(item.name, item.data)
      if (file) {
        files.push(file)
      } else {
        failed++
      }
    }
  }
  if (failed) {
    showToast({ key: 'harmonyShareSkipped', params: { count: failed } })
  }
  if (!paragraphs.length && !files.length) {
    return
  }

  setIncognito(false)
  newChat()
  closeMobileSider()
  closeSearchPanel()
  closeHistorySearch()
  closeShare()

  if (paragraphs.length) {
    setDraftText(null, [getDraft(null).text.trimEnd(), ...paragraphs].filter(Boolean).join('\n\n'))
  }
  const { apiKey } = useSettings.getState()
  if (apiKey) {
    closeSettings()
  }
  if (files.length && ensureApiKey()) {
    const error = addDraftFiles(null, files, apiKey ?? '')
    if (error) {
      showToast(error)
      return
    }
  }
  if (!failed && (paragraphs.length || apiKey)) {
    showToast({ key: 'harmonyShareReceived' })
  }
}
