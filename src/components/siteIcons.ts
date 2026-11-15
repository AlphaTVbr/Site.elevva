import {
  BadgeCheck, Scale, MessageCircle, ShieldCheck, Truck, Zap, Sparkles, Heart, Star, Clock, Gift, Package, Award, Lock,
  CreditCard, Gem, Leaf, type LucideIcon,
} from 'lucide-react'

/** Ícones disponíveis para selos e pilares no editor de conteúdo. */
export const SITE_ICONS: Record<string, { icon: LucideIcon; label: string }> = {
  badge: { icon: BadgeCheck, label: 'Selo verificado' },
  shield: { icon: ShieldCheck, label: 'Escudo' },
  scale: { icon: Scale, label: 'Balança' },
  message: { icon: MessageCircle, label: 'Mensagem' },
  truck: { icon: Truck, label: 'Entrega' },
  zap: { icon: Zap, label: 'Raio' },
  card: { icon: CreditCard, label: 'Cartão' },
  sparkles: { icon: Sparkles, label: 'Brilho' },
  star: { icon: Star, label: 'Estrela' },
  award: { icon: Award, label: 'Prêmio' },
  heart: { icon: Heart, label: 'Coração' },
  clock: { icon: Clock, label: 'Relógio' },
  gift: { icon: Gift, label: 'Presente' },
  package: { icon: Package, label: 'Pacote' },
  lock: { icon: Lock, label: 'Cadeado' },
  gem: { icon: Gem, label: 'Joia' },
  leaf: { icon: Leaf, label: 'Folha' },
}
export const siteIcon = (k: string) => (SITE_ICONS[k] ?? SITE_ICONS.sparkles).icon
