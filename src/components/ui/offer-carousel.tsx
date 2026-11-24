import * as React from "react";
import { motion } from "framer-motion";
import { ChevronLeft, ChevronRight, ArrowRight, Tag } from "lucide-react";
import { cn } from "@/lib/utils";
import { Foto } from '../Foto'

// Uma oferta do carrossel
export interface Offer {
  id: string | number;
  imageSrc: string;
  imageAlt: string;
  /** Opcional: conteúdo no lugar da imagem (ex.: visual do produto sem foto) */
  media?: React.ReactNode;
  tag: string;
  title: string;
  description: string;
  brandLogoSrc: string;
  brandName: string;
  promoCode?: string;
  href: string;
}

interface OfferCardProps {
  offer: Offer;
  /** Navegação interna (React Router) sem recarregar a página */
  onSelect?: (offer: Offer) => void;
}

// Cartão individual com animação ao passar o mouse
const OfferCard = React.forwardRef<HTMLAnchorElement, OfferCardProps>(({ offer, onSelect }, ref) => (
  <motion.a
    ref={ref}
    href={offer.href}
    onClick={(e) => {
      if (onSelect) { e.preventDefault(); onSelect(offer); }
    }}
    className="relative flex-shrink-0 w-[280px] sm:w-[300px] h-[380px] rounded-2xl overflow-hidden group snap-start ring-1 ring-border"
    whileHover={{ y: -8 }}
    transition={{ type: "spring", stiffness: 300, damping: 20 }}
    style={{ perspective: "1000px" }}
  >
    {/* Imagem */}
    <div className="absolute inset-x-0 top-0 h-2/4 overflow-hidden">
      {offer.media ? (
        <div className="h-full w-full transition-transform duration-500 group-hover:scale-110">{offer.media}</div>
      ) : (
        <Foto
          src={offer.imageSrc}
          largura={640}
          sizes="(max-width: 640px) 80vw, 320px"
          alt={offer.imageAlt}
          loading="lazy"
          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
        />
      )}
    </div>
    {/* Conteúdo */}
    <div className="absolute bottom-0 left-0 right-0 h-2/4 bg-card p-5 flex flex-col justify-between">
      <div className="space-y-2">
        <div className="flex items-center text-xs text-muted-foreground">
          <Tag className="w-4 h-4 mr-2 text-primary" aria-hidden />
          <span>{offer.tag}</span>
        </div>
        <h3 className="text-xl font-bold text-card-foreground leading-tight line-clamp-2">{offer.title}</h3>
        <p className="text-sm text-muted-foreground line-clamp-2">{offer.description}</p>
      </div>

      <div className="flex items-center justify-between pt-4 border-t border-border">
        <div className="flex items-center gap-3 min-w-0">
          <img src={offer.brandLogoSrc} alt="" className="w-8 h-8 shrink-0 rounded-full bg-muted" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-card-foreground truncate">{offer.brandName}</p>
            {offer.promoCode && <p className="text-xs text-muted-foreground truncate">{offer.promoCode}</p>}
          </div>
        </div>
        <div className="w-8 h-8 shrink-0 rounded-full bg-secondary flex items-center justify-center text-secondary-foreground transform transition-transform duration-300 group-hover:rotate-[-45deg] group-hover:bg-primary group-hover:text-primary-foreground">
          <ArrowRight className="w-4 h-4" aria-hidden />
        </div>
      </div>
    </div>
  </motion.a>
));
OfferCard.displayName = "OfferCard";

export interface OfferCarouselProps extends React.HTMLAttributes<HTMLDivElement> {
  offers: Offer[];
  onOfferSelect?: (offer: Offer) => void;
}

// Carrossel com rolagem lateral (botões no desktop, arrastar no celular)
const OfferCarousel = React.forwardRef<HTMLDivElement, OfferCarouselProps>(
  ({ offers, onOfferSelect, className, ...props }, ref) => {
    const scrollContainerRef = React.useRef<HTMLDivElement>(null);

    const scroll = (direction: "left" | "right") => {
      const current = scrollContainerRef.current;
      if (!current) return;
      const scrollAmount = current.clientWidth * 0.8;
      current.scrollBy({ left: direction === "left" ? -scrollAmount : scrollAmount, behavior: "smooth" });
    };

    const navBtn =
      "absolute top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-background/60 backdrop-blur-sm border border-border flex items-center justify-center text-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity duration-300 hover:bg-background/90";

    return (
      <div ref={ref} className={cn("relative w-full group", className)} {...props}>
        <button onClick={() => scroll("left")} className={cn(navBtn, "left-0")} aria-label="Ofertas anteriores">
          <ChevronLeft className="w-6 h-6" />
        </button>

        <div ref={scrollContainerRef} className="flex space-x-6 overflow-x-auto pt-2 pb-4 scrollbar-hide snap-x snap-mandatory">
          {offers.map((offer) => (
            <OfferCard key={offer.id} offer={offer} onSelect={onOfferSelect} />
          ))}
        </div>

        <button onClick={() => scroll("right")} className={cn(navBtn, "right-0")} aria-label="Próximas ofertas">
          <ChevronRight className="w-6 h-6" />
        </button>
      </div>
    );
  }
);
OfferCarousel.displayName = "OfferCarousel";

export { OfferCarousel, OfferCard };
