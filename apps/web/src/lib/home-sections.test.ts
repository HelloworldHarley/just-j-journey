import { describe, expect, it } from 'vitest'
import { homeSections } from './home-sections.ts'

const trip = (id: string, start: string, end: string, timezone = 'Asia/Tokyo') => ({ id, dates: { start, end }, timezone })
const today = (iso: string) => () => iso

describe('homeSections', () => {
  it('即将出发：最近的在最上，进行中的那份排第一；已完成：最近出发的在最上', () => {
    const trips = [
      trip('far', '2027-03-01', '2027-03-05'),
      trip('next', '2026-12-20', '2026-12-24'),
      trip('now', '2026-12-05', '2026-12-10'),
      trip('old', '2026-06-01', '2026-06-03'),
      trip('recent', '2026-11-01', '2026-11-03'),
    ]
    const { upcoming, past } = homeSections(trips, today('2026-12-07'))
    expect(upcoming.map((t) => t.id)).toEqual(['now', 'next', 'far'])
    expect(past.map((t) => t.id)).toEqual(['recent', 'old'])
  })

  it('「过没过」按各自目的地的今天判：结束日当天还算即将出发', () => {
    const todayIn = (tz: string) => (tz === 'America/Los_Angeles' ? '2026-12-06' : '2026-12-07')
    const trips = [trip('la', '2026-12-01', '2026-12-06', 'America/Los_Angeles'), trip('tokyo', '2026-12-01', '2026-12-06')]
    const { upcoming, past } = homeSections(trips, todayIn)
    expect(upcoming.map((t) => t.id)).toEqual(['la'])
    expect(past.map((t) => t.id)).toEqual(['tokyo'])
  })
})
