import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import api, { apiError } from '../lib/api';
import { BrandMark } from '../components/BrandMark';

interface PublicRestaurant {
  name: string;
  slug: string;
  active: boolean;
}

export default function Login() {
  const { slug } = useParams();
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [restaurant, setRestaurant] = useState<PublicRestaurant | null>(null);
  const [notFound, setNotFound] = useState(false);

  // Se já estiver logado, manda para a tela certa.
  useEffect(() => {
    if (user) navigate(user.role === 'SUPERADMIN' ? '/super' : '/', { replace: true });
  }, [user, navigate]);

  // Login "com marca": busca o nome do restaurante pelo slug do link.
  useEffect(() => {
    if (!slug) return;
    api
      .get(`/public/restaurants/${slug}`)
      .then(({ data }) => setRestaurant(data))
      .catch(() => setNotFound(true));
  }, [slug]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(email, password);
      navigate('/');
    } catch (err) {
      setError(apiError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-white">
      <div className="flex w-full flex-col justify-center px-6 py-12 sm:px-12 md:w-[440px] md:flex-none lg:w-[480px]">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-8 flex flex-col items-start">
            <BrandMark className="h-11 w-11" />
            {slug && restaurant ? (
              <>
                <h1 className="mt-4 text-[22px] font-semibold tracking-[-0.01em] text-gray-900">{restaurant.name}</h1>
                <p className="text-sm text-gray-600">Acesso da equipe · GestRest</p>
              </>
            ) : slug && notFound ? (
              <>
                <h1 className="mt-4 text-[22px] font-semibold tracking-[-0.01em] text-gray-900">Restaurante não encontrado</h1>
                <p className="text-sm text-gray-600">Verifique o link de acesso.</p>
              </>
            ) : (
              <>
                <h1 className="mt-4 text-[22px] font-semibold tracking-[-0.01em] text-gray-900">GestRest</h1>
                <p className="text-sm text-gray-600">Sistema de Gestão de Restaurante</p>
              </>
            )}
          </div>

          {!(slug && notFound) && (
            <form onSubmit={submit} className="space-y-4">
              <div>
                <label className="label">E-mail</label>
                <input
                  className="input"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="username"
                  required
                />
              </div>
              <div>
                <label className="label">Senha</label>
                <input
                  className="input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </div>
              {error && <p className="text-sm text-red-600">{error}</p>}
              <button className="btn-primary w-full" disabled={loading}>
                {loading ? 'Entrando...' : 'Entrar'}
              </button>
            </form>
          )}

          {restaurant && restaurant.active === false && (
            <p className="mt-4 text-center text-sm text-red-600">Este restaurante está inativo.</p>
          )}
        </div>
      </div>

      {/* Painel lateral — só identidade, sem ilustração decorativa; escondido em telas
          pequenas pra não competir com o formulário no celular, onde a equipe também
          faz login. */}
      <div className="relative hidden flex-1 flex-col justify-between overflow-hidden bg-ink p-12 md:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,.6) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.6) 1px, transparent 1px)',
            backgroundSize: '56px 56px',
          }}
        />
        <div className="relative flex items-center gap-2.5">
          <BrandMark className="h-7 w-7" />
          <span className="text-[15px] font-semibold text-white">GestRest</span>
        </div>
        <div className="relative max-w-md">
          <p className="text-[32px] font-semibold leading-[1.15] tracking-[-0.02em] text-white">
            Da cozinha à mesa,
            <br />
            em tempo real.
          </p>
          <p className="mt-3 text-[15px] leading-relaxed text-[#9AA6C2]">
            Pedidos do salão e do site, produção, caixa e entregas na mesma tela, na hora em que acontecem.
          </p>
        </div>
        <div className="relative flex gap-8 text-[13px] text-[#8B97B5]">
          <span>Salão</span>
          <span>Cozinha</span>
          <span>Caixa</span>
          <span>Entrega</span>
        </div>
      </div>
    </div>
  );
}
