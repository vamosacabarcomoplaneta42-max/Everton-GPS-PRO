import React, { useState } from 'react';
import { CreditCard, ExternalLink, X, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '../utils/api';
import { formatCurrencyBrl } from '../utils/telemetry';
import { PLANOS_ASSINATURA, type PlanDefinition } from '../types';

interface PlansSectionProps {
  token: string;
  currentPlanId: string | null;
}

export const PlansSection: React.FC<PlansSectionProps> = ({ token, currentPlanId }) => {
  const [selectedPlan, setSelectedPlan] = useState<PlanDefinition | null>(null);
  const [quantity, setQuantity] = useState<number>(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [whatsappUrl, setWhatsappUrl] = useState<string | null>(null);
  const [confirmedPlanName, setConfirmedPlanName] = useState<string | null>(null);

  const previewTotal = selectedPlan
    ? selectedPlan.precoUnitario * Math.max(1, quantity) + selectedPlan.precoAdicional
    : 0;

  async function handleConfirmOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPlan) return;
    if (!Number.isFinite(quantity) || quantity < 1) {
      setError(`Digite uma quantidade válida de ${selectedPlan.unidadeLabel}s.`);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest<{ whatsappUrl: string }>('/api/subscription/request', {
        method: 'POST',
        token,
        body: { planId: selectedPlan.id, quantity },
      });
      setWhatsappUrl(res.whatsappUrl);
      setConfirmedPlanName(selectedPlan.nome);
      setSelectedPlan(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao registrar solicitação.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="bg-[#111927] border border-white/10 rounded-xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-emerald-400" />
              <span>Assinar ou trocar de plano</span>
            </h3>
            <p className="text-xs text-slate-400 mt-1 max-w-2xl">
              Escolha o plano que você deseja contratar a partir de agora. O cálculo é atualizado por
              quantidade de veículos, pessoas ou aparelhos antes de confirmar no WhatsApp.
            </p>
          </div>
          {currentPlanId && (
            <span className="text-xs font-mono text-emerald-400 whitespace-nowrap">
              Plano atual: {currentPlanId}
            </span>
          )}
        </div>

        {whatsappUrl && confirmedPlanName && (
          <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="text-xs text-emerald-100 space-y-0.5">
                <div className="font-semibold">Pedido registrado para: {confirmedPlanName}</div>
                <div className="text-emerald-200/80">
                  Clique no botão ao lado para enviar os detalhes ao atendimento via WhatsApp e liberar o plano.
                </div>
              </div>
            </div>
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04120E] font-display font-bold text-xs px-4 py-2.5 whitespace-nowrap shrink-0"
            >
              <span>Abrir WhatsApp</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {PLANOS_ASSINATURA.map((plan) => (
            <button
              key={plan.id}
              type="button"
              onClick={() => {
                setSelectedPlan(plan);
                setQuantity(1);
                setError(null);
              }}
              className="text-left rounded-xl bg-[#162032] hover:bg-[#1b273c] border border-white/10 hover:border-emerald-400/50 p-4 transition-colors flex flex-col justify-between gap-3"
            >
              <div className="space-y-1">
                <div className="text-[11px] text-slate-400">{plan.audience}</div>
                <div className="font-display font-bold text-sm text-white">{plan.nome}</div>
                <p className="text-xs text-slate-400 leading-relaxed">{plan.desc}</p>
              </div>
              <div className="pt-2 border-t border-white/5 flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-emerald-400 tabular-nums">
                  {plan.descPreco}
                </span>
                <span className="text-xs font-medium text-sky-400 whitespace-nowrap">Selecionar →</span>
              </div>
            </button>
          ))}
        </div>
      </div>

      {selectedPlan && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#111927] border border-white/15 rounded-2xl max-w-sm w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="font-display font-bold text-base text-white">{selectedPlan.nome}</h4>
                <p className="text-xs text-slate-400 mt-1">{selectedPlan.perguntaQuantidade}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPlan(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {error && (
              <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {error}
              </div>
            )}

            <form onSubmit={handleConfirmOrder} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5" htmlFor="plan-qty">
                  {selectedPlan.labelQuantidade}
                </label>
                <input
                  id="plan-qty"
                  type="number"
                  min={1}
                  max={5000}
                  step={1}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-full rounded-lg bg-[#162032] border border-white/10 px-3.5 py-2.5 text-sm font-mono tabular-nums text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div className="rounded-lg bg-[#162032] border border-white/10 p-3 text-center">
                <div className="text-xs text-slate-400">
                  {quantity} {selectedPlan.unidadeLabel}
                  {quantity > 1 ? 's' : ''} × {formatCurrencyBrl(selectedPlan.precoUnitario)}
                </div>
                <div className="font-mono font-bold text-lg text-emerald-400 tabular-nums mt-0.5">
                  {formatCurrencyBrl(previewTotal)}/mês
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedPlan(null)}
                  className="flex-1 rounded-lg bg-[#162032] border border-white/10 text-slate-200 text-sm font-medium py-2.5"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-[#04141F] font-display font-bold text-sm py-2.5 disabled:opacity-50"
                >
                  {submitting ? 'Gerando...' : 'Gerar pedido'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
