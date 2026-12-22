import { useEffect, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { loadSession } from '../../services/chat/db.js'
import { useHistoryLocation } from '../../services/chat/historySearch.js'
import {
  favoriteIds,
  moveChats,
  removeFolder,
  toggleFavorite,
  useOrganizer,
} from '../../services/chat/organizer.js'
import { getReplyText } from '../../services/chat/reply.js'
import {
  selectSession,
  removeSession,
  revealFavorite,
  useChatStore,
} from '../../services/chat/store.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { IconButton } from '../base/IconButton.js'
import { OrganizerIcon } from '../base/OrganizerIcon.js'
import { IconTrashOutline16 } from '../base/icons.js'
import { showToast } from '../base/toastState.js'
import { closeMobileSider } from './mobileSiderState.js'
import styles from './Library.module.css'

type DialogProps = { close: () => void }

export const MoveDialog = ({ selected, close }: DialogProps & { selected: string[] }) => {
  const t = useTranslate()
  const [name, setName] = useState('')
  const folders = useOrganizer((state) => state.folders)
  const move = (folder: string) => {
    const { importingHistory, sessions } = useChatStore.getState()
    if (importingHistory) {
      return
    }
    const available = new Set(sessions.map((session) => session.id))
    moveChats(
      selected.filter((id) => available.has(id)),
      folder
    )
    close()
  }
  return (
    <Modal
      title={t(selected.length ? 'moveToFolder' : 'newFolder')}
      closable
      onClose={close}
      className={styles.dialog}
      mainClassName={styles.body}
    >
      <form
        className={styles.row}
        onSubmit={(event) => {
          event.preventDefault()
          if (name.trim()) {
            move(name.trim())
          }
        }}
      >
        <input
          className={styles.field}
          placeholder={t('folderName')}
          aria-label={t('folderName')}
          maxLength={60}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Button size="m" type="submit" data-glass="accent" disabled={!name.trim()}>
          {t('confirm')}
        </Button>
      </form>
      {selected.length > 0 &&
        ['', ...folders].map((folder) => (
          <button className={styles.item} type="button" key={folder} onClick={() => move(folder)}>
            <OrganizerIcon name="folder" />
            {folder || t('noFolder')}
          </button>
        ))}
    </Modal>
  )
}

const Folders = ({ close }: DialogProps) => {
  const t = useTranslate()
  const sessions = useChatStore((state) => state.sessions)
  const { assigned, folders } = useOrganizer()
  const [filter, setFilter] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [dialog, setDialog] = useState<'move' | 'create' | 'delete' | 'remove' | null>(null)
  const [busy, setBusy] = useState(false)
  const folderFor = (id: string) => (Object.hasOwn(assigned, id) ? assigned[id] : '')
  const chats = sessions.filter(({ id }) => filter === null || folderFor(id) === filter)
  const all = chats.length > 0 && chats.length === selected.length
  const cancel = () => {
    if (!busy) {
      setDialog(null)
    }
  }
  const reset = () => {
    setFilter(null)
    setSelected([])
    setDialog(null)
  }
  const confirm = async () => {
    if (busy) {
      return
    }
    if (dialog === 'remove' && filter) {
      removeFolder(filter)
    } else if (dialog === 'delete') {
      setBusy(true)
      let ok = true
      for (const id of selected) {
        if (!(await removeSession(id))) {
          ok = false
        }
      }
      if (!ok) {
        showToast({ key: 'sessionDeleteFailed', type: 'error' })
      }
      setBusy(false)
    }
    reset()
  }
  return (
    <Modal
      title={t('manageChats')}
      closable
      className={styles.dialog}
      mainClassName={styles.body}
      onClose={close}
      footer={
        <div className={styles.row}>
          <span role="status">{t('selectedChats', { count: selected.length })}</span>
          <Button
            size="m"
            variant="outlined"
            data-glass="capsule"
            disabled={!selected.length}
            onClick={() => setDialog('move')}
          >
            {t('moveSelected')}
          </Button>
          <Button
            size="m"
            variant="dangerOutlined"
            disabled={!selected.length}
            onClick={() => setDialog('delete')}
          >
            {t('delete')}
          </Button>
        </div>
      }
    >
      <div className={styles.row}>
        <select
          className={styles.field}
          aria-label={t('folderFilter')}
          value={filter === null ? -1 : filter === '' ? -2 : folders.indexOf(filter)}
          onChange={(event) => {
            const index = Number(event.target.value)
            setFilter(index === -1 ? null : index === -2 ? '' : folders[index])
            setSelected([])
          }}
        >
          <option value={-1}>{t('allChats')}</option>
          <option value={-2}>{t('noFolder')}</option>
          {folders.map((folder, index) => (
            <option key={folder} value={index}>
              {folder}
            </option>
          ))}
        </select>
        {filter && (
          <IconButton
            icon={<IconTrashOutline16 />}
            tooltip={t('removeFolder')}
            onClick={() => setDialog('remove')}
          />
        )}
        <Button
          size="m"
          variant="outlined"
          data-glass="capsule"
          onClick={() => setDialog('create')}
        >
          {t('newFolder')}
        </Button>
      </div>
      {chats.length ? (
        <label className={styles.row}>
          <input
            type="checkbox"
            checked={all}
            onChange={() => setSelected(all ? [] : chats.map((s) => s.id))}
          />
          {t('selectVisible')}
        </label>
      ) : (
        <p>{t('emptyFolder')}</p>
      )}
      {chats.map(({ id, title }) => (
        <div key={id} className={styles.row}>
          <input
            type="checkbox"
            checked={selected.includes(id)}
            aria-label={title || t('untitledChat')}
            onChange={() =>
              setSelected((ids) =>
                ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]
              )
            }
          />
          <button
            className={styles.item}
            type="button"
            onClick={() => {
              selectSession(id)
              close()
              closeMobileSider()
            }}
          >
            <span>{title || t('untitledChat')}</span>
            {folderFor(id) && <small>{folderFor(id)}</small>}
          </button>
        </div>
      ))}
      {dialog === 'move' || dialog === 'create' ? (
        <MoveDialog selected={dialog === 'move' ? selected : []} close={reset} />
      ) : null}
      {dialog === 'delete' || dialog === 'remove' ? (
        <Modal
          title={t(dialog === 'delete' ? 'deleteSessionModalContentTitle' : 'removeFolder')}
          onClose={cancel}
          footer={
            <>
              <Button size="m" variant="outlined" disabled={busy} onClick={cancel}>
                {t('cancel')}
              </Button>
              <Button size="m" variant="danger" disabled={busy} onClick={confirm}>
                {t('delete')}
              </Button>
            </>
          }
        >
          {dialog === 'delete'
            ? t('deleteSelected', { count: selected.length })
            : t('removeFolderHint', { name: filter ?? '' })}
        </Modal>
      ) : null}
    </Modal>
  )
}

type Favorite = { sessionId: string; messageId: string; title: string; excerpt: string }

const Favorites = ({ close }: DialogProps) => {
  const t = useTranslate()
  const sessions = useChatStore((state) => state.sessions)
  const favorites = useOrganizer((state) => state.favorites)
  const [rows, setRows] = useState<Favorite[] | null>(null)
  const [failed, setFailed] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    let cancelled = false
    const load = async () => {
      const result: Favorite[] = []
      for (const { id, title } of sessions) {
        const ids = favoriteIds({ favorites }, id)
        if (!ids.length) {
          continue
        }
        const cache = useChatStore.getState().sessionCache
        const session = Object.hasOwn(cache, id) ? cache[id] : await loadSession(id)
        if (cancelled) {
          return
        }
        if (!session || session.ephemeral) {
          continue
        }
        const wanted = new Set(ids)
        for (const message of session.messages) {
          if (
            message.role === 'assistant' &&
            wanted.has(message.id) &&
            message.stopReason !== 'refusal'
          ) {
            result.push({
              sessionId: id,
              messageId: message.id,
              title,
              excerpt: getReplyText(message).slice(0, 160),
            })
          }
        }
      }
      if (!cancelled) {
        setRows(result)
      }
    }
    void load().catch(() => {
      if (!cancelled) {
        setFailed(true)
      }
    })
    return () => {
      cancelled = true
      alive.current = false
    }
  }, [sessions, favorites])
  const open = async ({ sessionId, messageId }: Favorite) => {
    const ready = await revealFavorite(sessionId, messageId)
    if (!alive.current) {
      return
    }
    if (!ready) {
      showToast({ key: 'favoriteUnavailable' })
      return
    }
    useHistoryLocation.setState({ target: { sessionId, messageId } })
    selectSession(sessionId)
    close()
    closeMobileSider()
  }
  return (
    <Modal
      title={t('favorites')}
      closable
      className={styles.dialog}
      mainClassName={styles.body}
      onClose={close}
    >
      {failed
        ? t('historySearchFailed')
        : !rows
          ? t('sessionLoading')
          : !rows.length
            ? t('noFavorites')
            : rows.map((row) => (
                <div className={styles.row} key={JSON.stringify([row.sessionId, row.messageId])}>
                  <button type="button" className={styles.favorite} onClick={() => void open(row)}>
                    <strong>{row.title || t('untitledChat')}</strong>
                    <span>{row.excerpt}</span>
                  </button>
                  <IconButton
                    tooltip={t('unfavoriteAnswer')}
                    icon={<OrganizerIcon name="star" filled />}
                    onClick={() => toggleFavorite(row.sessionId, row.messageId)}
                  />
                </div>
              ))}
    </Modal>
  )
}

export const Library = () => {
  const t = useTranslate()
  const importing = useChatStore((s) => s.importingHistory !== false)
  const [panel, setPanel] = useState<'folders' | 'favorites' | null>(null)
  const close = () => setPanel(null)
  return (
    <div className={styles.shortcuts}>
      <button
        type="button"
        data-glass="capsule"
        disabled={importing}
        onClick={() => setPanel('folders')}
      >
        <OrganizerIcon name="folder" />
        {t('folders')}
      </button>
      <button
        type="button"
        data-glass="capsule"
        disabled={importing}
        onClick={() => setPanel('favorites')}
      >
        <OrganizerIcon name="star" />
        {t('favorites')}
      </button>
      {panel === 'folders' ? (
        <Folders close={close} />
      ) : panel === 'favorites' ? (
        <Favorites close={close} />
      ) : null}
    </div>
  )
}
