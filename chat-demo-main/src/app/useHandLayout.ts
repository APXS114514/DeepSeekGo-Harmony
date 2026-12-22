import { useEffect, useLayoutEffect } from 'react'
import { observeDeviceHand, useDeviceFeatures } from '../services/harmony.js'
import { useSettings } from '../services/settings.js'
import { useFoldHover } from './viewport.js'

/** 换手只调整 CSS，保持输入框、草稿、滚动容器和语音手势的 DOM 不变。 */
export const useHandLayout = (compact: boolean) => {
  const preference = useSettings((state) => state.handPreference)
  const phone = useDeviceFeatures((state) => state.phone)
  const supported = useDeviceFeatures((state) => state.holdingHand)
  const hand = useDeviceFeatures((state) => state.hand)
  const hover = useFoldHover()
  const active = __HARMONY_APP__ && phone && compact && !hover
  const follow = active && supported && preference === 'auto'
  const side = follow ? hand : preference
  useEffect(() => {
    if (follow) {
      observeDeviceHand(true)
      return () => {
        observeDeviceHand(false)
        useDeviceFeatures.setState({ hand: 'none' })
      }
    }
    return undefined
  }, [follow])

  useLayoutEffect(() => {
    if (active && (side === 'left' || side === 'right')) {
      document.body.dataset.hand = side
      return () => {
        delete document.body.dataset.hand
      }
    }
    return undefined
  }, [active, side])
}
