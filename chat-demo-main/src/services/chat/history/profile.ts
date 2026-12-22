import { restorePersonalization, usePersonalization } from '../../personalization.js'
import * as settings from '../../settings.js'
import { fail } from './errors.js'

/** 严格列出可迁移字段，不复制设置对象或整个 localStorage。授权、Key、定位与麦克风模式留在设备。 */
export const backupProfile = () => {
  const {
    locale,
    themePreference,
    accentColor,
    immersiveLight,
    hideComposerOnScroll,
    generation,
    autoLocalInfo,
    proactiveCharts,
    thinking,
    search,
    suggestedQuestions,
    ttsVoice,
  } = settings.useSettings.getState()
  const {
    aboutUser,
    responseStyle,
    instructionsEnabled,
    memoryEnabled,
    autoMemory,
    memories,
    personaCardsEnabled,
    personaCards,
    activePersonaId,
  } = usePersonalization.getState()
  return {
    locale,
    themePreference,
    accentColor,
    immersiveLight,
    hideComposerOnScroll,
    generation,
    autoLocalInfo,
    proactiveCharts,
    thinking,
    search,
    suggestedQuestions,
    ttsVoice,
    aboutUser,
    responseStyle,
    instructionsEnabled,
    memoryEnabled,
    autoMemory,
    memories,
    personaCardsEnabled,
    personaCards,
    activePersonaId,
  }
}

export const readProfile = (value: unknown) => {
  if (!value || typeof value !== 'object') {
    return fail('backupIncomplete')
  }
  const data = value as Record<string, unknown>
  if (
    !Array.isArray(data.memories) ||
    !Array.isArray(data.personaCards) ||
    typeof data.aboutUser !== 'string' ||
    typeof data.responseStyle !== 'string' ||
    !data.generation ||
    typeof data.generation !== 'object'
  ) {
    return fail('backupIncomplete')
  }
  const generation = data.generation as Record<string, unknown>
  return () => {
    restorePersonalization(data)
    if (data.locale === 'en-US' || data.locale === 'zh-CN') {
      settings.setLocale(data.locale)
    }
    const theme = data.themePreference
    if (theme === 'system' || theme === 'light' || theme === 'dark') {
      settings.setThemePreference(theme)
    }
    settings.setAccentColor(
      typeof data.accentColor === 'string' ? settings.normalizeAccentColor(data.accentColor) : null
    )
    settings.setImmersiveLight(data.immersiveLight === true)
    settings.setHideComposerOnScroll(data.hideComposerOnScroll === true)
    settings.setAutoLocalInfo(data.autoLocalInfo === true)
    settings.setProactiveCharts(data.proactiveCharts === true)
    settings.setThinking(data.thinking === true)
    settings.setSearch(data.search === true)
    settings.setSuggestedQuestions(data.suggestedQuestions === true)
    const voice = data.ttsVoice
    if (voice === 'stella' || voice === 'tide' || (__HARMONY_APP__ && voice === 'local')) {
      settings.setTtsVoice(voice)
    }
    const effort = generation.effort
    settings.setGenerationOptions({
      model: generation.model === 'deepseek-v4-pro' ? generation.model : 'deepseek-flash',
      readLinks: generation.readLinks === true,
      effort: effort === 'low' || effort === 'high' || effort === 'max' ? effort : null,
      maxTokens: settings.OUTPUT_LIMITS.find((limit) => limit === generation.maxTokens) ?? null,
    })
  }
}
