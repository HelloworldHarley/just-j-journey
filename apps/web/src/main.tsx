import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import './styles/index.css'
import { RepositoryContext } from './data/hooks.ts'
import { MarkdownTripRepository } from './data/MarkdownTripRepository.ts'
import { retryWorthy } from './data/TripRepository.ts'
import { HomePage } from './features/trip-list/HomePage.tsx'
import { BudgetRoute, CalendarRoute, InfoRoute, ListRoute, MapRoute, TripPage } from './app/TripPage.tsx'
import { Problem } from './components/States.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'
import { autoReloadOnce } from './lib/reload.ts'
import { applyPalette, applyTheme } from './lib/palette.ts'
import { migrateStoredSettings, subscribeSettings } from './lib/settings.ts'

migrateStoredSettings()

// 视图分包取不到（多半是发了新版、旧页面里记的文件名已经不在了）：先自动刷新一次拿新版本；
// 刷过还不行就不拦，错误照常抛到错误边界，显示「重新加载」
window.addEventListener('vite:preloadError', (event) => {
  if (autoReloadOnce()) event.preventDefault()
})

// 配色与外观注入 :root，并跟着设置走 —— 设置面板只改设置（别的标签页改也算），这条订阅负责重新应用，组件不动。
applyPalette()
applyTheme()
subscribeSettings(() => {
  applyPalette()
  applyTheme()
})

// 数据源在这里注入，全应用只有这一处知道数据从哪来。
// 单工件：浏览器直接吃 plan.md。Phase 6 接后端时换 HttpTripRepository，视图零改动。
const repository = new MarkdownTripRepository()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 5 * 60_000, retry: (failures, error) => failures < 1 && retryWorthy(error), refetchOnWindowFocus: false },
  },
})

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RepositoryContext.Provider value={repository}>
        {/* HashRouter：静态托管零配置，不需要服务端 rewrite */}
        <HashRouter>
          {/* 最外层兜底：首页或行程页的壳出错时，至少还有一句话和一个「重新加载」，而不是白屏 */}
          <ErrorBoundary>
            <Routes>
              <Route path="/" element={<HomePage />} />
              {/* 嵌套路由（非 splat + 嵌套 Routes）—— 让 NavLink 的相对路径基准固定在 /trip/:id */}
              <Route path="/trip/:id" element={<TripPage />}>
                <Route index element={<Navigate to="list" replace />} />
                <Route path="list" element={<ListRoute />} />
                <Route path="calendar" element={<CalendarRoute />} />
                <Route path="map" element={<MapRoute />} />
                <Route path="info" element={<InfoRoute />} />
                <Route path="budget" element={<BudgetRoute />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
              <Route
                path="*"
                element={<Problem title="页面不存在" detail="回到首页看看有哪些行程。" />}
              />
            </Routes>
          </ErrorBoundary>
        </HashRouter>
      </RepositoryContext.Provider>
    </QueryClientProvider>
  </StrictMode>,
)
