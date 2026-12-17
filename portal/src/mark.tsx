import { Center } from '@chakra-ui/react'
import {
  BookOpen, Box as BoxIcon, Calculator, Calendar, ChartColumn, CodeXml, CreditCard, Database, FileText, Gift, Globe, Headset, Image, Landmark, MapPin, Megaphone, MessageCircle, Package, Receipt, Scale, Server, Settings,
  Shield, ShoppingCart, Star, Store, Tag, Truck, UserRound, Users, Video, Wallet, Warehouse, type LucideIcon,
} from 'lucide-react'
import { hueOf } from './route'

/** What a system can show; the names are kept by the server. */
export const ICONS: Record<string, LucideIcon> = {
  box: BoxIcon, cart: ShoppingCart, receipt: Receipt, package: Package, warehouse: Warehouse, truck: Truck, store: Store, tag: Tag,
  wallet: Wallet, card: CreditCard, calculator: Calculator, bank: Landmark, user: UserRound, users: Users, headset: Headset, message: MessageCircle,
  megaphone: Megaphone, gift: Gift, star: Star, shield: Shield, scale: Scale, chart: ChartColumn, file: FileText, book: BookOpen,
  image: Image, video: Video, calendar: Calendar, map: MapPin, globe: Globe, server: Server, database: Database, code: CodeXml, settings: Settings,
}

export const colorOf = (color: number) => `oklch(0.52 0.12 ${hueOf(color)})`
export const tintOf = (color: number) => `oklch(0.975 0.011 ${hueOf(color)})`

/** A system's mark: its icon, or the first letter of its name, on its colour. */
export function Mark({ color, name, icon, size = 40 }: { color: number; name: string; icon: string; size?: number }) {
  const I = ICONS[icon]
  return (
    <Center flexShrink={0} color="white" fontWeight="semibold" lineHeight="1" aria-hidden style={{ width: size, height: size, borderRadius: size * 0.26, background: colorOf(color), fontSize: size * 0.45 }}>
      {I ? <I size={size * 0.52} strokeWidth={1.8} /> : [...name][0]?.toUpperCase()}
    </Center>
  )
}
