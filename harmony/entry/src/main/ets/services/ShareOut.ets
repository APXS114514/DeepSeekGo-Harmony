import { common } from '@kit.AbilityKit';
import { BusinessError, deviceInfo } from '@kit.BasicServicesKit';
import { fileIo, fileUri } from '@kit.CoreFileKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { util } from '@kit.ArkTS';
import { harmonyShare, systemShare } from '@kit.ShareKit';
import { DeviceStatus } from './DeviceStatus';

const CACHE_AGE = 24 * 60 * 60 * 1000;
const MAX_TEXT_BYTES = 96 * 1024;
const WRITE_CHUNK_BYTES = 256 * 1024;
const NEARBY_TIMEOUT = 60 * 1000;

interface PendingTransfer {
  token: string;
  cancelled: boolean;
  handedOff: boolean;
  stop?: () => void;
}

export class ShareOut {
  private readonly context: common.UIAbilityContext;
  private readonly directory: string;
  private controller: systemShare.ShareController | null = null;
  private dismissHandler: (() => void) | null = null;
  private preparing: boolean = false;
  private disposed: boolean = false;
  private foreground: boolean = true;
  private nearby: PendingTransfer | null = null;
  private serial: number = 0;

  constructor(context: common.UIAbilityContext) {
    this.context = context;
    this.directory = context.cacheDir + '/shared-chats';
  }

  static supported(): boolean {
    return canIUse('SystemCapability.Collaboration.SystemShare');
  }

  static supportsNearby(): boolean {
    return ShareOut.supported() && canIUse('SystemCapability.Collaboration.HarmonyShare');
  }

  setForeground(active: boolean): void {
    this.foreground = active;
    if (!active) {
      this.cancelNearby();
    }
  }

  cancelNearby(token?: string): void {
    const pending = this.nearby;
    if (pending && (token === undefined || pending.token === token)) {
      pending.cancelled = true;
      pending.stop?.();
    }
  }

  /** 在用户选定格式并确认后预先写入文件，手势回调内立即交给系统。 */
  async shareNearby(value: string, bytes: ArrayBuffer, offset: number, length: number,
    ready: (token: string) => void): Promise<number> {
    const parts = /^(knock|gesture):(text|markdown|image):([0-9]{1,16})$/.exec(value);
    if (!parts || offset < 0 || length <= 0 || offset + length > bytes.byteLength) {
      return DeviceStatus.FAILED;
    }
    const gesture = parts[1] === 'gesture';
    const format = parts[2];
    if (!ShareOut.supportsNearby() || (gesture && deviceInfo.sdkApiVersion < 20)) {
      return DeviceStatus.UNSUPPORTED;
    }
    if (this.disposed || !this.foreground || this.nearby || this.preparing || this.controller) {
      return DeviceStatus.CANCELLED;
    }
    const pending: PendingTransfer = { token: parts[3], cancelled: false, handedOff: false };
    this.nearby = pending;
    let path = '';
    try {
      this.prepareDirectory();
      const extension = format === 'text' ? 'txt' : format === 'markdown' ? 'md' : 'png';
      path = this.directory + '/Deepseek-GO-' + Date.now() + '-' + (++this.serial) + '.' + extension;
      const record = await this.makeRecord(format, bytes, offset, length, path);
      if (pending.cancelled) {
        return DeviceStatus.CANCELLED;
      }
      return await this.waitForTransfer(pending, gesture, record, ready);
    } catch {
      return DeviceStatus.FAILED;
    } finally {
      if (path && !pending.handedOff) {
        try {
          fileIo.unlinkSync(path);
        } catch {}
      }
      this.nearby = null;
    }
  }

  private waitForTransfer(pending: PendingTransfer, gesture: boolean, record: systemShare.SharedRecord,
    ready: (token: string) => void): Promise<number> {
    const data = new systemShare.SharedData(record);
    return new Promise<number>((resolve) => {
      let finished = false;
      let unsubscribe: () => void = () => {};
      const cleanup = (): void => {
        try {
          unsubscribe();
        } catch {}
      };
      const finish = (status: number): void => {
        if (!finished) {
          finished = true;
          pending.stop = undefined;
          clearTimeout(timer);
          cleanup();
          resolve(status);
        }
      };
      const timer = setTimeout(() => finish(DeviceStatus.CANCELLED), NEARBY_TIMEOUT);
      pending.stop = () => finish(DeviceStatus.CANCELLED);
      const onTarget = (target: harmonyShare.SharableTarget): void => {
        if (finished || pending.handedOff || pending.cancelled || this.nearby !== pending || !this.foreground) {
          return;
        }
        pending.handedOff = true;
        try {
          target.share(data).then(() => finish(DeviceStatus.OK)).catch(() => {
            pending.handedOff = false;
            finish(DeviceStatus.FAILED);
          });
        } catch {
          pending.handedOff = false;
          finish(DeviceStatus.FAILED);
        }
      };
      try {
        if (deviceInfo.sdkApiVersion >= 20) {
          const windowId = this.context.windowStage.getMainWindowSync().getWindowProperties().id;
          const registry: harmonyShare.SendCapabilityRegistry = { windowId: windowId, sendOnly: true };
          if (gesture) {
            unsubscribe = () => harmonyShare.off('gesturesShare', registry, onTarget);
            harmonyShare.on('gesturesShare', registry, onTarget);
          } else {
            unsubscribe = () => harmonyShare.off('knockShare', registry, onTarget);
            harmonyShare.on('knockShare', registry, onTarget);
          }
        } else {
          unsubscribe = () => harmonyShare.off('knockShare', onTarget);
          harmonyShare.on('knockShare', onTarget);
        }
        ready(pending.token);
      } catch {
        finish(DeviceStatus.UNSUPPORTED);
      }
    });
  }

  async share(
    format: string,
    bytes: ArrayBuffer,
    byteOffset: number = 0,
    byteLength: number = bytes.byteLength - byteOffset
  ): Promise<number> {
    if (!ShareOut.supported()) {
      return DeviceStatus.UNSUPPORTED;
    }
    if (byteOffset < 0 || byteLength < 0 || byteOffset + byteLength > bytes.byteLength) {
      return DeviceStatus.FAILED;
    }
    if (this.disposed || this.nearby || this.preparing || this.controller || byteLength === 0) {
      return DeviceStatus.CANCELLED;
    }
    if (format === 'text' && byteLength > MAX_TEXT_BYTES) {
      return DeviceStatus.TOO_LARGE;
    }
    let path = '';
    let controller: systemShare.ShareController | null = null;
    let onDismiss: (() => void) | null = null;
    this.preparing = true;
    try {
      if (format !== 'text') {
        if (format !== 'markdown' && format !== 'image') {
          return DeviceStatus.FAILED;
        }
        this.prepareDirectory();
        const extension = format === 'markdown' ? 'md' : 'png';
        path = this.directory + '/Deepseek-GO-' + Date.now() + '-' + (++this.serial) + '.' + extension;
      }
      const record = await this.makeRecord(format, bytes, byteOffset, byteLength, path);
      if (this.disposed) {
        if (path) {
          try {
            fileIo.unlinkSync(path);
          } catch {}
        }
        return DeviceStatus.CANCELLED;
      }
      controller = new systemShare.ShareController(new systemShare.SharedData(record));
      this.controller = controller;
      onDismiss = (): void => {
        if (controller && onDismiss) {
          try {
            controller.off('dismiss', onDismiss);
          } catch {}
        }
        if (this.controller === controller) {
          this.controller = null;
          this.dismissHandler = null;
        }
      };
      this.dismissHandler = onDismiss;
      controller.on('dismiss', onDismiss);
      await controller.show(this.context, {});
      return DeviceStatus.OK;
    } catch (error) {
      if (controller && onDismiss) {
        try {
          controller.off('dismiss', onDismiss);
        } catch {}
      }
      if (this.controller === controller) {
        this.controller = null;
        this.dismissHandler = null;
      }
      hilog.warn(0x0000, 'PocketChat', 'Cannot share content: %{public}d', (error as BusinessError).code ?? -1);
      if (path) {
        try {
          fileIo.unlinkSync(path);
        } catch {}
      }
      return DeviceStatus.FAILED;
    } finally {
      this.preparing = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.cancelNearby();
    if (this.controller && this.dismissHandler) {
      try {
        this.controller.off('dismiss', this.dismissHandler);
      } catch {}
    }
    this.controller = null;
    this.dismissHandler = null;
  }

  private async makeRecord(
    format: string,
    bytes: ArrayBuffer,
    byteOffset: number,
    byteLength: number,
    path: string
  ): Promise<systemShare.SharedRecord> {
    if (format === 'text' && !path) {
      const content = util.TextDecoder.create('utf-8').decodeToString(new Uint8Array(bytes, byteOffset, byteLength));
      return { utd: 'general.plain-text', content };
    }
    const file = await fileIo.open(path, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
    try {
      let offset = 0;
      while (offset < byteLength) {
        const size = Math.min(WRITE_CHUNK_BYTES, byteLength - offset);
        const chunk = bytes.slice(byteOffset + offset, byteOffset + offset + size);
        const written = await fileIo.write(file.fd, chunk, { offset: offset, length: size });
        if (written <= 0) {
          throw new Error('Short write');
        }
        offset += written;
      }
    } finally {
      try {
        await fileIo.close(file);
      } catch {
        // 忽略关闭异常。
      }
    }
    const utd = format === 'text' ? 'general.plain-text' : format === 'markdown' ? 'general.markdown' : 'general.png';
    return { utd: utd, uri: fileUri.getUriFromPath(path) };
  }

  private prepareDirectory(): void {
    if (!fileIo.accessSync(this.directory)) {
      fileIo.mkdirSync(this.directory);
    }
    // 分享结束后接收方仍可能读取 URI，下一次分享时再清理过期文件。
    const cutoff = Date.now() - CACHE_AGE;
    for (const name of fileIo.listFileSync(this.directory)) {
      const match = /^Deepseek-GO-(\d+)-\d+\.(md|png|txt)$/.exec(name);
      if (match && Number(match[1]) < cutoff) {
        try {
          fileIo.unlinkSync(this.directory + '/' + name);
        } catch {}
      }
    }
  }
}
