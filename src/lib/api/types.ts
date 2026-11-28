import type {
  AuditEntry, Category, CreatedOrder, CustomerLookup, DashboardStats, LinkInfo, Order, OrderInput, OrderLink,
  OrderStatus, PayMethod, Product, Profile, PublicSeller, Reservation, SellerInput, Settings, ShippingResult, CartLine,
  ReportSummary, ProductReportRow, SellerReportRow, CashRow, Goal, GoalProgress, ShippingCenter, ShippingError,
  BusinessClosure, BusinessStatus, DashboardService, ShippingOptions, EtiquetaAcao, EtiquetaPrevia, EtiquetaResultado,
} from '../types'
import type { ArrematesApi } from './arremates'
import type { SorteioApi } from './sorteio'
import type { RifinhaApi } from './rifinha'
import type { IaApi } from './ia'

/** Contrato único de dados. Implementado pelo Convex (produção) e pelo modo demonstração (localStorage). */
export interface Api {
  mode: 'convex' | 'demo'
  /** Vendas de Arremate (só ADM) */
  arremates: ArrematesApi
  /** Lista misteriosa (inscrição pública + lista do ADM) */
  sorteio: SorteioApi
  /** Rifinha de 40 números (reserva pública + painel do ADM) */
  rifinha: RifinhaApi
  /** Área IA do painel (só ADM) */
  ia: IaApi
  // público
  getSettings(): Promise<Settings>
  listCategories(includeInactive?: boolean): Promise<Category[]>
  listProducts(includeInactive?: boolean): Promise<Product[]>
  listReservations(): Promise<Reservation[]>
  listPublicSellers(): Promise<PublicSeller[]>
  lookupCustomer(telefone: string): Promise<CustomerLookup>
  getOrderLink(token: string): Promise<LinkInfo>
  createOrder(input: OrderInput): Promise<CreatedOrder>
  /** Cotação no servidor: motoboy, Sedex (melhor centro) ou "a combinar". Nunca lança erro. */
  quoteShipping(cep: string, items: CartLine[], telefoneEnderecoSalvo?: string): Promise<ShippingResult>
  /** Painel (equipe): Sedex e Jadlog de todos os centros + motoboy, para escolher no Novo pedido */
  quoteShippingOptions(cep: string, items: CartLine[], opts?: { pacote?: 'padrao'; salvar?: boolean }): Promise<ShippingOptions>
  /** Novo pedido do ADM: cria já pago (motoboy: aguardando combinar entrega), baixa o estoque, sem reserva */
  registrarPedidoPainel(input: OrderInput, valor: number, forma: PayMethod, freteCombinado?: number | null, freteMeio?: string | null): Promise<CreatedOrder & { status: OrderStatus }>
  /** Registra (audit_log + histórico) que a mensagem de rastreio foi aberta no WhatsApp */
  registrarMensagemRastreio(orderId: string): Promise<void>
  getOrder(id: string): Promise<Order>
  /** Etiqueta SuperFrete (só ADM): prévia, gerar e pagar, pagar, atualizar, imprimir, cancelar */
  etiqueta(acao: 'previa', orderId: string, extra?: { documento?: string }): Promise<EtiquetaPrevia>
  etiqueta(acao: Exclude<EtiquetaAcao, 'previa'>, orderId: string, extra?: { documento?: string; motivo?: string }): Promise<EtiquetaResultado>
  /** Está no horário comercial agora? E quando é a próxima abertura? */
  businessStatus(): Promise<BusinessStatus>
  // auth
  signIn(email: string, password: string): Promise<void>
  signOut(): Promise<void>
  currentProfile(): Promise<Profile | null>
  onAuthChange(cb: () => void): () => void
  // equipe
  listOrders(): Promise<Order[]>
  setOrderStatus(id: string, status: OrderStatus, nota?: string): Promise<void>
  confirmPayment(id: string, valor: number, forma: PayMethod): Promise<void>
  extendReservation(id: string, horas: number): Promise<void>
  setShippingRecord(id: string, valor: number | null, meio: string): Promise<void>
  resolveShippingPending(id: string): Promise<void>
  /** Assumir pedido do site (quem tocar primeiro vira a responsável). */
  assumeOrder(id: string): Promise<void>
  /** Escolhe o centro de envio; devolve o custo do Sedex desse centro e a diferença para o que o cliente pagou. */
  chooseCenter(id: string, centerId: string): Promise<{ custo: number | null; diferenca: number | null }>
  /** Libera o envio (qualquer ADM, com centro escolhido e pagamento confirmado). */
  releaseShipment(id: string, rastreio: string | null): Promise<void>
  setTracking(id: string, rastreio: string): Promise<void>
  /** Botão "Chamar no WhatsApp": registra o primeiro contato (só a 1ª vez). */
  registerFirstContact(id: string): Promise<void>
  /** ADM: reatribui o pedido a outra pessoa e/ou outro centro. */
  reassignOrder(id: string, userId: string | null, centerId: string | null, motivo: string): Promise<void>
  setAbsent(userId: string, ausente: boolean): Promise<void>
  /** Foto de perfil da própria pessoa (já recortada). null remove. */
  setMyAvatar(foto: Blob | null): Promise<string | null>
  createOrderLink(itens: CartLine[] | null, forma: PayMethod | null, parcelas: number | null): Promise<string>
  listOrderLinks(): Promise<OrderLink[]>
  listStaff(): Promise<Profile[]>
  subscribeOrders(cb: () => void): () => void
  // ADM
  applyDiscount(id: string, pct: number): Promise<void>
  dashboard(): Promise<DashboardStats>
  saveProduct(p: Partial<Product> & { custo?: number }): Promise<string>
  deleteProduct(id: string): Promise<void>
  uploadProductImage(productId: string, file: File): Promise<void>
  deleteProductImage(productId: string, imageId: string): Promise<void>
  /** Posição dos produtos no catálogo (1 = primeiro). Recebe só os que mudaram. */
  setProductOrder(items: { id: string; ordem: number }[]): Promise<void>
  saveCategory(c: Partial<Category>): Promise<void>
  deleteCategory(id: string): Promise<void>
  createSeller(s: SellerInput): Promise<void>
  updateSeller(id: string, nome: string, whatsapp: string): Promise<void>
  setSellerActive(id: string, ativo: boolean): Promise<void>
  removeSeller(id: string): Promise<void>
  resetSellerPassword(id: string, password: string): Promise<void>
  listAudit(limite?: number): Promise<AuditEntry[]>
  saveSettings(s: Partial<Settings>): Promise<void>
  // frete (ADM)
  listCenters(): Promise<ShippingCenter[]>
  /** Salva o centro e recalcula as coordenadas pelo CEP (se lat/lng não vierem preenchidas à mão). Devolve o id. */
  saveCenter(c: Partial<ShippingCenter>, recalcular: boolean): Promise<{ id: string; aviso?: string }>
  deleteCenter(id: string): Promise<void>
  listShippingErrors(): Promise<ShippingError[]>
  clearShippingErrors(): Promise<void>
  listClosures(): Promise<BusinessClosure[]>
  saveClosure(c: BusinessClosure): Promise<void>
  deleteClosure(dia: string): Promise<void>
  setSellerFlag(userId: string, vende: boolean): Promise<void>
  dashboardService(from: string, to: string): Promise<DashboardService>
  /** Envia uma imagem do site (banner etc.) e devolve a URL pública. */
  uploadSiteImage(file: File): Promise<string>
  savePushSubscription(sub: PushSubscriptionJSON): Promise<void>
  // Fase 2 — relatórios (datas 'AAAA-MM-DD', fuso de São Paulo; só pedidos pagos, pela data do pagamento)
  reportSummary(from: string, to: string, sellerId?: string | null): Promise<ReportSummary>
  reportProducts(from: string, to: string, sellerId?: string | null): Promise<ProductReportRow[]>
  reportSellers(from: string, to: string): Promise<SellerReportRow[]>
  reportCash(day: string): Promise<CashRow[]>
  goalsProgress(onlyCurrent?: boolean): Promise<GoalProgress[]>
  saveGoal(g: Goal): Promise<void>
  deleteGoal(id: string): Promise<void>
}
