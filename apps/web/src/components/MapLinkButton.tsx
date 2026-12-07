import { useEffect, useId, useRef, useState } from 'react'
import { ExternalLink, Navigation, MapPin } from 'lucide-react'
import type { Place, TransportMode } from '@jjj/schema'
import {
  PROVIDER_LABEL,
  directionsUrl,
  placeUrl,
  preferredProvider,
  type MapProvider,
} from '../lib/maplink.ts'
import { placeMenu } from '../lib/viewport.ts'

const ORDER: MapProvider[] = ['google', 'apple']

/**
 * 地图深链。两家地图**都给**，本机常用的那家排第一并标「常用」。
 * 不做自动跳转 —— 猜错平台比多一次点击烦人得多。
 *
 * 菜单是原生的顶层弹层（popover），与 Sheet 用原生 `<dialog>` 同一个思路：不受祖先的 overflow 与 transform 影响，
 * 点外面、按 Esc 由浏览器关。曾经是按钮下方的绝对定位小块：列表卡片的 overflow-hidden 把第二项裁掉，
 * 地图小卡贴着屏幕底，「导航」菜单整个开到了屏幕外 —— 旅途中最常用的「从地图导航过去」点不到。
 * 位置在打开那一刻按按钮算（placeMenu：下面放不下就往上开）；定好之前不显示，开着时页面一滚就收起。
 */
export function MapLinkButton({
  place,
  from,
  mode,
  label = '地图',
}: {
  place: Place
  from?: Place | null
  mode?: TransportMode
  label?: string
}) {
  const menuId = useId()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  /** 开着时菜单在视口里的位置；关着是 null */
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const preferred = preferredProvider()
  const providers = [preferred, ...ORDER.filter((p) => p !== preferred)]

  // 菜单钉在视口上，按钮却跟着页面走：一滚动、一改窗口大小就收起，不让两者分家
  const open = pos !== null
  useEffect(() => {
    if (!open) return
    const close = (): void => menuRef.current?.hidePopover()
    window.addEventListener('scroll', close, { capture: true, passive: true })
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, { capture: true })
      window.removeEventListener('resize', close)
    }
  }, [open])

  return (
    <div className="shrink-0">
      <button
        ref={buttonRef}
        type="button"
        popoverTarget={menuId}
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex items-center gap-1 rounded-full border border-[var(--hairline)]
                   px-2 py-[3px] text-[11px] text-graphite transition-colors
                   hover:border-ink/25 hover:text-ink"
      >
        {mode ? <Navigation size={11} aria-hidden /> : <MapPin size={11} aria-hidden />}
        {label}
      </button>

      <div
        id={menuId}
        ref={menuRef}
        popover="auto"
        role="menu"
        onToggle={(e) => {
          const button = buttonRef.current
          if (e.newState !== 'open' || !button) return setPos(null)
          const { clientWidth: width, clientHeight: height } = document.documentElement
          setPos(placeMenu(button.getBoundingClientRect(), e.currentTarget.getBoundingClientRect(), { width, height }))
        }}
        style={pos ?? { visibility: 'hidden' }}
        className="fixed inset-auto m-0 w-52 overflow-hidden rounded-lg border border-[var(--hairline)]
                   bg-raised px-0 py-1 shadow-[var(--shadow)]"
      >
        <div className="px-3 pb-1 pt-1 text-[10px] text-graphite">{place.name}</div>
        {providers.map((p) => (
          <a
            key={p}
            role="menuitem"
            href={mode ? directionsUrl(from ?? null, place, mode, p) : placeUrl(place, p)}
            target="_blank"
            rel="noreferrer"
            onClick={() => menuRef.current?.hidePopover()}
            className="flex items-center justify-between gap-2 px-3 py-2 text-[13px]
                       text-ink transition-colors hover:bg-sunken"
          >
            <span>
              {mode ? '导航到 · ' : ''}
              {PROVIDER_LABEL[p]}
            </span>
            <span className="flex items-center gap-1.5">
              {p === preferred && <span className="text-[10px] text-graphite">常用</span>}
              <ExternalLink size={11} className="text-graphite" aria-hidden />
            </span>
          </a>
        ))}
        {!place.coord && (
          <p className="px-3 pb-1.5 pt-1 text-[10px] leading-snug text-graphite">
            按名称搜索（该地点尚无坐标）
          </p>
        )}
      </div>
    </div>
  )
}
