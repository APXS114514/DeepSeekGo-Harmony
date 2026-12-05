import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { fileIo, picker } from '@kit.CoreFileKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { DeviceStatus } from './DeviceStatus';

const SAFE_NAME = /^[^\\/:*?"<>|\u0000-\u001f]{1,120}$/;
const WRITE_CHUNK_BYTES = 1024 * 1024;

/** 用系统文件管理器让用户选择保存位置，再写入网页生成的文件。 */
export class FileSaver {
  private readonly context: common.UIAbilityContext;
  private busy: boolean = false;

  constructor(context: common.UIAbilityContext) {
    this.context = context;
  }

  async save(
    name: string,
    data: ArrayBuffer,
    byteOffset: number = 0,
    byteLength: number = data.byteLength - byteOffset
  ): Promise<number> {
    if (
      this.busy ||
      !SAFE_NAME.test(name) ||
      name.trim() === '' ||
      name === '.' ||
      name === '..' ||
      byteOffset < 0 ||
      byteLength < 0 ||
      byteOffset + byteLength > data.byteLength
    ) {
      return DeviceStatus.FAILED;
    }
    this.busy = true;
    try {
      const options = new picker.DocumentSaveOptions();
      options.newFileNames = [name];
      const uris = await new picker.DocumentViewPicker(this.context).save(options);
      const uri = uris[0];
      if (!uri) {
        return DeviceStatus.CANCELLED;
      }
      const file = await fileIo.open(uri, fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
      try {
        let offset = 0;
        while (offset < byteLength) {
          const size = Math.min(WRITE_CHUNK_BYTES, byteLength - offset);
          const chunk = data.slice(byteOffset + offset, byteOffset + offset + size);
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
      return DeviceStatus.OK;
    } catch (error) {
      const code = (error as BusinessError).code;
      hilog.warn(0x0000, 'PocketChat', 'Cannot save file: %{public}d', code ?? -1);
      return code || DeviceStatus.FAILED;
    } finally {
      this.busy = false;
    }
  }
}
