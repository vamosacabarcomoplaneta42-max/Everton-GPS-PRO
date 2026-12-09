import React, { useState } from 'react';
import { ShieldCheck, Navigation, Users, Truck, Layers, ArrowRight } from 'lucide-react';
import { apiRequest } from '../utils/api';
import type { TesteTipo, UserSession } from '../types';

interface AuthGateModalProps {
  onAuthenticated: (session: UserSession) => void;
  onOpenAdmin: () => void;
}

export const AuthGateModal: React.FC<AuthGateModalProps> = ({ onAuthenticated, onOpenAdmin }) => {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [testeTipo, setTesteTipo] = useState<TesteTipo>('combo');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const nomeLabel =
    testeTipo === 'familia'
      ? 'Nome da família'
      : testeTipo === 'frota'
        ? 'Nome da empresa'
        : 'Nome da empresa ou família';

  const nomePlaceholder =
    testeTipo === 'familia'
      ? 'Ex: Família Silva'
      : testeTipo === 'frota'
        ? 'Ex: Transportes Silva Ltda'
        : 'Ex: Silva Logística';

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!email.trim() || !senha) {
      setError('Preencha e-mail e senha.');
      return;
    }
    setLoading(true);
    try {
      const data = await apiRequest<UserSession>('/api/auth/login', {
        method: 'POST',
        body: { email: email.trim(), senha },
      });
      onAuthenticated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao entrar.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!nome.trim() || !email.trim() || !senha) {
      setError('Preencha o nome, o e-mail e a senha.');
      return;
    }
    if (senha.length < 6) {
      setError('A senha precisa ter pelo menos 6 caracteres.');
      return;
    }
    setLoading(true);
    try {
      const data = await apiRequest<UserSession>('/api/auth/register', {
        method: 'POST',
        body: {
          nome: nome.trim(),
          email: email.trim(),
          senha,
          telefone: telefone.trim(),
          testeTipo,
        },
      });
      onAuthenticated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao criar conta.');
    } finally {
      setLoading(false);
    }
  }

  async function handleReset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!email.trim()) {
      setError('Digite o e-mail da sua conta.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/reset-request', {
        method: 'POST',
        body: { email: email.trim() },
      });
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao solicitar redefinição.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0B111B] text-[#E6EDF7] flex flex-col justify-between p-4 sm:p-8">
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between py-2">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-500 flex items-center justify-center text-[#04120E]">
            <Navigation className="w-5 h-5" />
          </div>
          <span className="font-display font-bold text-lg tracking-tight whitespace-nowrap">
            Everton GPS
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenAdmin}
          className="text-xs font-medium text-slate-400 hover:text-slate-100 border border-white/10 rounded-lg px-3.5 py-2 transition-colors whitespace-nowrap"
        >
          Painel do Administrador
        </button>
      </header>

      <main className="max-w-5xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center my-auto py-8">
        <div className="lg:col-span-6 space-y-6">
          <p className="text-xs font-medium text-emerald-400 tracking-wide">
            Plataforma Multi-Frota & Segurança Familiar
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight [text-wrap:balance]">
            Rastreamento em tempo real com controle de frota, rotas e rádio corporativo.
          </h1>
          <p className="text-slate-400 text-sm sm:text-base leading-relaxed max-w-xl">
            Gerencie veículos e familiares em um único painel com telemetria contínua, detecção de excesso de
            velocidade por via, recálculo automático de rota, rádio de voz e alerta SOS.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-white/10">
            <div className="space-y-1">
              <div className="text-sm font-semibold text-white">7 dias grátis completos</div>
              <p className="text-xs text-slate-400">
                Mapa ao vivo, rádio push-to-talk e botão SOS liberados sem cartão de crédito.
              </p>
            </div>
            <div className="space-y-1">
              <div className="text-sm font-semibold text-white">Segurança multi-empresa</div>
              <p className="text-xs text-slate-400">
                Autenticação criptografada no servidor, isolamento por conta e aprovação de aparelhos.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="bg-[#111927] border border-white/10 rounded-xl p-6 sm:p-7 max-w-md w-full mx-auto">
            <div className="flex items-center justify-between gap-2 mb-5">
              <div>
                <h2 className="font-display text-xl font-bold text-white">
                  {mode === 'login'
                    ? 'Acesso da Conta'
                    : mode === 'register'
                      ? 'Criar Conta — 7 dias grátis'
                      : 'Recuperar Senha'}
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  {mode === 'login'
                    ? 'Entre com o e-mail e senha da sua empresa ou família.'
                    : mode === 'register'
                      ? 'Configure sua conta em menos de 1 minuto.'
                      : 'Solicite auxílio de redefinição para sua conta.'}
                </p>
              </div>
              <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
            </div>

            {error && (
              <div
                role="alert"
                className="mb-4 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
              >
                {error}
              </div>
            )}

            {notice && (
              <div className="mb-4 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
                {notice}
              </div>
            )}

            {mode === 'login' && (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5" htmlFor="login-email">
                    E-mail
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="seu-email@empresa.com"
                    className="w-full rounded-lg bg-[#162032] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5" htmlFor="login-pass">
                    Senha
                  </label>
                  <input
                    id="login-pass"
                    type="password"
                    required
                    value={senha}
                    onChange={(e) => setSenha(e.target.value)}
                    placeholder="••••••"
                    className="w-full rounded-lg bg-[#162032] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04120E] font-display font-bold text-sm py-3 px-4 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <span>{loading ? 'Autenticando...' : 'Entrar no painel'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <div className="flex items-center justify-between pt-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      setMode('reset');
                    }}
                    className="text-slate-400 hover:text-emerald-400 transition-colors"
                  >
                    Esqueci minha senha
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      setMode('register');
                    }}
                    className="text-emerald-400 font-semibold hover:text-emerald-300 transition-colors"
                  >
                    Criar conta grátis
                  </button>
                </div>
              </form>
            )}

            {mode === 'register' && (
              <form onSubmit={handleRegister} className="space-y-3.5">
                <div className="space-y-1.5">
                  <span className="block text-xs font-medium text-slate-300">O que você quer testar?</span>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setTesteTipo('familia')}
                      className={`flex flex-col items-center gap-1 rounded-lg border p-2.5 text-xs transition-colors ${
                        testeTipo === 'familia'
                          ? 'border-emerald-400 bg-emerald-500/10 text-white'
                          : 'border-white/10 bg-[#162032] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Users className="w-4 h-4" />
                      <span className="font-semibold whitespace-nowrap">Só Família</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTesteTipo('frota')}
                      className={`flex flex-col items-center gap-1 rounded-lg border p-2.5 text-xs transition-colors ${
                        testeTipo === 'frota'
                          ? 'border-emerald-400 bg-emerald-500/10 text-white'
                          : 'border-white/10 bg-[#162032] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Truck className="w-4 h-4" />
                      <span className="font-semibold whitespace-nowrap">Só Frota</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTesteTipo('combo')}
                      className={`flex flex-col items-center gap-1 rounded-lg border p-2.5 text-xs transition-colors ${
                        testeTipo === 'combo'
                          ? 'border-emerald-400 bg-emerald-500/10 text-white'
                          : 'border-white/10 bg-[#162032] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Layers className="w-4 h-4" />
                      <span className="font-semibold whitespace-nowrap">Tudo</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1" htmlFor="reg-nome">
                    {nomeLabel}
                  </label>
                  <input
                    id="reg-nome"
                    type="text"
                    required
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    placeholder={nomePlaceholder}
                    className="w-full rounded-lg bg-[#162032] border border-white/10 px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1" htmlFor="reg-email">
                    E-mail
                  </label>
                  <input
                    id="reg-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="contato@empresa.com"
                    className="w-full rounded-lg bg-[#162032] border border-white/10 px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1" htmlFor="reg-senha">
                      Senha (mín. 6)
                    </label>
                    <input
                      id="reg-senha"
                      type="password"
                      required
                      minLength={6}
                      value={senha}
                      onChange={(e) => setSenha(e.target.value)}
                      placeholder="••••••"
                      className="w-full rounded-lg bg-[#162032] border border-white/10 px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1" htmlFor="reg-whats">
                      WhatsApp (opcional)
                    </label>
                    <input
                      id="reg-whats"
                      type="tel"
                      value={telefone}
                      onChange={(e) => setTelefone(e.target.value)}
                      placeholder="(51) 99999-9999"
                      className="w-full rounded-lg bg-[#162032] border border-white/10 px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04120E] font-display font-bold text-sm py-3 px-4 transition-colors disabled:opacity-50"
                >
                  {loading ? 'Criando conta...' : 'Criar conta e iniciar 7 dias grátis'}
                </button>
                <div className="text-center pt-1 text-xs">
                  <span className="text-slate-400">Já possui conta? </span>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      setMode('login');
                    }}
                    className="text-sky-400 font-semibold hover:text-sky-300"
                  >
                    Fazer login
                  </button>
                </div>
              </form>
            )}

            {mode === 'reset' && (
              <form onSubmit={handleReset} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5" htmlFor="reset-email">
                    E-mail cadastrado
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="seu-email@empresa.com"
                    className="w-full rounded-lg bg-[#162032] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-sky-500 hover:bg-sky-400 text-[#04141F] font-display font-bold text-sm py-3 px-4 transition-colors disabled:opacity-50"
                >
                  {loading ? 'Enviando...' : 'Solicitar redefinição'}
                </button>
                <div className="text-center text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setNotice(null);
                      setMode('login');
                    }}
                    className="text-slate-400 hover:text-white"
                  >
                    Voltar para o login
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </main>

      <footer className="max-w-6xl w-full mx-auto text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-white/5">
        <span>Everton GPS · Rastreamento Corporativo e Familiar</span>
        <span>Comunicação protegida via sessão assinada</span>
      </footer>
    </div>
  );
};
