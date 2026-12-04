import { memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

/** 模块层常量：每次渲染新建一份的话，react-markdown 每次都当成新配置 */
const PLUGINS = [remarkGfm]
const COMPONENTS: Components = {
  table: ({ children }) => (
    <div className="table-scroll">
      <table>{children}</table>
    </div>
  ),
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
}

/**
 * 行程正文的 Markdown 渲染。
 * 表格一律裹进自己的横向滚动容器，代码块自己横向滚（index.css）—— 页面本身永远不横向滚动。
 *
 * memo：props 只有两个字符串，同样的正文不重新解析。列表一页几十块正文，
 * 父组件每次重渲染都跟着重解析一遍，曾让滚动跨天时一次提交要 24–50ms（#55）
 */
export const Markdown = memo(function Markdown({ children, className = '' }: { children: string; className?: string }) {
  if (!children.trim()) return null
  return (
    <div className={`prose-trip ${className}`}>
      <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS}>
        {children}
      </ReactMarkdown>
    </div>
  )
})
