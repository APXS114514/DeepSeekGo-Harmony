type Mermaid = typeof import('mermaid').default

let mermaidPromise: Promise<Mermaid> | null = null
let renderQueue = Promise.resolve()
let nextId = 0

const loadMermaid = () => {
  mermaidPromise ??= import('mermaid')
    .then((module) => module.default)
    .catch((error: unknown) => {
      mermaidPromise = null
      throw error
    })
  return mermaidPromise
}

/** 转义图片标签（含 `<img/...>` 无空白形式），对同一图中的全部标签生效。 */
const sanitizeMermaid = (code: string) => code.replace(/<((?:img|image)(?=[\s/>]))/gi, '&lt;$1')

const BLOCKED_SVG_TAGS = new Set([
  'script',
  'foreignobject',
  'img',
  'image',
  'iframe',
  'object',
  'embed',
  'link',
  'meta',
  'base',
])

const isSafeSvgHref = (value: string) => {
  const trimmed = value.trim()
  if (!trimmed || trimmed.startsWith('#')) {
    return true
  }
  try {
    const protocol = new URL(trimmed).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

/** 清洗 Mermaid 产出的 SVG：剥离危险节点、事件属性、危险链接及样式里的外链。 */
const sanitizeMermaidSvg = (svg: string): string => {
  if (typeof DOMParser === 'undefined' || typeof XMLSerializer === 'undefined') {
    return svg
  }
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = doc.documentElement
  if (!root || root.tagName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) {
    return ''
  }
  const elements = [root, ...Array.from(root.querySelectorAll('*'))]
  for (const element of elements) {
    const tag = element.tagName.toLowerCase()
    if (BLOCKED_SVG_TAGS.has(tag)) {
      element.remove()
      continue
    }
    if (tag === 'style' && element.textContent) {
      element.textContent = element.textContent
        .replace(/@import[^;]*;?/gi, '')
        .replace(/url\s*\(\s*(['"]?)(?!#)[^)]*\)/gi, 'none')
    }
    for (const attr of Array.from(element.attributes)) {
      const name = attr.name.toLowerCase()
      if (name.startsWith('on')) {
        element.removeAttribute(attr.name)
      } else if (
        (name === 'href' || name === 'xlink:href' || name === 'src') &&
        !isSafeSvgHref(attr.value)
      ) {
        element.removeAttribute(attr.name)
      }
    }
  }
  return new XMLSerializer().serializeToString(root)
}

/** 串行执行初始化和绘制，避免不同图表互相覆盖 Mermaid 的全局配置。 */
export const renderMermaid = (
  code: string,
  dark: boolean,
  isCancelled: () => boolean
): Promise<string | null> => {
  const result = renderQueue.then(async () => {
    if (isCancelled() || !code.trim()) {
      return null
    }

    const mermaid = await loadMermaid()
    if (isCancelled()) {
      return null
    }

    mermaid.initialize({
      theme: dark ? 'dark' : 'default',
      securityLevel: 'strict',
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      secure: [
        'secure',
        'securityLevel',
        'startOnLoad',
        'maxTextSize',
        'maxEdges',
        'htmlLabels',
        'themeCSS',
      ],
      startOnLoad: false,
      suppressErrorRendering: true,
    })

    const { svg } = await mermaid.render(`standalone-mermaid-${nextId++}`, sanitizeMermaid(code))
    if (isCancelled()) {
      return null
    }
    return sanitizeMermaidSvg(svg) || null
  })

  // 某张图失败不阻塞后续图表；调用方仍收到原始任务的错误。
  renderQueue = result.then(
    () => {},
    () => {}
  )
  return result
}
