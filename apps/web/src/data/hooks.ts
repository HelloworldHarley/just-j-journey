import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query'
import { createContext, useContext } from 'react'
import type { Space, Trip, TripSummary, Visibility } from '@jjj/schema'
import type { TripRepository } from './TripRepository.ts'

export const RepositoryContext = createContext<TripRepository | null>(null)

export function useRepository(): TripRepository {
  const repo = useContext(RepositoryContext)
  if (!repo) throw new Error('RepositoryContext 未提供，检查 main.tsx')
  return repo
}

export function useTripList(): UseQueryResult<TripSummary[]> {
  const repo = useRepository()
  return useQuery({ queryKey: ['trips'], queryFn: () => repo.listTrips() })
}

export function useTrip(id: string | undefined): UseQueryResult<Trip> {
  const repo = useRepository()
  return useQuery({
    queryKey: ['trip', id],
    queryFn: () => repo.getTrip(id as string),
    enabled: Boolean(id),
  })
}

/** 一份行程的日历订阅路径（相对站点根）—— 完整站上是带密钥的那条 */
export function useCalendarFeed(tripId: string): UseQueryResult<string> {
  const repo = useRepository()
  return useQuery({ queryKey: ['calendar-feed', tripId], queryFn: () => repo.calendarFeed(tripId) })
}

export function useSpace(): UseQueryResult<Space | null> {
  const repo = useRepository()
  return useQuery({ queryKey: ['space'], queryFn: () => repo.getSpace() })
}

/**
 * 首页开关：改一份行程的 visibility，成功后首页列表与那份行程都重新读（仓库已丢掉它的缓存）。
 * 重新读完才算这次改动结束（onSuccess 返回那个 Promise）—— 否则按钮先解除禁用、还显示着旧状态，
 * 新数据到了再跳一下
 */
export function useSetVisibility(): UseMutationResult<void, Error, { id: string; visibility: Visibility }> {
  const repo = useRepository()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, visibility }) => {
      if (!repo.setVisibility) throw new Error('这个数据源没有写路径')
      return repo.setVisibility(id, visibility)
    },
    onSuccess: (_result, { id }) =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['trips'] }),
        qc.invalidateQueries({ queryKey: ['trip', id] }),
      ]),
  })
}
