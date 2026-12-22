import { useState } from 'react'
import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { inspectHistoryStorage } from '../../services/chat/backup.js'
import { Button } from '../base/Button.js'
import styles from './Settings.module.css'

const bytes = (size: number) =>
  size < 1024
    ? size + ' B'
    : size < 1024 * 1024
      ? (size / 1024).toFixed(1) + ' KiB'
      : (size / (1024 * 1024)).toFixed(1) + ' MiB'

export const HistoryStorage = ({ disabled }: { disabled: boolean }) => {
  const t = useTranslate()
  const [stats, setStats] = useState<Awaited<ReturnType<typeof inspectHistoryStorage>> | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const inspect = async (clean: boolean) => {
    setBusy(true)
    setFailed(false)
    try {
      setStats(await inspectHistoryStorage(clean))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={clsx(styles.cell, styles.row)}>
      <div className={styles.text}>
        <div className={styles.label}>{t('historyStorage')}</div>
        <div className={styles.description} role="status">
          {failed
            ? t('historyStorageFailed')
            : stats
              ? t('historyStorageDetails', {
                  history: bytes(stats.history),
                  images: bytes(stats.images),
                  documents: bytes(stats.documents),
                  orphan: bytes(stats.orphan),
                })
              : t('historyStorageHint')}
        </div>
      </div>
      <Button
        className={styles.cellButton}
        data-glass="capsule"
        variant="outlined"
        size="m"
        disabled={busy || disabled}
        onClick={() => void inspect(!!stats?.count && !failed)}
      >
        {t(stats?.count && !failed ? 'historyStorageClean' : 'historyStorageCheck')}
      </Button>
    </div>
  )
}
