import { Want } from '@kit.AbilityKit';

/** 桌面长按快捷方式在 Want.parameters 中携带的动作参数名。 */
export const SHORTCUT_PARAM = 'pocketChatShortcut';
/** AppStorage 中待处理快捷方式的键，带递增序号确保连续点同一项也能触发监听。 */
export const SHORTCUT_KEY = 'pocketChatPendingShortcut';

const ALLOWED_SHORTCUTS: string[] = ['new-chat', 'voice', 'scan', 'incognito', 'scan-document'];
let shortcutSequence: number = 0;

interface CardAction {
  shortcut?: string;
  sessionId?: string;
}

/** postCardAction 的 router 参数位于序列化的 params，拒绝转发任意 Want 及文件路径。 */
export function readCardAction(want: Want): CardAction {
  const raw = want.parameters?.params;
  if (typeof raw !== 'string' || raw.length > 1024) {
    return {};
  }
  try {
    const data = JSON.parse(raw) as CardAction;
    if (typeof data?.sessionId === 'string' && /^[^\u0000-\u001f/\\]{1,64}$/.test(data.sessionId)) {
      return { sessionId: data.sessionId };
    }
    if (typeof data?.shortcut === 'string' && ALLOWED_SHORTCUTS.includes(data.shortcut)) {
      return { shortcut: data.shortcut };
    }
  } catch {}
  return {};
}

export function parseShortcutAction(want: Want): string {
  const raw = want.parameters?.[SHORTCUT_PARAM];
  return typeof raw === 'string' && ALLOWED_SHORTCUTS.includes(raw) ? raw : '';
}

export function recordShortcut(want: Want, cardAction?: string): boolean {
  const action = cardAction && ALLOWED_SHORTCUTS.includes(cardAction) ? cardAction : parseShortcutAction(want);
  if (!action) {
    return false;
  }
  shortcutSequence++;
  AppStorage.setOrCreate(SHORTCUT_KEY, `${action}:${shortcutSequence}`);
  return true;
}

export function extractShortcutAction(encoded: string): string {
  const separator = encoded.indexOf(':');
  const action = separator >= 0 ? encoded.substring(0, separator) : encoded;
  return ALLOWED_SHORTCUTS.includes(action) ? action : '';
}
