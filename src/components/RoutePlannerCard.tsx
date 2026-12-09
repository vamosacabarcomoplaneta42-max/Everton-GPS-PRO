import React, { useState } from 'react';
import { Compass, ChevronDown, ChevronUp, X, Loader2 } from 'lucide-react';
import { apiRequest } from '../utils/api';
import { calculateDistanceMeters, formatShortDistance } from '../utils/telemetry';
import type { PlannedRoute, RouteStep } from '../types';

interface RoutePlannerCardProps {
  currentPosition: [number, number] | null;
  plannedRoute: PlannedRoute | null;
  recalculating: boolean;
  onSetRoute: (route: PlannedRoute | null) => void;
  onError: (msg: string) => void;
}

export const RoutePlannerCard: React.FC<RoutePlannerCardProps> = ({
  currentPosition,
  plannedRoute,
  recalculating,
  onSetRoute,
  onError,
}) => {
  const [destinoInput, setDestinoInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [showSteps, setShowSteps] = useState(false);

  async function handlePlanRoute(e: React.FormEvent) {
    e.preventDefault();
    const query = destinoInput.trim();
    if (!query) {
      onError('Digite um endereço de destino.');
      return;
    }
    if (!currentPosition) {
      onError('Aguarde o GPS localizar o veículo antes de traçar a rota.');
      return;
    }

    setLoading(true);
    try {
      const dest = await apiRequest<{ lat: number; lon: number; nomeCompleto: string }>(
        `/api/geo/search?q=${encodeURIComponent(query)}`
      );
      const routeData = await apiRequest<{
        distanciaMetros: number;
        duracaoSegundos: number;
        geometria: [number, number][];
        passos: RouteStep[];
      }>(
        `/api/geo/route?fromLat=${currentPosition[0]}&fromLon=${currentPosition[1]}&toLat=${dest.lat}&toLon=${dest.lon}`
      );

      const newRoute: PlannedRoute = {
        destino: dest.nomeCompleto,
        destinoLat: dest.lat,
        destinoLon: dest.lon,
        origemLat: currentPosition[0],
        origemLon: currentPosition[1],
        distanciaMetros: routeData.distanciaMetros,
        duracaoSegundos: routeData.duracaoSegundos,
        geometria: routeData.geometria,
        passos: routeData.passos,
        indiceProximaManobra: routeData.passos.length > 1 ? 1 : 0,
        criadoEm: new Date().toISOString(),
      };
      onSetRoute(newRoute);
      setDestinoInput('');
      setShowSteps(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao traçar a rota.');
    } finally {
      setLoading(false);
    }
  }

  const passos = plannedRoute?.passos || [];
  const stepIndex = plannedRoute?.indiceProximaManobra ?? 1;
  const arrived = plannedRoute && passos.length > 0 && stepIndex >= passos.length;
  const nextStep = !arrived && passos[stepIndex] ? passos[stepIndex] : null;
  const distanceToNext =
    nextStep && currentPosition
      ? formatShortDistance(
          calculateDistanceMeters(
            currentPosition[0],
            currentPosition[1],
            nextStep.localizacao[0],
            nextStep.localizacao[1]
          )
        )
      : '—';

  return (
    <section className="bg-[#111927] border border-white/10 rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-sm font-semibold text-white flex items-center gap-2">
          <Compass className="w-4 h-4 text-sky-400" />
          <span>Traçar Rota até um Endereço</span>
        </h3>
      </div>

      <form onSubmit={handlePlanRoute} className="flex gap-2">
        <input
          type="text"
          value={destinoInput}
          onChange={(e) => setDestinoInput(e.target.value)}
          placeholder="Ex: Av. Brasil, 1000, Santa Cruz do Sul"
          className="flex-1 min-w-0 rounded-lg bg-[#162032] border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
        />
        <button
          type="submit"
          disabled={loading}
          className="rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04120E] font-display font-bold text-sm px-4 py-2.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 flex items-center gap-1.5"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          <span>{loading ? 'Traçando...' : 'Traçar'}</span>
        </button>
      </form>

      {plannedRoute && (
        <div className="pt-2 space-y-3 border-t border-white/10">
          <div className="space-y-1">
            <p className="text-sm font-medium text-white leading-snug">{plannedRoute.destino}</p>
            <p className="text-xs text-slate-400 font-mono tabular-nums">
              {(plannedRoute.distanciaMetros / 1000).toFixed(1)} km · aprox.{' '}
              {Math.round(plannedRoute.duracaoSegundos / 60)} min
            </p>
          </div>

          <div className="flex items-center gap-3 rounded-lg bg-[#162032] border border-white/10 p-3">
            <span className="text-2xl leading-none shrink-0">
              {recalculating ? '🔄' : arrived ? '🏁' : nextStep?.icone || '🚦'}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-white truncate">
                {recalculating
                  ? 'Recalculando rota...'
                  : arrived
                    ? 'Você chegou ao destino!'
                    : nextStep?.instrucao || 'Siga pela rota indicada'}
              </div>
              {!recalculating && !arrived && (
                <div className="text-xs text-sky-400 font-mono tabular-nums mt-0.5">em {distanceToNext}</div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowSteps((s) => !s)}
              className="flex items-center gap-1.5 rounded-lg bg-[#162032] border border-white/10 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/5 transition-colors"
            >
              <span>{showSteps ? 'Ocultar passo a passo' : 'Ver passo a passo completo'}</span>
              {showSteps ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => onSetRoute(null)}
              className="flex items-center gap-1 rounded-lg bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancelar Rota</span>
            </button>
          </div>

          {showSteps && passos.length > 0 && (
            <div className="max-h-56 overflow-y-auto rounded-lg border border-white/10 divide-y divide-white/5 bg-[#0e1522]">
              {passos.map((passo, idx) => {
                const isActive = idx === stepIndex;
                return (
                  <div
                    key={`${idx}-${passo.instrucao}`}
                    className={`flex items-center gap-3 px-3 py-2.5 text-xs ${
                      isActive ? 'bg-emerald-500/15 text-white' : 'text-slate-300'
                    }`}
                  >
                    <span className="text-base shrink-0">{passo.icone}</span>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{passo.instrucao}</div>
                      {passo.distanciaMetros > 0 && (
                        <div className="text-slate-400 font-mono tabular-nums mt-0.5">
                          {formatShortDistance(passo.distanciaMetros)}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
