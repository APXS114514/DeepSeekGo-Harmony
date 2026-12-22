# Deepseek GO 交接

## 工作区

- **1.8.0 定位与回答标注**　`localInfo.ts` 在访问设备和缓存之前判断本轮是否需要所在地。明确城市优先，未指定城市的天气问题按直接问法识别。仅问所在城市时不额外自动开启搜索。超过 256 字符的查询、常见技术讨论和明确拒绝查询的问法会保守跳过自动查询。实时行情提醒同时要求行情主题和查询意图。回答中的「已自动查询」需有搜索结果，Open-Meteo 的「数据来源」与是否生成图表无关。旧会话中已有的定位和来源快照保持原样。`local-info-charts` 覆盖普通问题、指定城市、缓存命中后的下一轮、真实本地需求与误提示。

- **1.8.0 桌面卡片**　`ChatFormAbility` 提供 2×2 快捷入口和 4×2 最近对话卡片，`QuickShortcut` 校验路由参数，按 ID 打开普通会话。卡片进程和主应用分开写入注册表与摘要快照。标题默认关闭，防截屏或隐私状态未知时隐藏，快照超过 24 小时后下次刷新隐藏。通透背景由[桌面卡片配置](https://developer.huawei.com/consumer/cn/doc/harmonyOS-guides/arkts-ui-widget-configuration/)和系统决定。
- **1.8.0 跨设备取图**　`RemoteImages` 使用[协同服务](https://developer.huawei.com/consumer/cn/doc/harmonyOS-references/servicecollaboration-collaborationservice/)的双参数菜单。SDK 会警告 API 23，随附声明中双参数重载从 API 12 可用。仅平板和 2in1 且具备对应系统能力时显示。回传上限 9 张、40 MiB，前端检查文件头、当前草稿和 Key 后交普通附件上传流程。远端扫描以图片返回。
- **1.8.0 近场分享**　`ShareOut` 只在分享预览中点选[碰一碰](https://developer.huawei.com/consumer/cn/doc/doccenter-advanced-features/bpta-application-knock-file-share/)或[隔空传送](https://developer.huawei.com/consumer/cn/doc/doccenter-advanced-features/bpta-application-gesture-share)后注册发送。隔空传送需 API 20+。退出、切后台、主动取消或等待 60 秒后注销监听。系统接手后由接收端确认结果。
- **1.8.0 单手布局**　`chat-demo:hand-preference` 默认标准。手动左右布局不订阅系统事件。选择智感握姿后，前台窄屏手机在非悬停模式下按需加载 [Motion](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-Guides/motion-guidelines/)，需 API 20+、对应硬件和 `ohos.permission.DETECT_GESTURE`。握姿稳定 350 ms 后切换样式，双手或检测失败恢复标准布局。

- **1.8.0 对话整理与阅读**　侧栏的文件夹、收藏和置顶使用 `chat-demo:organizer`，只保存关联和名称。收藏跳转可切换到原消息版本。撤回保留兄弟提问及其他回答版本。会话保存事务按摘要引用回收附件，历史残留可到「数据管理 → 本地存储」统计后清理。查找入口位于最近一条提问下方，支持跨行内标记匹配；回答含至少两个标题时显示目录。
- **1.8.0 备份**　导出 ZIP 使用兼容的 v3 格式及 `deepseek_go: 1` 扩展，保留分组和整理信息。文档原件与个性化资料默认不导出，恢复偏好另需勾选。会话及附件先提交 IndexedDB，再写入本机整理信息和已选择的偏好。两种存储不共享事务。ZIP 未加密，排除应用保存的 Key。鸿蒙导出前检查成品 512 MiB 上限，原生端超限时回复状态码 4。详见 [归档格式](../chat-demo-main/src/services/chat/history/README.md)。
- **1.8.0 用量**　`chat-demo:token-usage-v1` 按北京时间保留近 30 天各模型的本机汇总。收到 `message_stop` 后计入一次，含记忆和追问，不含无痕、语音和文件解析。按 [官方价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/) 和请求开始时段在本地估算，费率维护在 `services/api/usage.ts`。未覆盖的计费时段显示破折号。
- **1.8.0 扫描和朗读**　[文档扫描](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-guides/vision-documentscanner/) 依赖手机或平板的 `SystemCapability.AI.Component.DocScan`，最多 9 页、整批 40 MiB，仅在原生半模态完全关闭后启动，扫描保存后按普通附件处理。朗读通过 `ReadingSession` 注册 AVSession 和音频播放长时任务，锁屏只显示通用标题，本机继续重读当前短句，在线朗读恢复 AudioContext。页面退出会关闭原生弹窗及失效分享任务。
- **1.7.2 备份、图表和附件**　ZIP 读写共用未压缩大小限制（清单 64 KiB、其他单条 64 MiB、总量 2 GiB），导入在读目录时拦截，导出复用 Blob 大小。Mermaid 关闭流程图 HTML 标签并保留 SVG 清洗。附件保存复用系统状态，取消时静默，失败可重试。待真机验证文件选择器和大备份。
- **1.7.2 输入与分享**　普通和无痕新对话分别使用 `null` 和 `PRIVATE_DRAFT`，发送和转移草稿沿用所属模式。输入时复用系统提示词的 Token 估算，提交时才组装附件。浏览器 `security-stability` 已验证跳过无效分享、切换模式保留草稿、普通请求和 IndexedDB 隔离，待真机验证系统分享。
- **当前版本**　源码 `1.8.0`（`versionCode: 1000027`），包名保持 `com.pocketchat.deepseek`（覆盖安装依赖）。接手时用 `git status --short` 和 `git log -1 --oneline` 查看状态。
- **1.7.1 审查修复与加固**：完成高/中/低危全量代码审查修复——鸿蒙原生层加固 `ShareInbox` 外部 `file://` URI 白名单与异步分块读取、`FileSaver`/`ShareOut` 零冗余分块异步写入、`Index` 的 `windowStatusChange` SysCap 守卫与 API 12–25 原生主题同步、`BackgroundReply` API 13–25 通知设置回退、`LocalSpeech`/`TextScanner`/`LocationService`/`WindowPrivacy`/`ShareOut` 资源与并发修复；前端加固 ZIP 炸弹体积与压缩比限制、来源与引用 `http:`/`https:` 校验、HTML/SVG 活跃附件下载隔离、鸿蒙应用内图片预览弹窗与文档原生保存、Mermaid `<img/...>` 与 SVG/CSS 清洗、`viewport.ts` 纵向缩放软键盘修复、`Spectrum` `-Infinity`/`NaN` 修复、`harmony.ts` 单路分发与 `AbortSignal` 支持、`memory.ts` 队列超时与版本冲突防护、`sse.ts` 中止语义、`store.ts`/`backup.ts` 持久化与无痕内存边界、朗读/录音重采样、浮层 `visualViewport` 与无障碍、顶层 `ErrorBoundary`。
- **最近 HAP 包**（仅用户明确要求时打包当前源码；更早版本的包保存在本地 `HAPS/`，SHA-256 见 GitHub Releases 与 Git 历史）：
  - `1.7.0` 测试包：`HAPS/Deepseek-GO-1.7.0-unsigned.hap`（构建自 `ef65512`，`1000024`，SHA-256 `41268f01e4dfd9b87f636fc8713f5fc99108079af08ee7bac5a74925404b48c4`），在上一份测试包基础上统一附件入口、原生弹层提前回传结果、位置信息移至隐私并预渲染设置页签。HarmonyOS 26.0.0 SDK Release 构建跳过签名、无签名块；包内核对 `com.pocketchat.deepseek`、`1.7.0` / `1000024`、Release 非调试、最低 API 12、目标 API 26、`VIBRATE` 与 `APPROXIMATELY_LOCATION` 权限、`ohos.ability.shortcuts`、沉浸光感配置、155 个网页资源（与 `rawfile/chat/` 逐字节一致）、1024 × 1024 双图层启动器图标、欢迎页 Logo、上游许可证和图像授权声明。待用户签名安装真机实测。
  - 上一份 `1.7.0` 测试包归档为 `HAPS/Deepseek-GO-1.7.0-e82f2f1-unsigned.hap`（SHA-256 `6f6ced27f79281d4d845d65dbc6d2898ed2c1c099e8dd7f99143a8c75ee95a3d`）。
  - `1.6.0` 最新正式版：`HAPS/Deepseek-GO-1.6.0-unsigned.hap`（标签 `v1.6.0`，构建自 `5e3e32f`，SHA-256 `9981364c6a49e644196bb03979e13bdf2d1d7513823bdb7b36338f609ba8413a`）。
- **密钥与规则**：API Key 由用户在设备上填写，经受限 ArkWeb 消息通道存入鸿蒙 Asset Store；测试一律使用模拟 Key 和回复。版本、提交、发布和目录规范见 [`AGENTS.md`](../AGENTS.md)，用户可见变更见 [`CHANGELOG.md`](CHANGELOG.md)，贡献流程见 [`CONTRIBUTING.md`](CONTRIBUTING.md)，本机维护配置见根目录 `AGENTS.local.md`。

## SDK 与编译工具

| 项目 | 配置与说明 |
| --- | --- |
| 编译 SDK | HarmonyOS 26.0.0（实测 `compileSdkVersion: 26.0.0.105`），通过 Hvigor 调用 ArkTS 编译器打包 HAP。 |
| 目标与最低版本 | [`harmony/build-profile.json5`](../harmony/build-profile.json5) 配置 `targetSdkVersion: "26.0.0"`、`compatibleSdkVersion: "5.0.0(12)"`、`runtimeOS: "HarmonyOS"`。调用高版本 API 时按版本和设备能力检测，保留 API 12 普通路径。 |
| 原生层 | `harmony/entry/src/main/ets/` 承载窗口、系统栏、窄屏原生顶栏及原生服务。 |
| 前端层 | `chat-demo-main/` 使用 pnpm + Rspack；`pnpm build:harmony` 将内置网页输出至 `harmony/entry/src/main/resources/rawfile/chat/`，并随包附带 [`ARTWORK-NOTICE.txt`](../ARTWORK-NOTICE.txt)（CC BY-NC-ND 4.0）与上游 `chat/LICENSE`（MIT）。 |
| 图片与图标 | 欢迎页 Logo 源为 `assets/images/logo.png`；启动器图标源为 `assets/images/app-icon.png`（1024 × 1024 双图层分层描述文件，冷启动沿用 PNG）。 |

## 现行架构与原生桥接

### 沉浸光感开关

- **1.8.0 新增控件**　鸿蒙网页侧在 [harmony.css](../chat-demo-main/src/app/harmony.css) 集中处理 `data-glass`。回答目录、侧栏快捷入口、文件夹操作、本地存储和分享选项使用 `capsule`，确认主按钮使用 `accent`，消息操作区使用 `tools` 提供按下、键盘焦点与收藏选中反馈。仅 `floating` 查找栏和回到底部按钮采样背景，键盘、窗口过渡及抽屉遮盖时停用模糊。关闭开关、减少透明度、高对比度、强制颜色或缺少模糊支持时保留基础样式。

- **应用级静态配置**：[`harmony/entry/src/main/module.json5`](../harmony/entry/src/main/module.json5) 的 `module.metadata` 配置 `ohos.arkui.UIMaterial.state = "enable"`（要求 `targetSdkVersion >= 26.0.0`），作用于支持系统材质的原生 ArkUI 组件（`default`/省略沿用默认，`disable` 全局禁用）。排查用 `uiMaterial.getMaterialInfo()` 与 `uiMaterial.isImmersiveMaterialSupported()`。[启用指南](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-Guides/arkts-immersive-light-sense-enable) · [组件适配](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/arkts-immersive-light-sense-component-adaptation/)
- **前端与原生联动**：设置项「通用设置 → 外观 → 沉浸光感」默认开启（`chat-demo:immersive-light`），由 [`App.tsx`](../chat-demo-main/src/app/App.tsx) 更新 `data-immersive-light`，[`ChatInput.module.css`](../chat-demo-main/src/components/chatInput/ChatInput.module.css) 控制半透明底、模糊与高光（软键盘弹起、抽屉/弹窗过渡、减少透明度或高对比度时自动降级）。支持原生材质的 API 26 设备会给窄屏透明顶栏操作按钮应用 `THIN` 材质，并在「识别图片文字」使用带 `SymbolGlyph` 图标的 `CustomDialogController` 系统背板弹窗。
- **扩展光感（原生弹层）**：`DeviceBridge` 在 API 26 且 `supportsImmersiveMaterial()` 时上报 `immersiveUi`。设备支持识字或文档扫描时，回形针打开「添加附件」，按设备能力显示上传、扫描、拍照识字和图库识字。两项能力均不支持时直接上传。网页侧仅在 `immersiveUi` 且「沉浸光感」开启时，经 `native-menu`（会话「…」、右键和触屏长按菜单）、`native-confirm`（删除会话、清空历史、清空记忆、删除人设卡）和 `native-sheet`（「添加附件」半模态）请求 [`ImmersiveUi.ets`](../harmony/entry/src/main/ets/services/ImmersiveUi.ets) 的原生弹层；其他情况或返回 `unavailable` 时使用网页菜单或弹窗（按钮数量不随光感开关变化）。桌面快捷方式「识别图片文字」通过 `useScanText` 直接打开原生/网页拍照或图库选择。弹窗用 `CustomDialogController`（`customStyle: false`），半模态挂在 `Index.ets` 的 `bindSheet`，2 秒内未出现视为失败；除文档扫描需等待半模态完全关闭外，其他原生弹层在 `onWillDisappear` 即发回结果（保留 `onDidDisappear`/`onDisappear` 兜底），网页侧用 ref 防止重复点击并在打开与识字忙碌期间保持按钮非禁用态（仅设 `aria-expanded` / `aria-busy`），避免关闭后变灰或恢复滞后。`DeviceBridge` 同一时间只允许一个原生弹层（含识字菜单）。顶栏按钮材质改为 `interactive: true` 并带 `lightEffect`，点按时 `SymbolGlyph` 播放 `BounceSymbolEffect`。网页侧悬浮按钮和胶囊开关的玻璃样式由 `--glass-*` 变量控制，减少透明度、高对比度或强制颜色时降级。

### 原生服务与消息通道

原生服务位于 `harmony/entry/src/main/ets/services/` 与 `window/`，经受限 ArkWeb 消息端口与 [`services/harmony.ts`](../chat-demo-main/src/services/harmony.ts) 通信。`DeviceStatus.ets` 统一状态码：`0` 成功、`1` 取消、`2` 权限被拒、`3` 不支持、`4` 文件过大、`-1` 通用失败，其余正数透传系统错误码。

| 能力 | 原生模块 | 网页侧 / 要点 |
| --- | --- | --- |
| 能力上报 | `DeviceBridge.ets` | 端口连接后发送 `device-features`（含 `deviceType`、`immersiveScanMenu`、`location` 等），按 `canIUse` 决定入口显示。 |
| 按需模糊定位 | `LocationService.ets` | 仅声明 `APPROXIMATELY_LOCATION`（API 12+ `geoLocationManager`），只在前台单次定位并本机反地理编码，仅返回国家/省/市/区县（不传坐标与街道），5 分钟内存缓存；`.geolocationAccess(false)`。鸿蒙设置位于「设置 → 隐私」防截屏下方（`chat-demo:auto-location`，默认关），回答内「前往设置」直达隐私页签；网页版仍留在「通用设置」手动选省市。 |
| 语音输入与麦克风 | `VoiceInput.ets`、`Microphone.ets` | 支持系统离线识别（Core Speech Kit，`zh-CN`，`vadEnd` 3s，最长 60s）与 DeepSeek API（16 kHz WAV → `/v1/tools/asr`），模式存 `chat-demo:voice-input-mode`（默认离线）。支持空白输入框按住说话、上滑取消、延迟启动兜底。 |
| 图片识字 | `TextScanner.ets`、`ScanSourceMenu.ets` | `cameraPicker` / `PhotoViewPicker` + Core Vision Kit `textRecognition`，无需相机/相册权限，长边缩至 4096 px 并开启方向检测；由 `useScanText.ts` 接入回形针「添加附件」菜单/半模态与桌面快捷方式，识别中回形针显示忙碌态不变灰，原生菜单失败回退网页菜单。 |
| 触感反馈 | `Haptics.ets` | 网页发送 `haptic`（`voice-start`、`voice-cancel`、`reply-first-token`、`thinking-done`、`copy`、`menu`），原生按 `isSupportEffectSync` 选择预置效果，`usage: 'touch'` 遵循系统触感设置，仅前台触发并限制 35 ms 最小间隔；声明 `ohos.permission.VIBRATE`。 |
| 桌面快捷方式 | `QuickShortcut.ets`、`shortcuts_config.json` | `module.json5` 的 `ohos.ability.shortcuts` 声明新对话、语音、识字、无痕四项，`Want` 参数 `pocketChatShortcut` 只接受白名单动作；`EntryAbility` 按通知跳转 > 快捷方式 > 分享的优先级分发，带递增序号写入 AppStorage，页面转发给网页执行（设备不支持语音或识字时提示）。 |
| 原生光感弹层 | `ImmersiveUi.ets` | 原生菜单、确认弹窗与「添加附件」半模态，见上文「扩展光感」。 |
| 本机朗读 | `LocalSpeech.ets` | 复用回答播放状态，按能力分段调用 Core Speech Kit；失败可重试或切换 API 音色。 |
| 接收/发起分享 | `ShareInbox.ets`、`ShareOut.ets` | `ohos.want.action.sendData` 支持文本、链接、图片、PDF 和 Office 文档（单文件 20 MB、整批 40 MB、最多 9 项），冷启动排队等 Key 就绪后导入。分享单条回答/分支支持纯文本、Markdown 与 Canvas 长图，二进制帧写沙箱缓存并定期清理超 24 小时文件。 |
| 导出记录 | `FileSaver.ets` | `DocumentViewPicker.save`；ZIP 以二进制帧传输（4 字节小端头长 + JSON 头 + 数据，上限 512 MB）。 |
| 后台回复与通知 | `BackgroundReply.ets`、`EntryAbility.ets` | `generating` 状态同步原生，前后台切换时申请/释放短时任务（`requestSuspendDelay`）；隐藏态先持久化再发 `reply-done`（裁剪摘要防超 8192 字符端口限制），后台发 `SERVICE_INFORMATION` 通知并带 `pocketChatSessionId` 跳转，回前台自动清通知。 |
| 窗口与交互 | `ChatHeader.ets`、`WindowInsets.ets`、`WindowPrivacy.ets`、`FoldHover.ets`、`FontScale.ets` | 窄屏原生顶栏与网页 `MobileHeader` 像素对齐；`Window.setWindowPrivacyMode` 防截屏并由 Preferences 持久化；全屏悬停分居折痕上下；字体缩放随系统 `0.8–1.75`（`--app-font-scale`）；`Index.ets` 用 `.darkMode(WebDarkMode.Auto)` 并在 API 26+ 用 `setColorMode` 同步原生弹层配色；[`backStack.ts`](../chat-demo-main/src/services/backStack.ts) 统一接管系统返回手势。 |

### 前端核心机制与存储

- **主题与外观**：默认主题色 `DEFAULT_ACCENT = '#66ccff'`（[`settings.ts`](../chat-demo-main/src/services/settings.ts)），`harmony.css` 在 `[data-custom-accent]` 下用 `color-mix` 派生浅/深色中性背景与深色输入区色调。
- **对话策略与工具路由**（[`store.ts`](../chat-demo-main/src/services/chat/store.ts)）：
  - 含附件、开启智能搜索、需阅读新链接或保留历史网页结果时路由至 Flash；首选 Pro 的纯文本请求使用 Pro。阅读链接默认开启且可独立关闭（关闭时不回传历史网页签名块）。请求省略 `safety_check`，保留 `refusal` 提示。
  - **无痕对话**（`ephemeral: true`）：仅驻留内存与 `db.keepFilesInMemory`，离开即销毁；携带自定义指令与人设卡，不带记忆也不触发提炼。
  - **1.7.0 本地信息与图表**：[`localInfo.ts`](../chat-demo-main/src/services/localInfo.ts) 注册表内置 Open-Meteo 逐日天气（[`Index.ets`](../harmony/entry/src/main/ets/pages/Index.ets) CSP `connect-src` 放行 `geocoding-api.open-meteo.com` 与 `api.open-meteo.com`，超时 4.5s、缓存 15 分钟），开关 `chat-demo:auto-local-info`（默认开）；失败或非天气本地场景自动走 `deepseek_web_search`（Flash），上下文拼入当轮用户消息以保前缀缓存；汇率/股价等实时数据未开智能搜索时在回答顶部提示并提供一键开启。[`chart.ts`](../chat-demo-main/src/services/markdown/chart.ts) 与 [`ChartBlock.tsx`](../chat-demo-main/src/components/markdown/ChartBlock.tsx) 渲染 ` ```chart ` 块，仅保留「图表 / 数据表」切换（无代码页签，复制/分享/朗读走 [`plainText.ts`](../chat-demo-main/src/services/markdown/plainText.ts)），开关 `chat-demo:proactive-charts`（默认开，开启时静态准则写入 `system`，关闭时按需附入当轮）；流程图继续用 Mermaid。
  - **1.7.0 撤回与分支**：支持撤回上一轮、从消息创建对话分支及侧栏分支分组展示（`branches.ts`、`sessionGroups.ts`）。
  - **猜你想问**：`chat-demo:suggested-questions`（默认关），前台回答完成后用 Flash 生成最多 3 条建议，点按填入草稿不覆盖已有输入。
- **个性化与记忆**（[`personalization.ts`](../chat-demo-main/src/services/personalization.ts)、[`memory.ts`](../chat-demo-main/src/services/memory.ts)）：
  - 写入 localStorage：`chat-demo:custom-instructions`（每项 ≤ 1500 字）、`chat-demo:memory`（每条 ≤ 200 字，≤ 100 条）、`chat-demo:persona-cards`（≤ 24 张，提示词 ≤ 4000 字）；只有选择「附带个性化和偏好」才会随历史导出。清空对话保留这些设置。
  - 会话首轮将记忆冻结为 `Session.memorySnapshot`，后续轮次仅剔除已删条目（新增/修改从下个新对话生效），防止每轮变动 `system` 破坏前缀缓存。
  - 后台提炼与整理共用串行 Promise 队列，使用 `deepseek-flash`（独立请求 `high`），本地保守过滤疑似密钥/密码/证件/银行卡条目。
- **附件、余额与上下文**：
  - Files API 体积上限：版面解析 PDF/Word/PPT 100 MiB、图片 64 MiB、`user_data` 32 MiB。[Files API](https://api-docs.deepseek.com/zh-cn/guides/files_api/)
  - [`attachments.ts`](../chat-demo-main/src/services/attachments.ts) 上传前将长边 > 4096 px 图片等比缩小（动图保留首帧），本地预览与历史保留原件；发送前自动检查并补传历史超限旧图。[视觉限制](https://api-docs.deepseek.com/zh-cn/guides/vision/#限制)
  - 合并导入使用 ZIP 暂存、IndexedDB 事务与 Web Locks 串行保护，保留同 ID 本地会话，校验失败回滚。
  - 吸收上游 v0.1.4 的导入优化与兼容修复。校验和导入复用 ZIP 目录与读窗口，分批暂存会话和图片，只回填受影响会话的图片 MIME。设置按已读取的归档条目显示进度，随后进入保存阶段，关闭再打开设置可继续查看。归档按原条目顺序检查，可读取附件紧随会话或集中位于索引之后的 ZIP，保留合并跳重与覆盖事务回滚。附件补传、会话树导入、历史搜索和鸿蒙定位使用旧内核可用的排序与中止检查，缺少 `dvh` 时视口回退至 `vh`。[上游 v0.1.4 改动](https://github.com/deepseek-ai/chat-demo/compare/v0.1.3...v0.1.4)
  - 余额查询 `GET /user/balance` 仅在「数据管理」页签处于激活状态时发起（`ApiBalance` 接收 `active` 参数，切走后中止请求并暂停计费时段计时器，再次切回仍刷新），内存缓存按 Key 隔离；峰谷时段按北京时间及内置 2026/2027 法定节假日计算（未覆盖年份工作日标「待更新」）。
  - **设置页签分批预渲染**（[`SettingsDialog.tsx`](../chat-demo-main/src/components/settings/SettingsDialog.tsx)）：打开弹窗时先只渲染当前页签；待入场动画结束后在浏览器空闲时每次预渲染一个其他页签，后台排版一帧后以 `content-visibility: hidden` + `inert` + `aria-hidden` 缓存排版；每个页签有独立 `id` / `aria-controls`，切换时仅切换可见性、播放入场淡入、回到顶部并记录 `performance.measure('settings-tab-switch')`；「外观 / 对话 / 语音」二级页保持按需渲染。
  - 上下文估算满 90% 预警；服务端明确超限时保留消息与本地附件、还原草稿并暂停重复发送。
- **输入与多形态交互**：
  - 软键盘：鸿蒙手机/平板普通 Enter 由输入法换行；2in1 实体键盘 Enter 发送、`Shift+Enter` 换行、`Ctrl/⌘+Enter` 提交。
  - 2in1 快捷键（[`shortcuts.ts`](../chat-demo-main/src/app/shortcuts.ts)）：`Ctrl+N` 新对话、`Ctrl+B` 开关侧栏、`Ctrl+,` 设置；会话条目支持鼠标右键菜单与键盘焦点导航。
  - 阅读自动收起输入框（`chat-demo:hide-composer-on-scroll`）保留 DOM 与草稿；网页拖拽支持拖入文本/链接/文件及从复制按钮拖出纯文本；ArkWeb 缩放时由网页顶栏接管并按比例换算安全区与上滑手势距离。

## 关键约束与防踩坑记录

### DeepSeek API 实测行为

- **未文档化的 32,768 Token 输入限制**：请求开启 `title`、`deepseek_read_url` 或 `deepseek_web_search` 任一项时，服务端限制**最新一条用户消息（文字 + 附件合计）≤ 32,768 Token**，超限返回 400（`user input too long, N tokens exceeds max 32768 tokens`）。更早轮次附件、`system`、`latest_reminder` 和深度思考不触发。
  - 处理方式：[`store.ts`](../chat-demo-main/src/services/chat/store.ts) 通过 [`errors.ts`](../chat-demo-main/src/services/api/errors.ts) 的 `isUserInputTooLong` 捕获首包前 400，去掉 `title`（且消息不含链接时关闭本次阅读链接）自动重发一次；若开启了智能搜索或提问含链接则展示中文说明 `replyInputTooLongForTools`。上下文总长超限（1,048,576 Token）由 `isContextOverflow` 识别，带 `title` 时会先触发 32K 检查再回退到上下文超限提示。
- **前缀缓存实测（2026-11-19，直连 `/anthropic/v1/messages`）**：
  - 命中粒度 64 Token，上一次请求末尾约 100–250 Token 不会命中。
  - **不影响命中**：`tools` 增删 `deepseek_web_search` / `deepseek_read_url`、首轮 `title: { enabled: true }`、以及在最新提问前追加新的 `latest_reminder`（服务端保留历史 reminder 原位）。
  - **整段不命中（命中 0）**：切换模型（Flash ↔ `deepseek-v4-pro`）或切换深度思考开关。缓存按「模型 × 思考模式」隔离；当前客户端未因缓存限制自动路由（如附件/搜索切 Flash）。

### 鸿蒙原生与 ArkWeb 坑点

- **折叠屏旋转锁定**：`FoldSplitContainer` 展开时会调用 `setPreferredOrientation(AUTO_ROTATION)` 覆盖系统旋转锁定。已彻底移除该组件，保持 `module.json5` 的 `follow_desktop`，改由 `FoldHover.ets` 直接监听显示服务横向折痕（API 20+ 优先实时折痕接口，旧版按旋转角度换算）。[显示接口](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-references/js-apis-display/)
- **识字弹窗背板透明**：`openCustomDialog(ComponentContent)` 自定义背板不支持系统沉浸材质，深色下会透明叠字。必须使用 `CustomDialogController` 的系统背板（默认 `ULTRA_THICK` 材质）。[光感 FAQ](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-Guides/arkts-immersive-light-sense-faq/)
- **启动器图标降采样**：HarmonyOS 26.0.0 资源工具只要检测到纹理压缩配置（即使已关闭），就会把启动器图标压到 512 × 512。Entry 的 Hvigor 任务必须在资源编译前移除该配置，以保留 1024 × 1024 双图层。
- **常驻侧栏禁止 `content-visibility: hidden`**：对宽屏常驻侧栏加 `content-visibility: hidden` 会导致 Pura X Max 内屏收起侧栏后，反复点按输入框触发渲染进程约 500px 异常平滑滚动回跳（见 [issue #1](https://github.com/APXS114514/DeepSeekGo-Harmony/issues/1)）。仅允许窄屏抽屉在关闭动画结束后加 `data-idle` 使用该优化；常驻侧栏须保持 `content-visibility: visible`。
- **ArkWeb 键盘掉帧与视口跳变**：
  - ArkWeb 键盘常只上报一次 `ResizeVisibleViewport` 跳变。[`viewport.ts`](../chat-demo-main/src/app/viewport.ts) 须先读完视口/窗口尺寸再写样式、同帧合并更新、数值不变不重写。
  - 键盘过渡时长只能写在带 `data-viewport-motion` 的框架和弹窗遮罩自身（不要挂在 `body` 造成全树继承与整页重算）；`--frame-safe-bottom` 直接取键盘最终位置，过渡期间不变；`offsetTop` 实时补偿（顶部安全区不再扣减 `visualViewport.offsetTop`）。ArkWeb M114 已支持 CSS `@property`。
  - 过渡期间暂关输入栏背景模糊，宽屏来源面板固定宽度平移以减少布局重算。
- **宽屏挖孔避让**：[`WindowInsets.ets`](../harmony/entry/src/main/ets/window/WindowInsets.ets) 将完全落在窗口顶/底 25% 内的左右挖孔与重复系统避让带转为上下避让，居中侧边挖孔与非全屏窗口沿用原值。真机排查用 `hdc hilog | grep PocketChat` 查看原始避让矩形。
- **性能排查**：用户版系统 `web.debug.devtools` 设置会报 1001；可用 `hitrace` 录 `graphic ace app nweb animation sched freq` 定位掉帧。
- **麦克风与语音授权**：ArkWeb 仅对内置 HTTPS 页面放行录音权限，首次同意后写入原生 Preferences，后续每次仍查系统权限，避免每次按住说话重复弹窗。
- **测试脚本注意事项**：自动记忆默认开启，每轮回复会额外发一次 `/anthropic/v1/messages`，按请求次数断言的回归需先在 localStorage 关闭自动记忆；清空语音草稿前等待 100 ms 避开移动光标打断全选；`motion-smoke.test.mjs` 存在偶发 `setViewportSize(942, 680)` 后的 `settleFrame(680)` 时序竞态，复跑即可确认。

## 验证与后续

### 浏览器回归与截图

脚本位于 [`chat-demo-main/tests/harmony/`](../chat-demo-main/tests/harmony/)，依赖开发依赖 `playwright-core`（默认调用本机 Chrome，可用 `CHROME_PATH` 指定其他 Chromium 浏览器）。在 `chat-demo-main/` 运行：

- 全量回归：`pnpm test:harmony`（先执行 `pnpm build:harmony`，再由 `run.mjs` 顺序执行全部 `*.test.mjs`）。
- 单项运行：`node tests/harmony/run.mjs <片段>`；设置 `SHOTS_DIR=<目录>` 可保存截图。
- 重新生成 README 截图：`pnpm screenshots`（脚本 `readme-shots.mjs`，输出到 `assets/images/screenshots/`）。

当前有 21 项回归，使用模拟 DeepSeek API、ArkWeb 端口或原生控制器。

- `document-scan` 检查扫描取消、重复操作、分块读取、文件格式和大小、资源关闭及原生 512 MiB 保存边界。`adaptation` 补充扫描落入草稿、错误重试、用量统计和无痕隔离。
- `reading-lifecycle` 检查系统播控、长时任务、本机朗读和分享、退出弹窗。`device-features` 补充两种朗读暂停继续和超限备份。对话及编辑用例覆盖撤回、清理、整理信息回导和对话查找。

- `adaptation`：顶栏对齐、返回手势分层、字体缩放、键盘安全区、无痕对话、后台通知、2in1 快捷键/右键菜单，以及旧内核备份导入、大附件进度、重开设置、合并跳重与损坏归档回滚。
- `appearance-settings`：默认主题色、背景跟随主题色、设置项分隔。
- `brand-sider-smoke`：Logo、Key 保存与失败重试、宽窄侧栏切换。
- `conversation-management`：撤回上一轮、对话分支创建与侧栏分支分组。
- `device-features`：接收/发起分享、语音输入与按住说话、原生/网页识字菜单、导出保存与重新导入、防截屏与悬停。
- `edit-regression`：历史消息编辑、版本切换与草稿保留。
- `haptics`：关键交互触发系统触感反馈消息。
- `immersive-light-extended`：原生菜单、确认弹窗与「添加附件」半模态的请求、打开/识字中不置灰与防重入、不可用回退网页菜单，关闭沉浸光感后保持入口数量不变并恢复网页菜单，胶囊开关与悬浮按钮光感样式，以及原生 `onWillDisappear` 静态核对。
- `input-limit`：32,768 Token 回退与提示、旧内核大图缩放、历史补传失败后重试与原件保留。
- `local-info-charts`：按需定位开关、Open-Meteo 天气与失败回退、活动搜索、实时数据未开搜索提示、主动/按需图表渲染与纯文本复制、Mermaid 共存。
- `location-service`：原生定位权限、前后台守卫、粗粒度脱敏与缓存回退。
- `microphone-permission`：原生麦克风首次授权、连续录音、页面重建与权限撤销。
- `motion-smoke`：键盘视口合并过渡、继承变量稳定、抽屉 `data-idle` 与常驻侧栏 `content-visibility: visible`、来源面板宽度稳定。
- `quick-shortcuts`：四种桌面快捷动作、冷热启动派发与不支持时的提示。
- `security-stability`：原生分享 URI/分块读写/SysCap 静态核对，以及 ZIP 炸弹拦截、外链协议过滤、Mermaid 清洗、鸿蒙图片应用内预览与 SVG 文档保存、纵向缩放软键盘、无 Key 分享与弹窗屏蔽快捷键。
- `personalization`：自定义指令、记忆快照与前端提炼/整理/撤销、人设卡。
- `settings-prerender`：设置首帧仅挂载当前页签、空闲分批预渲染与 `content-visibility: hidden` + `inert` 缓存、余额仅在选中「数据管理」时请求与重进刷新、切换复用 DOM 节点、回到顶部、耗时打点及页签首帧高亮。
- `window-orientation`：悬停折痕实时/旧版坐标、非全屏回退与旋转策略。
- `window-sizes`：320–942px 悬浮窗/分屏布局、设置二级页动效与页签首帧切换高亮。

### 静态检查与 HAP Release 打包

- **1.8.0 源码验证**　类型、Oxlint、Web 与鸿蒙前端生产构建及 23/23 项回归通过。HarmonyOS 26.0.0 SDK 的 CodeLinter 错误级检查和 `default@CompileArkTS` 编译通过，最低兼容 API 12。现有 `HAPS/Deepseek-GO-1.8.0-unsigned.hap` 来自 `333e227`，不含本次新增的四项功能。Windows 下 pnpm 11 复用已安装依赖时可在当前进程设置 `pnpm_config_verify_deps_before_run=false`、`pnpm_config_shell_emulator=true`。
- **1.7.1 全面验证与未签名包**：类型检查（`pnpm type`）、Lint（`pnpm lint`）、Web 与鸿蒙双端生产构建、19/19 项浏览器回归（含 `security-stability`）、HarmonyOS 26.0.0（`26.0.0.865`）`codelinter` 与 `hvigorw assembleHap` Release 打包及 HAP 元数据核验（`1.7.1` / `1000025`、`rawfile/chat/` 155/155 逐字节一致、无签名块、含 `LICENSE` 与 `ARTWORK-NOTICE.txt`）全部通过；未签名产物已归档至 `HAPS/Deepseek-GO-1.7.1-unsigned.hap`（SHA-256：`6d04a7ab6fb56af8a1acb93b858dd67998cc6c8659ba476c47dfd192640dee15`）；未连接真机。
- **工具位置**：本机没有 pnpm、DevEco Studio 或系统 Java 时，命令行工具、Node 和 Java 的路径及等价命令见根目录 `AGENTS.local.md`。`PackageHap` 需要 Java，缺少时 ArkTS 编译通过但打包报 `00308018 Unknown Error`。
- **前端检查**（在 `chat-demo-main/`）：`pnpm type`、`pnpm lint`、`pnpm build:harmony`、`pnpm build`。
- **ArkTS 检查**（在 `harmony/`）：`codelinter -p default -e error entry/src/main/ets/...`。
- **Release HAP 打包流程**（仅用户明确要求时执行）：
  1. 核对 `harmony/AppScope/app.json5` 中的当前 `versionName` / `versionCode`。
  2. 在 `chat-demo-main/` 执行 `pnpm build:harmony`。
  3. 在 `harmony/` 用 HarmonyOS 26.0.0 SDK 执行：
     `hvigorw assembleHap --mode module -p product=default -p module=entry@default -p buildMode=release --no-daemon`
  4. 校验产物：确认构建日志跳过签名且无签名块；解包核对 `module.json`（`com.pocketchat.deepseek`、版本与版本代码、Release 非调试、最低 API 12、目标 API 26、权限、分享技能、`ohos.arkui.UIMaterial.state`）；核对网页资源与 `rawfile/chat/` 逐字节一致、1024 × 1024 双图层启动器图标、欢迎页 Logo、`chat/LICENSE` 与 `chat/ARTWORK-NOTICE.txt`。
  5. 复制为 `HAPS/Deepseek-GO-<版本>-unsigned.hap` 并记录 SHA-256。

### 真机待验证清单

- **1.8.0 鸿蒙功能**　两种尺寸的卡片首次添加、刷新、删除对话、标题隐私和冷启动跳转。同账号平板或 2in1 调用手机拍照、扫描及图库，测试取消和多图回填。两台兼容设备验证碰一碰、隔空传送和切后台撤销。兼容手机验证左右换手、双手恢复标准、软键盘、折叠悬停和不支持时的手动选择。

> 1.4.2–1.6.0 已在真机（含 HOP-AL10 / HarmonyOS 7.0.0.111）确认通过：离线语音与首次麦克风授权、拍照/图库识字与弹窗取消、侧滑返回分层、跟随系统深浅色、系统字体缩放、后台生成通知与点击回会话、余额明细加载、内屏旋转锁定、软键盘换行、展开态收起侧栏反复点按无回跳、内屏挖孔居中与设置无横向溢出。

当前仍待真机实测：

- **1.8.0**　覆盖安装后的历史数据、长对话查找、文档扫描拍摄与图库多页回填、PDF 可用性、后台和锁屏朗读、耳机播控、分享防重入及离开页面时的弹窗回收。用真实大备份检查内存、文件管理器和恢复偏好，核对实际 API 账单。
- **1.7.0 新增**：模糊定位首次授权与二次引导去设置、本机反地理编码中英文结果、切后台取消定位；真实模型在主动/按需图表与实时汇率提示下的表现；撤回/分支与系统触感反馈实际手感；桌面长按快捷方式在启动器中的显示与冷热启动；原生光感菜单、确认弹窗和「添加附件」半模态在深浅主题、悬浮窗和 2in1 下的材质与位置；原生弹层 `onWillDisappear` 提前发回结果后的关闭响应速度，以及从半模态选择「上传图片或文件」后网页文件选择器能否稳定打开；设置弹窗非激活页签使用 `content-visibility: hidden` + `inert` 在真机（含 Pura X Max）上的稳定性与切换耗时（`settings-tab-switch` / `hitrace`），如遇异常可退回 `hidden`。
- **1.6.0 延续**：设置页签快速切换首帧高亮（ArkWeb 实机）、键盘掉帧修复后的 `hitrace` 对比、原生光感顶栏分层、防截屏/录屏/投屏、折叠屏全屏悬停 + 键盘组合、平板分屏与 2in1 跨应用拖拽。
- **既有跨形态与文件流**：系统分享面板列出 Deepseek GO 及跨应用接收/打开分享导出的 Markdown 与长图、导出到文件管理器；2in1 相机/语音与系统快捷键冲突；ArkWeb 双指缩放与单指上滑取消语音手感；真实 API 下的长图缩放补传、余额与上下文超限恢复；华为上架自检对分层图标的裁切校验；覆盖安装后 localStorage 数据保留。
- **低版本兼容**：HarmonyOS 5.0（API 12）真机启动、普通顶栏与网页识字菜单回退路径。
- **历史导入**：用真机文件选择器导入实际大体积备份，观察 ArkWeb 上的进度、操作响应和耗时。旧内核缺失部分 API 的兼容仅在 Chromium 模拟验证。
