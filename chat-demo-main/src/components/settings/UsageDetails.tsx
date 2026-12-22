import { useEffect, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import { clearUsage, pruneUsage, useUsage } from '../../services/api/usage.js'
import { Button } from '../base/Button.js'
import styles from './Settings.module.css'

export const UsageDetails = ({ active }: { active: boolean }) => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const rows = useUsage((state) => state.rows)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    if (active) {
      pruneUsage()
    } else {
      setConfirm(false)
    }
  }, [active])
  const number = new Intl.NumberFormat(locale)
  return (
    <details
      className={styles.usage}
      onToggle={(event) => {
        if (!event.currentTarget.open) {
          setConfirm(false)
        }
      }}
    >
      <summary>{t('usageTitle')}</summary>
      <p className={styles.balanceMeta}>{t('usageHint')}</p>
      {!rows.length && <p className={styles.balanceMeta}>{t('usageEmpty')}</p>}
      {rows.map((row) => (
        <section key={row.day + row.model} className={styles.usageDay}>
          <strong>
            {row.day} · {row.model === 'deepseek-flash' ? 'Flash' : 'V4 Pro'}
          </strong>
          <span>
            {t('usageEstimate')} {row.cost === null ? '—' : '¥' + (row.cost / 1e8).toFixed(6)}
          </span>
          <span>
            {t('usageIn')} {number.format(row.input)} · {t('usageOut')} {number.format(row.output)}
          </span>
          <span>
            {t('usageHit')} {row.input ? ((100 * row.hit) / row.input).toFixed(1) + '%' : '—'}
          </span>
        </section>
      ))}
      {rows.length > 0 && (
        <div className={styles.usageActions}>
          {confirm && (
            <Button variant="outlined" size="s" onClick={() => setConfirm(false)}>
              {t('cancel')}
            </Button>
          )}
          <Button
            variant="dangerOutlined"
            size="s"
            onClick={() => {
              if (confirm) {
                clearUsage()
              }
              setConfirm(!confirm)
            }}
          >
            {t(confirm ? 'usageClearConfirm' : 'usageClear')}
          </Button>
        </div>
      )}
    </details>
  )
}
