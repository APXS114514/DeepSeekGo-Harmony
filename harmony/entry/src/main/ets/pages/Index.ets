import { common, ConfigurationConstant } from '@kit.AbilityKit';
import { CommonModifier, display, window } from '@kit.ArkUI';
import { webview } from '@kit.ArkWeb';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { BusinessError, deviceInfo } from '@kit.BasicServicesKit';
import { DeviceBridge } from '../services/DeviceBridge';
import { WebMicrophonePermission } from '../services/Microphone';
import { OPEN_SESSION_KEY } from '../services/BackgroundReply';
import { extractShortcutAction, SHORTCUT_KEY } from '../services/QuickShortcut';
import { ShareInbox } from '../services/ShareInbox';
import { ScanDocumentView } from '../services/DocumentScan';
import { RemoteLabels, RemotePickerView, RemoteResult } from '../services/RemoteImages';
import { DeviceStatus } from '../services/DeviceStatus';
import { ScanSourceDialog, ScanSourceLabels } from '../services/ScanSourceMenu';
import {
  NativeConfirmDialog,
  NativeConfirmPayload,
  NativeMenuDialog,
  NativeMenuPayload,
  NativeSheetPayload,
  nativeToolsSheetBuilder
} from '../services/ImmersiveUi';
import { clampFontScale, FONT_SCALE_KEY } from '../window/FontScale';
import { ChatHeader } from '../window/ChatHeader';
import { FoldBounds, readFoldBounds } from '../window/FoldHover';
import { WindowPrivacy } from '../window/WindowPrivacy';
import { EMPTY_INSETS, readWindowInsets, systemBarProperties, WindowInsets } from '../window/WindowInsets';

const APP_HOST = 'deepseek.local.invalid';
const APP_ORIGIN = 'https://' + APP_HOST;
const APP_PAGE = APP_ORIGIN + '/index.html';
const PORT_MESSAGE = 'pocket-chat-device-port';
const PAGE_POLICY = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "font-src 'self'; img-src 'self' data: blob: https:; media-src 'self' blob:; " +
  "connect-src https://api.deepseek.com https://geocoding-api.open-meteo.com https://api.open-meteo.com; " +
  "frame-src 'none'; base-uri 'none'; form-action 'none'";
const PACKAGED_PATH = /^\/static\/(?:js|css|media)\/(?:async\/)?[a-zA-Z0-9._-]+\.(?:js|css|woff2?|ttf|png)$/;
const MEDIA_TYPES: Map<string, string> = new Map([
  ['html', 'text/html'],
  ['js', 'text/javascript'],
  ['css', 'text/css'],
  ['woff', 'font/woff'],
  ['woff2', 'font/woff2'],
  ['ttf', 'font/ttf'],
  ['png', 'image/png']
]);

interface WebWindowUi {
  mobile: boolean;
  covered: boolean;
  dark: boolean;
  themePreference?: string;
  immersiveLight?: boolean;
  title: string;
  menuLabel: string;
  newChatLabel: string;
  showNewChat: boolean;
  canGoBack: boolean;
  generating: boolean;
}

@Entry
@Component
struct Index {
  private readonly controller: webview.WebviewController = new webview.WebviewController();
  private devicePort: webview.WebMessagePort | null = null;
  @State private portConnected: boolean = false;
  private bridge: DeviceBridge | null = null;
  private webMicrophone: WebMicrophonePermission | null = null;
  private mainWindow: window.Window | null = null;
  private disposed: boolean = false;
  private hasWindowUi: boolean = false;
  private insetsRevision: number = 0;
  private nativeColorMode?: ConfigurationConstant.ColorMode;
  private scanSourceDialog?: CustomDialogController;
  private nativeMenuDialog?: CustomDialogController;
  private nativeConfirmDialog?: CustomDialogController;
  private cancelScanSource?: () => void;
  private cancelNativeMenu?: () => void;
  private cancelNativeConfirm?: () => void;
  @State private toolsSheetOpen: boolean = false;
  @State private documentOpen: boolean = false;
  private resolveDocument?: (uris: string[] | null) => void;
  @State private remoteLabels: RemoteLabels | null = null;
  private resolveRemote?: (result: RemoteResult) => void;
  private remoteTimer: number = -1;
  @State private toolsSheetPayload: NativeSheetPayload = { title: '', sections: [], cancel: '' };
  private toolsSheetSelected: string = '';
  private toolsSheetAppeared: boolean = false;
  private toolsSheetTimer: number = -1;
  private toolsSheetResolve?: (value: string | null) => void;
  private foldBounds: FoldBounds | null = null;
  private observeFold: boolean = false;
  @State private headerMaterial: CommonModifier | null = null;
  private glassTitleOptions: NavigationTitleOptions = {};
  @State private insets: WindowInsets = EMPTY_INSETS;
  @State private pageZoomed: boolean = false;
  @StorageProp(FONT_SCALE_KEY) @Watch('sendFontScale') private fontScale: number = 1;
  @StorageLink(OPEN_SESSION_KEY) @Watch('openPendingSession') private pendingSession: string = '';
  @StorageLink(SHORTCUT_KEY) @Watch('openPendingShortcut') private pendingShortcut: string = '';
  @State private windowUi: WebWindowUi = {
    mobile: false, covered: false, dark: false,
    title: '', menuLabel: '', newChatLabel: '', showNewChat: false, canGoBack: false,
    generating: false
  };

  aboutToAppear(): void {
    this.disposed = false;
    const ui = this.getUIContext();
    const context = ui.getHostContext() as common.UIAbilityContext;
    const dark = context.config.colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK;
    this.windowUi.dark = dark;
    try {
      this.observeFold = canIUse('SystemCapability.Window.SessionManager') && display.isFoldable();
    } catch {
      this.observeFold = false;
    }
    this.loadHeaderMaterial();
    this.bridge = new DeviceBridge(
      context,
      WindowPrivacy.instance,
      {
        scanSource: (labels) => this.presentScanSource(labels),
        scanDocument: () => this.presentDocument(),
        remoteImages: (labels) => this.presentRemote(labels),
        menu: (payload) => this.presentNativeMenu(payload),
        confirm: (payload) => this.presentNativeConfirm(payload),
        sheet: (payload) => this.presentToolsSheet(payload)
      },
      (message) => this.sendWebMessage(message)
    );
    this.webMicrophone = new WebMicrophonePermission(context, APP_ORIGIN, () => this.confirmWebMicrophone());
    ShareInbox.subscribe(this.flushShares);
    if (this.observeFold) {
      try {
        display.on('foldStatusChange', this.updateFoldBounds);
        display.on('change', this.updateFoldBounds);
      } catch (error) {
        hilog.warn(0x0000, 'PocketChat', 'Unable to observe fold geometry: %{public}d', (error as BusinessError).code);
      }
    }
    window.getLastWindow(context).then((mainWindow) => {
      if (this.disposed) {
        return;
      }
      this.mainWindow = mainWindow;
      mainWindow.on('avoidAreaChange', this.updateInsets);
      mainWindow.on('windowSizeChange', this.updateInsets);
      if (canIUse('SystemCapability.Window.SessionManager')) {
        try {
          mainWindow.on('windowStatusChange', this.onWindowStatusChange);
        } catch (error) {
          hilog.warn(0x0000, 'PocketChat', 'Unable to observe window status: %{public}d', (error as BusinessError).code);
        }
      }
      this.updateInsets();
      this.updateSystemBars();
    }).catch((error: BusinessError) => {
      hilog.warn(0x0000, 'PocketChat', 'Unable to observe window: %{public}d', error.code);
    });
  }

  private loadHeaderMaterial(): void {
    if (deviceInfo.sdkApiVersion >= 26) {
      import('../window/ImmersiveMaterial').then((material) => {
        if (this.disposed) {
          return;
        }
        if (deviceInfo.apiAvailable('26.0.0')) {
          const modifier = material.createHeaderMaterial();
          if (modifier) {
            this.glassTitleOptions = material.transparentTitleBar();
            this.headerMaterial = modifier;
          }
        }
      }).catch(() => {
        hilog.warn(0x0000, 'PocketChat', 'Cannot prepare immersive chat header');
      });
    }
  }

  private updateFoldBounds = (): void => {
    if (this.disposed || !this.observeFold || !this.mainWindow) {
      return;
    }
    const bounds = readFoldBounds(this.mainWindow, this.getUIContext());
    if (bounds?.upper !== this.foldBounds?.upper || bounds?.lower !== this.foldBounds?.lower) {
      this.foldBounds = bounds;
      this.sendWindowLayout();
    }
  };

  private updateInsets = (): void => {
    const mainWindow = this.mainWindow;
    if (!mainWindow) {
      return;
    }
    this.updateFoldBounds();
    const revision = ++this.insetsRevision;
    const ui = this.getUIContext();
    try {
      let immersive = mainWindow.getImmersiveModeEnabledState();
      if (deviceInfo.sdkApiVersion >= 20 && canIUse('SystemCapability.Window.SessionManager')) {
        immersive = mainWindow.isImmersiveLayout();
      }
      if (!immersive) {
        this.insets = EMPTY_INSETS;
        this.sendWindowLayout();
        return;
      }
      readWindowInsets(mainWindow, ui).then((insets) => {
        if (!this.disposed && this.insetsRevision === revision) {
          this.insets = insets;
          this.sendWindowLayout();
        }
      }).catch((error: BusinessError) => this.logInsetError(error));
    } catch (error) {
      this.logInsetError(error as BusinessError);
    }
  };

  private logInsetError(error: BusinessError): void {
    hilog.warn(0x0000, 'PocketChat', 'Unable to read window insets: %{public}d', error.code);
  }

  /** 把系统分享收到的内容交给网页；页面未连接时留在队列里。 */
  private flushShares = (): void => {
    if (!this.devicePort) {
      return;
    }
    for (const payload of ShareInbox.take()) {
      this.sendWebMessage(JSON.stringify(payload));
    }
  };

  /** 网页有打开的菜单、弹窗、面板、抽屉或编辑时，返回手势只关闭最上面一层；否则交给系统。 */
  onBackPress(): boolean {
    if (this.remoteLabels) {
      this.finishRemote();
      return true;
    }
    if (this.documentOpen) {
      this.finishDocument(null);
      return true;
    }
    if (this.windowUi.canGoBack && this.devicePort) {
      this.sendWebMessage('{"type":"window-action","action":"back"}');
      return true;
    }
    return false;
  }

  onPageHide(): void {
    this.bridge?.setForeground(false);
    this.bridge?.interruptVoice();
    this.updateWebActivity(false);
  }

  onPageShow(): void {
    this.bridge?.setForeground(true);
    this.updateFoldBounds();
    this.updateWebActivity(true);
  }

  private updateWebActivity(active: boolean): void {
    if (!this.devicePort) {
      return;
    }
    try {
      if (active) {
        this.controller.onActive();
      } else {
        this.controller.onInactive();
      }
    } catch (error) {
      hilog.warn(0x0000, 'PocketChat', 'Cannot change web activity: %{public}d', (error as BusinessError).code);
    }
  }

  /** 点击回答完成通知回到应用后，打开对应对话。 */
  private openPendingSession(): void {
    const sessionId = this.pendingSession;
    if (!sessionId || !this.devicePort) {
      return;
    }
    this.pendingSession = '';
    this.sendWebMessage(JSON.stringify({ type: 'window-action', action: 'open-session', value: sessionId }));
  }

  /** 长按桌面图标快捷方式拉起应用后，直达对应功能入口。 */
  private openPendingShortcut(): void {
    const encoded = this.pendingShortcut;
    if (!encoded || !this.devicePort) {
      return;
    }
    this.pendingShortcut = '';
    const action = extractShortcutAction(encoded);
    if (action) {
      this.sendWebMessage(JSON.stringify({ type: 'window-action', action: 'shortcut', value: action }));
    }
  }

  private onWindowStatusChange = (): void => {
    this.updateInsets();
    this.updateSystemBars();
  };

  private updateSystemBars(): void {
    const mainWindow = this.mainWindow;
    if (!mainWindow) {
      return;
    }
    const dark = this.windowUi.dark;
    mainWindow.setWindowSystemBarProperties(systemBarProperties(dark))
      .catch((error: BusinessError) => {
        hilog.warn(0x0000, 'PocketChat', 'Unable to update system bars: %{public}d', error.code);
      });
    if (deviceInfo.deviceType === '2in1' && deviceInfo.sdkApiVersion >= 14 &&
      canIUse('SystemCapability.Window.SessionManager')) {
      try {
        mainWindow.setDecorButtonStyle({
          colorMode: dark
            ? ConfigurationConstant.ColorMode.COLOR_MODE_DARK : ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT
        });
      } catch (error) {
        hilog.warn(0x0000, 'PocketChat', 'Unable to update window controls: %{public}d', (error as BusinessError).code);
      }
    }
  }

  private applyWindowUi(value: string): void {
    const next = JSON.parse(value) as WebWindowUi;
    if (typeof next?.mobile !== 'boolean' || typeof next.covered !== 'boolean' ||
      typeof next.dark !== 'boolean' || typeof next.title !== 'string' ||
      typeof next.menuLabel !== 'string' || typeof next.newChatLabel !== 'string' ||
      typeof next.showNewChat !== 'boolean' || typeof next.canGoBack !== 'boolean' ||
      typeof next.generating !== 'boolean') {
      return;
    }
    const themeChanged = !this.hasWindowUi || next.dark !== this.windowUi.dark;
    const headerChanged = next.mobile !== this.windowUi.mobile || next.covered !== this.windowUi.covered;
    this.windowUi = next;
    this.hasWindowUi = true;
    this.bridge?.setGenerating(next.generating);
    this.updateNativeTheme(next.themePreference);
    if (themeChanged) {
      this.updateSystemBars();
    }
    if (headerChanged) {
      this.sendWindowLayout();
    }
  }

  private updateNativeTheme(preference?: string): void {
    let mode: ConfigurationConstant.ColorMode;
    switch (preference) {
      case 'light':
        mode = ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT;
        break;
      case 'dark':
        mode = ConfigurationConstant.ColorMode.COLOR_MODE_DARK;
        break;
      case 'system':
        mode = ConfigurationConstant.ColorMode.COLOR_MODE_NOT_SET;
        break;
      default:
        return;
    }
    if (this.nativeColorMode === mode) {
      return;
    }
    try {
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
      if (deviceInfo.sdkApiVersion >= 18) {
        context.setColorMode(mode);
      } else {
        context.getApplicationContext().setColorMode(mode);
      }
      this.nativeColorMode = mode;
    } catch (error) {
      hilog.warn(0x0000, 'PocketChat', 'Unable to update native theme: %{public}d', (error as BusinessError).code);
    }
  }

  private sendWindowLayout(): void {
    this.sendWebMessage(JSON.stringify({
      type: 'window-layout',
      insets: this.insets,
      foldBounds: this.pageZoomed ? null : this.foldBounds,
      nativeHeader: this.windowUi.mobile && !this.windowUi.covered && !this.pageZoomed
    }));
  }

  /** 网页正文、输入框和顶栏标题按系统字体缩放，上限与原生 fontSizeMaxScale 一致。 */
  private sendFontScale(): void {
    this.sendWebMessage(JSON.stringify({ type: 'font-scale', scale: clampFontScale(this.fontScale) }));
  }

  private sendWebMessage(message: string): void {
    try {
      this.devicePort?.postMessageEvent(message);
    } catch (error) {
      hilog.warn(0x0000, 'PocketChat', 'Unable to update local page: %{public}d', (error as BusinessError).code);
    }
  }

  private connectDevicePort(address: string): void {
    if (address !== APP_PAGE) {
      return;
    }
    this.closeDevicePort();
    const bridge = this.bridge;
    if (!bridge) {
      return;
    }
    try {
      const ports = this.controller.createWebMessagePorts();
      const port = ports[0];
      this.devicePort = port;
      this.portConnected = true;
      port.onMessageEvent((message) => bridge.handle(message, port, (value) => this.applyWindowUi(value)));
      this.controller.postMessage(PORT_MESSAGE, [ports[1]], APP_ORIGIN);
      this.sendWindowLayout();
      bridge.features().then((features) => {
        if (this.devicePort === port) {
          this.sendWebMessage(features);
        }
      });
      this.sendFontScale();
      this.flushShares();
      this.openPendingSession();
      this.openPendingShortcut();
    } catch (error) {
      this.closeDevicePort();
      hilog.error(0x0000, 'PocketChat', 'Cannot connect local page: %{public}d',
        (error as BusinessError).code);
    }
  }

  private closeDevicePort(): void {
    this.finishRemote();
    this.finishDocument(null);
    this.bridge?.interrupt();
    if (this.devicePort) {
      try {
        this.devicePort.close();
      } catch (error) {
        hilog.warn(0x0000, 'PocketChat', 'Cannot close local page port: %{public}d',
          (error as BusinessError).code);
      }
      this.devicePort = null;
    }
    this.portConnected = false;
  }

  aboutToDisappear(): void {
    this.disposed = true;
    // 取消回调会同步清空成员，先保留控制器，结算后再显式关闭。
    const dialogs = [this.scanSourceDialog, this.nativeMenuDialog, this.nativeConfirmDialog];
    this.cancelScanSource?.();
    this.cancelNativeMenu?.();
    this.cancelNativeConfirm?.();
    for (const dialog of dialogs) {
      try {
        dialog?.close();
      } catch {
        // 窗口可能已经被系统销毁，继续释放其余控制器。
      }
    }
    this.finishToolsSheet(null, true);
    this.closeDevicePort();
    ShareInbox.unsubscribe(this.flushShares);
    this.bridge?.dispose();
    this.bridge = null;
    this.webMicrophone = null;
    if (this.observeFold) {
      try {
        display.off('foldStatusChange', this.updateFoldBounds);
        display.off('change', this.updateFoldBounds);
      } catch (error) {
        hilog.warn(0x0000, 'PocketChat', 'Unable to stop observing fold geometry: %{public}d', (error as BusinessError).code);
      }
    }
    this.foldBounds = null;
    try {
      this.mainWindow?.off('avoidAreaChange', this.updateInsets);
      this.mainWindow?.off('windowSizeChange', this.updateInsets);
    } catch (error) {
      hilog.warn(0x0000, 'PocketChat', 'Unable to stop observing window: %{public}d', (error as BusinessError).code);
    }
    if (canIUse('SystemCapability.Window.SessionManager')) {
      try {
        this.mainWindow?.off('windowStatusChange', this.onWindowStatusChange);
      } catch (error) {
        hilog.warn(0x0000, 'PocketChat', 'Unable to stop observing window status: %{public}d', (error as BusinessError).code);
      }
    }
    this.mainWindow = null;
  }

  private getLocalResponse(address: string): WebResourceResponse | null {
    if (!address.startsWith(APP_ORIGIN + '/')) {
      return null;
    }
    const path = address.substring(APP_ORIGIN.length);
    const response = new WebResourceResponse();
    response.setResponseHeader([
      { headerKey: 'Content-Security-Policy', headerValue: PAGE_POLICY },
      { headerKey: 'Referrer-Policy', headerValue: 'no-referrer' },
      { headerKey: 'X-Content-Type-Options', headerValue: 'nosniff' },
      { headerKey: 'Cache-Control', headerValue: 'no-store' }
    ]);
    try {
      if (path !== '/index.html' && !PACKAGED_PATH.test(path)) {
        throw new Error('Unknown asset path');
      }
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext;
      const bytes = context.resourceManager.getRawFileContentSync('chat' + path);
      const mime = MEDIA_TYPES.get(path.substring(path.lastIndexOf('.') + 1)) ?? 'text/plain';
      if (mime.startsWith('text/')) {
        response.setResponseEncoding('utf-8');
      }
      response.setResponseData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      response.setResponseMimeType(mime);
      response.setResponseCode(200);
      response.setReasonMessage('OK');
    } catch {
      response.setResponseEncoding('utf-8');
      response.setResponseData('页面资源加载失败，请重新构建前端界面。');
      response.setResponseMimeType('text/plain');
      response.setResponseCode(404);
      response.setReasonMessage('Not Found');
    }
    response.setResponseIsReady(true);
    return response;
  }

  private authorizeWebMicrophone(request: PermissionRequest): void {
    const port = this.devicePort;
    if (!port || !this.webMicrophone) {
      request.deny();
      return;
    }
    this.webMicrophone.authorize(request, () => this.devicePort === port).catch((error: BusinessError) => {
      hilog.warn(0x0000, 'PocketChat', 'Cannot authorize web microphone: %{public}d', error.code);
      try {
        request.deny();
      } catch {
        // 请求对象可能已消费或失效。
      }
    });
  }

  private presentScanSource(labels: ScanSourceLabels): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
      let selected = '';
      let appeared = false;
      let finished = false;
      let timer: number = -1;
      let dialog: CustomDialogController | undefined;
      const finish = (result: string | null): void => {
        if (!finished) {
          finished = true;
          clearTimeout(timer);
          if (this.scanSourceDialog === dialog) {
            this.scanSourceDialog = undefined;
            this.cancelScanSource = undefined;
          }
          resolve(result);
        }
      };
      this.cancelScanSource = () => finish(null);
      try {
        dialog = new CustomDialogController({
          builder: ScanSourceDialog({
            labels: labels,
            onSelect: (source: string) => { selected = source; }
          }),
          alignment: DialogAlignment.Center,
          autoCancel: true,
          // The standard backplate gets the default ULTRA_THICK material from module metadata.
          customStyle: false,
          onWillAppear: () => {
            appeared = true;
            clearTimeout(timer);
          },
          onWillDisappear: () => finish(appeared ? selected : null),
          onDidDisappear: () => finish(appeared ? selected : null)
        });
        this.scanSourceDialog = dialog;
        timer = setTimeout(() => {
          dialog?.close();
          finish(null);
        }, 2000);
        this.getUIContext().runScopedTask(() => dialog?.open());
      } catch {
        finish(null);
      }
    });
  }

  private presentNativeMenu(payload: NativeMenuPayload): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
      let selected = '';
      let appeared = false;
      let finished = false;
      let timer: number = -1;
      let dialog: CustomDialogController | undefined;
      const finish = (result: string | null): void => {
        if (!finished) {
          finished = true;
          clearTimeout(timer);
          if (this.nativeMenuDialog === dialog) {
            this.nativeMenuDialog = undefined;
            this.cancelNativeMenu = undefined;
          }
          resolve(result);
        }
      };
      this.cancelNativeMenu = () => finish(null);
      try {
        dialog = new CustomDialogController({
          builder: NativeMenuDialog({
            payload: payload,
            onSelect: (key: string) => { selected = key; }
          }),
          alignment: DialogAlignment.Center,
          autoCancel: true,
          customStyle: false,
          onWillAppear: () => {
            appeared = true;
            clearTimeout(timer);
          },
          onWillDisappear: () => finish(appeared ? selected : null),
          onDidDisappear: () => finish(appeared ? selected : null)
        });
        this.nativeMenuDialog = dialog;
        timer = setTimeout(() => {
          dialog?.close();
          finish(null);
        }, 2000);
        this.getUIContext().runScopedTask(() => dialog?.open());
      } catch {
        finish(null);
      }
    });
  }

  private presentNativeConfirm(payload: NativeConfirmPayload): Promise<boolean | null> {
    return new Promise<boolean | null>((resolve) => {
      let confirmed = false;
      let appeared = false;
      let finished = false;
      let timer: number = -1;
      let dialog: CustomDialogController | undefined;
      const finish = (result: boolean | null): void => {
        if (!finished) {
          finished = true;
          clearTimeout(timer);
          if (this.nativeConfirmDialog === dialog) {
            this.nativeConfirmDialog = undefined;
            this.cancelNativeConfirm = undefined;
          }
          resolve(result);
        }
      };
      this.cancelNativeConfirm = () => finish(null);
      try {
        dialog = new CustomDialogController({
          builder: NativeConfirmDialog({
            payload: payload,
            onResult: (ok: boolean) => { confirmed = ok; }
          }),
          alignment: DialogAlignment.Center,
          autoCancel: true,
          customStyle: false,
          onWillAppear: () => {
            appeared = true;
            clearTimeout(timer);
          },
          onWillDisappear: () => finish(appeared ? confirmed : null),
          onDidDisappear: () => finish(appeared ? confirmed : null)
        });
        this.nativeConfirmDialog = dialog;
        timer = setTimeout(() => {
          dialog?.close();
          finish(null);
        }, 2000);
        this.getUIContext().runScopedTask(() => dialog?.open());
      } catch {
        finish(null);
      }
    });
  }

  private presentRemote(labels: RemoteLabels): Promise<RemoteResult> {
    return new Promise<RemoteResult>((resolve) => {
      if (this.disposed || this.remoteLabels) {
        resolve({ status: DeviceStatus.CANCELLED, images: [] });
        return;
      }
      this.resolveRemote = resolve;
      this.remoteLabels = labels;
      this.remoteTimer = setTimeout(() => {
        this.finishRemote({ status: DeviceStatus.FAILED, images: [] });
      }, 10 * 60 * 1000);
    });
  }

  private finishRemote(result?: RemoteResult): void {
    clearTimeout(this.remoteTimer);
    this.remoteTimer = -1;
    const resolve = this.resolveRemote;
    this.resolveRemote = undefined;
    this.remoteLabels = null;
    resolve?.(result ?? { status: DeviceStatus.CANCELLED, images: [] });
  }

  private presentDocument(): Promise<string[] | null> {
    if (this.disposed || this.documentOpen) {
      return Promise.resolve(null);
    }
    return new Promise<string[] | null>((resolve) => {
      this.resolveDocument = resolve;
      this.documentOpen = true;
    });
  }

  private finishDocument(uris: string[] | null): void {
    const resolve = this.resolveDocument;
    this.resolveDocument = undefined;
    this.documentOpen = false;
    resolve?.(uris);
  }

  private presentToolsSheet(payload: NativeSheetPayload): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
      this.finishToolsSheet(null, true);
      this.toolsSheetSelected = '';
      this.toolsSheetAppeared = false;
      this.toolsSheetPayload = payload;
      this.toolsSheetResolve = resolve;
      this.toolsSheetTimer = setTimeout(() => {
        this.finishToolsSheet(null, true);
      }, 2000);
      this.toolsSheetOpen = true;
    });
  }

  private finishToolsSheet(result?: string | null, closeSheet: boolean = false): void {
    // 系统文档扫描控件不允许被其他窗口遮挡。仅此入口等半模态完全消失再打开相机。
    if (result === undefined && this.toolsSheetSelected === 'scan-document') {
      return;
    }
    if (result === undefined && this.toolsSheetSelected === 'remote-images') {
      return;
    }
    clearTimeout(this.toolsSheetTimer);
    this.toolsSheetTimer = -1;
    if (closeSheet) {
      this.toolsSheetOpen = false;
    }
    const resolve = this.toolsSheetResolve;
    if (!resolve) {
      return;
    }
    this.toolsSheetResolve = undefined;
    if (result !== undefined) {
      resolve(result);
    } else {
      resolve(this.toolsSheetAppeared ? this.toolsSheetSelected : null);
    }
  }

  @Builder
  private toolsSheetBuilder() {
    nativeToolsSheetBuilder(this.toolsSheetPayload, (key: string) => {
      this.toolsSheetSelected = key;
      this.toolsSheetOpen = false;
    })
  }

  private confirmWebMicrophone(): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      this.getUIContext().showAlertDialog({
        title: $r('app.string.web_microphone_title'),
        message: $r('app.string.web_microphone_description'),
        cancel: () => resolve(false),
        primaryButton: { value: $r('app.string.web_microphone_cancel'), action: () => resolve(false) },
        secondaryButton: { value: $r('app.string.web_microphone_allow'), action: () => resolve(true) }
      });
    });
  }

  build() {
    Stack({ alignContent: Alignment.Top }) {
      Web({ src: APP_PAGE, controller: this.controller })
        .width('100%')
        .height('100%')
        .keyboardAvoidMode(WebKeyboardAvoidMode.RESIZE_VISUAL)
        // 让网页的 prefers-color-scheme 跟随系统深浅色；配色由网页自己的深色主题负责，不做强制反色。
        .darkMode(WebDarkMode.Auto)
        .forceDarkAccess(false)
        .backgroundColor(this.windowUi.dark ? '#151515' : '#FAFAFA')
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(false)
        .geolocationAccess(false)
        .multiWindowAccess(false)
        .onPermissionRequest((event) => {
          if (event) {
            this.authorizeWebMicrophone(event.request);
          }
        })
        .onScaleChange((event) => {
          const zoomed = event.newScale > 1.01;
          if (this.pageZoomed !== zoomed) {
            this.pageZoomed = zoomed;
            this.sendWindowLayout();
          }
        })
        .onPageEnd((event) => this.connectDevicePort(event.url))
        .onLoadIntercept((event) => event.data.getRequestUrl() !== APP_PAGE)
        // ArkWeb accepts null to continue loading, although the SDK callback type omits it.
        .onInterceptRequest((event) => this.getLocalResponse(event.request.getRequestUrl()) as WebResourceResponse)
      if (this.windowUi.mobile && !this.windowUi.covered && !this.pageZoomed && this.portConnected) {
        Column() {
          ChatHeader({
            title: this.windowUi.title,
            menuLabel: this.windowUi.menuLabel,
            newChatLabel: this.windowUi.newChatLabel,
            showNewChat: this.windowUi.showNewChat,
            dark: this.windowUi.dark,
            material: this.windowUi.immersiveLight === true ? this.headerMaterial : null,
            titleOptions: this.glassTitleOptions,
            onMenu: () => this.sendWebMessage('{"type":"window-action","action":"sidebar"}'),
            onNewChat: () => this.sendWebMessage('{"type":"window-action","action":"new-chat"}')
          })
        }
        .width('100%')
        .padding({ left: this.insets.left, right: this.insets.right })
        .margin({ top: this.insets.top })
      }
      if (this.documentOpen) {
        ScanDocumentView({ finish: (uris: string[] | null) => this.finishDocument(uris) })
      }
      if (this.remoteLabels) {
        RemotePickerView({
          labels: this.remoteLabels,
          finish: (result: RemoteResult) => this.finishRemote(result)
        })
      }
    }
      .width('100%')
      .height('100%')
      .bindSheet($$this.toolsSheetOpen, this.toolsSheetBuilder(), {
        height: SheetSize.FIT_CONTENT,
        dragBar: true,
        showClose: true,
        preferType: SheetType.BOTTOM,
        onWillAppear: () => {
          this.toolsSheetAppeared = true;
          clearTimeout(this.toolsSheetTimer);
        },
        onWillDisappear: () => this.finishToolsSheet(),
        onDisappear: () => {
          if (!this.toolsSheetOpen) {
            this.finishToolsSheet(this.toolsSheetAppeared ? this.toolsSheetSelected : null);
          }
        }
      })
  }
}
