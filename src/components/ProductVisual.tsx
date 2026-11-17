import {
  Battery,
  Gamepad2,
  Headphones,
  Lamp,
  Package,
  Watch,
  Smartphone,
  Camera,
  Sparkles,
  Pill,
  Droplet,
  Dumbbell,
  Leaf,
  Heart,
  Flower2,
  FlaskConical,
  Gem,
  type LucideIcon,
} from 'lucide-react'
import type { Product } from '../lib/types'
import { cx } from './ui'

export const ICONS: Record<string, LucideIcon> = {
  pill: Pill,
  droplet: Droplet,
  sparkles: Sparkles,
  dumbbell: Dumbbell,
  leaf: Leaf,
  heart: Heart,
  flower: Flower2,
  flask: FlaskConical,
  gem: Gem,
  package: Package,
  headphones: Headphones,
  watch: Watch,
  'battery-charging': Battery,
  lamp: Lamp,
  'gamepad-2': Gamepad2,
  smartphone: Smartphone,
  camera: Camera,
}

export const ICON_NAMES = Object.keys(ICONS)

/** Foto do produto ou, sem foto, um "holograma" com a cor do produto e o ícone da categoria. */
export function ProductVisual({
  product,
  icon,
  className,
  index = 0,
}: {
  product: Product
  icon?: string
  className?: string
  index?: number
}) {
  const img = product.images?.[index] ?? product.images?.[0]

  if (img) {
    return (
      <img
        src={img.url}
        alt={product.nome}
        loading="lazy"
        className={cx('h-full w-full object-contain', className)}
      />
    )
  }

  const Icon = ICONS[icon ?? 'package'] ?? Package

  return (
    <div
      className={cx(
        'relative flex h-full w-full items-center justify-center overflow-hidden',
        className,
      )}
      style={{
        background: `radial-gradient(circle at 50% 40%, ${product.cor}55, transparent 65%), linear-gradient(160deg, #1d0b2a, #0b0410)`,
      }}
    >
      <div
        className="absolute inset-[18%] rounded-full opacity-60 blur-2xl"
        style={{ background: product.cor }}
      />
      <div
        className="absolute inset-[12%] animate-[spin_18s_linear_infinite] rounded-full border border-dashed"
        style={{ borderColor: `${product.cor}66` }}
      />
      <Icon
        className="relative size-1/3 drop-shadow-[0_0_18px_rgba(255,255,255,.35)]"
        strokeWidth={1.2}
        style={{ color: '#fff' }}
      />
    </div>
  )
}
