import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { fileIo, fileUri } from '@kit.CoreFileKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { util } from '@kit.ArkTS';
import { systemShare } from '@kit.ShareKit';
import { DeviceStatus } from './DeviceStatus';

const CACHE_AGE = 24 * 60 * 60 * 1000;
const MAX_TEXT_BYTES = 96 * 1024;
const WRITE_CHUNK_BYTES = 256 * 1024;

export class ShareOut {
  private readonly context: common.UIAbilityContext;
  private readonly directory: string;
  private controller: systemShare.ShareController | null = null;
  private dismissHandler: (() => void) | null = null;
  private serial: number = 0;

  constructor(context: common.UIAbilityContext) {
    this.context = context;
    this.directory = context.cacheDir + '/shared-chats';
  }

  static supported(): boolean {
    return canIUse('SystemCapability.Collaboration.SystemShare');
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
    if (this.controller || byteLength === 0) {
      return DeviceStatus.CANCELLED;
    }
    if (format === 'text' && byteLength > MAX_TEXT_BYTES) {
      return DeviceStatus.TOO_LARGE;
    }
    let path = '';
    let controller: systemShare.ShareController | null = null;
    let onDismiss: (() => void) | null = null;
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
      controller = new systemShare.ShareController(new systemShare.SharedData(record));
      this.controller = controller;
      onDismiss = (): void => {
        if (controller && onDismiss) {
          controller.off('dismiss', onDismiss);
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
    }
  }

  dispose(): void {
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
    if (format === 'text') {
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
    return { utd: format === 'markdown' ? 'general.markdown' : 'general.png', uri: fileUri.getUriFromPath(path) };
  }

  private prepareDirectory(): void {
    if (!fileIo.accessSync(this.directory)) {
      fileIo.mkdirSync(this.directory);
    }
    // 分享结束后接收方仍可能读取 URI，下一次分享时再清理过期文件。
    const cutoff = Date.now() - CACHE_AGE;
    for (const name of fileIo.listFileSync(this.directory)) {
      const match = /^Deepseek-GO-(\d+)-\d+\.(md|png)$/.exec(name);
      if (match && Number(match[1]) < cutoff) {
        try {
          fileIo.unlinkSync(this.directory + '/' + name);
        } catch {}
      }
    }
  }
}
