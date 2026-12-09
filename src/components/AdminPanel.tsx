import React, { useEffect, useState } from 'react';
import {
  Shield,
  CheckCircle2,
  XCircle,
  Radio,
  Ban,
  RefreshCw,
  ArrowLeft,
  AlertTriangle,
  KeyRound,
} from 'lucide-react';
import { apiRequest } from '../utils/api';
import { formatCurrencyBrl } from '../utils/telemetry';
import type {
  CompanyStatus,
  DeviceRecord,
  DeviceStatus,
  SosAlert,
  SubscriptionOrder,
  TesteTipo,
  VehicleEntry,
} from '../types';

interface AdminCompany {
  id: string;
  nome: string;
  status: CompanyStatus;
  testeTipo: TesteTipo;
  planoContratado: string | null;
  planoQuantidade: number | null;
  radio: boolean;
  criadoEm: string;
  trialExpiraEm: string | null;
  assinaturaExpiraEm: string | null;
  telefone: string | null;
  dispositivosLiberados: number | null;
  dispositivos: DeviceRecord[];
  veiculos: VehicleEntry[];
}

interface AdminPanelProps {
  adminToken: string | null;
  onAdminAuthenticated: (token: string) => void;
  onAdminLogout: () => void;
  onBack: () => void;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  adminToken,
  onAdminAuthenticated,
  onAdminLogout,
  onBack,
}) => {
  const [statusMode, setStatusMode] = useState<'loading' | 'env' | 'claimed' | 'unclaimed'>('loading');
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [companies, setCompanies] = useState<AdminCompany[]>([]);
  const [sosAlerts, setSosAlerts] = useState<SosAlert[]>([]);
  const [orders, setOrders] = useState<SubscriptionOrder[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    let active = true;
    apiRequest<{ configured: boolean; mode: 'env' | 'claimed' | 'unclaimed' }>('/api/admin/status')
      .then((res) => {
        if (active) setStatusMode(res.mode);
      })
      .catch(() => {
        if (active) setStatusMode('claimed');
      });
    return () => {
      active = false;
    };
  }, []);

  async function loadOverview(token: string) {
    setLoadingData(true);
    setActionError(null);
    try {
      const data = await apiRequest<{
        companies: AdminCompany[];
        sosAlerts: SosAlert[];
        subscriptionOrders: SubscriptionOrder[];
      }>('/api/admin/overview', { token });
      setCompanies(data.companies);
      setSosAlerts(data.sosAlerts);
      setOrders(data.subscriptionOrders);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erro ao carregar painel.');
    } finally {
      setLoadingData(false);
    }
  }

  useEffect(() => {
    if (adminToken) {
      void loadOverview(adminToken);
    }
  }, [adminToken]);

  async function handleClaim(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (passcode.length < 8) {
      setAuthError('A senha administrativa precisa ter pelo menos 8 caracteres.');
      return;
    }
    if (passcode !== confirmPasscode) {
      setAuthError('As senhas digitadas não coincidem.');
      return;
    }
    setAuthLoading(true);
    try {
      const res = await apiRequest<{ token: string }>('/api/admin/claim', {
        method: 'POST',
        body: { passcode },
      });
      setPasscode('');
      setConfirmPasscode('');
      setStatusMode('claimed');
      onAdminAuthenticated(res.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Falha ao configurar senha.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    if (!passcode) {
      setAuthError('Digite a senha administrativa.');
      return;
    }
    setAuthLoading(true);
    try {
      const res = await apiRequest<{ token: string }>('/api/admin/login', {
        method: 'POST',
        body: { passcode },
      });
      setPasscode('');
      onAdminAuthenticated(res.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Senha incorreta.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function updateCompany(companyId: string, patch: Record<string, unknown>) {
    if (!adminToken) return;
    setActionError(null);
    try {
      await apiRequest(`/api/admin/companies/${encodeURIComponent(companyId)}`, {
        method: 'PATCH',
        token: adminToken,
        body: patch,
      });
      await loadOverview(adminToken);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Falha ao atualizar empresa.');
    }
  }

  async function updateDevice(companyId: string, deviceId: string, status: DeviceStatus) {
    if (!adminToken) return;
    setActionError(null);
    try {
      await apiRequest(
        `/api/admin/companies/${encodeURIComponent(companyId)}/devices/${encodeURIComponent(deviceId)}`,
        {
          method: 'PATCH',
          token: adminToken,
          body: { status },
        }
      );
      await loadOverview(adminToken);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Falha ao atualizar aparelho.');
    }
  }

  async function toggleVehicleSuspension(companyId: string, vehicleName: string, suspenso: boolean) {
    if (!adminToken) return;
    setActionError(null);
    try {
      await apiRequest(
        `/api/admin/companies/${encodeURIComponent(companyId)}/vehicles/${encodeURIComponent(vehicleName)}`,
        {
          method: 'PATCH',
          token: adminToken,
          body: { suspenso },
        }
      );
      await loadOverview(adminToken);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Falha ao atualizar veículo.');
    }
  }

  async function resolveSos(alertId: string) {
    if (!adminToken) return;
    try {
      await apiRequest(`/api/admin/sos/${encodeURIComponent(alertId)}/resolve`, {
        method: 'PATCH',
        token: adminToken,
      });
      await loadOverview(adminToken);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Falha ao resolver alerta SOS.');
    }
  }

  if (!adminToken) {
    return (
      <div className="min-h-screen bg-[#0B111B] text-[#E6EDF7] flex flex-col items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#111927] border border-white/10 rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={onBack}
              className="text-xs text-slate-400 hover:text-white flex items-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Voltar</span>
            </button>
            <Shield className="w-5 h-5 text-emerald-400" />
          </div>

          {statusMode === 'loading' ? (
            <p className="text-sm text-slate-400 text-center py-6">Verificando configuração do servidor...</p>
          ) : statusMode === 'unclaimed' ? (
            <form onSubmit={handleClaim} className="space-y-4">
              <div>
                <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-emerald-400" />
                  <span>Configuração Inicial do Administrador</span>
                </h2>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Defina a senha mestra do Painel de Clientes pela primeira vez. Ela será armazenada com hash
                  criptográfico seguro no servidor.
                </p>
              </div>

              {authError && (
                <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {authError}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1" htmlFor="adm-claim-1">
                  Nova senha administrativa (mín. 8 caracteres)
                </label>
                <input
                  id="adm-claim-1"
                  type="password"
                  required
                  minLength={8}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  className="w-full rounded-lg bg-[#162032] border border-white/10 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1" htmlFor="adm-claim-2">
                  Confirmar senha
                </label>
                <input
                  id="adm-claim-2"
                  type="password"
                  required
                  minLength={8}
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  className="w-full rounded-lg bg-[#162032] border border-white/10 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <button
                type="submit"
                disabled={authLoading}
                className="w-full rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04120E] font-display font-bold text-sm py-3 disabled:opacity-50"
              >
                {authLoading ? 'Salvando...' : 'Definir senha e entrar'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <h2 className="font-display text-lg font-bold text-white">Painel de Clientes (Admin)</h2>
                <p className="text-xs text-slate-400 mt-1">
                  Gerencie assinaturas, liberação de aparelhos, rádio, suspensão de veículos e alertas SOS.
                </p>
              </div>

              {authError && (
                <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {authError}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1" htmlFor="adm-login-pass">
                  Senha administrativa
                </label>
                <input
                  id="adm-login-pass"
                  type="password"
                  required
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg bg-[#162032] border border-white/10 px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <button
                type="submit"
                disabled={authLoading}
                className="w-full rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04120E] font-display font-bold text-sm py-3 disabled:opacity-50"
              >
                {authLoading ? 'Verificando...' : 'Acessar Painel'}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const filteredCompanies = companies.filter((c) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return c.nome.toLowerCase().includes(q) || c.id.toLowerCase().includes(q);
  });

  const openSos = sosAlerts.filter((a) => !a.resolved);

  return (
    <div className="min-h-screen bg-[#0B111B] text-[#E6EDF7]">
      <header className="border-b border-white/10 bg-[#111927]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="text-xs font-medium text-slate-300 hover:text-white flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Voltar ao App</span>
            </button>
            <span className="font-display font-bold text-base text-white truncate">
              Painel de Clientes · Everton GPS
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadOverview(adminToken)}
              className="rounded-lg bg-[#162032] border border-white/10 px-3 py-2 text-xs text-slate-200 hover:bg-white/5 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              <span>Atualizar</span>
            </button>
            <button
              type="button"
              onClick={onAdminLogout}
              className="rounded-lg bg-rose-500/15 border border-rose-500/30 px-3 py-2 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
            >
              Encerrar Admin
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {actionError && (
          <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {actionError}
          </div>
        )}

        {openSos.length > 0 && (
          <section className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 space-y-3">
            <h3 className="font-display font-bold text-sm text-rose-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400" />
              <span>Alertas SOS Ativos ({openSos.length})</span>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {openSos.map((alert) => (
                <div
                  key={alert.id}
                  className="rounded-lg bg-[#111927] border border-rose-500/30 p-3 flex items-start justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="font-semibold text-white">
                      {alert.senderName} · {alert.companyName}
                    </div>
                    <div className="text-slate-300">{alert.endereco}</div>
                    <div className="font-mono text-slate-400 tabular-nums">
                      {alert.lat != null && alert.lon != null
                        ? `${alert.lat.toFixed(5)}, ${alert.lon.toFixed(5)}`
                        : 'Sem GPS'}{' '}
                      · {new Date(alert.createdAt).toLocaleString('pt-BR')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void resolveSos(alert.id)}
                    className="rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04120E] font-bold px-3 py-1.5 whitespace-nowrap shrink-0"
                  >
                    Resolver
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="font-display font-bold text-lg text-white">
              Empresas e Famílias Cadastradas ({companies.length})
            </h2>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filtrar por nome ou ID..."
              className="sm:w-72 rounded-lg bg-[#111927] border border-white/10 px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
            />
          </div>

          {filteredCompanies.length === 0 ? (
            <div className="rounded-xl bg-[#111927] border border-white/10 p-8 text-center text-sm text-slate-400">
              Nenhuma conta encontrada.
            </div>
          ) : (
            <div className="space-y-4">
              {filteredCompanies.map((c) => (
                <div key={c.id} className="rounded-xl bg-[#111927] border border-white/10 p-5 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/10 pb-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h3 className="font-display font-bold text-base text-white">{c.nome}</h3>
                        <span className="font-mono text-xs text-slate-400">ID: {c.id}</span>
                        <span
                          className={`text-xs font-semibold ${
                            c.status === 'ativo'
                              ? 'text-emerald-400'
                              : c.status === 'trial'
                                ? 'text-sky-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {c.status.toUpperCase()}
                        </span>
                      </div>
                      <div className="text-xs text-slate-400 font-mono tabular-nums">
                        Modo: {c.testeTipo} · Rádio: {c.radio ? 'Liberado' : 'Bloqueado'}
                        {c.assinaturaExpiraEm
                          ? ` · Assinatura até ${new Date(c.assinaturaExpiraEm).toLocaleDateString('pt-BR')}`
                          : c.trialExpiraEm
                            ? ` · Teste até ${new Date(c.trialExpiraEm).toLocaleDateString('pt-BR')}`
                            : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void updateCompany(c.id, { extendDays: 30 })}
                        className="rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04120E] font-display font-bold text-xs px-3 py-2"
                      >
                        +30 dias (Ativar)
                      </button>
                      <button
                        type="button"
                        onClick={() => void updateCompany(c.id, { radio: !c.radio })}
                        className={`rounded-lg border text-xs font-medium px-3 py-2 flex items-center gap-1.5 ${
                          c.radio
                            ? 'bg-sky-500/15 border-sky-400/40 text-sky-300'
                            : 'bg-[#162032] border-white/10 text-slate-300'
                        }`}
                      >
                        <Radio className="w-3.5 h-3.5" />
                        <span>{c.radio ? 'Desativar Rádio' : 'Liberar Rádio'}</span>
                      </button>
                      <select
                        aria-label={`Modo da empresa ${c.nome}`}
                        value={c.testeTipo}
                        onChange={(e) => void updateCompany(c.id, { testeTipo: e.target.value })}
                        className="rounded-lg bg-[#162032] border border-white/10 px-2.5 py-2 text-xs text-white"
                      >
                        <option value="frota">Só Frota</option>
                        <option value="familia">Só Família</option>
                        <option value="combo">Combo (Tudo)</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          void updateCompany(c.id, {
                            status: c.status === 'suspenso' ? 'ativo' : 'suspenso',
                          })
                        }
                        className={`rounded-lg border text-xs font-medium px-3 py-2 flex items-center gap-1.5 ${
                          c.status === 'suspenso'
                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                            : 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                        }`}
                      >
                        <Ban className="w-3.5 h-3.5" />
                        <span>{c.status === 'suspenso' ? 'Reativar' : 'Suspender'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold text-slate-300">
                        Aparelhos ({c.dispositivos.length})
                      </h4>
                      {c.dispositivos.length === 0 ? (
                        <p className="text-xs text-slate-500">Nenhum aparelho conectado ainda.</p>
                      ) : (
                        <div className="divide-y divide-white/5 border border-white/10 rounded-lg bg-[#0e1522]">
                          {c.dispositivos.map((d) => (
                            <div
                              key={d.deviceId}
                              className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-white truncate">{d.modelo}</div>
                                <div className="font-mono text-[11px] text-slate-400 truncate">
                                  {d.deviceId} · {d.status}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {d.status !== 'aprovado' && (
                                  <button
                                    type="button"
                                    onClick={() => void updateDevice(c.id, d.deviceId, 'aprovado')}
                                    className="rounded bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 px-2.5 py-1 flex items-center gap-1"
                                  >
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>Aprovar</span>
                                  </button>
                                )}
                                {d.status !== 'revogado' && (
                                  <button
                                    type="button"
                                    onClick={() => void updateDevice(c.id, d.deviceId, 'revogado')}
                                    className="rounded bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 px-2.5 py-1 flex items-center gap-1"
                                  >
                                    <XCircle className="w-3 h-3" />
                                    <span>Revogar</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold text-slate-300">
                        Veículos e Membros ({c.veiculos.length})
                      </h4>
                      {c.veiculos.length === 0 ? (
                        <p className="text-xs text-slate-500">Nenhum veículo/membro cadastrado.</p>
                      ) : (
                        <div className="divide-y divide-white/5 border border-white/10 rounded-lg bg-[#0e1522]">
                          {c.veiculos.map((v) => (
                            <div
                              key={v.name}
                              className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-white truncate">
                                  {v.name}{' '}
                                  <span className="text-slate-400 font-normal">({v.group})</span>
                                </div>
                                <div className="text-[11px] text-slate-400 font-mono">
                                  {v.suspenso ? 'SUSPENSO' : v.atual?.status || 'Sem telemetria'}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => void toggleVehicleSuspension(c.id, v.name, !v.suspenso)}
                                className={`rounded px-2.5 py-1 font-medium shrink-0 ${
                                  v.suspenso
                                    ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                                    : 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                                }`}
                              >
                                {v.suspenso ? 'Reativar' : 'Suspender'}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {orders.length > 0 && (
          <section className="space-y-3">
            <h2 className="font-display font-bold text-base text-white">
              Solicitações de Assinatura Recentes ({orders.length})
            </h2>
            <div className="rounded-xl bg-[#111927] border border-white/10 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/10 text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-medium">Empresa</th>
                    <th className="px-4 py-3 font-medium">Plano</th>
                    <th className="px-4 py-3 font-medium">Qtd.</th>
                    <th className="px-4 py-3 font-medium text-right">Valor Mensal</th>
                    <th className="px-4 py-3 font-medium text-right">Data</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {orders.map((o) => (
                    <tr key={o.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3 text-white font-medium">
                        {o.companyName} <span className="text-slate-400 font-mono">({o.companyId})</span>
                      </td>
                      <td className="px-4 py-3 text-slate-300">{o.planName}</td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-300">
                        {o.quantity} {o.unitLabel}(s)
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-emerald-400 text-right">
                        {formatCurrencyBrl(o.monthlyTotal)}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-400 text-right">
                        {new Date(o.createdAt).toLocaleString('pt-BR')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </div>
  );
};
