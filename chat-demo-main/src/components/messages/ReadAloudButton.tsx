import { useTranslate } from '../../i18n/index.js'
import {
  describeReadAloudError,
  setReadAloudPaused,
  stopReadAloud,
  toggleReadAloud,
  useReadAloud,
} from '../../services/speech/readAloud.js'
import { IconPlayMediaOutline16, IconStopFill16 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { showToast } from '../base/toastState.js'
import { ReadingBars } from './ReadingBars.js'

/** 加载时可直接停止。播放和暂停时保留独立的停止按钮。 */
export const ReadAloudButton = ({ messageId, text }: { messageId: string; text: string }) => {
  const t = useTranslate()
  const status = useReadAloud((state) => (state.messageId === messageId ? state.status : 'idle'))
  if (status === 'playing' || status === 'paused') {
    return (
      <>
        <IconButton
          icon={status === 'paused' ? <IconPlayMediaOutline16 /> : <ReadingBars mode="playing" />}
          tooltip={status === 'paused' ? t('ttsResume') : t('ttsPause')}
          tooltipPlacement="bottom"
          onClick={() => setReadAloudPaused(status === 'playing')}
        />
        <IconButton
          icon={<IconStopFill16 />}
          tooltip={t('ttsStop')}
          tooltipPlacement="bottom"
          onClick={stopReadAloud}
        />
      </>
    )
  }
  return (
    <IconButton
      icon={status === 'idle' ? <IconPlayMediaOutline16 /> : <ReadingBars mode={status} />}
      tooltip={status === 'idle' ? t('ttsPlay') : t('ttsStop')}
      tooltipPlacement="bottom"
      onClick={() =>
        toggleReadAloud(messageId, text, (error) => showToast(describeReadAloudError(error)))
      }
    />
  )
}
