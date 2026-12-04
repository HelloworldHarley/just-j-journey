import { ExternalLink, X } from 'lucide-react'
import type { SpaceTip } from '@jjj/schema'
import { useRepository } from '../../data/hooks.ts'
import { Sheet } from './Sheet.tsx'

/**
 * 打赏抽屉 —— 二维码横排（手机上一屏一张、可左右滑，不显示滚动条），链接项渲染成按钮。
 * 二维码是给人扫的：图要大（手机宽度下约 220px 见方），标签在图下方。
 * 公开版和完整版都显示；工具不预设平台，微信 / 支付宝 / Buy Me a Coffee 都只是数据。
 * 遮罩、开合、焦点与 SettingsSheet 共用 Sheet 外壳 —— 同一站里两种底部抽屉不该长得不一样。
 */
export function TipsSheet({ tips, onClose }: { tips: SpaceTip[]; onClose: () => void }) {
  const repo = useRepository()
  const images = tips.filter((t) => t.image)
  const links = tips.filter((t) => t.url)
  return (
    <Sheet
      label="打赏"
      onClose={onClose}
      panelClassName="w-full max-w-md rounded-t-2xl border border-[var(--hairline)] bg-raised px-5 pb-8 pt-4 shadow-[var(--shadow)] sm:rounded-2xl"
    >
      <div className="flex items-center justify-between">
        <h2 className="display text-[17px] text-ink">打赏</h2>
        <button
          type="button"
          data-autofocus
          onClick={onClose}
          aria-label="关闭"
          className="rounded-full p-1 text-graphite hover:text-ink"
        >
          <X size={16} aria-hidden />
        </button>
      </div>
      <p className="mt-1 text-[12.5px] text-graphite">攻略有用的话，请我喝杯咖啡。</p>
      {images.length > 0 && (
        <div className="-mx-5 mt-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {images.map((t) => (
            <figure key={t.image} className="w-[220px] shrink-0 snap-center">
              <img src={repo.assetUrl(t.image!)} alt={`${t.label}打赏二维码`} className="h-[220px] w-[220px] rounded-xl bg-paper object-contain" />
              <figcaption className="mt-2 text-center text-[12.5px] text-graphite">{t.label}</figcaption>
            </figure>
          ))}
        </div>
      )}
      {links.length > 0 && (
        <div className="mt-4 grid gap-2">
          {links.map((t) => (
            <a
              key={t.url}
              href={t.url}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-between rounded-xl border border-[var(--hairline)] px-4 py-2.5 text-[14px] text-ink transition-colors hover:border-ink/20"
            >
              {t.label}
              <ExternalLink size={13} className="text-graphite" aria-hidden />
            </a>
          ))}
        </div>
      )}
    </Sheet>
  )
}
