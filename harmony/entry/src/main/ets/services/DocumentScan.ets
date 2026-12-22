import { deviceInfo } from '@kit.BasicServicesKit';
import { util } from '@kit.ArkTS';
import { fileIo } from '@kit.CoreFileKit';
import { DocumentScanner, DocumentScannerConfig, DocType, SaveOption, ShootingMode } from '@kit.VisionKit';

const PAGE_LIMIT = 9;
const BATCH_LIMIT = 40 * 1024 * 1024;

export function documentScanAvailable(): boolean {
  return (deviceInfo.deviceType === 'phone' || deviceInfo.deviceType === 'tablet') &&
    canIUse('SystemCapability.AI.Component.DocScan');
}

@Component
export struct ScanDocumentView {
  finish: (uris: string[] | null) => void = () => {};
  private config: DocumentScannerConfig = new DocumentScannerConfig();

  aboutToAppear(): void {
    this.config.supportType = [DocType.DOC];
    this.config.maxShotCount = PAGE_LIMIT;
    this.config.defaultShootingMode = ShootingMode.AUTO;
    this.config.isGallerySupported = true;
    this.config.isShareable = false;
    this.config.saveOptions = [SaveOption.JPG, SaveOption.PDF];
  }

  build() {
    Column() {
      DocumentScanner({
        scannerConfig: this.config,
        onResult: (code: number, format: SaveOption, uris: string[]) => {
          if (code === -1) {
            this.finish(null);
          } else if (code === 200 && (format === SaveOption.JPG || format === SaveOption.PDF)) {
            this.finish(uris ?? []);
          } else {
            this.finish([]);
          }
        }
      })
        .width('100%')
        .height('100%')
    }
    .width('100%')
    .height('100%')
    .backgroundColor(Color.Black)
  }
}

interface ScanPage {
  pdf: boolean;
  data: string;
}

/** 仅接收系统扫描控件的结果，网页不能指定路径。整批成功才交给当前草稿。 */
export async function readScannedPages(uris: string[]): Promise<string | null> {
  if (uris.length === 0 || uris.length > PAGE_LIMIT) {
    throw new Error('No pages');
  }
  const pages: ScanPage[] = [];
  const encoder = new util.Base64Helper();
  let remaining = BATCH_LIMIT;
  for (const uri of uris) {
    const file = await fileIo.open(uri, fileIo.OpenMode.READ_ONLY);
    try {
      const stat = await fileIo.stat(file.fd);
      if (!stat.isFile() || stat.size < 5) {
        throw new Error('Invalid scan');
      }
      if (stat.size > remaining) {
        return null;
      }
      remaining -= stat.size;
      const data = new Uint8Array(stat.size);
      const chunk = new ArrayBuffer(Math.min(stat.size, 256 * 1024));
      let offset = 0;
      while (offset < data.byteLength) {
        const count = await fileIo.read(file.fd, chunk, {
          offset: offset, length: Math.min(chunk.byteLength, data.byteLength - offset)
        });
        if (count <= 0) {
          throw new Error('Incomplete scan');
        }
        data.set(new Uint8Array(chunk, 0, count), offset);
        offset += count;
      }
      const pdf = data[0] === 37 && data[1] === 80 && data[2] === 68 && data[3] === 70 && data[4] === 45;
      if (!pdf && !(data[0] === 255 && data[1] === 216 && data[2] === 255)) {
        throw new Error('Invalid format');
      }
      pages.push({ pdf, data: await encoder.encodeToString(data) });
    } finally {
      await fileIo.close(file);
    }
  }
  return JSON.stringify(pages);
}
