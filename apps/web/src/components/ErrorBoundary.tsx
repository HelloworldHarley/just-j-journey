import { Component, type ErrorInfo, type ReactNode } from 'react'
import { reloadPending } from '../lib/reload.ts'
import { Loading } from './States.tsx'

/**
 * 出错只坏这一块：TripPage 把每个视图包一层（按路径给 key，换个页签或换个行程就重来），
 * main.tsx 在最外面再包一层兜底首页。没有它的时候，任何一个组件抛错、
 * 或者发版后旧页面去取已经不存在的分包，整站白屏。
 * 分包取不到的情况 main.tsx 会先自动刷新一次（lib/reload.ts），刷过还不行才落到这里。
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(error, info.componentStack)
  }

  override render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    if (reloadPending()) return <Loading />
    return (
      <div className="mx-auto my-8 max-w-3xl rounded-lg border border-[var(--hairline)] px-5 py-4" role="alert">
        <h2 className="display text-[15px] text-ink">这一页出错了</h2>
        <p className="mt-1.5 text-[12.5px] text-graphite">别的页签照常能用；重新加载通常就好了。</p>
        <pre className="mt-2 whitespace-pre-wrap font-mono text-[12px] leading-relaxed text-graphite">{error.message}</pre>
        <button
          type="button"
          onClick={() => location.reload()}
          className="mt-3 rounded-full bg-ink px-3 py-1 text-[12.5px] font-medium text-paper"
        >
          重新加载
        </button>
      </div>
    )
  }
}
