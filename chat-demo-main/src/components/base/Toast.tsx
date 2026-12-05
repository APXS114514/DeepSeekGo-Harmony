import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { IconToastError16 } from './icons.js'
import { useToast } from './toastState.js'
import styles from './Toast.module.css'

export const Toast = () => {
  const t = useTranslate()
  const { id, message } = useToast()
  const error = typeof message === 'object' && message !== null && message.type === 'error'
  return (
    <div role={error ? 'alert' : 'status'} aria-live={error ? 'assertive' : 'polite'}>
      {!message ? null : typeof message === 'string' ? (
        <div key={id} className={styles.toast}>
          {message}
        </div>
      ) : (
        <div key={id} className={clsx(styles.toast, error && styles.error)}>
          {error ? (
            <span className={styles.icon}>
              <IconToastError16 />
            </span>
          ) : null}
          <span className={styles.content}>
            {t(message.key, message.params)}
            {message.link ? (
              <a className={styles.link} href={message.link.href} target="_blank" rel="noreferrer">
                {t(message.link.key)}
              </a>
            ) : null}
          </span>
        </div>
      )}
    </div>
  )
}
