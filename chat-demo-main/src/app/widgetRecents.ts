import { useEffect } from 'react'
import { useChatStore } from '../services/chat/store.js'
import { sendWidgetRecents, useDeviceFeatures } from '../services/harmony.js'
import { useSettings } from '../services/settings.js'

/** 仅同步普通会话摘要，不读取消息、草稿或无痕对话。 */
export const useWidgetRecents = () => {
  const widgets = useDeviceFeatures((state) => state.widgets)
  const privacy = useDeviceFeatures((state) => state.windowPrivacy)
  const showTitles = useSettings((state) => state.widgetTitles)
  const value = useChatStore((state) => {
    if (!widgets || !state.ready) {
      return null
    }
    const recent = []
    for (const { id, title } of state.sessions) {
      if (
        !id ||
        id.length > 64 ||
        Array.from(id).some((char) => char < ' ' || char === '/' || char === '\\') ||
        state.sessionCache[id]?.ephemeral
      ) {
        continue
      }
      recent.push({
        id,
        title:
          showTitles && privacy === false
            ? Array.from((title || '').replace(/\s+/g, ' ').trim())
                .slice(0, 36)
                .join('')
            : '',
      })
      if (recent.length === 3) {
        break
      }
    }
    return JSON.stringify(recent)
  })
  useEffect(() => {
    if (value === null) {
      return undefined
    }
    sendWidgetRecents(value)
    // 长时间驻留后台时，重新打开应用可恢复卡片上过期隐藏的标题。
    const refresh = () => {
      if (document.visibilityState === 'visible') {
        sendWidgetRecents(value)
      }
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [value])
}
