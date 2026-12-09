import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  Ban,
  Download,
  ExternalLink,
  Navigation,
  Play,
  Plus,
  Radio as RadioIcon,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Square,
  Trash2,
  Truck,
  Users,
} from 'lucide-react';
import { AuthGateModal } from './components/AuthGateModal';
import { FleetMap } from './components/FleetMap';
import { RoutePlannerCard } from './components/RoutePlannerCard';
import { RadioPanel } from './components/RadioPanel';
import { PlansSection } from './components/PlansSection';
import { AdminPanel } from './components/AdminPanel';
import { apiRequest } from './utils/api';
import {
  calculateBearingDegrees,
  calculateDistanceMeters,
  distanceToPlannedRoute,
  downloadTelemetryCsv,
  findNearestHighwayKm,
  formatCountdown,
  formatStopDuration,
  getDeviceModel,
  getOrCreateDeviceId,
} from './utils/telemetry';
import type {
  AppMode,
  CompanyStateResponse,
  PlannedRoute,
  RouteStep,
  TelemetryRecord,
  UserSession,
} from './types';

const SPEED_LIMIT_HIGHWAY = 80;
const SPEED_LIMIT_URBAN = 30;
const MAX_ACCEPTABLE_ACCURACY_M = 45;
const BACKGROUND_GAP_REANCHOR_SEC = 45;
const MAX_PLAUSIBLE_KMH = 180;
const SLOW_MOVE_CONFIRMATIONS = 3;
const ROUTE_DEVIATION_THRESHOLD_M = 60;
const ROUTE_DEVIATION_CONFIRMATIONS = 3;
const MANEUVER_ADVANCE_M = 40;
const GEOCODE_INTERVAL_MS = 1100;

interface GeocodeQueueItem {
  id: string;
  lat: number;
  lon: number;
  ts: number;
  velocidadeNoMomento: number;
  statusNoMomento: TelemetryRecord['status'];
  precisaoNoMomento: number | null;
  tentativas: number;
}

interface ViaState {
  tipo: 'rua' | 'rodovia' | null;
  nome: string | null;
  kmBase: number;
  odometroM: number;
  kmSincronizado: number | null;
  limiteVelocidade: number;
}

type ActiveTab = 'operacao' | 'planos';

// Realistic demo route loop around Santa Cruz do Sul / RSC-287 for desktop testing & sales demos
const DEMO_PATH_WAYPOINTS: Array<{ lat: number; lon: number; speedMs: number }> = [
  { lat: -29.7185, lon: -52.4289, speedMs: 0 },
  { lat: -29.7182, lon: -52.4283, speedMs: 4.5 },
  { lat: -29.7177, lon: -52.4274, speedMs: 7.2 },
  { lat: -29.7171, lon: -52.4264, speedMs: 9.8 },
  { lat: -29.7164, lon: -52.4252, speedMs: 12.5 },
  { lat: -29.7155, lon: -52.4237, speedMs: 14.0 },
  { lat: -29.7145, lon: -52.4221, speedMs: 10.5 },
  { lat: -29.7135, lon: -52.4205, speedMs: 5.5 },
  { lat: -29.7128, lon: -52.4195, speedMs: 0 },
  { lat: -29.7128, lon: -52.4195, speedMs: 0 },
];

export default function App() {
  const [session, setSession] = useState<UserSession | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [showAdminView, setShowAdminView] = useState(false);

  const [companyState, setCompanyState] = useState<CompanyStateResponse | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('operacao');
  const [activeMode, setActiveMode] = useState<AppMode>('frota');

  const [vehicleInput, setVehicleInput] = useState('');
  const [confirmRemoveVehicle, setConfirmRemoveVehicle] = useState<string | null>(null);
  const [uiNotice, setUiNotice] = useState<{ type: 'error' | 'warn' | 'info'; text: string } | null>(null);
  const [diagTestResult, setDiagTestResult] = useState<string | null>(null);

  const [radioOpen, setRadioOpen] = useState(false);
  const [radioUnread, setRadioUnread] = useState(0);

  const [sosSending, setSosSending] = useState(false);
  const [demoRunning, setDemoRunning] = useState(false);

  const deviceId = useMemo(() => getOrCreateDeviceId(), []);
  const deviceModel = useMemo(() => getDeviceModel(), []);

  // Map & Live Telemetry State
  const [currentPosition, setCurrentPosition] = useState<[number, number] | null>(null);
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
  const [bearingDegrees, setBearingDegrees] = useState(0);
  const [drivenPath, setDrivenPath] = useState<[number, number][]>([]);
  const [plannedRoute, setPlannedRoute] = useState<PlannedRoute | null>(null);
  const [recalculatingRoute, setRecalculatingRoute] = useState(false);

  const [telemetryView, setTelemetryView] = useState({
    status: 'PARADO' as TelemetryRecord['status'],
    limiteVia: SPEED_LIMIT_URBAN,
    velocidade: 0,
    precisao: null as number | null,
    tempoParado: '00:00:00',
    coords: '—',
    rua: '—',
    bairro: '—',
    cidade: '—',
    estado: '—',
    data: '—',
    hora: '—',
    temperatura: '—',
    // Raw diagnostics
    velRaw: 'sem dado (null)',
    velDist: '0 km/h',
    velFinal: '0 km/h',
    emMovimento: 'NÃO',
    distCentroParada: 'sem parada fixa ainda',
    glitch: 'não',
    ultimaPosicaoHa: 'nenhuma leitura ainda',
  });

  const [localRecords, setLocalRecords] = useState<TelemetryRecord[]>([]);
  const [pendingQueueCount, setPendingQueueCount] = useState(0);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [syncOk, setSyncOk] = useState(false);

  // Mutable engine refs for precise real-time GPS processing
  const companyStateRef = useRef<CompanyStateResponse | null>(null);
  const sessionRef = useRef<UserSession | null>(null);
  const plannedRouteRef = useRef<PlannedRoute | null>(null);
  const lastRawPointRef = useRef<[number, number] | null>(null);
  const lastRawTsRef = useRef<number | null>(null);
  const lastPositionReceivedTsRef = useRef<number | null>(null);
  const lastValidSpeedRef = useRef(0);
  const bearingPointRef = useRef<[number, number] | null>(null);
  const bearingAngleRef = useRef(0);

  const stopCenterRef = useRef<[number, number] | null>(null);
  const stopStartTsRef = useRef<number | null>(null);
  const stopInitialSavedRef = useRef(false);
  const lastStopRecordIdRef = useRef<string | null>(null);

  const slowMoveCounterRef = useRef(0);
  const speedingCounterRef = useRef(0);
  const speedingRecordedRef = useRef(false);

  const lastCheckedAddressPointRef = useRef<[number, number] | null>(null);
  const prevViaNameRef = useRef<string | null>(null);
  const lastViaChangeTsRef = useRef<number | null>(null);
  const updatingHighwayKmRef = useRef(false);
  const lastUnknownKmTryRef = useRef(0);
  const viaStateRef = useRef<ViaState>({
    tipo: null,
    nome: null,
    kmBase: 0,
    odometroM: 0,
    kmSincronizado: null,
    limiteVelocidade: SPEED_LIMIT_URBAN,
  });

  const geocodeQueueRef = useRef<GeocodeQueueItem[]>([]);
  const isGeocodingRef = useRef(false);
  const pendingSyncQueueRef = useRef<TelemetryRecord[]>([]);
  const isSyncingRef = useRef(false);
  const lastTempFetchTsRef = useRef(0);
  const isFetchingTempRef = useRef(false);

  const routeDeviationCountRef = useRef(0);
  const isRecalculatingRouteRef = useRef(false);
  const lastPulseTsRef = useRef(0);

  useEffect(() => {
    companyStateRef.current = companyState;
  }, [companyState]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    plannedRouteRef.current = plannedRoute;
  }, [plannedRoute]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Compute server-verified suspension / device / vehicle lock state
  const lockState = useMemo(() => {
    if (!companyState) {
      return { suspended: false, deviceBlocked: false, allVehiclesSuspended: false, countdownText: null };
    }
    const now = Date.now();
    const trialExpired =
      companyState.status === 'trial' &&
      Boolean(companyState.trialExpiraEm) &&
      new Date(companyState.trialExpiraEm!).getTime() < now;
    const subExpired =
      companyState.status === 'ativo' &&
      Boolean(companyState.assinaturaExpiraEm) &&
      new Date(companyState.assinaturaExpiraEm!).getTime() < now;

    const suspended = companyState.status === 'suspenso' || trialExpired || subExpired;
    const deviceBlocked = companyState.device.status !== 'aprovado';
    const activeVehicles = companyState.vehicles.filter((v) => !v.suspenso);
    const allVehiclesSuspended = companyState.vehicles.length > 0 && activeVehicles.length === 0;

    let countdownText: string | null = null;
    if (!suspended && companyState.status === 'trial' && companyState.trialExpiraEm) {
      countdownText = `Teste grátis · ${formatCountdown(
        new Date(companyState.trialExpiraEm).getTime() - now
      )} restantes`;
    } else if (!suspended && companyState.status === 'ativo' && companyState.assinaturaExpiraEm) {
      countdownText = `Assinatura ativa · ${formatCountdown(
        new Date(companyState.assinaturaExpiraEm).getTime() - now
      )} restantes`;
    }

    return { suspended, deviceBlocked, allVehiclesSuspended, countdownText };
  }, [companyState]);

  const appLocked = lockState.suspended || lockState.deviceBlocked || lockState.allVehiclesSuspended;

  // Poll company state from server
  const refreshCompanyState = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;
    try {
      const state = await apiRequest<CompanyStateResponse>(
        `/api/company/state?deviceId=${encodeURIComponent(deviceId)}&modelo=${encodeURIComponent(deviceModel)}`,
        { token: s.token }
      );
      setCompanyState(state);
      if (state.rotaPlanejada && !plannedRouteRef.current) {
        setPlannedRoute(state.rotaPlanejada);
      }
      if (state.testeTipo === 'familia') {
        setActiveMode('familia');
      } else if (state.testeTipo === 'frota') {
        setActiveMode('frota');
      }
    } catch {
      // keep previous state on transient network glitch
    }
  }, [deviceId, deviceModel]);

  useEffect(() => {
    if (!session) return;
    void refreshCompanyState();
    // Also fetch stored history for this company
    apiRequest<{ records: TelemetryRecord[] }>('/api/telemetry/history', { token: session.token })
      .then((res) => {
        if (res.records.length > 0) {
          setLocalRecords(res.records);
          const coords = res.records.map((r) => [r.lat, r.lon] as [number, number]);
          setDrivenPath(coords.slice(-500));
          const last = res.records[res.records.length - 1];
          setCurrentPosition([last.lat, last.lon]);
        }
      })
      .catch(() => {});

    const id = window.setInterval(refreshCompanyState, 15000);
    return () => window.clearInterval(id);
  }, [session, refreshCompanyState]);

  // Flush telemetry queue to backend
  const flushSyncQueue = useCallback(
    async (liveSnapshot?: Record<string, unknown>) => {
      const s = sessionRef.current;
      const cs = companyStateRef.current;
      if (!s || !cs || appLocked || isSyncingRef.current) return;

      const batch = pendingSyncQueueRef.current.slice(0, 25);
      if (batch.length === 0 && !liveSnapshot) return;

      isSyncingRef.current = true;
      try {
        const res = await apiRequest<{ ok: boolean; ackedIds: string[] }>('/api/telemetry/sync', {
          method: 'POST',
          token: s.token,
          body: {
            deviceId,
            live: liveSnapshot,
            points: batch,
          },
        });
        if (res.ackedIds.length > 0) {
          const ackSet = new Set(res.ackedIds);
          pendingSyncQueueRef.current = pendingSyncQueueRef.current.filter((p) => !ackSet.has(p.id));
          setPendingQueueCount(pendingSyncQueueRef.current.length);
        }
        setSyncOk(true);
      } catch {
        setSyncOk(false);
      } finally {
        isSyncingRef.current = false;
      }
    },
    [appLocked, deviceId]
  );

  const enqueueAndSyncRecord = useCallback(
    (
      lat: number,
      lon: number,
      situacao: TelemetryRecord['status'],
      velKmh: number,
      precisao: number | null,
      agora: Date,
      info: {
        rua: string | null;
        bairro: string | null;
        cidade: string | null;
        estado: string | null;
        tipoVia: 'rua' | 'rodovia';
        km?: number | null;
        fonteKm?: 'oficial' | 'estimado' | 'desconhecido' | null;
        limiteVia?: number | null;
      },
      motivo: string
    ) => {
      const cs = companyStateRef.current;
      if (!cs || appLocked) return;

      const idPonto = `${agora.getTime()}_${Math.random().toString(36).slice(2, 8)}`;
      if (situacao === 'PARADO') {
        lastStopRecordIdRef.current = idPonto;
      }

      const isHighway = info.tipoVia === 'rodovia';
      const kmTxt = info.km != null ? info.km : viaStateRef.current.kmSincronizado;
      const kmSuffix = isHighway && info.fonteKm === 'estimado' ? ' (aprox.)' : '';
      const ruaExibida = isHighway
        ? `${info.rua || 'Rodovia'}${kmTxt != null ? ` - Km ${kmTxt}${kmSuffix}` : ' - Km não identificado'}`
        : info.rua || 'Rua não localizada';

      const bairroExibido = info.bairro && info.bairro !== 'Bairro não localizado' ? info.bairro : '—';
      const cidadeExibida = info.cidade || '—';
      const estadoExibido = info.estado || '—';
      const stopTimeStr =
        situacao === 'PARADO' && stopStartTsRef.current
          ? formatStopDuration((Date.now() - stopStartTsRef.current) / 1000)
          : '00:00:00';

      setTelemetryView((prev) => ({
        ...prev,
        rua: ruaExibida,
        bairro: bairroExibido,
        cidade: info.cidade || prev.cidade,
        estado: info.estado || prev.estado,
      }));

      const finalSpeed = situacao === 'PARADO' ? 0 : velKmh;
      const baseRecord: TelemetryRecord = {
        id: idPonto,
        lat,
        lon,
        velocidade: finalSpeed,
        status: situacao,
        tempoParado: stopTimeStr,
        hora: agora.toLocaleTimeString('pt-BR'),
        data: agora.toLocaleDateString('pt-BR'),
        precisao,
        precisaoBaixa: Boolean(precisao && precisao > MAX_ACCEPTABLE_ACCURACY_M),
        rua: ruaExibida,
        bairro: bairroExibido,
        cidade: cidadeExibida,
        estado: estadoExibido,
        endereco: `${ruaExibida}${bairroExibido !== '—' ? `, ${bairroExibido}` : ''}${
          cidadeExibida !== '—' ? ` - ${cidadeExibida}/${estadoExibido}` : ''
        }`,
        tipoVia: info.tipoVia,
        motivo,
        fonteKm: info.fonteKm || null,
        limiteVia: info.limiteVia ?? null,
        excessoKmh: info.limiteVia != null ? Math.max(0, finalSpeed - info.limiteVia) : null,
      };

      setLocalRecords((prev) => [...prev.slice(-499), baseRecord]);

      const activeVehicles = cs.vehicles.filter((v) => !v.suspenso);
      for (const v of activeVehicles) {
        pendingSyncQueueRef.current.push({
          ...baseRecord,
          vID: v.name,
          empresaId: cs.companyId,
        });
      }
      if (pendingSyncQueueRef.current.length > 300) {
        pendingSyncQueueRef.current.splice(0, pendingSyncQueueRef.current.length - 300);
      }
      setPendingQueueCount(pendingSyncQueueRef.current.length);

      void flushSyncQueue({
        lat,
        lon,
        velocidade: finalSpeed,
        status: situacao,
        hora: baseRecord.hora,
        data: baseRecord.data,
        tempoParado: stopTimeStr,
        rua: ruaExibida,
        bairro: bairroExibido,
        cidade: cidadeExibida,
        estado: estadoExibido,
      });
    },
    [appLocked, flushSyncQueue]
  );

  // Reverse geocoding queue processor
  const processGeocodeQueue = useCallback(async () => {
    if (appLocked || isGeocodingRef.current || geocodeQueueRef.current.length === 0) return;

    const now = Date.now();
    geocodeQueueRef.current = geocodeQueueRef.current.filter((p) => now - p.ts <= 45000).slice(-8);
    const point = geocodeQueueRef.current[geocodeQueueRef.current.length - 1];
    if (!point) return;

    isGeocodingRef.current = true;
    try {
      const geo = await apiRequest<{
        rua: string | null;
        numero: string | null;
        bairro: string | null;
        cidade: string | null;
        estado: string | null;
        tipoVia: 'rua' | 'rodovia';
        limiteVia: number | null;
      }>(`/api/geo/reverse?lat=${point.lat}&lon=${point.lon}`);

      const rua = geo.rua || 'Rua não localizada';
      const ruaComNumero = geo.numero ? `${rua}, ${geo.numero}` : rua;
      const tipoVia = geo.tipoVia;
      const viaChanged = viaStateRef.current.tipo !== tipoVia || viaStateRef.current.nome !== rua;
      const isGpsNoise =
        viaChanged &&
        rua === prevViaNameRef.current &&
        point.velocidadeNoMomento < 15 &&
        lastViaChangeTsRef.current != null &&
        point.ts - lastViaChangeTsRef.current < 15000;

      if (!isGpsNoise && viaChanged && tipoVia === 'rodovia' && !updatingHighwayKmRef.current) {
        updatingHighwayKmRef.current = true;
        try {
          const ms = await apiRequest<{
            elements: Array<{ lat: number; lon: number; tags: Record<string, string> }>;
          }>(`/api/geo/milestones?lat=${point.lat}&lon=${point.lon}`);
          const kmFound = findNearestHighwayKm(point.lat, point.lon, rua, ms.elements);
          const kmFinal = kmFound !== null ? Math.round(kmFound) : null;
          prevViaNameRef.current = viaStateRef.current.nome;
          viaStateRef.current = {
            tipo: 'rodovia',
            nome: rua,
            kmBase: kmFinal ?? 0,
            odometroM: 0,
            kmSincronizado: kmFinal,
            limiteVelocidade: geo.limiteVia || SPEED_LIMIT_HIGHWAY,
          };
          lastViaChangeTsRef.current = point.ts;
          enqueueAndSyncRecord(
            point.lat,
            point.lon,
            point.statusNoMomento,
            point.velocidadeNoMomento,
            point.precisaoNoMomento,
            new Date(point.ts),
            {
              rua,
              bairro: geo.bairro,
              cidade: geo.cidade,
              estado: geo.estado,
              tipoVia: 'rodovia',
              km: kmFinal,
              fonteKm: kmFound !== null ? 'oficial' : 'desconhecido',
              limiteVia: viaStateRef.current.limiteVelocidade,
            },
            'entrada_rodovia'
          );
        } finally {
          updatingHighwayKmRef.current = false;
        }
      } else if (!isGpsNoise && viaChanged) {
        prevViaNameRef.current = viaStateRef.current.nome;
        viaStateRef.current = {
          tipo: 'rua',
          nome: rua,
          kmBase: 0,
          odometroM: 0,
          kmSincronizado: null,
          limiteVelocidade: geo.limiteVia || SPEED_LIMIT_URBAN,
        };
        lastViaChangeTsRef.current = point.ts;
        enqueueAndSyncRecord(
          point.lat,
          point.lon,
          point.statusNoMomento,
          point.velocidadeNoMomento,
          point.precisaoNoMomento,
          new Date(point.ts),
          {
            rua: ruaComNumero,
            bairro: geo.bairro,
            cidade: geo.cidade,
            estado: geo.estado,
            tipoVia: 'rua',
            limiteVia: viaStateRef.current.limiteVelocidade,
          },
          'troca_rua'
        );
      } else {
        setTelemetryView((prev) => ({
          ...prev,
          rua:
            tipoVia === 'rodovia'
              ? `${rua} - Km ${viaStateRef.current.kmSincronizado ?? '—'}`
              : ruaComNumero,
          bairro: geo.bairro || '—',
          cidade: geo.cidade || prev.cidade,
          estado: geo.estado || prev.estado,
          limiteVia: viaStateRef.current.limiteVelocidade,
        }));
      }

      geocodeQueueRef.current.pop();
    } catch {
      point.tentativas += 1;
      if (point.tentativas >= 3) geocodeQueueRef.current.pop();
    } finally {
      isGeocodingRef.current = false;
      if (geocodeQueueRef.current.length > 0) {
        window.setTimeout(() => void processGeocodeQueue(), GEOCODE_INTERVAL_MS);
      }
    }
  }, [appLocked, enqueueAndSyncRecord]);

  // Planned route progress & deviation recalculation
  const updateRouteProgress = useCallback(
    async (lat: number, lon: number) => {
      const route = plannedRouteRef.current;
      const s = sessionRef.current;
      if (!route || !route.geometria || route.geometria.length < 2) return;

      const arrived = route.passos.length > 0 && route.indiceProximaManobra >= route.passos.length;
      if (!arrived && !isRecalculatingRouteRef.current) {
        const distFromRoute = distanceToPlannedRoute(lat, lon, route.geometria);
        if (distFromRoute > ROUTE_DEVIATION_THRESHOLD_M) {
          routeDeviationCountRef.current += 1;
          if (routeDeviationCountRef.current >= ROUTE_DEVIATION_CONFIRMATIONS) {
            routeDeviationCountRef.current = 0;
            isRecalculatingRouteRef.current = true;
            setRecalculatingRoute(true);
            try {
              const newR = await apiRequest<{
                distanciaMetros: number;
                duracaoSegundos: number;
                geometria: [number, number][];
                passos: RouteStep[];
              }>(
                `/api/geo/route?fromLat=${lat}&fromLon=${lon}&toLat=${route.destinoLat}&toLon=${route.destinoLon}`
              );
              const updated: PlannedRoute = {
                ...route,
                origemLat: lat,
                origemLon: lon,
                distanciaMetros: newR.distanciaMetros,
                duracaoSegundos: newR.duracaoSegundos,
                geometria: newR.geometria,
                passos: newR.passos,
                indiceProximaManobra: newR.passos.length > 1 ? 1 : 0,
                recalculadaEm: new Date().toISOString(),
              };
              setPlannedRoute(updated);
              if (s) {
                void apiRequest('/api/route/planned', {
                  method: 'PUT',
                  token: s.token,
                  body: { route: updated },
                }).catch(() => {});
              }
            } catch {
              // ignore transient recalc failure
            } finally {
              isRecalculatingRouteRef.current = false;
              setRecalculatingRoute(false);
            }
            return;
          }
        } else {
          routeDeviationCountRef.current = 0;
        }
      }

      if (route.passos.length > 0) {
        let idx = route.indiceProximaManobra;
        let changed = false;
        while (idx < route.passos.length) {
          const target = route.passos[idx].localizacao;
          if (calculateDistanceMeters(lat, lon, target[0], target[1]) <= MANEUVER_ADVANCE_M) {
            idx += 1;
            changed = true;
          } else {
            break;
          }
        }
        if (changed) {
          const updated = { ...route, indiceProximaManobra: idx };
          setPlannedRoute(updated);
          if (s) {
            void apiRequest('/api/route/planned', {
              method: 'PUT',
              token: s.token,
              body: { route: updated },
            }).catch(() => {});
          }
        }
      }
    },
    []
  );

  // Core GPS Position Processor
  const processNewPosition = useCallback(
    (lat: number, lon: number, rawAccuracy: number | null, rawSpeedMs: number | null) => {
      if (appLocked || !sessionRef.current) return;

      const precisao = rawAccuracy ? Math.round(rawAccuracy) : null;
      const agora = new Date();
      const agoraTs = agora.getTime();
      lastPositionReceivedTsRef.current = agoraTs;

      let velCalcDist = 0;
      let deltaSec: number | null = null;
      let reanchoringAfterGap = false;

      if (lastRawPointRef.current && lastRawTsRef.current) {
        const dist = calculateDistanceMeters(lastRawPointRef.current[0], lastRawPointRef.current[1], lat, lon);
        deltaSec = (agoraTs - lastRawTsRef.current) / 1000;
        reanchoringAfterGap = deltaSec > BACKGROUND_GAP_REANCHOR_SEC;
        const noiseFloor = Math.max(3, precisao || 5);
        if (!reanchoringAfterGap && deltaSec > 0.5 && dist > noiseFloor) {
          velCalcDist = (dist / deltaSec) * 3.6;
        }
      }

      if (reanchoringAfterGap && deltaSec != null) {
        setUiNotice({
          type: 'warn',
          text: `Retomando rastreio após ${Math.round(
            deltaSec
          )}s sem leitura de GPS. Este ponto não conta para excesso de velocidade.`,
        });
      }

      const velRawKmh = rawSpeedMs != null && rawSpeedMs > 0 ? Math.round(rawSpeedMs * 3.6) : null;
      const velDistKmh = Math.round(velCalcDist);

      let vel =
        velRawKmh != null && velDistKmh < 5 && velRawKmh > 30
          ? velDistKmh
          : velRawKmh != null
            ? velRawKmh
            : velDistKmh;

      let glitchDiscarded = false;
      if (vel > MAX_PLAUSIBLE_KMH) {
        vel = lastValidSpeedRef.current;
        glitchDiscarded = true;
      }
      lastValidSpeedRef.current = vel;
      lastRawTsRef.current = agoraTs;

      // Bearing rotation
      if (bearingPointRef.current && vel >= 5) {
        bearingAngleRef.current = calculateBearingDegrees(
          bearingPointRef.current[0],
          bearingPointRef.current[1],
          lat,
          lon
        );
      }
      bearingPointRef.current = [lat, lon];
      setBearingDegrees(bearingAngleRef.current);
      setCurrentPosition([lat, lon]);
      setAccuracyMeters(precisao);
      setDrivenPath((prev) => [...prev.slice(-1999), [lat, lon]]);

      if (plannedRouteRef.current) {
        void updateRouteProgress(lat, lon);
      }

      // Weather fetch every 5 minutes
      if (!isFetchingTempRef.current && agoraTs - lastTempFetchTsRef.current >= 300_000) {
        isFetchingTempRef.current = true;
        lastTempFetchTsRef.current = agoraTs;
        apiRequest<{ temperature: number | null; apparentTemperature: number | null }>(
          `/api/geo/weather?lat=${lat}&lon=${lon}`
        )
          .then((wx) => {
            if (wx.temperature != null) {
              const appStr =
                wx.apparentTemperature != null ? ` (sensação ${wx.apparentTemperature.toFixed(1)}°C)` : '';
              setTelemetryView((prev) => ({
                ...prev,
                temperatura: `${wx.temperature!.toFixed(1)} °C${appStr}`,
              }));
            }
          })
          .catch(() => {})
          .finally(() => {
            isFetchingTempRef.current = false;
          });
      }

      // Movement & Speeding confirmation
      if (vel >= 5) {
        slowMoveCounterRef.current += 1;
      } else {
        slowMoveCounterRef.current = 0;
      }
      const isMoving = vel >= 15 || slowMoveCounterRef.current >= SLOW_MOVE_CONFIRMATIONS;
      const distStopCenter = stopCenterRef.current
        ? calculateDistanceMeters(stopCenterRef.current[0], stopCenterRef.current[1], lat, lon)
        : 0;
      const speedLimit =
        viaStateRef.current.limiteVelocidade ||
        (viaStateRef.current.tipo === 'rodovia' ? SPEED_LIMIT_HIGHWAY : SPEED_LIMIT_URBAN);

      let situacao: TelemetryRecord['status'] = 'PARADO';
      let startedStopNow = false;
      let startedSpeedingNow = false;

      if (isMoving) {
        const nearStop = stopCenterRef.current && distStopCenter <= 50;
        const goodPrecision = precisao == null || precisao <= MAX_ACCEPTABLE_ACCURACY_M;
        const realSpeeding = vel > speedLimit && !nearStop && goodPrecision && !reanchoringAfterGap;

        situacao = realSpeeding ? 'VELOCIDADE ACIMA DO LIMITE' : 'EM MOVIMENTO';
        if (realSpeeding) {
          speedingCounterRef.current += 1;
          if (!speedingRecordedRef.current && speedingCounterRef.current >= 2) {
            startedSpeedingNow = true;
            speedingRecordedRef.current = true;
          }
        } else {
          speedingRecordedRef.current = false;
          speedingCounterRef.current = 0;
        }

        // Close previous stop record duration if any
        if (lastStopRecordIdRef.current && stopStartTsRef.current && sessionRef.current) {
          const finalDur = formatStopDuration((agoraTs - stopStartTsRef.current) / 1000);
          void apiRequest('/api/telemetry/sync', {
            method: 'POST',
            token: sessionRef.current.token,
            body: {
              deviceId,
              stopUpdate: {
                id: lastStopRecordIdRef.current,
                tempoParado: finalDur,
                horaFinalParada: agora.toLocaleTimeString('pt-BR'),
              },
            },
          }).catch(() => {});
        }
        stopStartTsRef.current = null;
        stopInitialSavedRef.current = false;
        lastStopRecordIdRef.current = null;
        stopCenterRef.current = null;
      } else {
        situacao = 'PARADO';
        speedingRecordedRef.current = false;
        speedingCounterRef.current = 0;
        if (!stopStartTsRef.current) stopStartTsRef.current = agoraTs;
        if (!stopCenterRef.current) stopCenterRef.current = [lat, lon];
        if (!stopInitialSavedRef.current) {
          startedStopNow = true;
          stopInitialSavedRef.current = true;
        }
      }

      const stopFormatted =
        situacao === 'PARADO' && stopStartTsRef.current
          ? formatStopDuration((agoraTs - stopStartTsRef.current) / 1000)
          : '00:00:00';

      setTelemetryView((prev) => ({
        ...prev,
        status: situacao,
        limiteVia: speedLimit,
        velocidade: vel,
        precisao,
        tempoParado: stopFormatted,
        coords: `${lat.toFixed(6)}, ${lon.toFixed(6)}`,
        data: agora.toLocaleDateString('pt-BR'),
        hora: agora.toLocaleTimeString('pt-BR'),
        velRaw: velRawKmh != null ? `${velRawKmh} km/h` : 'sem dado (null)',
        velDist: `${velDistKmh} km/h`,
        velFinal: `${vel} km/h`,
        emMovimento: isMoving ? 'SIM' : 'NÃO',
        distCentroParada: stopCenterRef.current ? `${Math.round(distStopCenter)} m` : 'sem parada fixa ainda',
        glitch: glitchDiscarded
          ? 'SIM (leitura descartada)'
          : reanchoringAfterGap
            ? 'não (reancorado após pausa)'
            : 'não',
      }));

      // Highway odometer km update
      let kmChanged = false;
      if (
        !glitchDiscarded &&
        lastRawPointRef.current &&
        viaStateRef.current.tipo === 'rodovia' &&
        !updatingHighwayKmRef.current
      ) {
        const delta = calculateDistanceMeters(lastRawPointRef.current[0], lastRawPointRef.current[1], lat, lon);
        if (delta > 2 && delta < 500) viaStateRef.current.odometroM += delta;
        const estimatedKm = viaStateRef.current.kmBase + Math.floor(viaStateRef.current.odometroM / 1000);
        if (viaStateRef.current.kmSincronizado === null) {
          if (Date.now() - lastUnknownKmTryRef.current > 30000) {
            lastUnknownKmTryRef.current = Date.now();
            kmChanged = true;
          }
        } else if (estimatedKm !== viaStateRef.current.kmSincronizado) {
          kmChanged = true;
        }
      }

      lastRawPointRef.current = [lat, lon];

      if (startedStopNow) {
        const capturedStart = stopStartTsRef.current;
        window.setTimeout(() => {
          if (stopStartTsRef.current !== capturedStart) return;
          apiRequest<{
            rua: string | null;
            numero: string | null;
            bairro: string | null;
            cidade: string | null;
            estado: string | null;
            tipoVia: 'rua' | 'rodovia';
          }>(`/api/geo/reverse?lat=${lat}&lon=${lon}`)
            .then((geo) => {
              if (stopStartTsRef.current !== capturedStart) return;
              const ruaFinal = geo.numero && geo.rua && geo.tipoVia !== 'rodovia' ? `${geo.rua}, ${geo.numero}` : geo.rua;
              enqueueAndSyncRecord(
                lat,
                lon,
                situacao,
                vel,
                precisao,
                agora,
                {
                  rua: ruaFinal || viaStateRef.current.nome,
                  bairro: geo.bairro,
                  cidade: geo.cidade,
                  estado: geo.estado,
                  tipoVia: geo.tipoVia || viaStateRef.current.tipo || 'rua',
                  km: viaStateRef.current.kmSincronizado,
                },
                'inicio_parada'
              );
            })
            .catch(() => {});
        }, 60000);
      } else if (startedSpeedingNow) {
        apiRequest<{
          rua: string | null;
          numero: string | null;
          bairro: string | null;
          cidade: string | null;
          estado: string | null;
          tipoVia: 'rua' | 'rodovia';
        }>(`/api/geo/reverse?lat=${lat}&lon=${lon}`)
          .then((geo) => {
            const ruaFinal = geo.numero && geo.rua && geo.tipoVia !== 'rodovia' ? `${geo.rua}, ${geo.numero}` : geo.rua;
            enqueueAndSyncRecord(
              lat,
              lon,
              situacao,
              vel,
              precisao,
              agora,
              {
                rua: ruaFinal || viaStateRef.current.nome,
                bairro: geo.bairro,
                cidade: geo.cidade,
                estado: geo.estado,
                tipoVia: geo.tipoVia || viaStateRef.current.tipo || 'rua',
                km: viaStateRef.current.kmSincronizado,
                limiteVia: speedLimit,
              },
              'excesso_velocidade'
            );
          })
          .catch(() => {});
      } else if (kmChanged) {
        updatingHighwayKmRef.current = true;
        apiRequest<{ elements: Array<{ lat: number; lon: number; tags: Record<string, string> }> }>(
          `/api/geo/milestones?lat=${lat}&lon=${lon}`
        )
          .then((ms) => {
            const kmOficial = findNearestHighwayKm(lat, lon, viaStateRef.current.nome, ms.elements);
            let kmFinal: number | null = null;
            let fonte: 'oficial' | 'estimado' | 'desconhecido' = 'desconhecido';
            if (kmOficial !== null) {
              kmFinal = Math.round(kmOficial);
              fonte = 'oficial';
            } else if (viaStateRef.current.kmSincronizado !== null) {
              kmFinal = viaStateRef.current.kmBase + Math.round(viaStateRef.current.odometroM / 1000);
              fonte = 'estimado';
            }
            viaStateRef.current.kmBase = kmFinal ?? 0;
            viaStateRef.current.odometroM = 0;
            viaStateRef.current.kmSincronizado = kmFinal;
            enqueueAndSyncRecord(
              lat,
              lon,
              situacao,
              vel,
              precisao,
              agora,
              {
                rua: viaStateRef.current.nome,
                bairro: null,
                cidade: null,
                estado: null,
                tipoVia: 'rodovia',
                km: kmFinal,
                fonteKm: fonte,
              },
              'km_rodovia'
            );
          })
          .finally(() => {
            updatingHighwayKmRef.current = false;
          });
      } else {
        void flushSyncQueue({
          lat,
          lon,
          velocidade: situacao === 'PARADO' ? 0 : vel,
          status: situacao,
          hora: agora.toLocaleTimeString('pt-BR'),
          data: agora.toLocaleDateString('pt-BR'),
          tempoParado: stopFormatted,
          rua: viaStateRef.current.nome || '—',
          bairro: '—',
          cidade: '—',
          estado: '—',
        });
      }

      // Enqueue reverse geocoding
      const checkThreshold = viaStateRef.current.tipo === 'rodovia' ? 300 : 60;
      const distCheck = lastCheckedAddressPointRef.current
        ? calculateDistanceMeters(lastCheckedAddressPointRef.current[0], lastCheckedAddressPointRef.current[1], lat, lon)
        : Infinity;
      if (distCheck >= checkThreshold && (precisao == null || precisao <= MAX_ACCEPTABLE_ACCURACY_M)) {
        lastCheckedAddressPointRef.current = [lat, lon];
        if (!geocodeQueueRef.current.some((p) => calculateDistanceMeters(p.lat, p.lon, lat, lon) < 20)) {
          geocodeQueueRef.current.push({
            id: `${agoraTs}_${Math.random().toString(36).slice(2, 6)}`,
            lat,
            lon,
            ts: agoraTs,
            velocidadeNoMomento: vel,
            statusNoMomento: situacao,
            precisaoNoMomento: precisao,
            tentativas: 0,
          });
          void processGeocodeQueue();
        }
      }
    },
    [appLocked, deviceId, enqueueAndSyncRecord, flushSyncQueue, processGeocodeQueue, updateRouteProgress]
  );

  // Real browser Geolocation watch
  useEffect(() => {
    if (!session || appLocked || demoRunning) return;
    if (!navigator.geolocation) {
      setUiNotice({ type: 'warn', text: 'Geolocalização não suportada neste navegador. Use o Simulador de Trajeto para testar.' });
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        processNewPosition(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.accuracy,
          pos.coords.speed
        );
      },
      (err) => {
        if (err.code === 1) {
          setUiNotice({
            type: 'warn',
            text: 'Permissão de GPS negada pelo navegador. Você pode ativar o Simulador de Trajeto para demonstração.',
          });
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [session, appLocked, demoRunning, processNewPosition]);

  // Optional Demo Route Simulator for desktop evaluation / sales pitch
  useEffect(() => {
    if (!demoRunning || !session || appLocked) return;
    let idx = 0;
    const emitStep = () => {
      const routePts = plannedRouteRef.current?.geometria;
      if (routePts && routePts.length > 2) {
        const pt = routePts[idx % routePts.length];
        processNewPosition(pt[0], pt[1], 8, 12.5);
        idx += 1;
        return;
      }
      const wp = DEMO_PATH_WAYPOINTS[idx % DEMO_PATH_WAYPOINTS.length];
      processNewPosition(wp.lat, wp.lon, 9, wp.speedMs);
      idx += 1;
    };
    emitStep();
    const id = window.setInterval(emitStep, 2000);
    return () => window.clearInterval(id);
  }, [demoRunning, session, appLocked, processNewPosition]);

  // 1-second stop timer & diagnostic age ticker
  useEffect(() => {
    const id = window.setInterval(() => {
      setTelemetryView((prev) => {
        const stopStr =
          prev.status === 'PARADO' && stopStartTsRef.current
            ? formatStopDuration((Date.now() - stopStartTsRef.current) / 1000)
            : '00:00:00';
        const ageStr = lastPositionReceivedTsRef.current
          ? `${Math.floor((Date.now() - lastPositionReceivedTsRef.current) / 1000)}s atrás`
          : 'nenhuma leitura ainda';
        if (prev.tempoParado === stopStr && prev.ultimaPosicaoHa === ageStr) return prev;
        return { ...prev, tempoParado: stopStr, ultimaPosicaoHa: ageStr };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Periodic pulse point (every 15s while moving) + queue retry
  useEffect(() => {
    if (!session || appLocked) return;
    const id = window.setInterval(() => {
      if (pendingSyncQueueRef.current.length > 0) {
        void flushSyncQueue();
      }
      const nowTs = Date.now();
      if (
        currentPosition &&
        companyStateRef.current &&
        companyStateRef.current.vehicles.some((v) => !v.suspenso) &&
        telemetryView.status !== 'PARADO' &&
        nowTs - lastPulseTsRef.current >= 15000
      ) {
        lastPulseTsRef.current = nowTs;
        enqueueAndSyncRecord(
          currentPosition[0],
          currentPosition[1],
          telemetryView.status,
          telemetryView.velocidade,
          telemetryView.precisao,
          new Date(),
          {
            rua: telemetryView.rua,
            bairro: telemetryView.bairro,
            cidade: telemetryView.cidade,
            estado: telemetryView.estado,
            tipoVia: viaStateRef.current.tipo || 'rua',
            km: viaStateRef.current.kmSincronizado,
          },
          'pulso'
        );
      }
    }, 6000);
    return () => window.clearInterval(id);
  }, [session, appLocked, currentPosition, telemetryView, flushSyncQueue, enqueueAndSyncRecord]);

  async function handleAddVehicle(e: React.FormEvent) {
    e.preventDefault();
    if (!session) return;
    const name = vehicleInput.trim().toUpperCase();
    if (!name) {
      setUiNotice({ type: 'error', text: 'Digite um nome antes de adicionar.' });
      return;
    }
    try {
      await apiRequest('/api/vehicles', {
        method: 'POST',
        token: session.token,
        body: { name, group: activeMode },
      });
      setVehicleInput('');
      setUiNotice(null);
      await refreshCompanyState();
    } catch (err) {
      setUiNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erro ao adicionar.' });
    }
  }

  async function handleConfirmDeleteVehicle() {
    if (!session || !confirmRemoveVehicle) return;
    try {
      await apiRequest(`/api/vehicles/${encodeURIComponent(confirmRemoveVehicle)}`, {
        method: 'DELETE',
        token: session.token,
      });
      setConfirmRemoveVehicle(null);
      await refreshCompanyState();
    } catch (err) {
      setUiNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erro ao remover.' });
      setConfirmRemoveVehicle(null);
    }
  }

  async function handleSetPlannedRoute(route: PlannedRoute | null) {
    setPlannedRoute(route);
    if (!session) return;
    try {
      await apiRequest('/api/route/planned', {
        method: 'PUT',
        token: session.token,
        body: { route },
      });
    } catch {
      // ignore
    }
  }

  async function handleTriggerSos() {
    if (!session) return;
    setSosSending(true);
    try {
      const addr =
        telemetryView.rua !== '—'
          ? `${telemetryView.rua}${telemetryView.cidade !== '—' ? ` - ${telemetryView.cidade}` : ''}`
          : 'Localização pendente';
      await apiRequest('/api/sos', {
        method: 'POST',
        token: session.token,
        body: {
          senderName:
            companyState?.vehicles.find((v) => v.group === activeMode)?.name || session.user.companyName,
          deviceId,
          lat: currentPosition ? currentPosition[0] : null,
          lon: currentPosition ? currentPosition[1] : null,
          endereco: addr,
        },
      });
      setUiNotice({
        type: 'info',
        text: 'Alerta SOS enviado para a central e contatos da empresa.',
      });
      await refreshCompanyState();
    } catch (err) {
      setUiNotice({ type: 'error', text: err instanceof Error ? err.message : 'Erro ao enviar SOS.' });
    } finally {
      setSosSending(false);
    }
  }

  async function handleResolveSos(id: string) {
    if (!session) return;
    try {
      await apiRequest(`/api/sos/${encodeURIComponent(id)}/resolve`, {
        method: 'POST',
        token: session.token,
      });
      await refreshCompanyState();
    } catch {
      // ignore
    }
  }

  async function handleTestAddressService() {
    setDiagTestResult('Testando conexão com serviço de endereço...');
    try {
      const res = await apiRequest<Record<string, unknown>>('/api/geo/reverse?lat=-29.6133&lon=-52.1919');
      setDiagTestResult(`Serviço ativo: ${res.rawDisplayName || res.cidade || 'Resposta OK'}`);
    } catch (err) {
      setDiagTestResult(`Falha na consulta: ${err instanceof Error ? err.message : 'Erro'}`);
    }
  }

  // Render Admin Panel if selected
  if (showAdminView) {
    return (
      <AdminPanel
        adminToken={adminToken}
        onAdminAuthenticated={(tok) => setAdminToken(tok)}
        onAdminLogout={() => setAdminToken(null)}
        onBack={() => setShowAdminView(false)}
      />
    );
  }

  // Render Login / Signup Gate if unauthenticated
  if (!session) {
    return (
      <AuthGateModal
        onAuthenticated={(s) => setSession(s)}
        onOpenAdmin={() => setShowAdminView(true)}
      />
    );
  }

  // Render Suspended Account Lock Screen
  if (lockState.suspended && companyState) {
    const whatsLink = `https://wa.me/${companyState.supportWhatsapp}?text=${encodeURIComponent(
      `Olá! Minha conta (${companyState.companyId}) está com acesso suspenso no Everton GPS e gostaria de regularizar.`
    )}`;
    return (
      <div className="min-h-screen bg-[#0B111B] text-[#E6EDF7] flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-sm w-full bg-[#111927] border border-rose-500/35 rounded-2xl p-6 space-y-4">
          <div className="w-14 h-14 mx-auto rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
            <Ban className="w-7 h-7" />
          </div>
          <h1 className="font-display text-lg font-bold text-white">Acesso suspenso</h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            O período de teste ou assinatura da conta <span className="text-white font-medium">{companyState.nome}</span>{' '}
            expirou ou foi suspenso. Regularize para retomar o rastreamento.
          </p>
          <a
            href={whatsLink}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04120E] font-display font-bold text-xs py-3 px-4"
          >
            <span>Falar com o suporte</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button
            type="button"
            onClick={() => {
              setSession(null);
              setCompanyState(null);
            }}
            className="w-full rounded-lg border border-white/10 py-2.5 text-xs text-slate-400 hover:text-white"
          >
            Sair da conta
          </button>
        </div>
      </div>
    );
  }

  // Render Device / All-Vehicles Lock Screen
  if ((lockState.deviceBlocked || lockState.allVehiclesSuspended) && companyState) {
    const isAllVehicles = !lockState.deviceBlocked && lockState.allVehiclesSuspended;
    const isDenied =
      companyState.device.status === 'negado' || companyState.device.status === 'revogado';
    const whatsLink = `https://wa.me/${companyState.supportWhatsapp}?text=${encodeURIComponent(
      `Olá! Preciso liberar um aparelho no Everton GPS.\n\nID empresa: ${companyState.companyId}\nCódigo do aparelho: ${deviceId}\nModelo: ${deviceModel}`
    )}`;
    return (
      <div className="min-h-screen bg-[#0B111B] text-[#E6EDF7] flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-sm w-full bg-[#111927] border border-amber-500/35 rounded-2xl p-6 space-y-4">
          <div className="w-14 h-14 mx-auto rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
            <Smartphone className="w-7 h-7" />
          </div>
          <h1 className="font-display text-lg font-bold text-white">
            {isAllVehicles
              ? 'Veículos suspensos'
              : isDenied
                ? 'Aparelho não autorizado'
                : 'Aguardando liberação'}
          </h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            {isAllVehicles
              ? 'Todos os veículos cadastrados foram suspensos pelo administrador.'
              : isDenied
                ? 'Este aparelho não está autorizado a acessar esta conta. Fale com o suporte.'
                : 'Este aparelho ainda não foi autorizado nesta conta. Assim que o administrador aprovar no Painel de Clientes, o rastreamento inicia automaticamente.'}
          </p>
          <div className="font-mono text-[11px] text-slate-400 bg-[#162032] rounded-lg px-3 py-2 break-all">
            Aparelho: {deviceId}
          </div>
          <a
            href={whatsLink}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04120E] font-display font-bold text-xs py-3 px-4"
          >
            <span>Falar com o suporte</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowAdminView(true)}
              className="flex-1 rounded-lg border border-white/10 py-2.5 text-xs text-slate-300 hover:text-white"
            >
              Painel Admin
            </button>
            <button
              type="button"
              onClick={() => {
                setSession(null);
                setCompanyState(null);
              }}
              className="flex-1 rounded-lg border border-white/10 py-2.5 text-xs text-slate-400 hover:text-white"
            >
              Sair
            </button>
          </div>
        </div>
      </div>
    );
  }

  const markerColor =
    telemetryView.status === 'VELOCIDADE ACIMA DO LIMITE'
      ? '#ff4d6d'
      : telemetryView.status === 'EM MOVIMENTO'
        ? '#00e0a8'
        : '#ffb020';

  const modeVehicles = (companyState?.vehicles || []).filter((v) => v.group === activeMode);
  const canSwitchModes = companyState?.testeTipo === 'combo';
  const defaultRadioName =
    modeVehicles[0]?.name || session.user.email.split('@')[0] || 'Operador';

  return (
    <div className="min-h-screen bg-[#0B111B] text-[#E6EDF7] flex flex-col">
      {/* Top Bar Contract: Brand — 4 Single-line Nav Links — 1 Primary Action */}
      <header className="border-b border-white/10 bg-[#111927] sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('operacao')}
            className="font-display font-bold text-base tracking-tight text-white whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <Navigation className="w-4 h-4 text-emerald-400" />
            <span>Everton GPS</span>
          </button>

          <nav className="flex items-center gap-5 sm:gap-7 text-xs sm:text-sm font-medium text-slate-400 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('operacao')}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors ${
                activeTab === 'operacao' ? 'text-white border-b border-emerald-400' : 'hover:text-white'
              }`}
            >
              Mapa e Frota
            </button>
            <button
              type="button"
              onClick={() => setRadioOpen(true)}
              className="whitespace-nowrap shrink-0 py-1 hover:text-white transition-colors"
            >
              Rádio{radioUnread > 0 ? ` (${radioUnread})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('planos')}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors ${
                activeTab === 'planos' ? 'text-white border-b border-emerald-400' : 'hover:text-white'
              }`}
            >
              Planos
            </button>
            <button
              type="button"
              onClick={() => setShowAdminView(true)}
              className="whitespace-nowrap shrink-0 py-1 hover:text-white transition-colors"
            >
              Painel Admin
            </button>
          </nav>

          <button
            type="button"
            onClick={() => {
              setSession(null);
              setCompanyState(null);
              setDemoRunning(false);
            }}
            className="rounded-lg bg-[#162032] hover:bg-white/10 border border-white/10 px-3.5 py-1.5 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 transition-colors"
          >
            Sair
          </button>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 space-y-5 flex-1">
        {/* Clean Unboxed Account Strip + Mode Switch + SOS Panic */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-white/10">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="font-medium text-white">{companyState?.nome || session.user.companyName}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{session.user.companyId}</span>
            {lockState.countdownText && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-sky-400">{lockState.countdownText}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className={isOnline && syncOk ? 'text-emerald-400' : 'text-amber-400'}>
              {!isOnline
                ? `Offline (${pendingQueueCount} pendentes)`
                : pendingQueueCount > 0
                  ? `Sincronizando (${pendingQueueCount} pendentes)`
                  : 'Sincronizado'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canSwitchModes && (
              <div className="inline-flex rounded-lg bg-[#111927] border border-white/10 p-0.5">
                <button
                  type="button"
                  onClick={() => setActiveMode('frota')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    activeMode === 'frota'
                      ? 'bg-emerald-500 text-[#04120E]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Truck className="w-3.5 h-3.5" />
                  <span>Frota</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMode('familia')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    activeMode === 'familia'
                      ? 'bg-emerald-500 text-[#04120E]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Família</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleTriggerSos()}
              disabled={sosSending}
              className="rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-display font-bold text-xs px-3.5 py-2 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <AlertOctagon className="w-3.5 h-3.5" />
              <span>{sosSending ? 'Enviando SOS...' : 'Enviar SOS'}</span>
            </button>
          </div>
        </div>

        {/* Active SOS Alerts for this company */}
        {companyState && companyState.activeSos.length > 0 && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-rose-200">
              <ShieldAlert className="w-4 h-4 text-rose-400" />
              <span>Alerta SOS Ativo nesta conta</span>
            </div>
            {companyState.activeSos.map((al) => (
              <div
                key={al.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-[#111927] border border-rose-500/25 rounded-lg p-3"
              >
                <div>
                  <span className="font-semibold text-white">{al.senderName}</span>
                  <span className="text-slate-400"> · {al.endereco}</span>
                  <span className="text-slate-500 font-mono ml-2">
                    {new Date(al.createdAt).toLocaleTimeString('pt-BR')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleResolveSos(al.id)}
                  className="rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 px-3 py-1.5 font-medium self-start sm:self-auto"
                >
                  Marcar como resolvido
                </button>
              </div>
            ))}
          </div>
        )}

        {uiNotice && (
          <div
            className={`rounded-lg border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
              uiNotice.type === 'error'
                ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                : uiNotice.type === 'warn'
                  ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
            }`}
          >
            <span>{uiNotice.text}</span>
            <button
              type="button"
              onClick={() => setUiNotice(null)}
              className="text-current opacity-75 hover:opacity-100 font-medium"
            >
              Fechar
            </button>
          </div>
        )}

        {activeTab === 'planos' ? (
          <PlansSection token={session.token} currentPlanId={companyState?.planoContratado || null} />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Primary Map & Route Column */}
            <div className="lg:col-span-7 space-y-4">
              <FleetMap
                position={currentPosition}
                accuracyMeters={accuracyMeters}
                bearingDegrees={bearingDegrees}
                statusColor={markerColor}
                drivenPath={drivenPath}
                plannedPath={plannedRoute?.geometria || []}
              />

              {/* Action Toolbar */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDemoRunning((d) => !d)}
                  className={`rounded-lg border px-3.5 py-2.5 text-xs font-display font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    demoRunning
                      ? 'bg-amber-500 text-[#0B111B] border-amber-400'
                      : 'bg-[#111927] border-white/10 text-slate-200 hover:bg-[#162032]'
                  }`}
                >
                  {demoRunning ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{demoRunning ? 'Parar Simulador Demo' : 'Simular Trajeto (Demo)'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void processGeocodeQueue();
                    void flushSyncQueue();
                  }}
                  className="rounded-lg bg-sky-500 hover:bg-sky-400 text-[#04141F] font-display font-bold text-xs px-4 py-2.5 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Forçar Sincronização</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (localRecords.length === 0) {
                      setUiNotice({ type: 'warn', text: 'Ainda não há pontos gravados para exportar.' });
                      return;
                    }
                    downloadTelemetryCsv(localRecords);
                  }}
                  className="rounded-lg bg-[#111927] hover:bg-[#162032] border border-white/10 text-slate-200 font-display font-semibold text-xs px-3.5 py-2.5 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Exportar Rota (CSV)</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleTestAddressService()}
                  className="rounded-lg bg-[#111927] hover:bg-[#162032] border border-white/10 text-slate-300 font-medium text-xs px-3.5 py-2.5 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>Testar Endereço</span>
                </button>
              </div>

              {diagTestResult && (
                <div className="rounded-lg bg-[#111927] border border-white/10 px-3.5 py-2.5 text-xs text-slate-300">
                  {diagTestResult}
                </div>
              )}

              <RoutePlannerCard
                currentPosition={currentPosition}
                plannedRoute={plannedRoute}
                recalculating={recalculatingRoute}
                onSetRoute={(r) => void handleSetPlannedRoute(r)}
                onError={(msg) => setUiNotice({ type: 'error', text: msg })}
              />
            </div>

            {/* Right Column: Fleet List + Live Telemetry + Diagnostics */}
            <div className="lg:col-span-5 space-y-4">
              {/* Fleet / Family Members Manager */}
              <section className="bg-[#111927] border border-white/10 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-white">
                    {activeMode === 'familia'
                      ? 'Membros da Família Monitorados'
                      : 'Veículos Monitorados neste Aparelho'}
                  </h3>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {modeVehicles.length}
                  </span>
                </div>

                <form onSubmit={handleAddVehicle} className="flex gap-2">
                  <input
                    type="text"
                    value={vehicleInput}
                    onChange={(e) => setVehicleInput(e.target.value)}
                    placeholder={
                      activeMode === 'familia' ? 'Ex: MARIA, JOÃO' : 'Ex: NISSAN ISA, FIAT UNO'
                    }
                    className="flex-1 min-w-0 rounded-lg bg-[#162032] border border-white/10 px-3.5 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04120E] font-display font-bold text-xs px-4 py-2 flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Adicionar</span>
                  </button>
                </form>

                {modeVehicles.length === 0 ? (
                  <p className="text-xs text-slate-400 py-1">
                    {activeMode === 'familia'
                      ? 'Nenhum familiar adicionado ainda. Cadastre acima para iniciar o monitoramento.'
                      : 'Nenhum veículo adicionado ainda. Cadastre a placa ou apelido acima.'}
                  </p>
                ) : (
                  <div className="divide-y divide-white/5 border border-white/10 rounded-lg bg-[#0e1522]">
                    {modeVehicles.map((v) => (
                      <div
                        key={v.name}
                        className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-semibold text-white truncate">{v.name}</span>
                          {v.suspenso && <span className="text-rose-400 font-medium">(Suspenso)</span>}
                        </div>
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveVehicle(v.name)}
                          aria-label={`Remover ${v.name}`}
                          className="p-1.5 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Live Telemetry Card */}
              <section className="bg-[#111927] border border-white/10 rounded-xl p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-display text-sm font-semibold text-white">Última Telemetria Gerada</h3>
                  <span
                    className={`font-display text-xs font-bold px-2.5 py-1 rounded ${
                      telemetryView.status === 'VELOCIDADE ACIMA DO LIMITE'
                        ? 'bg-rose-500/15 text-rose-300'
                        : telemetryView.status === 'EM MOVIMENTO'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {telemetryView.status}
                  </span>
                </div>

                <div className="divide-y divide-white/5 text-xs">
                  {[
                    ['Limite da Via', `${telemetryView.limiteVia} km/h`],
                    ['Velocidade', `${telemetryView.velocidade} km/h`],
                    ['Precisão GPS', telemetryView.precisao ? `± ${telemetryView.precisao} m` : '—'],
                    ['Tempo de Parada', telemetryView.tempoParado],
                    ['Coordenadas', telemetryView.coords],
                    ['Rua / Rodovia', telemetryView.rua],
                    ['Bairro', telemetryView.bairro],
                    ['Cidade', telemetryView.cidade],
                    ['Estado (UF)', telemetryView.estado],
                    ['Data', telemetryView.data],
                    ['Horário do último ponto', telemetryView.hora],
                    ['Temperatura no local', telemetryView.temperatura],
                  ].map(([label, value]) => (
                    <div key={label} className="py-2.5 flex items-center justify-between gap-4">
                      <span className="text-slate-400 shrink-0">{label}</span>
                      <span className="font-mono tabular-nums text-white text-right truncate">{value}</span>
                    </div>
                  ))}
                </div>
              </section>

              {/* Raw Diagnostics Card */}
              <section className="bg-[#111927] border border-white/10 rounded-xl p-4">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="font-display text-sm font-semibold text-white">
                    Diagnóstico de Leituras Brutas
                  </h3>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                    {localRecords.length} pontos
                  </span>
                </div>

                <div className="divide-y divide-white/5 text-xs">
                  {[
                    ['Vel. bruta do GPS (Doppler)', telemetryView.velRaw],
                    ['Vel. calc. por distância', telemetryView.velDist],
                    ['Vel. final usada', telemetryView.velFinal],
                    ['Considerado em movimento?', telemetryView.emMovimento],
                    ['Distância até centro da parada', telemetryView.distCentroParada],
                    ['Leitura descartada (glitch)?', telemetryView.glitch],
                    ['Última posição de GPS há', telemetryView.ultimaPosicaoHa],
                  ].map(([label, value]) => (
                    <div key={label} className="py-2 flex items-center justify-between gap-4">
                      <span className="text-slate-400 shrink-0">{label}</span>
                      <span className="font-mono tabular-nums text-slate-200 text-right truncate">
                        {value}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </div>
        )}
      </main>

      {/* Floating PTT Radio Trigger */}
      <button
        type="button"
        onClick={() => setRadioOpen(true)}
        aria-label="Abrir Rádio"
        className="fixed left-5 bottom-5 z-30 h-14 w-14 rounded-full bg-emerald-500 hover:bg-emerald-400 text-[#04120E] shadow-lg flex items-center justify-center transition-transform active:scale-95"
      >
        <RadioIcon className="w-6 h-6" />
        {radioUnread > 0 && (
          <span className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-rose-600 text-white text-[11px] font-bold flex items-center justify-center">
            {radioUnread > 99 ? '99+' : radioUnread}
          </span>
        )}
      </button>

      {/* Push-to-Talk Radio Modal/Drawer */}
      <RadioPanel
        token={session.token}
        deviceId={deviceId}
        channel={activeMode}
        defaultDisplayName={defaultRadioName}
        onJumpToPlans={() => setActiveTab('planos')}
        onUnreadCountChange={setRadioUnread}
        isOpen={radioOpen}
        onClose={() => setRadioOpen(false)}
      />

      {/* In-app Vehicle Removal Confirmation Modal */}
      {confirmRemoveVehicle && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#111927] border border-white/15 rounded-xl max-w-xs w-full p-5 space-y-4">
            <h4 className="font-display font-bold text-sm text-white">Remover monitoramento?</h4>
            <p className="text-xs text-slate-400">
              Tem certeza que deseja remover <span className="text-white font-semibold">{confirmRemoveVehicle}</span>{' '}
              deste aparelho?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmRemoveVehicle(null)}
                className="flex-1 rounded-lg bg-[#162032] border border-white/10 py-2 text-xs text-slate-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteVehicle()}
                className="flex-1 rounded-lg bg-rose-600 hover:bg-rose-500 py-2 text-xs font-bold text-white"
              >
                Remover
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
