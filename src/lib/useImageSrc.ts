/**
 * useImageSrc / CloudImage — 图片展示的统一解析层。
 *
 * 任何 <img src> 位置接入后，传入的字符串支持三种形态且调用方零感知：
 *   data:image/...  → 原样（历史数据 / 未登录回退）
 *   http(s):/blob:  → 原样（外链 / 灯箱临时图）
 *   cloud://...     → 鉴权下载 → blob URL（首次渲染占位，异步填充）
 *
 * 引用计数在 resolve/release 间严格配对：ref 变化或组件卸载时释放旧值，
 * 归零才 revoke，杜绝「多组件共享同图被提前释放」与「长会话内存泄漏」。
 */
import { useEffect, useState } from 'react'
import { isCloudRef } from './imageRef'
import { cachedImageUrl, releaseImage, resolveImage } from './imageStore'

/** 把任意图片字符串解析成可直接放进 <img src> 的地址；非云引用同步返回。 */
export function useImageSrc(ref: string | undefined | null): string {
  const src = ref || ''
  const [resolved, setResolved] = useState<string>(() => cachedImageUrl(src) || (!isCloudRef(src) ? src : ''))

  useEffect(() => {
    if (!isCloudRef(src)) {
      setResolved(src)
      return
    }
    let alive = true
    // resolveImage 内部：命中缓存或首次下载都会 retain 一次；失败返回空串不计数
    void resolveImage(src).then((url) => {
      if (alive) setResolved(url)
    })
    return () => {
      alive = false
      // 与 resolveImage 的 retain 成对；失败时空操作安全
      releaseImage(src)
    }
  }, [src])

  return resolved
}
