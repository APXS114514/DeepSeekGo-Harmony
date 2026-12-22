import { common } from '@kit.AbilityKit';
import { webview } from '@kit.ArkWeb';
import { util } from '@kit.ArkTS';
import { asset } from '@kit.AssetStoreKit';
import { BusinessError, deviceInfo } from '@kit.BasicServicesKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { BackgroundReply, ReplyDone } from './BackgroundReply';
import { DeviceStatus } from './DeviceStatus';
import { FileSaver } from './FileSaver';
import { Haptics } from './Haptics';
import { HandLayout } from './HandLayout';
import { LocalSpeech } from './LocalSpeech';
import { ReadingSession } from './ReadingSession';
import { LocationService } from './LocationService';
import { ShareOut } from './ShareOut';
import { TextScanner } from './TextScanner';
import { documentScanAvailable, readScannedPages } from './DocumentScan';
import { encodeRemoteImages, remoteImagesAvailable, RemoteLabels } from './RemoteImages';
import type { ScanSourceLabels } from './ScanSourceMenu';
import type {
  NativeConfirmPayload,
  NativeMenuPayload,
  NativeSheetPayload,
  NativeUiPresenter
} from './ImmersiveUi';
import { WindowPrivacy } from '../window/WindowPrivacy';
import { refreshCards } from '../widget/RecentChats';
import { VoiceInput } from './VoiceInput';

interface DeviceRequest {
  id: number;
  operation: string;
  value?: string;
}

interface DeviceReply {
  id: number;
  status: number;
  value: string;
}

interface DeviceFeatures {
  type: string;
  voice: boolean;
  apiVoice: boolean;
  readAloud: boolean;
  share: boolean;
  knockShare: boolean;
  gestureShare: boolean;
  scan: boolean;
  documentScan: boolean;
  widgets: boolean;
  remoteImages: boolean;
  immersiveScanMenu: boolean;
  immersiveUi: boolean;
  save: boolean;
  location: boolean;
  haptics: boolean;
  holdingHand: boolean;
  windowPrivacy: boolean | null;
  deviceType: string;
}

interface LocationRequestPayload {
  locale?: string;
  openSettings?: boolean;
}

/** 二进制消息：4 字节小端头长度 + JSON 头 + 文件内容。 */
const MAX_FRAME_HEADER = 4096;
const MAX_SAVE_BYTES = 512 * 1024 * 1024;

export class DeviceBridge {
  private readonly alias: Uint8Array = new util.TextEncoder().encodeInto('pocket-chat-deepseek-key');
  private readonly context: common.UIAbilityContext;
  private readonly voice: VoiceInput;
  private readonly scanner: TextScanner;
  private readonly saver: FileSaver;
  private readonly speech: LocalSpeech;
  private readonly reading: ReadingSession;
  private readonly location: LocationService;
  private readonly haptics: Haptics;
  private readonly handLayout: HandLayout;
  private readonly shareOut: ShareOut;
  private readonly background: BackgroundReply;
  private readonly ui: NativeUiPresenter;
  private readonly privacy: WindowPrivacy;
  private nativeUiOpen: boolean = false;

  constructor(context: common.UIAbilityContext, privacy: WindowPrivacy, ui: NativeUiPresenter,
    emit: (message: string) => void) {
    this.privacy = privacy;
    this.context = context;
    this.ui = ui;
    this.voice = new VoiceInput(context, emit);
    this.scanner = new TextScanner(context);
    this.saver = new FileSaver(context);
    this.speech = new LocalSpeech(emit);
    this.reading = new ReadingSession(context, emit);
    this.location = new LocationService(context);
    this.haptics = new Haptics();
    this.handLayout = new HandLayout(emit);
    this.shareOut = new ShareOut(context);
    this.background = BackgroundReply.forAbility(context);
  }

  features(): Promise<string> {
    const scan = TextScanner.supported();
    return this.supportsImmersiveUi().then((immersiveUi) => {
      const features: DeviceFeatures = {
        type: 'device-features',
        voice: VoiceInput.supported(),
        apiVoice: canIUse('SystemCapability.Multimedia.Audio.Capturer'),
        readAloud: LocalSpeech.supported(),
        share: ShareOut.supported(),
        knockShare: ShareOut.supportsNearby(),
        gestureShare: ShareOut.supportsNearby() && deviceInfo.sdkApiVersion >= 20,
        scan: scan,
        documentScan: documentScanAvailable(),
        widgets: canIUse('SystemCapability.Ability.Form'),
        remoteImages: remoteImagesAvailable(),
        immersiveScanMenu: scan && immersiveUi,
        immersiveUi: immersiveUi,
        save: true,
        location: LocationService.supported(),
        haptics: Haptics.supported(),
        holdingHand: HandLayout.supported(),
        windowPrivacy: this.privacy.current,
        deviceType: deviceInfo.deviceType
      };
      return JSON.stringify(features);
    });
  }

  private supportsImmersiveUi(): Promise<boolean> {
    // Older runtimes never load the API 26 material module.
    if (deviceInfo.sdkApiVersion >= 26) {
      if (deviceInfo.apiAvailable('26.0.0')) {
        return import('../window/ImmersiveMaterial').then((material): boolean => {
          return material.supportsImmersiveMaterial();
        }).catch(() => {
          hilog.warn(0x0000, 'PocketChat', 'Cannot check immersive UI material support');
          return false;
        });
      }
    }
    return Promise.resolve(false);
  }

  /** 隐藏页面仅停止收音，朗读可继续。 */
  interruptVoice(): void {
    this.voice.interrupt();
  }

  interrupt(): void {
    this.shareOut.cancelNearby();
    this.handLayout.enable(false);
    this.interruptVoice();
    this.speech.stop();
    this.reading.close();
  }

  setForeground(active: boolean): void {
    this.shareOut.setForeground(active);
    this.handLayout.setForeground(active);
    this.location.setForeground(active);
    this.haptics.setForeground(active);
  }

  setGenerating(generating: boolean): void {
    this.background.setGenerating(generating);
  }

  dispose(): void {
    this.handLayout.enable(false);
    this.voice.dispose();
    this.speech.dispose();
    this.reading.close();
    this.shareOut.dispose();
    this.background.setGenerating(false);
  }

  handle(message: webview.WebMessage, port: webview.WebMessagePort, onWindowUi: (value: string) => void): void {
    if (message instanceof ArrayBuffer) {
      this.handleFrame(message, port);
      return;
    }
    if (typeof message !== 'string' || message.length > 8192) {
      return;
    }
    try {
      const request = JSON.parse(message) as DeviceRequest;
      if (!Number.isSafeInteger(request?.id)) {
        return;
      }
      let reply: DeviceReply;
      switch (request.operation) {
        case 'read':
          reply = this.readApiKey(request.id);
          break;
        case 'save':
          reply = { id: request.id, status: this.saveApiKey(request.value), value: '' };
          break;
        case 'open':
          this.openExternal(request.value);
          return;
        case 'window-ui':
          if (typeof request.value === 'string') {
            onWindowUi(request.value);
          }
          return;
        case 'voice':
          this.handleVoice(request, port);
          return;
        case 'nearby-cancel':
          if (typeof request.value === 'string') {
            this.shareOut.cancelNearby(request.value);
          }
          return;
        case 'speak-stop':
          if (typeof request.value === 'string') {
            this.speech.stop(request.value);
          }
          return;
        case 'speak-pause':
        case 'speak-resume':
          reply = {
            id: request.id,
            status: this.speech.setPaused(request.value ?? '', request.operation === 'speak-pause'),
            value: ''
          };
          break;
        case 'reading-start':
        case 'reading-pause':
        case 'reading-resume':
        case 'reading-end':
          if (typeof request.value === 'string') {
            this.reading.update(request.operation, request.value);
          }
          return;
        case 'reply-done':
          this.handleReplyDone(request.value);
          return;
        case 'notify-permission':
          this.background.requestPermission(request.value === 'settings').then((status) => {
            this.reply(port, { id: request.id, status: status, value: '' });
          });
          return;
        case 'widget-recents':
          refreshCards(this.context, request.value ?? '[]', this.privacy.current === false);
          return;
        case 'window-privacy':
          if (request.value === 'true' || request.value === 'false') {
            this.privacy.set(request.value === 'true').then((status) => {
              this.reply(port, { id: request.id, status: status, value: String(this.privacy.current) });
            });
          } else if (request.id > 0) {
            this.reply(port, { id: request.id, status: DeviceStatus.FAILED, value: '' });
          }
          return;
        case 'scan':
          this.scanner.scan(request.value ?? '').then((result) => {
            this.reply(port, { id: request.id, status: result.status, value: result.text });
          });
          return;
        case 'scan-document':
          this.scanDocument(request.id).then((result) => this.reply(port, result));
          return;
        case 'remote-images':
          this.pickRemoteImages(request).then((result) => this.reply(port, result));
          return;
        case 'scan-source':
          this.chooseScanSource(request).then((result) => this.reply(port, result));
          return;
        case 'native-menu':
          this.chooseNativeMenu(request).then((result) => this.reply(port, result));
          return;
        case 'native-confirm':
          this.confirmNativeAction(request).then((result) => this.reply(port, result));
          return;
        case 'native-sheet':
          this.chooseNativeSheet(request).then((result) => this.reply(port, result));
          return;
        case 'location':
          this.handleLocation(request, port);
          return;
        case 'holding-hand':
          this.handLayout.enable(request.value === 'on');
          return;
        case 'haptic':
          if (typeof request.value === 'string') {
            this.haptics.trigger(request.value);
          }
          return;
        default:
          return;
      }
      this.reply(port, reply);
    } catch {
      hilog.warn(0x0000, 'PocketChat', 'Unable to handle a local page message');
    }
  }

  private async pickRemoteImages(request: DeviceRequest): Promise<DeviceReply> {
    const id = request.id;
    if (!remoteImagesAvailable()) {
      return { id, status: DeviceStatus.UNSUPPORTED, value: '' };
    }
    if (this.nativeUiOpen) {
      return { id, status: DeviceStatus.CANCELLED, value: '' };
    }
    this.nativeUiOpen = true;
    try {
      const labels = JSON.parse(request.value ?? 'null') as RemoteLabels;
      if (!labels || [labels.title, labels.hint, labels.pick, labels.accept, labels.cancel]
        .some((text: string) => typeof text !== 'string' || !text || text.length > 320)) {
        return { id, status: DeviceStatus.FAILED, value: '' };
      }
      const result = await this.ui.remoteImages(labels);
      const value = result.status === DeviceStatus.OK ? await encodeRemoteImages(result.images) : '';
      return { id, status: result.status, value };
    } catch {
      return { id, status: DeviceStatus.FAILED, value: '' };
    } finally {
      this.nativeUiOpen = false;
    }
  }

  private async scanDocument(id: number): Promise<DeviceReply> {
    if (!documentScanAvailable()) {
      return { id, status: DeviceStatus.UNSUPPORTED, value: '' };
    }
    if (this.nativeUiOpen) {
      return { id, status: DeviceStatus.CANCELLED, value: '' };
    }
    this.nativeUiOpen = true;
    try {
      const uris = await this.ui.scanDocument();
      if (!uris) {
        return { id, status: DeviceStatus.CANCELLED, value: '' };
      }
      const pages = await readScannedPages(uris);
      return { id, status: pages ? DeviceStatus.OK : DeviceStatus.TOO_LARGE, value: pages ?? '' };
    } catch {
      return { id, status: DeviceStatus.FAILED, value: '' };
    } finally {
      this.nativeUiOpen = false;
    }
  }

  private async chooseScanSource(request: DeviceRequest): Promise<DeviceReply> {
    const reply: DeviceReply = { id: request.id, status: DeviceStatus.FAILED, value: '' };
    if (this.nativeUiOpen) {
      reply.status = DeviceStatus.CANCELLED;
      return reply;
    }
    if (!TextScanner.supported()) {
      reply.status = DeviceStatus.UNSUPPORTED;
      return reply;
    }
    this.nativeUiOpen = true;
    return this.supportsImmersiveUi().then((supported) => {
      if (!supported) {
        reply.status = DeviceStatus.UNSUPPORTED;
        return reply;
      }
      const labels = JSON.parse(request.value ?? 'null') as ScanSourceLabels;
      if (typeof labels?.title !== 'string' || typeof labels.camera !== 'string' ||
        typeof labels.album !== 'string' || typeof labels.cancel !== 'string' || labels.title.length > 120 ||
        labels.camera.length > 120 || labels.album.length > 120 || labels.cancel.length > 120) {
        return reply;
      }
      return this.ui.scanSource(labels).then((source) => {
        if (source !== null) {
          reply.status = source ? DeviceStatus.OK : DeviceStatus.CANCELLED;
          reply.value = source;
        }
        return reply;
      });
    }).catch((error: BusinessError) => {
      hilog.warn(0x0000, 'PocketChat', 'Cannot open immersive scan menu: %{public}d', error.code);
      return reply;
    }).finally(() => {
      this.nativeUiOpen = false;
    });
  }

  private async chooseNativeMenu(request: DeviceRequest): Promise<DeviceReply> {
    const reply: DeviceReply = { id: request.id, status: DeviceStatus.FAILED, value: '' };
    if (this.nativeUiOpen) {
      reply.status = DeviceStatus.CANCELLED;
      return reply;
    }
    this.nativeUiOpen = true;
    return this.supportsImmersiveUi().then((supported) => {
      if (!supported) {
        reply.status = DeviceStatus.UNSUPPORTED;
        return reply;
      }
      const payload = JSON.parse(request.value ?? 'null') as NativeMenuPayload;
      if (!payload || !Array.isArray(payload.options) || payload.options.length === 0 ||
        payload.options.length > 16 || typeof payload.cancel !== 'string' || payload.cancel.length > 60) {
        return reply;
      }
      if (payload.title !== undefined && (typeof payload.title !== 'string' || payload.title.length > 120)) {
        return reply;
      }
      for (const option of payload.options) {
        if (typeof option?.key !== 'string' || !option.key || option.key.length > 60 ||
          typeof option.label !== 'string' || !option.label || option.label.length > 120) {
          return reply;
        }
      }
      return this.ui.menu(payload).then((selected) => {
        if (selected !== null) {
          reply.status = selected ? DeviceStatus.OK : DeviceStatus.CANCELLED;
          reply.value = selected;
        }
        return reply;
      });
    }).catch((error: BusinessError) => {
      hilog.warn(0x0000, 'PocketChat', 'Cannot open immersive menu: %{public}d', error.code);
      return reply;
    }).finally(() => {
      this.nativeUiOpen = false;
    });
  }

  private async confirmNativeAction(request: DeviceRequest): Promise<DeviceReply> {
    const reply: DeviceReply = { id: request.id, status: DeviceStatus.FAILED, value: '' };
    if (this.nativeUiOpen) {
      reply.status = DeviceStatus.CANCELLED;
      return reply;
    }
    this.nativeUiOpen = true;
    return this.supportsImmersiveUi().then((supported) => {
      if (!supported) {
        reply.status = DeviceStatus.UNSUPPORTED;
        return reply;
      }
      const payload = JSON.parse(request.value ?? 'null') as NativeConfirmPayload;
      if (!payload || typeof payload.title !== 'string' || !payload.title || payload.title.length > 200 ||
        typeof payload.confirm !== 'string' || !payload.confirm || payload.confirm.length > 60 ||
        typeof payload.cancel !== 'string' || !payload.cancel || payload.cancel.length > 60) {
        return reply;
      }
      if (payload.message !== undefined && (typeof payload.message !== 'string' || payload.message.length > 400)) {
        return reply;
      }
      return this.ui.confirm(payload).then((confirmed) => {
        if (confirmed !== null) {
          reply.status = confirmed ? DeviceStatus.OK : DeviceStatus.CANCELLED;
          reply.value = confirmed ? 'confirmed' : '';
        }
        return reply;
      });
    }).catch((error: BusinessError) => {
      hilog.warn(0x0000, 'PocketChat', 'Cannot open immersive confirm dialog: %{public}d', error.code);
      return reply;
    }).finally(() => {
      this.nativeUiOpen = false;
    });
  }

  private async chooseNativeSheet(request: DeviceRequest): Promise<DeviceReply> {
    const reply: DeviceReply = { id: request.id, status: DeviceStatus.FAILED, value: '' };
    if (this.nativeUiOpen) {
      reply.status = DeviceStatus.CANCELLED;
      return reply;
    }
    this.nativeUiOpen = true;
    return this.supportsImmersiveUi().then((supported) => {
      if (!supported) {
        reply.status = DeviceStatus.UNSUPPORTED;
        return reply;
      }
      const payload = JSON.parse(request.value ?? 'null') as NativeSheetPayload;
      if (!payload || typeof payload.title !== 'string' || payload.title.length > 120 ||
        typeof payload.cancel !== 'string' || payload.cancel.length > 60 ||
        !Array.isArray(payload.sections) || payload.sections.length === 0 || payload.sections.length > 6) {
        return reply;
      }
      for (const section of payload.sections) {
        if (typeof section?.title !== 'string' || section.title.length > 80 ||
          !Array.isArray(section.items) || section.items.length === 0 || section.items.length > 12) {
          return reply;
        }
        for (const item of section.items) {
          if (typeof item?.key !== 'string' || !item.key || item.key.length > 60 ||
            typeof item.label !== 'string' || !item.label || item.label.length > 120 ||
            (item.description !== undefined && (typeof item.description !== 'string' || item.description.length > 200))) {
            return reply;
          }
        }
      }
      return this.ui.sheet(payload).then((selected) => {
        if (selected !== null) {
          reply.status = selected ? DeviceStatus.OK : DeviceStatus.CANCELLED;
          reply.value = selected;
        }
        return reply;
      });
    }).catch((error: BusinessError) => {
      hilog.warn(0x0000, 'PocketChat', 'Cannot open immersive tools sheet: %{public}d', error.code);
      return reply;
    }).finally(() => {
      this.nativeUiOpen = false;
    });
  }

  private handleReplyDone(value?: string): void {
    if (typeof value !== 'string') {
      return;
    }
    const reply = JSON.parse(value) as ReplyDone;
    if (typeof reply?.sessionId === 'string' && reply.sessionId.length <= 64 &&
      typeof reply.title === 'string' && typeof reply.text === 'string') {
      this.background.replyDone(reply);
    }
  }

  private handleLocation(request: DeviceRequest, port: webview.WebMessagePort): void {
    let locale = 'zh-CN';
    let openSettings = false;
    if (typeof request.value === 'string' && request.value) {
      try {
        const parsed = JSON.parse(request.value) as LocationRequestPayload;
        if (typeof parsed?.locale === 'string' && parsed.locale.length <= 16) {
          locale = parsed.locale;
        }
        openSettings = parsed?.openSettings === true;
      } catch {
        // 使用默认参数。
      }
    }
    this.location.locate(locale, openSettings).then((result) => {
      this.reply(port, { id: request.id, status: result.status, value: result.value });
    });
  }

  private handleVoice(request: DeviceRequest, port: webview.WebMessagePort): void {
    if (request.value === 'start') {
      this.voice.start().then((status) => this.reply(port, { id: request.id, status: status, value: '' }));
    } else if (request.value === 'stop') {
      this.voice.stop();
    } else if (request.value === 'cancel') {
      this.voice.cancel();
    } else if (request.id > 0) {
      this.reply(port, { id: request.id, status: DeviceStatus.FAILED, value: '' });
    }
  }

  private handleFrame(frame: ArrayBuffer, port: webview.WebMessagePort): void {
    // 只解码有界的头部。超限文件也要用请求 id 回传 TOO_LARGE，避免前端等待超时。
    if (frame.byteLength < 4) {
      return;
    }
    const headerLength = new DataView(frame).getUint32(0, true);
    if (headerLength === 0 || headerLength > MAX_FRAME_HEADER || 4 + headerLength > frame.byteLength) {
      return;
    }
    let request: DeviceRequest;
    try {
      const header = util.TextDecoder.create('utf-8').decodeToString(new Uint8Array(frame, 4, headerLength));
      request = JSON.parse(header) as DeviceRequest;
    } catch {
      return;
    }
    if (!Number.isSafeInteger(request?.id) || typeof request.value !== 'string') {
      return;
    }
    const payloadOffset = 4 + headerLength;
    const length = frame.byteLength - payloadOffset;
    const send = (status: number): void => this.reply(port, { id: request.id, status, value: '' });
    const value = request.value;
    switch (request.operation) {
      case 'save-file':
        if (length > MAX_SAVE_BYTES) {
          send(DeviceStatus.TOO_LARGE);
        } else {
          this.saver.save(value, frame, payloadOffset, length).then(send);
        }
        return;
      case 'share-content':
      case 'nearby-share':
        if (length > 12 * 1024 * 1024) {
          send(DeviceStatus.TOO_LARGE);
        } else if (request.operation === 'nearby-share') {
          this.shareOut.shareNearby(value, frame, payloadOffset, length, (token: string) => {
            port.postMessageEvent(JSON.stringify({ type: 'nearby-ready', token: token }));
          }).then(send);
        } else {
          this.shareOut.share(value, frame, payloadOffset, length).then(send);
        }
        return;
      case 'speak-text':
        if (length > 256 * 1024) {
          send(DeviceStatus.TOO_LARGE);
        } else {
          const text = util.TextDecoder.create('utf-8').decodeToString(new Uint8Array(frame, payloadOffset, length));
          this.speech.start(value, text).then(send);
        }
        return;
      default:
        return;
    }
  }

  private reply(port: webview.WebMessagePort, reply: DeviceReply): void {
    try {
      port.postMessageEvent(JSON.stringify(reply));
    } catch (error) {
      hilog.warn(0x0000, 'PocketChat', 'Unable to reply to local page: %{public}d', (error as BusinessError).code);
    }
  }

  private readApiKey(id: number): DeviceReply {
    if (!canIUse('SystemCapability.Security.Asset')) {
      return { id, status: DeviceStatus.UNSUPPORTED, value: '' };
    }
    const query: asset.AssetMap = new Map();
    query.set(asset.Tag.ALIAS, this.alias);
    query.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
    try {
      const result = asset.querySync(query)[0];
      const secret = result?.get(asset.Tag.SECRET);
      if (secret instanceof Uint8Array) {
        return { id, status: 0, value: util.TextDecoder.create('utf-8').decodeToString(secret) };
      }
    } catch (error) {
      const code = (error as BusinessError).code;
      if (code !== asset.ErrorCode.NOT_FOUND) {
        hilog.warn(0x0000, 'PocketChat', 'Cannot read API key: %{public}d', code);
        return { id, status: code || -1, value: '' };
      }
    }
    return { id, status: 0, value: '' };
  }

  private saveApiKey(value?: string): number {
    if (!canIUse('SystemCapability.Security.Asset')) {
      return DeviceStatus.UNSUPPORTED;
    }
    if (typeof value !== 'string') {
      return asset.ErrorCode.INVALID_ARGUMENT;
    }
    const secret = new util.TextEncoder().encodeInto(value);
    if (secret.length >= 1024) {
      return asset.ErrorCode.INVALID_ARGUMENT;
    }
    const attributes: asset.AssetMap = new Map();
    attributes.set(asset.Tag.ALIAS, this.alias);
    try {
      if (value === '') {
        asset.removeSync(attributes);
      } else {
        attributes.set(asset.Tag.SECRET, secret);
        attributes.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_FIRST_UNLOCKED);
        attributes.set(asset.Tag.CONFLICT_RESOLUTION, asset.ConflictResolution.OVERWRITE);
        asset.addSync(attributes);
      }
      return 0;
    } catch (error) {
      const code = (error as BusinessError).code;
      if (value === '' && code === asset.ErrorCode.NOT_FOUND) {
        return 0;
      }
      hilog.warn(0x0000, 'PocketChat', 'Cannot modify API key: %{public}d', code);
      return code || -1;
    }
  }

  private openExternal(address?: string): void {
    if (
      typeof address !== 'string' ||
      address.length > 4096 ||
      /[\u0000-\u001f]/.test(address) ||
      !/^https?:\/\//i.test(address)
    ) {
      return;
    }
    this.context.startAbility({
      action: 'ohos.want.action.viewData',
      entities: ['entity.system.browsable'],
      uri: address
    }).catch((error: BusinessError) => {
      hilog.warn(0x0000, 'PocketChat', 'Cannot open browser link: %{public}d', error.code);
    });
  }
}
