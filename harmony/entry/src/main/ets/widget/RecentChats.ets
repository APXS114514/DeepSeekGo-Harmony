import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { formBindingData, formProvider } from '@kit.FormKit';
import { hilog } from '@kit.PerformanceAnalysisKit';

const SNAPSHOT = 'chat_widget_recents';
const REGISTRY = 'chat_widget_ids';
const STALE = 24 * 60 * 60 * 1000;

interface Recent {
  id: string;
  title: string;
}

interface Snapshot {
  savedAt: number;
  chats: Recent[];
}

interface CardData {
  wide: boolean;
  id1: string;
  id2: string;
  id3: string;
  title1: string;
  title2: string;
  title3: string;
}

// 卡片进程只写 REGISTRY，主应用只写 SNAPSHOT，读取对端数据前清除当前进程的缓存。
function store(context: common.BaseContext, name: string, fresh: boolean): preferences.Preferences {
  if (fresh) {
    preferences.removePreferencesFromCacheSync(context, name);
  }
  return preferences.getPreferencesSync(context, { name });
}

export function recordCard(context: common.BaseContext, id: string, wide: boolean): void {
  if (!id) {
    return;
  }
  try {
    const ids = store(context, REGISTRY, false);
    if (wide) {
      ids.putSync(id, true);
    } else {
      ids.deleteSync(id);
    }
    ids.flush().catch(() => {
      hilog.warn(0, 'PocketChat', 'Cannot persist home screen widget');
    });
  } catch {
    hilog.warn(0, 'PocketChat', 'Cannot register home screen widget');
  }
}

function binding(wide: boolean, chats: Recent[]): formBindingData.FormBindingData {
  const data: CardData = {
    wide,
    id1: chats[0]?.id ?? '', title1: chats[0]?.title ?? '',
    id2: chats[1]?.id ?? '', title2: chats[1]?.title ?? '',
    id3: chats[2]?.id ?? '', title3: chats[2]?.title ?? ''
  };
  return formBindingData.createFormBindingData(data);
}

export function loadCard(context: common.BaseContext, wide: boolean): formBindingData.FormBindingData {
  if (wide) {
    try {
      const raw = store(context, SNAPSHOT, true).getSync('snapshot', '') as string;
      if (raw) {
        const snapshot = JSON.parse(raw) as Snapshot;
        const age = Date.now() - snapshot.savedAt;
        if (Array.isArray(snapshot.chats)) {
          if (!(age >= 0 && age < STALE)) {
            for (const chat of snapshot.chats) {
              chat.title = '';
            }
          }
          return binding(true, snapshot.chats);
        }
      }
    } catch {
      hilog.warn(0, 'PocketChat', 'Cannot load widget recents');
    }
  }
  return binding(wide, []);
}

export function isWideCard(context: common.BaseContext, id: string): boolean {
  try {
    return store(context, REGISTRY, false).getSync(id, false) === true;
  } catch {
    return false;
  }
}

let updates: Promise<void> = Promise.resolve();

/** 只接收摘要列表中的普通会话。明确用空字段清除旧数据，避免合并更新残留标题。 */
export function refreshCards(context: common.BaseContext, value: string, allowTitles: boolean): void {
  if (!canIUse('SystemCapability.Ability.Form')) {
    return;
  }
  updates = updates.then(async () => {
    const items = JSON.parse(value) as Recent[];
    if (!Array.isArray(items) || items.length > 3) {
      return;
    }
    const chats: Recent[] = [];
    for (const item of items) {
      if (typeof item?.id === 'string' && /^[^\u0000-\u001f/\\]{1,64}$/.test(item.id)) {
        chats.push({
          id: item.id,
          title: allowTitles && typeof item.title === 'string' ? item.title.slice(0, 72) : ''
        });
      }
    }
    const snapshot: Snapshot = { savedAt: Date.now(), chats };
    const cache = store(context, SNAPSHOT, false);
    cache.putSync('snapshot', JSON.stringify(snapshot));
    await cache.flush();
    const ids = Object.keys(store(context, REGISTRY, true).getAllSync());
    await Promise.all(ids.map((id: string) => formProvider.updateForm(id, binding(true, chats)).catch(() => {
      hilog.warn(0, 'PocketChat', 'Cannot refresh widget');
    })));
  }).catch(() => {
    hilog.warn(0, 'PocketChat', 'Cannot synchronize home screen widgets');
  });
}
