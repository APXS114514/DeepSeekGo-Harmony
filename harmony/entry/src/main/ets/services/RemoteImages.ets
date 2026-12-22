import { deviceInfo } from '@kit.BasicServicesKit';
import { util } from '@kit.ArkTS';
import {
  CollaborationServiceFilter,
  CollaborationServiceStateDialog,
  createCollaborationServiceMenuItems
} from '@kit.ServiceCollaborationKit';
import { DeviceStatus } from './DeviceStatus';

const IMAGE_LIMIT = 9;
const TOTAL_LIMIT = 40 * 1024 * 1024;

export function remoteImagesAvailable(): boolean {
  return (deviceInfo.deviceType === 'tablet' || deviceInfo.deviceType === '2in1') &&
    canIUse('SystemCapability.Collaboration.Service');
}

export interface RemoteLabels {
  title: string;
  hint: string;
  pick: string;
  accept: string;
  cancel: string;
}

export interface RemoteResult {
  status: number;
  images: ArrayBuffer[];
}

/** 文件名只用于系统回调；不打开对端 URI，不将文件名或媒体写入本地文件系统。 */
export class RemoteImageBatch {
  private remaining: number = TOTAL_LIMIT;
  private images: ArrayBuffer[] = [];
  private done: boolean = false;

  get count(): number {
    return this.images.length;
  }

  finish(status: number): RemoteResult | null {
    if (this.done) {
      return null;
    }
    this.done = true;
    const images = this.images;
    this.images = [];
    if (status !== DeviceStatus.OK || images.length === 0) {
      return { status: status === DeviceStatus.OK ? DeviceStatus.FAILED : status, images: [] };
    }
    return { status, images };
  }

  receive(code: number, type: string, buffer: ArrayBuffer): RemoteResult | null {
    if (this.done || code === 1001202004) {
      return null;
    }
    if (code === 1001202001 || code === 1001202003) {
      return this.finish(DeviceStatus.CANCELLED);
    }
    if (code === 1001202005) {
      return this.finish(DeviceStatus.OK);
    }
    if ((code === 0 && type === 'general.fileName') || (code === 1001202006 && type !== 'general.image')) {
      return null;
    }
    if ((code !== 0 && code !== 1001202006) || type !== 'general.image' || !buffer?.byteLength) {
      return this.finish(DeviceStatus.FAILED);
    }
    if (buffer.byteLength > this.remaining || this.images.length >= IMAGE_LIMIT) {
      return this.finish(DeviceStatus.TOO_LARGE);
    }
    this.remaining -= buffer.byteLength;
    this.images.push(buffer);
    return null;
  }
}

export async function encodeRemoteImages(images: ArrayBuffer[]): Promise<string> {
  const encoder = new util.Base64Helper();
  const encoded: string[] = [];
  for (const image of images) {
    encoded.push(await encoder.encodeToString(new Uint8Array(image)));
  }
  return JSON.stringify(encoded);
}

@Component
export struct RemotePickerView {
  labels: RemoteLabels = { title: '', hint: '', pick: '', accept: '', cancel: '' };
  finish: (result: RemoteResult) => void = () => {};
  private batch: RemoteImageBatch = new RemoteImageBatch();
  @State private connected: boolean = false;
  @State private count: number = 0;

  aboutToDisappear(): void {
    this.batch.finish(DeviceStatus.CANCELLED);
  }

  private close(result: RemoteResult | null): void {
    if (result) {
      this.finish(result);
    }
  }

  @Builder
  deviceMenu() {
    Menu() {
      createCollaborationServiceMenuItems([
        CollaborationServiceFilter.TAKE_PHOTO,
        CollaborationServiceFilter.SCAN_DOCUMENT,
        CollaborationServiceFilter.IMAGE_PICKER
      ], IMAGE_LIMIT)
      MenuItem({ content: this.labels.cancel })
        .onClick(() => this.close(this.batch.finish(DeviceStatus.CANCELLED)))
    }
  }

  build() {
    Stack() {
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor('#66000000')
        .onClick(() => this.close(this.batch.finish(DeviceStatus.CANCELLED)))
      Column({ space: 12 }) {
        CollaborationServiceStateDialog({
          onState: (code: number, type: string, buffer: ArrayBuffer): void => {
            const result = this.batch.receive(code, type, buffer);
            if (result) {
              this.close(result);
              return;
            }
            this.connected = true;
            this.count = this.batch.count;
          }
        })
        Text(this.labels.title)
          .fontSize(19)
          .fontWeight(FontWeight.Medium)
          .fontColor($r('sys.color.ohos_id_color_text_primary'))
        Text(this.labels.hint)
          .fontSize(14)
          .fontColor($r('sys.color.ohos_id_color_text_secondary'))
        if (this.count > 0) {
          // 兼容仅回传成功帧而未发送批次结束通知的设备。
          Button(this.labels.accept + ' (' + this.count + ')')
            .onClick(() => this.close(this.batch.finish(DeviceStatus.OK)))
        } else {
          Button(this.labels.pick)
            .enabled(!this.connected)
            .bindMenu(this.deviceMenu)
        }
        Button(this.labels.cancel, { buttonStyle: ButtonStyleMode.TEXTUAL })
          .onClick(() => this.close(this.batch.finish(DeviceStatus.CANCELLED)))
      }
      .padding(20)
      .width('90%')
      .constraintSize({ maxWidth: 392 })
      .backgroundColor($r('sys.color.ohos_id_color_dialog_bg'))
      .borderRadius(24)
    }
    .width('100%')
    .height('100%')
  }
}
