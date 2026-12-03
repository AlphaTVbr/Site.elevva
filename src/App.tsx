import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { lazy, Suspense, useEffect, type ComponentType } from 'react'
import { Spinner, Toaster } from './components/ui'
import { ErrorBoundary } from './components/ErrorBoundary'
import { GoldDust } from './components/fx'
import { PublicLayout } from './features/catalog/PublicLayout'
import { HomePage } from './features/catalog/HomePage'
import { ProductPage } from './features/catalog/ProductPage'
import { CartPage } from './features/cart/CartPage'
import { CheckoutPage } from './features/checkout/CheckoutPage'
import { SuccessPage } from './features/checkout/SuccessPage'
import { OrderLinkPage } from './features/order-link/OrderLinkPage'
import { ExigeAdm } from './components/ExigeAdm'

/** Painel e login carregam só quando alguém da equipe abre (o cliente da loja não baixa esse código). */
const load = <K extends string>(imp: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(() => imp().then((m) => ({ default: m[name] })))

const LoginPage = load(() => import('./features/auth/LoginPage'), 'LoginPage')
const StaffLayout = load(() => import('./features/staff/StaffLayout'), 'StaffLayout')
const PanelHome = load(() => import('./features/staff/StaffLayout'), 'PanelHome')
const OrdersPage = load(() => import('./features/staff/OrdersPage'), 'OrdersPage')
const NewOrderPage = load(() => import('./features/staff/NewOrderPage'), 'NewOrderPage')
const LinksPage = load(() => import('./features/staff/LinksPage'), 'LinksPage')
const DashboardPage = load(() => import('./features/admin/DashboardPage'), 'DashboardPage')
const ProductsPage = load(() => import('./features/admin/ProductsPage'), 'ProductsPage')
const ContentPage = load(() => import('./features/admin/ContentPage'), 'ContentPage')
const ReportsPage = load(() => import('./features/reports/ReportsPage'), 'ReportsPage')
const CashPage = load(() => import('./features/reports/CashPage'), 'CashPage')
const GoalsPage = load(() => import('./features/reports/GoalsPage'), 'GoalsPage')
const CategoriesPage = load(() => import('./features/admin/CategoriesPage'), 'CategoriesPage')
const SellersPage = load(() => import('./features/admin/SellersPage'), 'SellersPage')
const AuditPage = load(() => import('./features/admin/AuditPage'), 'AuditPage')
const SettingsPage = load(() => import('./features/admin/SettingsPage'), 'SettingsPage')
const CentersPage = load(() => import('./features/admin/CentersPage'), 'CentersPage')
const ShippingErrorsPage = load(() => import('./features/admin/ShippingErrorsPage'), 'ShippingErrorsPage')
const ArrematesPage = load(() => import('./features/arremates/ArrematesPage'), 'ArrematesPage')
const SorteioPage = load(() => import('./features/sorteio/SorteioPage'), 'SorteioPage')
const RifinhaPage = load(() => import('./features/rifinha/RifinhaPage'), 'RifinhaPage')
const RifinhaAdminPage = load(() => import('./features/rifinha/RifinhaAdminPage'), 'RifinhaAdminPage')
const SorteioAdminPage = load(() => import('./features/sorteio/SorteioAdminPage'), 'SorteioAdminPage')
const IAPage = load(() => import('./features/ia/IAPage'), 'IAPage')
const DinamicaPage = load(() => import('./features/arremates/DinamicaPage'), 'DinamicaPage')

/** Endereço que não existe: antes ia sempre para a loja. Agora parecidos com as dinâmicas (/rifa, /rifinha. ,
 *  /Rifinha!, /lista…) levam para a página certa; o resto continua indo para a loja. */
const APELIDOS: [RegExp, string][] = [
  [/^\/(rifinha|rifa|rifas|rifinhas)$/, '/rifinha'],
  [/^\/(sorteio|sorteios|lista|listamisteriosa|lista-misteriosa)$/, '/sorteio'],
]
function RotaDesconhecida() {
  const { pathname, search } = useLocation()
  let p = pathname
  try { p = decodeURIComponent(pathname) } catch { /* mantém */ }
  p = p.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9/-]+$/g, '').replace(/\/+$/, '')
  const alvo = APELIDOS.find(([re]) => re.test(p))?.[1]
  return <Navigate to={alvo ? alvo + search : '/'} replace />
}

function ScrollTop() {
  const { pathname } = useLocation()
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])
  return null
}

export default function App() {
  const { pathname } = useLocation()
  return (
    <>
      <div className="bg-cyber" />
      <GoldDust />
      <ScrollTop />
      <Toaster />
      <ErrorBoundary resetKey={pathname}>
      <Suspense fallback={<Spinner label="Carregando…" />}>
        <Routes>
          <Route element={<PublicLayout />}>
            <Route index element={<HomePage />} />
            <Route path="c/:slug" element={<HomePage />} />
            <Route path="p/:slug" element={<ProductPage />} />
            <Route path="carrinho" element={<CartPage />} />
            <Route path="checkout" element={<CheckoutPage />} />
            <Route path="pedido/:codigo" element={<SuccessPage />} />
            <Route path="f/:token" element={<OrderLinkPage />} />
          </Route>
          <Route path="sorteio" element={<SorteioPage />} />
          <Route path="sorteio-admin" element={<ExigeAdm><SorteioAdminPage /></ExigeAdm>} />
          <Route path="rifinha" element={<RifinhaPage />} />
          <Route path="rifinha-admin" element={<ExigeAdm><RifinhaAdminPage /></ExigeAdm>} />
          <Route path="login" element={<LoginPage />} />
          <Route path="painel" element={<StaffLayout />}>
            <Route index element={<PanelHome />} />
            <Route path="pedidos" element={<OrdersPage />} />
            <Route path="novo" element={<NewOrderPage />} />
            <Route path="links" element={<LinksPage />} />
            <Route path="dashboard" element={<DashboardPage />} />
            <Route path="produtos" element={<ProductsPage />} />
            <Route path="pk" element={<IAPage />} />
            <Route path="ia" element={<Navigate to="/painel/pk" replace />} />
            <Route path="conteudo" element={<ContentPage />} />
            <Route path="relatorios" element={<ReportsPage />} />
            <Route path="caixa" element={<CashPage />} />
            <Route path="metas" element={<GoalsPage />} />
            <Route path="categorias" element={<CategoriesPage />} />
            <Route path="equipe" element={<SellersPage />} />
            <Route path="historico" element={<AuditPage />} />
            <Route path="config" element={<SettingsPage />} />
            <Route path="centros" element={<CentersPage />} />
            <Route path="erros-frete" element={<ShippingErrorsPage />} />
            <Route path="arremates" element={<ArrematesPage />} />
            <Route path="arremates/:id" element={<DinamicaPage />} />
          </Route>
          <Route path="admin/*" element={<Navigate to="/painel/dashboard" replace />} />
          <Route path="*" element={<RotaDesconhecida />} />
        </Routes>
      </Suspense>
      </ErrorBoundary>
    </>
  )
}
