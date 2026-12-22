import { create } from 'zustand'
import { getBillingTime } from './billingTime.js'
import type { ChatModel, MessageStreamEvent } from './types.js'

const key = 'chat-demo:token-usage-v1'
const dayMs = 86400000
const dateAt = (timestamp: number) => new Date(timestamp + 8 * 3600000).toISOString().slice(0, 10)
const cutoff = () => dateAt(Date.now() - 29 * dayMs)

// 每百万 Token 的高峰价格，单位为分。空闲时段减半。更新后只影响新请求。
// https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
const rates = {
  'deepseek-flash': [4, 200, 800],
  'deepseek-v4-pro': [30, 900, 2700],
} satisfies Record<ChatModel, number[]>

type Row = {
  day: string
  model: ChatModel
  input: number
  hit: number
  output: number
  cost: number | null
}

const count = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

const read = (): Row[] => {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    const first = cutoff()
    return Array.isArray(data)
      ? data
          .filter(
            (item): item is Row =>
              typeof item?.day === 'string' &&
              /^\d{4}-\d\d-\d\d$/.test(item.day) &&
              item.day >= first &&
              Object.hasOwn(rates, item.model) &&
              count(item.input) &&
              count(item.hit) &&
              item.hit <= item.input &&
              count(item.output) &&
              (item.cost === null || count(item.cost))
          )
          .slice(0, 60)
      : []
  } catch {
    return []
  }
}

export const useUsage = create(() => ({ rows: read() }))

const save = (rows: Row[]) => {
  useUsage.setState({ rows })
  try {
    if (rows.length) {
      localStorage.setItem(key, JSON.stringify(rows))
    } else {
      localStorage.removeItem(key)
    }
  } catch {
    // 配额不足不影响正常回答。
  }
}

export const clearUsage = () => save([])
export const pruneUsage = () => {
  const rows = useUsage.getState().rows
  const first = cutoff()
  if (rows.some((row) => row.day < first)) {
    save(rows.filter((row) => row.day >= first))
  }
}

/** 单次流只在结束时入账。增量帧可能只包含累计输出数；不保存提示词、会话或账号标识。 */
export const collectUsage = (model: ChatModel, started = Date.now()) => {
  let uncached = 0
  let creation = 0
  let hit = 0
  let output = 0
  let reported = false
  return (type: MessageStreamEvent['type'], payload: unknown) => {
    if (type === 'message_start' || type === 'message_delta') {
      const frame = payload as { message?: { usage?: unknown }; usage?: unknown }
      const raw = type === 'message_start' ? frame.message?.usage : frame.usage
      if (!raw || typeof raw !== 'object') {
        return
      }
      const usage = raw as Record<string, unknown>
      if (count(usage.input_tokens)) {
        uncached = usage.input_tokens
      }
      if (count(usage.cache_creation_input_tokens)) {
        creation = usage.cache_creation_input_tokens
      }
      if (count(usage.cache_read_input_tokens)) {
        hit = usage.cache_read_input_tokens
      }
      if (count(usage.output_tokens)) {
        output = usage.output_tokens
      }
      return
    }
    if (type !== 'message_stop' || reported || !Object.hasOwn(rates, model)) {
      return
    }
    reported = true
    const input = uncached + creation + hit
    if (!count(input + output) || input + output === 0) {
      return
    }
    const [readRate, inputRate, outputRate] = rates[model]
    const peak = hit * readRate + (uncached + creation) * inputRate + output * outputRate
    if (!count(peak)) {
      return
    }
    const { period } = getBillingTime(started)
    const cost = period === 'unknown' ? null : period === 'peak' ? peak : peak / 2
    const day = dateAt(started)
    const rows = useUsage.getState().rows.filter((row) => row.day >= cutoff())
    const previous = rows.find((row) => row.day === day && row.model === model)
    const updated: Row = {
      day,
      model,
      input: input + (previous?.input ?? 0),
      output: output + (previous?.output ?? 0),
      hit: hit + (previous?.hit ?? 0),
      cost: cost === null || previous?.cost === null ? null : cost + (previous?.cost ?? 0),
    }
    save(
      [updated, ...rows.filter((row) => row !== previous)].sort((a, b) =>
        b.day.localeCompare(a.day)
      )
    )
  }
}
