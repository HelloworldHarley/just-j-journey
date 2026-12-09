import {
  Bike,
  Bus,
  CakeSlice,
  Car,
  CarFront,
  CarTaxiFront,
  ClipboardList,
  Coffee,
  Footprints,
  Hotel,
  House,
  Landmark,
  Mountain,
  Plane,
  Ship,
  Sofa,
  Sunset,
  Ticket,
  TrainFront,
  TrainFrontTunnel,
  TramFront,
  UtensilsCrossed,
  Wine,
  type LucideIcon,
} from 'lucide-react'
import type { CategoryKey, TransportMode } from '@jjj/schema'

/**
 * 图标是展示，只属于网页层：类别一张、交通方式一张，按键写全 ——
 * schema 加一个类别或交通方式，这里不补图标就编译不过（曾经按名字字符串查一张总表，
 * 写错名字只会悄悄退成一枚通用图钉，表里还躺着 8 个永远取不到的图标）。
 *
 * lucide 而非 emoji：emoji 在各平台渲染差异很大，而且 ✈ (U+2708) 默认是文本呈现、
 * 🚊 是彩色呈现，混排会一半单色一半彩色。lucide 的几何线条风格也更贴「导视系统」这个母题。
 */
export const CATEGORY_ICON: Record<CategoryKey, LucideIcon> = {
  sight: Landmark,
  outdoor: Mountain,
  viewpoint: Sunset,
  experience: Ticket,
  food: UtensilsCrossed,
  cafe: Coffee,
  snack: CakeSlice,
  bar: Wine,
  hotel: Hotel,
  homestay: House,
  // 自己家 / 朋友家：沙发 —— lucide 0.468 没有 HouseHeart，Home 又只是 House 的别名，和民宿分不开
  home: Sofa,
  flight: Plane,
  rail: TrainFront,
  hsr: TrainFrontTunnel,
  ferry: Ship,
  drive: CarFront,
  bus: Bus,
  transit: TramFront,
  logistics: ClipboardList,
}

export const TRANSPORT_ICON: Record<TransportMode, LucideIcon> = {
  walk: Footprints,
  drive: Car,
  rideshare: CarTaxiFront,
  rail: TrainFront,
  hsr: TrainFrontTunnel,
  bus: Bus,
  monorail: TramFront,
  streetcar: TramFront,
  ferry: Ship,
  flight: Plane,
  bike: Bike,
}
