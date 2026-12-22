import { deviceInfo } from '@kit.BasicServicesKit';

export class HandLayout {
  private readonly emit: (message: string) => void;
  private enabled: boolean = false;
  private foreground: boolean = true;
  private generation: number = 0;
  private stop?: () => void;
  private timer: number = -1;

  constructor(emit: (message: string) => void) {
    this.emit = emit;
  }

  static supported(): boolean {
    return deviceInfo.sdkApiVersion >= 20 && deviceInfo.deviceType === 'phone' &&
      canIUse('SystemCapability.MultimodalAwareness.Motion');
  }

  setForeground(active: boolean): void {
    if (active !== this.foreground) {
      this.foreground = active;
      this.sync();
    }
  }

  enable(value: boolean): void {
    if (this.enabled !== value) {
      this.enabled = value;
      this.sync();
    }
  }

  private sync(): void {
    const generation = ++this.generation;
    clearTimeout(this.timer);
    this.stop?.();
    this.stop = undefined;
    if (!this.enabled || !this.foreground || !HandLayout.supported()) {
      this.send('none');
      return;
    }
    import('./HoldingHand').then((service) => {
      if (generation !== this.generation) {
        return;
      }
      this.stop = service.observeHoldingHand((hand: string) => {
        if (generation !== this.generation) {
          return;
        }
        // 换手时可能短暂上报双手或未握持，待姿态稳定再移动按钮。
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          if (generation === this.generation) {
            this.send(hand);
          }
        }, 350);
      });
    }).catch(() => {
      // 部分手机有 Motion 能力但未实现握姿事件（801）。
      if (generation === this.generation) {
        this.send('unavailable');
      }
    });
  }

  private send(hand: string): void {
    this.emit(JSON.stringify({ type: 'holding-hand', hand: hand }));
  }
}
