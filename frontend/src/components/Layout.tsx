import { ReactNode, useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Grid3x3,
  ChefHat,
  CupSoda,
  Wallet,
  Package,
  BarChart3,
  Users,
  ShieldCheck,
  LogOut,
  Menu,
  Bike,
  MapPinned,
  Boxes,
  ShoppingCart,
  Receipt,
  Calculator,
  Contact,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react';
import clsx from 'clsx';
import { useAuth } from '../contexts/AuthContext';
import { OnlineOrdersPauseControl } from './OnlineOrdersPauseControl';
import { BrandMark } from './BrandMark';
import type { Role } from '../types';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: Role[];
}

interface NavGroup {
  label: string | null;
  items: NavItem[];
}

const ALL_STAFF: Role[] = ['ADMIN', 'MANAGER'];

/**
 * Menu por área, na ordem em que o pedido anda: Atendimento (chega e é cobrado) →
 * Produção (é feito) → Gestão (cadastro e acompanhamento) → Configurações. Cada perfil
 * da equipe só enxerga as telas dele, como antes.
 *
 * Mesas continua visível para todo mundo que já via: o restaurante não usa salão hoje,
 * mas esconder uma tela muda o que a equipe enxerga, e isso é decisão do dono, não do
 * redesign. Para tirar do menu de quem gerencia (sem mexer na rota, que segue existindo
 * para o garçom), basta deixar `roles: ['WAITER']` no item.
 */
const NAV: NavGroup[] = [
  {
    label: null,
    items: [{ to: '/', label: 'Hoje', icon: LayoutDashboard, roles: ALL_STAFF }],
  },
  {
    label: 'Atendimento',
    items: [
      { to: '/motoboy', label: 'Entregas', icon: Bike, roles: ['ADMIN', 'MANAGER', 'MOTOBOY'] },
      { to: '/caixa', label: 'Caixa', icon: Wallet, roles: ['ADMIN', 'MANAGER', 'CASHIER'] },
      { to: '/mesas', label: 'Mesas', icon: Grid3x3, roles: ['ADMIN', 'MANAGER', 'WAITER'] },
    ],
  },
  {
    label: 'Produção',
    items: [
      { to: '/cozinha', label: 'Cozinha', icon: ChefHat, roles: ['ADMIN', 'MANAGER', 'COOK'] },
      { to: '/suqueiros', label: 'Suqueiros', icon: CupSoda, roles: ['ADMIN', 'MANAGER', 'JUICER'] },
    ],
  },
  {
    label: 'Gestão',
    items: [
      { to: '/produtos', label: 'Cardápio', icon: Package, roles: ALL_STAFF },
      { to: '/estoque', label: 'Estoque', icon: Boxes, roles: ALL_STAFF },
      { to: '/compras', label: 'Compras', icon: ShoppingCart, roles: ALL_STAFF },
      { to: '/custos', label: 'Custos e CMV', icon: Calculator, roles: ALL_STAFF },
      { to: '/financeiro', label: 'Financeiro', icon: Receipt, roles: ALL_STAFF },
      // Clientes guarda dado pessoal (telefone, CPF, endereço), por isso só o administrador
      // enxerga — é a mesma régua da rota no backend.
      { to: '/clientes', label: 'Clientes', icon: Contact, roles: ['ADMIN'] },
      { to: '/usuarios', label: 'Equipe', icon: Users, roles: ALL_STAFF },
      { to: '/relatorios', label: 'Relatórios', icon: BarChart3, roles: ALL_STAFF },
      { to: '/auditoria', label: 'Auditoria', icon: ShieldCheck, roles: ALL_STAFF },
    ],
  },
  {
    label: 'Configurações',
    items: [
      { to: '/entregas', label: 'Entrega e pedidos online', icon: MapPinned, roles: ALL_STAFF },
    ],
  },
];

const ROLE_LABELS: Record<Role, string> = {
  SUPERADMIN: 'Super Admin',
  ADMIN: 'Administrador',
  MANAGER: 'Gerente',
  WAITER: 'Garçom',
  JUICER: 'Suqueiro',
  COOK: 'Cozinha',
  CASHIER: 'Caixa',
  MOTOBOY: 'Motoboy',
};

const COLLAPSE_KEY = 'gr.sidebar.collapsed';

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function initials(name?: string): string {
  if (!name) return '?';
  // Ignora artigos/preposições ("O Rei do Suco" → "RS").
  const parts = name.trim().split(/\s+/).filter((w, _i, all) => all.length === 1 || w.length > 2);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout, hasRole } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
    } catch {
      /* navegador sem storage: só não lembra a preferência */
    }
  }, [collapsed]);

  // Fecha o menu do celular ao trocar de tela.
  useEffect(() => setOpen(false), [location.pathname]);

  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((n) => hasRole(...n.roles)) })).filter(
    (g) => g.items.length > 0,
  );
  const current = groups
    .flatMap((g) => g.items.map((i) => ({ ...i, group: g.label })))
    .find((i) => (i.to === '/' ? location.pathname === '/' : location.pathname.startsWith(i.to)));

  const handleLogout = async () => {
    // Volta pro login com a marca do restaurante (/r/:slug), não pro genérico — sem isso,
    // a equipe perde de vista qual restaurante é esse assim que a plataforma tiver mais de
    // um tenant, já que o /login puro não mostra nome/identidade nenhuma.
    const loginPath = user?.restaurant ? `/r/${user.restaurant.slug}` : '/login';
    await logout();
    navigate(loginPath);
  };

  const sidebar = (mobile: boolean) => {
    const narrow = collapsed && !mobile;
    return (
      <div className="flex h-full flex-col bg-ink text-[#C3CBDE]">
        <div className={clsx('flex h-14 shrink-0 items-center gap-2.5', narrow ? 'justify-center px-0' : 'px-4')}>
          <BrandMark className="h-7 w-7 shrink-0" />
          {!narrow && (
            <span className="text-[15px] font-semibold tracking-[-0.01em] text-white">GestRest</span>
          )}
          {mobile && (
            <button
              className="ml-auto rounded-md p-1.5 text-[#9AA6C2] hover:bg-ink-soft hover:text-white"
              onClick={() => setOpen(false)}
              aria-label="Fechar menu"
            >
              <X size={18} />
            </button>
          )}
        </div>

        {user?.restaurant && (
          <div className={clsx('mb-2 shrink-0', narrow ? 'px-2' : 'px-3')}>
            <div
              className={clsx(
                'flex items-center gap-2.5 rounded-md border border-ink-line bg-ink-soft/60',
                narrow ? 'justify-center p-1.5' : 'px-2.5 py-2',
              )}
              title={user.restaurant.name}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#2A3A6B] text-[11px] font-semibold text-white">
                {initials(user.restaurant.name)}
              </span>
              {!narrow && (
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium text-white">{user.restaurant.name}</div>
                  <div className="text-2xs text-[#8B97B5]">Unidade</div>
                </div>
              )}
            </div>
          </div>
        )}

        <nav className={clsx('flex-1 overflow-y-auto pb-2', narrow ? 'px-2' : 'px-3')} aria-label="Menu principal">
          {groups.map((g, gi) => (
            <div key={g.label ?? gi} className={gi > 0 ? 'mt-3.5' : 'mt-1'}>
              {g.label &&
                (narrow ? (
                  <div className="mx-auto mb-2 h-px w-6 bg-ink-line" />
                ) : (
                  <div className="mb-1 px-2.5 text-2xs font-medium uppercase tracking-[0.1em] text-[#7884A3]">
                    {g.label}
                  </div>
                ))}
              <div className="flex flex-col gap-0.5">
                {g.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      title={narrow ? item.label : undefined}
                      className={({ isActive }) =>
                        clsx(
                          'relative flex h-[34px] items-center gap-3 rounded-md text-[13.5px] font-medium transition-colors',
                          narrow ? 'justify-center' : 'px-2.5',
                          isActive
                            ? 'bg-[#223160] text-white before:absolute before:-left-3 before:top-[7px] before:h-5 before:w-[3px] before:rounded-r before:bg-[#7FA6F0]'
                            : 'text-[#B2BCD4] hover:bg-ink-soft hover:text-white',
                        )
                      }
                    >
                      <Icon size={17} strokeWidth={1.75} className="shrink-0" />
                      {!narrow && <span className="truncate">{item.label}</span>}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className={clsx('shrink-0 border-t border-ink-line', narrow ? 'p-2' : 'p-3')}>
          <div className={clsx('flex items-center gap-2.5', narrow && 'flex-col')}>
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#2A3A6B] text-xs font-semibold text-white"
              title={user?.name}
            >
              {initials(user?.name)}
            </span>
            {!narrow && (
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-white">{user?.name}</div>
                <div className="text-2xs text-[#8B97B5]">{user ? ROLE_LABELS[user.role] : ''}</div>
              </div>
            )}
            <button
              className="rounded-md p-1.5 text-[#9AA6C2] hover:bg-ink-soft hover:text-white"
              onClick={handleLogout}
              title="Sair"
              aria-label="Sair"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen">
      {/* Sidebar fixa (computador) */}
      <aside
        className={clsx(
          'sticky top-0 hidden h-screen shrink-0 transition-[width] duration-150 lg:block',
          collapsed ? 'w-[64px]' : 'w-[232px]',
        )}
      >
        {sidebar(false)}
      </aside>

      {/* Sidebar em gaveta (celular/tablet) */}
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-gray-950/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-[260px] shadow-pop">{sidebar(true)}</aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b border-line bg-white/95 px-4 backdrop-blur lg:px-6">
          <button
            className="-ml-1.5 rounded-md p-1.5 text-gray-600 hover:bg-gray-100 lg:hidden"
            onClick={() => setOpen(true)}
            aria-label="Abrir menu"
          >
            <Menu size={20} />
          </button>
          <button
            className="-ml-2 hidden rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900 lg:inline-flex"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Expandir menu' : 'Recolher menu'}
            title={collapsed ? 'Expandir menu' : 'Recolher menu'}
          >
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>

          <nav className="flex min-w-0 items-center gap-1.5 text-sm" aria-label="Você está em">
            {current?.group && (
              <>
                <span className="hidden text-gray-500 sm:inline">{current.group}</span>
                <span className="hidden text-gray-300 sm:inline">/</span>
              </>
            )}
            <span className="truncate font-medium text-gray-900">{current?.label ?? ''}</span>
          </nav>

          <div className="ml-auto flex items-center gap-3">
            <OnlineOrdersPauseControl placement="button" />
            <span className="hidden text-[13px] text-gray-500 xl:inline">
              {new Date().toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '')}
            </span>
          </div>
        </header>
        <OnlineOrdersPauseControl placement="banner" />
        <main className="flex-1 px-4 py-5 lg:px-6 lg:py-6">{children}</main>
      </div>
    </div>
  );
}
