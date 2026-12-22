import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { useBackLayer } from '../../services/backStack.js'
import { IconButton } from '../base/IconButton.js'
import { IconChevronDownOutline14, IconCloseOutline16 } from '../base/icons.js'
import { OrganizerIcon } from '../base/OrganizerIcon.js'
import { Modal } from '../base/Modal.js'
import styles from './ReadingTools.module.css'

/** 只使用 Markdown 渲染后的标题，跳过代码样例里的井号。 */
export const AnswerOutline = () => {
  const t = useTranslate()
  const marker = useRef<HTMLButtonElement>(null)
  const [headings, setHeadings] = useState<HTMLElement[]>([])
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const markdown = marker.current?.nextElementSibling
    if (markdown?.matches('.ds-assistant-message-main-content')) {
      const nodes = Array.from(markdown.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6'))
      if (nodes.length > 1) {
        setHeadings(nodes)
      }
    }
  }, [])
  return (
    <>
      <button
        ref={marker}
        hidden={!headings.length}
        data-glass="capsule"
        className={styles.outline}
        type="button"
        onClick={() => setOpen(true)}
      >
        <OrganizerIcon name="outline" />
        {t('answerOutline')}
      </button>
      {open && (
        <Modal
          closable
          title={t('answerOutline')}
          onClose={() => setOpen(false)}
          className={styles.dialog}
          mainClassName={styles.contents}
        >
          {headings.map((node, index) => (
            <button
              type="button"
              key={index}
              style={{ paddingInlineStart: 12 * Number(node.tagName[1]) }}
              onClick={() => {
                setOpen(false)
                requestAnimationFrame(() => node.scrollIntoView({ block: 'center' }))
              }}
            >
              {node.textContent}
            </button>
          ))}
        </Modal>
      )}
    </>
  )
}

type Hit = { node: Text; start: number; last: Text; end: number }
const matches = (content: HTMLElement, query: string) => {
  const hits: Hit[] = []
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  for (const block of content.querySelectorAll(
    '[data-question-text], .ds-assistant-message-main-content'
  )) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    // 同段中的加粗、链接和代码会把一句话分成多个文本节点。
    let parent: Element | null = null
    let line = ''
    const parts: { node: Text; offset: number }[] = []
    const flush = () => {
      let i = 0
      for (const match of line.matchAll(pattern)) {
        const end = match.index + match[0].length
        while (i + 1 < parts.length && parts[i + 1].offset <= match.index) {
          i++
        }
        const first = parts[i]
        while (i + 1 < parts.length && parts[i + 1].offset < end) {
          i++
        }
        hits.push({
          node: first.node,
          start: match.index - first.offset,
          last: parts[i].node,
          end: end - parts[i].offset,
        })
      }
      line = ''
      parts.length = 0
    }
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (
        !(node instanceof Text) ||
        node.parentElement?.closest('button, [hidden], [aria-hidden=true], .katex-mathml')
      ) {
        continue
      }
      const container = node.parentElement?.closest('p,li,td,th,h1,h2,h3,h4,h5,h6,pre,div') ?? block
      if (container !== parent) {
        flush()
        parent = container
      }
      parts.push({ node, offset: line.length })
      line += node.data
    }
    flush()
  }
  return hits
}

/** 不改写 React 管理的正文节点，老内核退回原生文字选区。 */
export const FindBar = ({
  content,
  scroll,
  close,
  onJump,
}: {
  content: RefObject<HTMLDivElement>
  scroll: RefObject<HTMLDivElement>
  close: () => void
  onJump: () => void
}) => {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [index, setIndex] = useState(0)
  useBackLayer(true, close)
  useEffect(() => {
    const root = content.current
    const text = query.trim()
    if (!root || !text) {
      setHits([])
      return
    }
    let timer = 0
    const refresh = () => {
      if (timer) {
        return
      }
      timer = window.setTimeout(() => {
        timer = 0
        const found = matches(root, text)
        setHits(found)
        setIndex((i) => Math.max(0, Math.min(i, found.length - 1)))
      }, 100)
    }
    refresh()
    const observer = new MutationObserver(refresh)
    observer.observe(root, { subtree: true, childList: true, characterData: true })
    return () => {
      observer.disconnect()
      clearTimeout(timer)
    }
  }, [query, content])
  const current = hits[index]
  useLayoutEffect(() => {
    const viewport = scroll.current
    if (
      !current ||
      !viewport ||
      !current.node.isConnected ||
      !current.last.isConnected ||
      current.start > current.node.length ||
      current.end > current.last.length
    ) {
      return
    }
    const range = new Range()
    range.setStart(current.node, current.start)
    range.setEnd(current.last, current.end)
    if (typeof Highlight !== 'undefined' && CSS.highlights) {
      CSS.highlights.set('chat-hit', new Highlight(range))
    } else {
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
    onJump()
    const box = range.getBoundingClientRect()
    viewport.scrollTop +=
      box.top - viewport.getBoundingClientRect().top - Math.max(56, viewport.clientHeight * 0.35)
    return () => {
      CSS.highlights?.delete('chat-hit')
      const selection = window.getSelection()
      if (selection?.rangeCount && selection.getRangeAt(0) === range) {
        selection.removeAllRanges()
      }
    }
  }, [current, scroll, onJump])
  const step = (delta: number) => {
    if (hits.length) {
      setIndex((i) => (i + delta + hits.length) % hits.length)
    }
  }
  return (
    <div role="search" className={styles.bar} data-glass="floating">
      <input
        type="search"
        autoFocus
        aria-label={t('findInChat')}
        placeholder={t('findInChat')}
        maxLength={140}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setIndex(0)
          setHits([])
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) {
            return
          }
          if (e.key === 'Enter') {
            e.preventDefault()
            step(e.shiftKey ? -1 : 1)
          }
          if (e.key === 'Escape') {
            e.preventDefault()
            close()
          }
        }}
      />
      <span role="status">
        {hits.length ? index + 1 : 0} / {hits.length}
      </span>
      <IconButton
        icon={<IconChevronDownOutline14 />}
        aria-label={t('previousHit')}
        disabled={!hits.length}
        className={styles.up}
        onClick={() => step(-1)}
      />
      <IconButton
        icon={<IconChevronDownOutline14 />}
        aria-label={t('nextHit')}
        disabled={!hits.length}
        onClick={() => step(1)}
      />
      <IconButton icon={<IconCloseOutline16 />} aria-label={t('close')} onClick={close} />
    </div>
  )
}
