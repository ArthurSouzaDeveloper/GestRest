import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { useAuth } from './contexts/AuthContext';
import { Layout } from './components/Layout';
import { Spinner } from './components/ui';
import type { Role } from './types';
import Login from './pages/Login';
import SuperAdmin from './pages/SuperAdmin';
import Dashboard from './pages/Dashboard';
import Tables from './pages/Tables';
import Kitchen from './pages/Kitchen';
import JuiceBar from './pages/JuiceBar';
import Cashier from './pages/Cashier';
import Motoboy from './pages/Motoboy';
import Products from './pages/Products';
import UsersPage from './pages/Users';
import Reports from './pages/Reports';
import Audit from './pages/Audit';
import Clientes from './pages/Clientes';
import Estoque from './pages/Estoque';
import Compras from './pages/Compras';
import Financeiro from './pages/Financeiro';
import Custos from './pages/Custos';
import DeliveryZones from './pages/DeliveryZones';
import PublicOrder from './pages/PublicOrder';

function Protected({ children, roles }: { children: JSX.Element; roles?: Role[] }) {
  const { user, loading, hasRole } = useAuth();
  if (loading)
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  if (!user) return <Navigate to="/login" replace />;
  // Superadmin não opera dentro de um restaurante — vai para o painel da plataforma.
  if (user.role === 'SUPERADMIN') return <Navigate to="/super" replace />;
  if (roles && !hasRole(...roles)) return <Navigate to="/mesas" replace />;
  return <Layout>{children}</Layout>;
}

/** Envia cada perfil para a tela que ele realmente usa. */
function Home() {
  const { user } = useAuth();
  switch (user?.role) {
    case 'SUPERADMIN':
      return <Navigate to="/super" replace />;
    case 'COOK':
      return <Navigate to="/cozinha" replace />;
    case 'JUICER':
      return <Navigate to="/suqueiros" replace />;
    case 'CASHIER':
      return <Navigate to="/caixa" replace />;
    case 'WAITER':
      return <Navigate to="/mesas" replace />;
    case 'MOTOBOY':
      return <Navigate to="/motoboy" replace />;
    default:
      return <Dashboard />;
  }
}

/**
 * O acompanhamento de pedido pelo cliente foi desativado (pedido do dono, 09/11/2026):
 * um link antigo de rastreio só leva de volta pro site de pedidos.
 */
function TrackingRedirect() {
  const { slug } = useParams();
  return <Navigate to={`/pedido/${slug}`} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/r/:slug" element={<Login />} />
      <Route path="/pedido/:slug" element={<PublicOrder />} />
      <Route path="/pedido/:slug/rastreio/:orderId" element={<TrackingRedirect />} />
      <Route path="/super" element={<SuperAdmin />} />
      <Route path="/" element={<Protected><Home /></Protected>} />
      <Route path="/mesas" element={<Protected roles={['ADMIN', 'MANAGER', 'WAITER']}><Tables /></Protected>} />
      <Route path="/cozinha" element={<Protected roles={['ADMIN', 'MANAGER', 'COOK']}><Kitchen /></Protected>} />
      <Route path="/suqueiros" element={<Protected roles={['ADMIN', 'MANAGER', 'JUICER']}><JuiceBar /></Protected>} />
      <Route path="/caixa" element={<Protected roles={['ADMIN', 'MANAGER', 'CASHIER']}><Cashier /></Protected>} />
      <Route path="/motoboy" element={<Protected roles={['ADMIN', 'MANAGER', 'MOTOBOY']}><Motoboy /></Protected>} />
      <Route path="/produtos" element={<Protected roles={['ADMIN', 'MANAGER']}><Products /></Protected>} />
      <Route path="/entregas" element={<Protected roles={['ADMIN', 'MANAGER']}><DeliveryZones /></Protected>} />
      <Route path="/relatorios" element={<Protected roles={['ADMIN', 'MANAGER']}><Reports /></Protected>} />
      <Route path="/usuarios" element={<Protected roles={['ADMIN', 'MANAGER']}><UsersPage /></Protected>} />
      <Route path="/clientes" element={<Protected roles={['ADMIN']}><Clientes /></Protected>} />
      <Route path="/estoque" element={<Protected roles={['ADMIN', 'MANAGER']}><Estoque /></Protected>} />
      <Route path="/compras" element={<Protected roles={['ADMIN', 'MANAGER']}><Compras /></Protected>} />
      <Route path="/custos" element={<Protected roles={['ADMIN', 'MANAGER']}><Custos /></Protected>} />
      <Route path="/financeiro" element={<Protected roles={['ADMIN', 'MANAGER']}><Financeiro /></Protected>} />
      <Route path="/auditoria" element={<Protected roles={['ADMIN', 'MANAGER']}><Audit /></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
