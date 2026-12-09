export type TesteTipo = 'familia' | 'frota' | 'combo';
export type AppMode = 'frota' | 'familia';
export type CompanyStatus = 'trial' | 'ativo' | 'suspenso';
export type DeviceStatus = 'aprovado' | 'pendente' | 'negado' | 'revogado';

export interface UserSession {
  token: string;
  user: {
    uid: string;
    email: string;
    companyId: string;
    companyName: string;
  };
}

export interface RouteStep {
  instrucao: string;
  icone: string;
  distanciaMetros: number;
  localizacao: [number, number];
}

export interface PlannedRoute {
  destino: string;
  destinoLat: number;
  destinoLon: number;
  origemLat: number;
  origemLon: number;
  distanciaMetros: number;
  duracaoSegundos: number;
  geometria: [number, number][];
  passos: RouteStep[];
  indiceProximaManobra: number;
  criadoEm: string;
  recalculadaEm?: string;
}

export interface TelemetryRecord {
  id: string;
  vID?: string;
  empresaId?: string;
  lat: number;
  lon: number;
  velocidade: number;
  status: 'PARADO' | 'EM MOVIMENTO' | 'VELOCIDADE ACIMA DO LIMITE';
  tempoParado: string;
  hora: string;
  data: string;
  precisao: number | null;
  precisaoBaixa: boolean;
  rua: string;
  bairro: string;
  cidade: string;
  estado: string;
  endereco: string;
  tipoVia: 'rua' | 'rodovia';
  motivo: string;
  fonteKm?: 'oficial' | 'estimado' | 'desconhecido' | null;
  limiteVia?: number | null;
  excessoKmh?: number | null;
  horaFinalParada?: string;
}

export interface VehicleEntry {
  name: string;
  group: AppMode;
  suspenso: boolean;
  atual?: {
    lat: number;
    lon: number;
    velocidade: number;
    status: string;
    hora: string;
    data: string;
    tempoParado: string;
    rua: string;
    bairro: string;
    cidade: string;
    estado: string;
    grupo?: AppMode;
  };
}

export interface DeviceRecord {
  deviceId: string;
  nome: string;
  modelo: string;
  veiculos: string;
  solicitadoEm: string;
  status: DeviceStatus;
  aprovadoEm?: string;
  aprovadoPor?: string;
}

export interface SosAlert {
  id: string;
  companyId: string;
  companyName: string;
  senderName: string;
  deviceId: string;
  lat: number | null;
  lon: number | null;
  endereco: string;
  createdAt: string;
  resolved: boolean;
  resolvedAt?: string;
}

export interface SubscriptionOrder {
  id: string;
  companyId: string;
  companyName: string;
  email: string;
  planId: string;
  planName: string;
  quantity: number;
  unitLabel: string;
  monthlyTotal: number;
  createdAt: string;
}

export interface CompanyStateResponse {
  companyId: string;
  nome: string;
  status: CompanyStatus;
  testeTipo: TesteTipo;
  planoContratado: string | null;
  radio: boolean;
  trialExpiraEm: string | null;
  assinaturaExpiraEm: string | null;
  dispositivosLiberados: number | null;
  device: DeviceRecord;
  vehicles: VehicleEntry[];
  rotaPlanejada: PlannedRoute | null;
  activeSos: SosAlert[];
  supportWhatsapp: string;
}

export interface RadioContact {
  deviceId: string;
  nome: string;
  grupo: AppMode;
  ts: number;
}

export interface RadioMessage {
  id: string;
  de: string;
  deId: string;
  ts: number;
  tipo: 'texto' | 'audio';
  texto?: string;
  audio?: string;
  dur?: number;
  para?: string;
  paraNome?: string;
}

export interface RadioStateResponse {
  liberado: boolean;
  channel: AppMode;
  messages: RadioMessage[];
  contacts: RadioContact[];
  receipts: Record<string, Record<string, number>>;
}

export interface PlanDefinition {
  id: string;
  nome: string;
  audience: string;
  descPreco: string;
  desc: string;
  pedeQuantidade: boolean;
  precoUnitario: number;
  precoAdicional: number;
  unidadeLabel: string;
  perguntaQuantidade: string;
  labelQuantidade: string;
  includesRadio: boolean;
  includesFrota: boolean;
  includesFamilia: boolean;
}

export const PLANOS_ASSINATURA: PlanDefinition[] = [
  {
    id: 'frota',
    nome: 'Frota',
    audience: 'Para empresas de transporte e entregas',
    descPreco: 'R$ 16,90 por veículo/mês',
    desc: 'Rastreamento corporativo completo, histórico de rotas, velocidade e paradas.',
    pedeQuantidade: true,
    precoUnitario: 16.9,
    precoAdicional: 0,
    unidadeLabel: 'veículo',
    perguntaQuantidade: 'Quantos veículos vão ser rastreados?',
    labelQuantidade: 'Quantidade de veículos',
    includesRadio: false,
    includesFrota: true,
    includesFamilia: false,
  },
  {
    id: 'familia',
    nome: 'Família',
    audience: 'Para segurança pessoal e familiar',
    descPreco: 'R$ 4,90 por pessoa/mês',
    desc: 'Mapa em tempo real, histórico de trajetos e botão de emergência SOS.',
    pedeQuantidade: true,
    precoUnitario: 4.9,
    precoAdicional: 0,
    unidadeLabel: 'pessoa',
    perguntaQuantidade: 'Quantas pessoas vão usar o app?',
    labelQuantidade: 'Quantidade de pessoas',
    includesRadio: false,
    includesFrota: false,
    includesFamilia: true,
  },
  {
    id: 'combo',
    nome: 'Combo — Frota + Família',
    audience: 'Para gestores que protegem empresa e casa',
    descPreco: 'R$ 18,00 por veículo/mês',
    desc: 'Os dois modos separados no mesmo painel administrativo.',
    pedeQuantidade: true,
    precoUnitario: 18.0,
    precoAdicional: 0,
    unidadeLabel: 'veículo',
    perguntaQuantidade: 'Quantos veículos vão ser rastreados?',
    labelQuantidade: 'Quantidade de veículos',
    includesRadio: false,
    includesFrota: true,
    includesFamilia: true,
  },
  {
    id: 'radio',
    nome: 'Rádio (chat de voz)',
    audience: 'Para comunicação instantânea de equipe',
    descPreco: 'R$ 3,90 por aparelho/mês',
    desc: 'Canal push-to-talk estilo Zello com texto, áudio e recibo de leitura.',
    pedeQuantidade: true,
    precoUnitario: 3.9,
    precoAdicional: 0,
    unidadeLabel: 'aparelho',
    perguntaQuantidade: 'Quantos aparelhos vão usar o rádio?',
    labelQuantidade: 'Quantidade de aparelhos',
    includesRadio: true,
    includesFrota: true,
    includesFamilia: false,
  },
  {
    id: 'completo_empresa',
    nome: 'Completo Empresas — Frota + Rádio',
    audience: 'Para operações logísticas com comunicação direta',
    descPreco: 'R$ 18,90 por veículo/mês',
    desc: 'Telemetria avançada da frota integrada ao rádio de voz e chat.',
    pedeQuantidade: true,
    precoUnitario: 18.9,
    precoAdicional: 0,
    unidadeLabel: 'veículo',
    perguntaQuantidade: 'Quantos veículos vão ser rastreados?',
    labelQuantidade: 'Quantidade de veículos',
    includesRadio: true,
    includesFrota: true,
    includesFamilia: false,
  },
  {
    id: 'completo_familia',
    nome: 'Completo Família — Família + Rádio',
    audience: 'Para famílias conectadas por voz e SOS',
    descPreco: 'R$ 6,90 por pessoa/mês',
    desc: 'Localização familiar, botão SOS e rádio privado da família.',
    pedeQuantidade: true,
    precoUnitario: 6.9,
    precoAdicional: 0,
    unidadeLabel: 'pessoa',
    perguntaQuantidade: 'Quantas pessoas vão usar o app?',
    labelQuantidade: 'Quantidade de pessoas',
    includesRadio: true,
    includesFrota: false,
    includesFamilia: true,
  },
  {
    id: 'completo_tudo',
    nome: 'Completo Tudo — Frota + Família + Rádio',
    audience: 'Para operação total sem restrições',
    descPreco: 'R$ 20,90 por veículo/mês',
    desc: 'Todos os recursos liberados para frota, família e rádio corporativo.',
    pedeQuantidade: true,
    precoUnitario: 20.9,
    precoAdicional: 0,
    unidadeLabel: 'veículo',
    perguntaQuantidade: 'Quantos veículos vão ser rastreados?',
    labelQuantidade: 'Quantidade de veículos',
    includesRadio: true,
    includesFrota: true,
    includesFamilia: true,
  },
];
