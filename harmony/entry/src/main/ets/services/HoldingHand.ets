import { motion } from '@kit.MultimodalAwarenessKit';
import { deviceInfo } from '@kit.BasicServicesKit';

/** 由 API 20+ 的手机按需加载。只发送方向，不保留握姿历史。 */
export function observeHoldingHand(notify: (hand: string) => void): () => void {
  if (deviceInfo.sdkApiVersion < 20 || !canIUse('SystemCapability.MultimodalAwareness.Motion')) {
    throw new Error('Hand detection unavailable');
  }
  const callback = (status: motion.HoldingHandStatus): void => {
    switch (status) {
      case motion.HoldingHandStatus.LEFT_HAND_HELD:
        notify('left');
        break;
      case motion.HoldingHandStatus.RIGHT_HAND_HELD:
        notify('right');
        break;
      default:
        notify('none');
    }
  };
  motion.on('holdingHandChanged', callback);
  return (): void => {
    try {
      motion.off('holdingHandChanged', callback);
    } catch {
      // 设备能力可能在系统设置中关闭。
    }
  };
}
