import { useLayoutEffect, useRef, type ReactNode, type UIEventHandler } from 'react'

/**
 * 底部弹层的外壳 —— 设置与打赏共用这一份。
 *
 * 用原生 `<dialog>` 的 showModal()：背后的页面由浏览器变成 inert，Tab 不会跑到背后的行程卡上，
 * 读屏也只读弹层；Esc 由浏览器发 cancel，这里转成 onClose；打开时焦点给带 `data-autofocus` 的控件
 * （两个弹层都是关闭按钮）—— 交给浏览器挑的话，面板能滚动时（手机上的设置）它会先选中滚动区本身；
 * 关掉后焦点回到打开它的那个按钮。
 * 曾经是两份手写的遮罩：标着 aria-modal 却不困焦点、不还焦点，
 * onClose 每次渲染都是新函数，让抢焦点的 effect 跟着重跑。
 *
 * 外观照旧：dialog 自己铺满视口当遮罩（半透明黑 + 2px 模糊，`bg-black/35` 而不是 `bg-ink/30` ——
 * `--ink` 深色模式下接近白，会把遮罩点亮而不是压暗），面板贴底，宽屏（sm）上居中。
 * 点面板外面关闭。
 */
export function Sheet({
  label,
  onClose,
  panelClassName,
  onPanelScroll,
  children,
}: {
  label: string
  onClose: () => void
  /** 面板自己的尺寸、底色、内边距 —— 两个弹层不一样 */
  panelClassName: string
  onPanelScroll?: UIEventHandler<HTMLDivElement>
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  // 只认最新的 onClose，开合本身不跟着它重跑
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  // layout effect：卸载时的清理跑在 dialog 被移出文档之前，close() 与还焦点才有对象
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return () => {
      dialog.close()
      opener?.focus()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault()
        onCloseRef.current()
      }}
      className="fixed inset-0 z-50 m-0 h-full max-h-none w-full max-w-none border-0 bg-black/35 p-0
                 text-inherit backdrop-blur-[2px] backdrop:bg-transparent"
    >
      <div
        className="flex h-full items-end justify-center sm:items-center"
        onClick={(e) => {
          if (e.target === e.currentTarget) onCloseRef.current()
        }}
      >
        <div onScroll={onPanelScroll} className={panelClassName}>
          {children}
        </div>
      </div>
    </dialog>
  )
}
