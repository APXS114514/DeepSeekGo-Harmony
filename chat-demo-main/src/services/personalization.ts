import { create } from 'zustand'
import { translate } from '../i18n/index.js'
import { createId } from '../utils/id.js'

/**
 * 个性化：适用于所有对话的「关于我」「回复偏好」，以及跨对话记忆。
 * 只保存在本机，发送消息时拼进系统提示词。
 */

export const MAX_INSTRUCTION_LENGTH = 1500
export const MAX_MEMORY_LENGTH = 200
export const MAX_MEMORIES = 100
export const MAX_PERSONA_CARDS = 24
export const MAX_PERSONA_NAME_LENGTH = 48
export const MAX_PERSONA_PROMPT_LENGTH = 4000

export type MemorySource = 'auto' | 'manual'

export type Memory = {
  id: string
  text: string
  source: MemorySource
  createdAt: number
  updatedAt: number
}

export type PersonaCard = {
  id: string
  name: string
  prompt: string
}

type Personalization = {
  /** 用户希望模型了解的背景信息 */
  aboutUser: string
  /** 用户希望的回复方式 */
  responseStyle: string
  /** 关闭后保留内容，但不发送 */
  instructionsEnabled: boolean
  /** 关闭后保留记忆，但不发送也不自动记录 */
  memoryEnabled: boolean
  /** 对话结束后由模型提炼新记忆 */
  autoMemory: boolean
  memories: Memory[]
  personaCardsEnabled: boolean
  personaCards: PersonaCard[]
  activePersonaId: string | null
}

const KEYS = {
  instructions: 'chat-demo:custom-instructions',
  memory: 'chat-demo:memory',
  personas: 'chat-demo:persona-cards',
} as const

const readJson = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

const writeJson = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // 存储不可用时只在内存中生效
  }
}

const clip = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '')

/** 记忆统一成单行，去掉首尾空白和列表符号。 */
export const normalizeMemoryText = (value: string) =>
  value
    .replace(/\s+/g, ' ')
    .replace(/^[-*•·\d.、\s]+/, '')
    .trim()
    .slice(0, MAX_MEMORY_LENGTH)

const readMemories = (value: unknown): Memory[] => {
  if (!Array.isArray(value)) {
    return []
  }
  const seen = new Set<string>()
  const memories: Memory[] = []
  for (const item of value) {
    const text = normalizeMemoryText(typeof item?.text === 'string' ? item.text : '')
    const id = typeof item?.id === 'string' && item.id ? item.id : createId()
    if (!text || seen.has(id)) {
      continue
    }
    seen.add(id)
    const createdAt = Number.isFinite(item.createdAt) ? item.createdAt : Date.now()
    memories.push({
      id,
      text,
      source: item.source === 'manual' ? 'manual' : 'auto',
      createdAt,
      updatedAt: Number.isFinite(item.updatedAt) ? item.updatedAt : createdAt,
    })
  }
  return memories.slice(-MAX_MEMORIES)
}

const readPersonaCards = (value: unknown): PersonaCard[] => {
  if (!Array.isArray(value)) {
    return []
  }
  const cards = new Map<string, PersonaCard>()
  for (const item of value) {
    const id = item?.id
    const name = clip(item?.name, MAX_PERSONA_NAME_LENGTH).trim()
    const prompt = clip(item?.prompt, MAX_PERSONA_PROMPT_LENGTH).trim()
    if (typeof id === 'string' && id && !cards.has(id) && name && prompt) {
      cards.set(id, { id, name, prompt })
      if (cards.size === MAX_PERSONA_CARDS) {
        break
      }
    }
  }
  return [...cards.values()]
}

const initial = (): Personalization => {
  const instructions = readJson(KEYS.instructions) as Record<string, unknown> | null
  const memory = readJson(KEYS.memory) as Record<string, unknown> | null
  const personas = readJson(KEYS.personas) as Record<string, unknown> | null
  const personaCards = readPersonaCards(personas?.items)
  const activePersonaId = personaCards.find(({ id }) => id === personas?.activeId)?.id ?? null
  return {
    aboutUser: clip(instructions?.aboutUser, MAX_INSTRUCTION_LENGTH),
    responseStyle: clip(instructions?.responseStyle, MAX_INSTRUCTION_LENGTH),
    instructionsEnabled: instructions?.enabled !== false,
    memoryEnabled: memory?.enabled !== false,
    autoMemory: memory?.auto !== false,
    memories: readMemories(memory?.items),
    personaCardsEnabled: personas?.enabled === true,
    personaCards,
    activePersonaId,
  }
}

export const usePersonalization = create<Personalization>(initial)

let memoryRevision = 0
export const getMemoryRevision = () => memoryRevision

const saveInstructions = () => {
  const { aboutUser, responseStyle, instructionsEnabled } = usePersonalization.getState()
  writeJson(KEYS.instructions, { aboutUser, responseStyle, enabled: instructionsEnabled })
}

const saveMemory = () => {
  const { memoryEnabled, autoMemory, memories } = usePersonalization.getState()
  writeJson(KEYS.memory, { enabled: memoryEnabled, auto: autoMemory, items: memories })
}

const savePersonas = () => {
  const { personaCardsEnabled, personaCards, activePersonaId } = usePersonalization.getState()
  writeJson(KEYS.personas, {
    enabled: personaCardsEnabled,
    items: personaCards,
    activeId: activePersonaId,
  })
}

/** 仅显式恢复本地个性化备份时使用。写入字段与正常初始化共用长度和数量限制。 */
export const restorePersonalization = (data: Record<string, unknown>) => {
  const personaCards = readPersonaCards(data.personaCards)
  memoryRevision++
  usePersonalization.setState({
    aboutUser: clip(data.aboutUser, MAX_INSTRUCTION_LENGTH),
    responseStyle: clip(data.responseStyle, MAX_INSTRUCTION_LENGTH),
    instructionsEnabled: data.instructionsEnabled === true,
    memoryEnabled: data.memoryEnabled === true,
    autoMemory: data.autoMemory === true,
    memories: readMemories(data.memories),
    personaCardsEnabled: data.personaCardsEnabled === true,
    personaCards,
    activePersonaId: personaCards.find(({ id }) => id === data.activePersonaId)?.id ?? null,
  })
  saveInstructions()
  saveMemory()
  savePersonas()
}

export const setPersonaCardsEnabled = (personaCardsEnabled: boolean) => {
  usePersonalization.setState({ personaCardsEnabled })
  savePersonas()
}

export const savePersonaCard = (name: string, prompt: string, id?: string): boolean => {
  const displayName = name.trim().slice(0, MAX_PERSONA_NAME_LENGTH)
  const instructions = prompt.trim().slice(0, MAX_PERSONA_PROMPT_LENGTH)
  const { personaCards, activePersonaId } = usePersonalization.getState()
  if (
    !displayName ||
    !instructions ||
    (id ? !personaCards.some((card) => card.id === id) : personaCards.length >= MAX_PERSONA_CARDS)
  ) {
    return false
  }
  const card: PersonaCard = { id: id ?? createId(), name: displayName, prompt: instructions }
  usePersonalization.setState({
    personaCards: id
      ? personaCards.map((item) => (item.id === id ? card : item))
      : [...personaCards, card],
    activePersonaId: id ? activePersonaId : (activePersonaId ?? card.id),
  })
  savePersonas()
  return true
}

export const selectPersonaCard = (id: string) => {
  const { personaCards } = usePersonalization.getState()
  if (personaCards.some((card) => card.id === id)) {
    usePersonalization.setState({ activePersonaId: id })
    savePersonas()
  }
}

export const removePersonaCard = (id: string) => {
  usePersonalization.setState(({ personaCards, activePersonaId }) => ({
    personaCards: personaCards.filter((card) => card.id !== id),
    activePersonaId: activePersonaId === id ? null : activePersonaId,
  }))
  savePersonas()
}

export const setInstructions = (aboutUser: string, responseStyle: string) => {
  usePersonalization.setState({
    aboutUser: aboutUser.trim().slice(0, MAX_INSTRUCTION_LENGTH),
    responseStyle: responseStyle.trim().slice(0, MAX_INSTRUCTION_LENGTH),
  })
  saveInstructions()
}

export const setInstructionsEnabled = (instructionsEnabled: boolean) => {
  usePersonalization.setState({ instructionsEnabled })
  saveInstructions()
}

export const setMemoryEnabled = (memoryEnabled: boolean) => {
  usePersonalization.setState({ memoryEnabled })
  saveMemory()
}

export const setAutoMemory = (autoMemory: boolean) => {
  usePersonalization.setState({ autoMemory })
  saveMemory()
}

/** 新增一条记忆；与已有内容重复时不再添加。返回是否新增。 */
export const addMemory = (value: string, source: MemorySource = 'manual'): boolean => {
  const text = normalizeMemoryText(value)
  const { memories } = usePersonalization.getState()
  if (!text || memories.some((memory) => memory.text === text)) {
    return false
  }
  const now = Date.now()
  memoryRevision++
  usePersonalization.setState({
    memories: [...memories, { id: createId(), text, source, createdAt: now, updatedAt: now }].slice(
      -MAX_MEMORIES
    ),
  })
  saveMemory()
  return true
}

export const updateMemory = (id: string, value: string) => {
  const text = normalizeMemoryText(value)
  if (!text) {
    removeMemory(id)
    return
  }
  memoryRevision++
  usePersonalization.setState((state) => ({
    memories: state.memories.map((memory) =>
      memory.id === id && memory.text !== text ? { ...memory, text, updatedAt: Date.now() } : memory
    ),
  }))
  saveMemory()
}

export const removeMemory = (id: string) => {
  memoryRevision++
  usePersonalization.setState((state) => ({
    memories: state.memories.filter((memory) => memory.id !== id),
  }))
  saveMemory()
}

export const clearMemories = () => {
  memoryRevision++
  usePersonalization.setState({ memories: [] })
  saveMemory()
}

/** 整理记忆后整体替换；保留原条目的 id 和创建时间，便于用户辨认。 */
export const replaceMemories = (texts: string[]) => {
  const { memories } = usePersonalization.getState()
  const byText = new Map(memories.map((memory) => [memory.text, memory]))
  const now = Date.now()
  const next: Memory[] = []
  const seen = new Set<string>()
  for (const value of texts) {
    const text = normalizeMemoryText(value)
    if (!text || seen.has(text)) {
      continue
    }
    seen.add(text)
    next.push(
      byText.get(text) ?? { id: createId(), text, source: 'auto', createdAt: now, updatedAt: now }
    )
  }
  memoryRevision++
  usePersonalization.setState({ memories: next.slice(-MAX_MEMORIES) })
  saveMemory()
}

/** 会话首次请求时记下的记忆条目。 */
export type MemorySnapshot = Pick<Memory, 'id' | 'text'>[]

export const snapshotMemories = (): MemorySnapshot =>
  usePersonalization.getState().memories.map(({ id, text }) => ({ id, text }))

/**
 * 每轮请求的系统提示词：基础身份、用户指令、人设卡和记忆。
 * 传入快照时按快照文字注入，已删除的条目不再使用；会话中途新增或改写的记忆留到下一个对话，
 * 让同一会话的系统提示词保持不变，后续轮次可以命中服务端前缀缓存。
 */
export const buildSystemPrompt = (
  base: string,
  { memory = true, extra }: { memory?: boolean | MemorySnapshot; extra?: string } = {},
  {
    aboutUser,
    responseStyle,
    instructionsEnabled,
    memoryEnabled,
    memories,
    personaCardsEnabled,
    personaCards,
    activePersonaId,
  } = usePersonalization.getState()
): string => {
  const parts = [base]
  if (extra?.trim()) {
    parts.push(extra.trim())
  }
  if (instructionsEnabled && aboutUser.trim()) {
    parts.push(`${translate('personalPromptAboutUser')}\n${aboutUser.trim()}`)
  }
  if (instructionsEnabled && responseStyle.trim()) {
    parts.push(`${translate('personalPromptResponseStyle')}\n${responseStyle.trim()}`)
  }
  const persona = personaCardsEnabled
    ? personaCards.find(({ id }) => id === activePersonaId)
    : undefined
  if (persona) {
    parts.push(`${translate('personalPromptPersona')}\n${persona.name}\n${persona.prompt}`)
  }
  if (!memoryEnabled || !memory) {
    return parts.join('\n\n')
  }
  let used: MemorySnapshot = memories
  if (memory !== true) {
    const ids = new Set(memories.map(({ id }) => id))
    used = memory.filter(({ id }) => ids.has(id))
  }
  if (used.length > 0) {
    parts.push(
      `${translate('personalPromptMemory')}\n${used.map((memory) => `- ${memory.text}`).join('\n')}`
    )
  }
  return parts.join('\n\n')
}
