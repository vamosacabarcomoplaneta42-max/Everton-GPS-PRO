import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import type {
  AppMode,
  CompanyStatus,
  DeviceRecord,
  DeviceStatus,
  PlannedRoute,
  RadioContact,
  RadioMessage,
  SosAlert,
  SubscriptionOrder,
  TelemetryRecord,
  TesteTipo,
  VehicleEntry,
} from './src/types.ts';
import { PLANOS_ASSINATURA } from './src/types.ts';

dotenv.config();

const PORT = 3000;
const TRIAL_DAYS = 7;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RADIO_VALIDADE_MS = 24 * 60 * 60 * 1000;
const RADIO_MAX_MESSAGES = 20;
const DEFAULT_SUPPORT_WHATSAPP = '5551985803243';

const SIGNING_SECRET = process.env.SESSION_SECRET
  ? Buffer.from(process.env.SESSION_SECRET, 'utf8')
  : crypto.randomBytes(32);

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'everton_gps_store.json');

interface StoredUser {
  uid: string;
  email: string;
  passwordHash: string;
  companyId: string;
  createdAt: string;
}

interface StoredCompany {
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
  telefone?: string;
  dispositivosLiberados: number | null;
  dispositivos: Record<string, DeviceRecord>;
  veiculos: Record<string, VehicleEntry>;
  historico: Record<string, TelemetryRecord[]>;
  rotaPlanejada: PlannedRoute | null;
  chat: {
    frota: {
      mensagens: RadioMessage[];
      contatos: Record<string, RadioContact>;
      recibos: Record<string, Record<string, number>>;
    };
    familia: {
      mensagens: RadioMessage[];
      contatos: Record<string, RadioContact>;
      recibos: Record<string, Record<string, number>>;
    };
  };
}

interface StoreSchema {
  adminPasscodeHash: string | null;
  users: Record<string, StoredUser>; // keyed by normalized email
  companies: Record<string, StoredCompany>;
  sosAlerts: SosAlert[];
  subscriptionOrders: SubscriptionOrder[];
}

function emptyStore(): StoreSchema {
  return {
    adminPasscodeHash: null,
    users: {},
    companies: {},
    sosAlerts: [],
    subscriptionOrders: [],
  };
}

function loadStore(): StoreSchema {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(STORE_PATH)) {
      const initial = emptyStore();
      saveStoreSync(initial);
      return initial;
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoreSchema>;
    return {
      adminPasscodeHash: parsed.adminPasscodeHash ?? null,
      users: parsed.users ?? {},
      companies: parsed.companies ?? {},
      sosAlerts: Array.isArray(parsed.sosAlerts) ? parsed.sosAlerts : [],
      subscriptionOrders: Array.isArray(parsed.subscriptionOrders) ? parsed.subscriptionOrders : [],
    };
  } catch {
    return emptyStore();
  }
}

function saveStoreSync(data: StoreSchema): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${STORE_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

const store: StoreSchema = loadStore();
let persistPending = false;
function schedulePersist(): void {
  if (persistPending) return;
  persistPending = true;
  setImmediate(() => {
    persistPending = false;
    try {
      saveStoreSync(store);
    } catch (err) {
      console.error('Failed to persist store:', err);
    }
  });
}

// ===================== CRYPTO & AUTH HELPERS =====================

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  const expected = Buffer.from(hexHash, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function timingSafeTextEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

interface AuthTokenPayload {
  sub: string;
  role: 'user' | 'admin';
  companyId?: string;
  email?: string;
  exp: number;
}

function signToken(payload: Omit<AuthTokenPayload, 'exp'>): string {
  const full: AuthTokenPayload = {
    ...payload,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SIGNING_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token: string): AuthTokenPayload | null {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const body = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!body || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', SIGNING_SECRET).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as AuthTokenPayload;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

interface AuthedRequest extends Request {
  auth?: AuthTokenPayload;
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

function requireUser(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Autenticação necessária.' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload || payload.role !== 'user' || !payload.email || !payload.companyId) {
    res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    return;
  }
  const user = store.users[payload.email];
  const company = store.companies[payload.companyId];
  if (!user || !company || user.companyId !== company.id) {
    res.status(401).json({ error: 'Conta não encontrada.' });
    return;
  }
  req.auth = payload;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: 'Acesso administrativo necessário.' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload || payload.role !== 'admin') {
    res.status(403).json({ error: 'Permissão administrativa inválida.' });
    return;
  }
  req.auth = payload;
  next();
}

// ===================== RATE LIMITING =====================

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimit(prefix: string, maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${prefix}:${req.ip || 'unknown'}`;
    const now = Date.now();
    const existing = rateBuckets.get(key);
    if (!existing || existing.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (existing.count >= maxRequests) {
      res.status(429).json({ error: 'Muitas requisições. Aguarde alguns segundos e tente novamente.' });
      return;
    }
    existing.count += 1;
    next();
  };
}

// ===================== VALIDATION & SANITIZATION =====================

function sanitizeCompanyId(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

function sanitizeSafeKey(input: string): string {
  return String(input || '')
    .trim()
    .replace(/[.#$[\]/\\]/g, '_')
    .slice(0, 48);
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 160;
}

function parseCoords(latRaw: unknown, lonRaw: unknown): { lat: number; lon: number } | null {
  const lat = typeof latRaw === 'number' ? latRaw : Number(latRaw);
  const lon = typeof lonRaw === 'number' ? lonRaw : Number(lonRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

function computeEffectiveCompanySuspended(company: StoredCompany): boolean {
  const now = Date.now();
  const trialExpired =
    company.status === 'trial' &&
    Boolean(company.trialExpiraEm) &&
    new Date(company.trialExpiraEm as string).getTime() < now;
  const subExpired =
    company.status === 'ativo' &&
    Boolean(company.assinaturaExpiraEm) &&
    new Date(company.assinaturaExpiraEm as string).getTime() < now;
  return company.status === 'suspenso' || trialExpired || subExpired;
}

function isTrialActive(company: StoredCompany): boolean {
  return (
    company.status === 'trial' &&
    Boolean(company.trialExpiraEm) &&
    new Date(company.trialExpiraEm as string).getTime() > Date.now()
  );
}

function canUseRadio(company: StoredCompany): boolean {
  if (computeEffectiveCompanySuspended(company)) return false;
  return Boolean(company.radio) || isTrialActive(company);
}

function evaluateDeviceAutoApprove(company: StoredCompany): { approve: boolean; reason?: string } {
  const devices = Object.values(company.dispositivos);
  if (devices.length === 0) {
    return { approve: true, reason: 'primeiro aparelho da conta' };
  }
  if (isTrialActive(company)) {
    return { approve: true, reason: 'automático (teste grátis)' };
  }
  if (company.status === 'ativo' && !computeEffectiveCompanySuspended(company)) {
    const approvedCount = devices.filter((d) => d.status === 'aprovado').length;
    const vehicleCount = Object.keys(company.veiculos).length;
    const limit =
      company.dispositivosLiberados ??
      company.planoQuantidade ??
      Math.max(1, vehicleCount);
    if (Math.max(vehicleCount, approvedCount) < limit) {
      return { approve: true, reason: 'automático (vaga disponível)' };
    }
  }
  return { approve: false };
}

function getSupportWhatsapp(): string {
  const raw = (process.env.SUPPORT_WHATSAPP || DEFAULT_SUPPORT_WHATSAPP).replace(/\D/g, '');
  return raw.length >= 10 ? raw : DEFAULT_SUPPORT_WHATSAPP;
}

// ===================== SERVER-SIDE TELEGRAM NOTIFICATIONS =====================

async function sendTelegramNotification(message: string): Promise<void> {
  const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!botToken || !chatId) return;

  try {
    const url = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`;
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: message }),
      signal: AbortSignal.timeout(6000),
    });
  } catch (err) {
    console.warn('Telegram notification failed:', err);
  }
}

// ===================== GEO / ROUTING / OVERPASS HELPERS =====================

const OVERPASS_SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

const milestoneCache = new Map<string, { ts: number; elements: Array<{ lat: number; lon: number; tags: Record<string, string> }> }>();

const REGEX_RODOVIA = /\b(br|rs|ers|rsc|sc|prc|pr|sp|mg|contorno)[\s-]?\d{2,4}\b/i;
const TIPOS_OSM_RODOVIA = new Set(['motorway', 'trunk', 'primary', 'motorway_link', 'trunk_link', 'primary_link']);

function classifyRoad(rua: string | null, data: Record<string, unknown>): 'rua' | 'rodovia' {
  const classe = (data.class || data.category || '') as string;
  const tipo = (data.type || '') as string;
  if (classe === 'highway' && TIPOS_OSM_RODOVIA.has(tipo)) return 'rodovia';
  if (rua && REGEX_RODOVIA.test(rua)) return 'rodovia';
  return 'rua';
}

function extractMaxSpeed(extratags: Record<string, unknown> | undefined): number | null {
  if (!extratags || !extratags.maxspeed) return null;
  const m = String(extratags.maxspeed).match(/(\d+)/);
  if (!m) return null;
  const value = parseInt(m[1], 10);
  if (!Number.isFinite(value) || value <= 0 || value > 150) return null;
  return value;
}

function simplifyGeometry(points: [number, number][], maxPoints: number): [number, number][] {
  if (points.length <= maxPoints) return points;
  const step = points.length / maxPoints;
  const result: [number, number][] = [];
  for (let i = 0; i < maxPoints; i++) {
    result.push(points[Math.floor(i * step)]);
  }
  result.push(points[points.length - 1]);
  return result;
}

function modifierToPortuguese(modifier?: string): string {
  switch (modifier) {
    case 'uturn':
      return 'faça o retorno';
    case 'sharp right':
      return 'vire acentuadamente à direita';
    case 'right':
      return 'vire à direita';
    case 'slight right':
      return 'mantenha-se à direita';
    case 'straight':
      return 'siga em frente';
    case 'slight left':
      return 'mantenha-se à esquerda';
    case 'left':
      return 'vire à esquerda';
    case 'sharp left':
      return 'vire acentuadamente à esquerda';
    default:
      return 'continue';
  }
}

function describeOsrmStep(step: { name?: string; maneuver?: { type?: string; modifier?: string; exit?: number } }): string {
  const m = step.maneuver || {};
  const streetSuffix = step.name ? ` na ${step.name}` : '';
  switch (m.type) {
    case 'depart':
      return `Siga${streetSuffix}`;
    case 'arrive':
      return `Você chegou ao destino${step.name ? ` (${step.name})` : ''}`;
    case 'roundabout':
    case 'rotary': {
      const saida = m.exit ? `${m.exit}ª saída` : 'a saída indicada';
      return `Entre na rotatória e pegue ${saida}${streetSuffix}`;
    }
    case 'merge':
    case 'continue':
    case 'new name':
      return `Continue${streetSuffix}`;
    default: {
      const txt = modifierToPortuguese(m.modifier);
      return `${txt.charAt(0).toUpperCase()}${txt.slice(1)}${streetSuffix}`;
    }
  }
}

function iconForOsrmStep(step: { maneuver?: { type?: string; modifier?: string } }): string {
  const m = step.maneuver || {};
  if (m.type === 'arrive') return '🏁';
  if (m.type === 'depart') return '🚦';
  if (m.type === 'roundabout' || m.type === 'rotary') return '🔄';
  switch (m.modifier) {
    case 'uturn':
      return '↩️';
    case 'sharp right':
      return '↘️';
    case 'right':
      return '➡️';
    case 'slight right':
      return '↗️';
    case 'straight':
      return '⬆️';
    case 'slight left':
      return '↖️';
    case 'left':
      return '⬅️';
    case 'sharp left':
      return '↙️';
    default:
      return '⬆️';
  }
}

// ===================== EXPRESS APP =====================

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));

  // Baseline security headers compatible with AI Studio preview iframe
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // -------- HEALTH --------
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // -------- AUTHENTICATION --------
  app.post('/api/auth/register', rateLimit('auth_reg', 12, 60_000), (req, res) => {
    const body = req.body as Record<string, unknown>;
    const nome = typeof body.nome === 'string' ? body.nome.trim().slice(0, 80) : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const senha = typeof body.senha === 'string' ? body.senha : '';
    const telefone = typeof body.telefone === 'string' ? body.telefone.trim().slice(0, 30) : '';
    const testeTipoRaw = typeof body.testeTipo === 'string' ? body.testeTipo : 'combo';
    const testeTipo: TesteTipo =
      testeTipoRaw === 'familia' || testeTipoRaw === 'frota' || testeTipoRaw === 'combo'
        ? testeTipoRaw
        : 'combo';

    if (!nome || !email || !senha) {
      res.status(400).json({ error: 'Preencha o nome, o e-mail e a senha.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Digite um e-mail válido.' });
      return;
    }
    if (senha.length < 6 || senha.length > 128) {
      res.status(400).json({ error: 'A senha precisa ter entre 6 e 128 caracteres.' });
      return;
    }
    if (store.users[email]) {
      res.status(409).json({ error: 'Este e-mail já está cadastrado. Use a aba de login.' });
      return;
    }

    let companyId = sanitizeCompanyId(nome);
    if (!companyId) {
      res.status(400).json({ error: 'Digite um nome de empresa ou família válido.' });
      return;
    }
    if (store.companies[companyId]) {
      companyId = `${companyId}_${crypto.randomBytes(2).toString('hex')}`;
    }

    const now = new Date();
    const trialExpira = new Date(now.getTime() + TRIAL_DAYS * 86_400_000);
    const uid = `u_${crypto.randomBytes(8).toString('hex')}`;

    store.companies[companyId] = {
      id: companyId,
      nome,
      status: 'trial',
      testeTipo,
      planoContratado: null,
      planoQuantidade: null,
      radio: false,
      criadoEm: now.toISOString(),
      trialExpiraEm: trialExpira.toISOString(),
      assinaturaExpiraEm: null,
      telefone: telefone || undefined,
      dispositivosLiberados: null,
      dispositivos: {},
      veiculos: {},
      historico: {},
      rotaPlanejada: null,
      chat: {
        frota: { mensagens: [], contatos: {}, recibos: {} },
        familia: { mensagens: [], contatos: {}, recibos: {} },
      },
    };

    store.users[email] = {
      uid,
      email,
      passwordHash: hashPassword(senha),
      companyId,
      createdAt: now.toISOString(),
    };
    schedulePersist();

    void sendTelegramNotification(
      `🆕 Novo cadastro - Everton GPS\n\n🏢 ${nome}\n📧 ${email}${telefone ? `\n📱 ${telefone}` : ''}\n🆔 ${companyId}\n⏳ Teste grátis: ${TRIAL_DAYS} dias (${testeTipo})`
    );

    const token = signToken({ sub: uid, role: 'user', companyId, email });
    res.status(201).json({
      token,
      user: {
        uid,
        email,
        companyId,
        companyName: nome,
      },
    });
  });

  app.post('/api/auth/login', rateLimit('auth_login', 20, 60_000), (req, res) => {
    const body = req.body as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const senha = typeof body.senha === 'string' ? body.senha : '';

    if (!email || !senha || !isValidEmail(email)) {
      res.status(400).json({ error: 'E-mail ou senha inválidos.' });
      return;
    }

    const user = store.users[email];
    if (!user || !verifyPassword(senha, user.passwordHash)) {
      res.status(401).json({ error: 'E-mail ou senha incorretos.' });
      return;
    }

    const company = store.companies[user.companyId];
    if (!company) {
      res.status(403).json({ error: 'Empresa associada não encontrada.' });
      return;
    }

    const token = signToken({ sub: user.uid, role: 'user', companyId: company.id, email: user.email });
    res.json({
      token,
      user: {
        uid: user.uid,
        email: user.email,
        companyId: company.id,
        companyName: company.nome,
      },
    });
  });

  app.post('/api/auth/reset-request', rateLimit('auth_reset', 8, 60_000), (req, res) => {
    const body = req.body as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Digite um e-mail válido.' });
      return;
    }
    // Always return generic confirmation to prevent user enumeration
    if (store.users[email]) {
      void sendTelegramNotification(`🔑 Solicitação de redefinição de senha - Everton GPS\n📧 ${email}`);
    }
    res.json({
      ok: true,
      message:
        'Se existir uma conta associada a este e-mail, o administrador/suporte foi notificado para auxiliar na redefinição de senha.',
    });
  });

  app.get('/api/auth/me', requireUser, (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const company = store.companies[auth.companyId!];
    res.json({
      uid: auth.sub,
      email: auth.email,
      companyId: company.id,
      companyName: company.nome,
    });
  });

  // -------- COMPANY, DEVICES & VEHICLES --------
  app.get('/api/company/state', requireUser, (req: AuthedRequest, res) => {
    const company = store.companies[req.auth!.companyId!];
    const deviceId = sanitizeSafeKey(String(req.query.deviceId || ''));
    const modelo = String(req.query.modelo || 'Navegador').trim().slice(0, 50) || 'Navegador';

    if (!deviceId) {
      res.status(400).json({ error: 'Identificador do aparelho ausente.' });
      return;
    }

    let device = company.dispositivos[deviceId];
    if (!device) {
      const auto = evaluateDeviceAutoApprove(company);
      const agora = new Date().toISOString();
      const status: DeviceStatus = auto.approve ? 'aprovado' : 'pendente';
      device = {
        deviceId,
        nome: modelo,
        modelo,
        veiculos: Object.keys(company.veiculos).join(', ').slice(0, 120),
        solicitadoEm: agora,
        status,
        ...(auto.approve ? { aprovadoEm: agora, aprovadoPor: auto.reason } : {}),
      };
      company.dispositivos[deviceId] = device;
      schedulePersist();

      if (!auto.approve) {
        void sendTelegramNotification(
          `📱 Novo aparelho pedindo liberação - Everton GPS\n\n🏢 ${company.nome}\n🆔 ${company.id}\n📲 ${modelo}\n\nAbra o Painel de Clientes e aprove ou negue.`
        );
      }
    }

    const activeSos = store.sosAlerts
      .filter((a) => a.companyId === company.id && !a.resolved)
      .slice(-10)
      .reverse();

    res.json({
      companyId: company.id,
      nome: company.nome,
      status: company.status,
      testeTipo: company.testeTipo,
      planoContratado: company.planoContratado,
      radio: Boolean(company.radio),
      trialExpiraEm: company.trialExpiraEm,
      assinaturaExpiraEm: company.assinaturaExpiraEm,
      dispositivosLiberados: company.dispositivosLiberados,
      device,
      vehicles: Object.values(company.veiculos),
      rotaPlanejada: company.rotaPlanejada,
      activeSos,
      supportWhatsapp: getSupportWhatsapp(),
    });
  });

  app.post('/api/vehicles', requireUser, (req: AuthedRequest, res) => {
    const company = store.companies[req.auth!.companyId!];
    const body = req.body as Record<string, unknown>;
    const rawName = typeof body.name === 'string' ? body.name.trim().toUpperCase().slice(0, 40) : '';
    const group: AppMode = body.group === 'familia' ? 'familia' : 'frota';

    if (!rawName || rawName.length < 2) {
      res.status(400).json({ error: 'Digite um nome válido (mínimo 2 caracteres).' });
      return;
    }

    if (company.testeTipo === 'frota' && group === 'familia') {
      res.status(403).json({ error: 'Sua conta está configurada apenas para Frota.' });
      return;
    }
    if (company.testeTipo === 'familia' && group === 'frota') {
      res.status(403).json({ error: 'Sua conta está configurada apenas para Família.' });
      return;
    }

    const key = sanitizeSafeKey(rawName);
    if (!key) {
      res.status(400).json({ error: 'Nome inválido.' });
      return;
    }
    if (company.veiculos[key]) {
      res.status(409).json({ error: 'Já cadastrado nesta empresa.' });
      return;
    }

    const entry: VehicleEntry = {
      name: rawName,
      group,
      suspenso: false,
    };
    company.veiculos[key] = entry;
    schedulePersist();
    res.status(201).json({ vehicle: entry });
  });

  app.delete('/api/vehicles/:name', requireUser, (req: AuthedRequest, res) => {
    const company = store.companies[req.auth!.companyId!];
    const key = sanitizeSafeKey(req.params.name);
    if (!key || !company.veiculos[key]) {
      res.status(404).json({ error: 'Veículo/membro não encontrado.' });
      return;
    }
    delete company.veiculos[key];
    schedulePersist();
    res.json({ ok: true });
  });

  // -------- TELEMETRY & PLANNED ROUTE --------
  app.post('/api/telemetry/sync', requireUser, (req: AuthedRequest, res) => {
    const company = store.companies[req.auth!.companyId!];
    const body = req.body as Record<string, unknown>;
    const deviceId = sanitizeSafeKey(typeof body.deviceId === 'string' ? body.deviceId : '');
    const device = company.dispositivos[deviceId];

    if (computeEffectiveCompanySuspended(company)) {
      res.status(403).json({ error: 'Conta suspensa ou período expirado.' });
      return;
    }
    if (!device || device.status !== 'aprovado') {
      res.status(403).json({ error: 'Aparelho não autorizado.' });
      return;
    }

    const live = body.live as Record<string, unknown> | undefined;
    const activeVehicles = Object.values(company.veiculos).filter((v) => !v.suspenso);

    if (live && activeVehicles.length > 0) {
      const coords = parseCoords(live.lat, live.lon);
      if (coords) {
        const vel = Math.max(0, Math.min(250, Number(live.velocidade) || 0));
        for (const v of activeVehicles) {
          const key = sanitizeSafeKey(v.name);
          if (!company.veiculos[key]) continue;
          company.veiculos[key].atual = {
            lat: coords.lat,
            lon: coords.lon,
            velocidade: vel,
            status: String(live.status || 'PARADO').slice(0, 60),
            hora: String(live.hora || '').slice(0, 20),
            data: String(live.data || '').slice(0, 20),
            tempoParado: String(live.tempoParado || '00:00:00').slice(0, 20),
            rua: String(live.rua || '—').slice(0, 140),
            bairro: String(live.bairro || '—').slice(0, 80),
            cidade: String(live.cidade || '—').slice(0, 80),
            estado: String(live.estado || '—').slice(0, 40),
            grupo: v.group,
          };
        }
      }
    }

    const points = Array.isArray(body.points) ? (body.points as TelemetryRecord[]) : [];
    const ackedIds: string[] = [];
    for (const pt of points.slice(0, 50)) {
      if (!pt || !pt.id || !pt.vID) continue;
      const vKey = sanitizeSafeKey(pt.vID);
      const veh = company.veiculos[vKey];
      if (!veh || veh.suspenso) {
        ackedIds.push(pt.id);
        continue;
      }
      const coords = parseCoords(pt.lat, pt.lon);
      if (!coords) continue;

      if (!company.historico[vKey]) company.historico[vKey] = [];
      const arr = company.historico[vKey];
      if (!arr.some((x) => x.id === pt.id)) {
        arr.push({
          ...pt,
          empresaId: company.id,
          lat: coords.lat,
          lon: coords.lon,
        });
        if (arr.length > 500) {
          arr.splice(0, arr.length - 500);
        }
      }
      ackedIds.push(pt.id);
    }

    const stopUpdate = body.stopUpdate as { id?: string; tempoParado?: string; horaFinalParada?: string } | undefined;
    if (stopUpdate && stopUpdate.id) {
      for (const v of activeVehicles) {
        const vKey = sanitizeSafeKey(v.name);
        const arr = company.historico[vKey];
        if (!arr) continue;
        const found = arr.find((p) => p.id === stopUpdate.id);
        if (found) {
          if (stopUpdate.tempoParado) found.tempoParado = String(stopUpdate.tempoParado).slice(0, 20);
          if (stopUpdate.horaFinalParada) found.horaFinalParada = String(stopUpdate.horaFinalParada).slice(0, 20);
        }
      }
    }

    schedulePersist();
    res.json({ ok: true, ackedIds });
  });

  app.get('/api/telemetry/history', requireUser, (req: AuthedRequest, res) => {
    const company = store.companies[req.auth!.companyId!];
    const all: TelemetryRecord[] = [];
    for (const list of Object.values(company.historico)) {
      all.push(...list);
    }
    all.sort((a, b) => a.id.localeCompare(b.id));
    res.json({ records: all.slice(-500) });
  });

  app.put('/api/route/planned', requireUser, (req: AuthedRequest, res) => {
    const company = store.companies[req.auth!.companyId!];
    const body = req.body as { route: PlannedRoute | null };
    company.rotaPlanejada = body.route ?? null;
    schedulePersist();
    res.json({ ok: true });
  });

  // -------- SOS PANIC ALERT --------
  app.post('/api/sos', requireUser, rateLimit('sos_trigger', 10, 60_000), (req: AuthedRequest, res) => {
    const company = store.companies[req.auth!.companyId!];
    if (computeEffectiveCompanySuspended(company)) {
      res.status(403).json({ error: 'Conta suspensa.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const senderName = String(body.senderName || company.nome).trim().slice(0, 50);
    const deviceId = sanitizeSafeKey(String(body.deviceId || ''));
    const endereco = String(body.endereco || 'Localização não informada').trim().slice(0, 180);
    const coords = parseCoords(body.lat, body.lon);

    const alert: SosAlert = {
      id: `sos_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      companyId: company.id,
      companyName: company.nome,
      senderName,
      deviceId,
      lat: coords ? coords.lat : null,
      lon: coords ? coords.lon : null,
      endereco,
      createdAt: new Date().toISOString(),
      resolved: false,
    };

    store.sosAlerts.push(alert);
    if (store.sosAlerts.length > 200) {
      store.sosAlerts.splice(0, store.sosAlerts.length - 200);
    }
    schedulePersist();

    void sendTelegramNotification(
      `🚨 ALERTA SOS - Everton GPS\n\n🏢 ${company.nome} (${company.id})\n👤 ${senderName}\n📍 ${endereco}${coords ? `\n🗺️ ${coords.lat.toFixed(6)}, ${coords.lon.toFixed(6)}` : ''}`
    );

    res.status(201).json({ alert });
  });

  app.post('/api/sos/:id/resolve', requireUser, (req: AuthedRequest, res) => {
    const companyId = req.auth!.companyId!;
    const alert = store.sosAlerts.find((a) => a.id === req.params.id && a.companyId === companyId);
    if (!alert) {
      res.status(404).json({ error: 'Alerta não encontrado.' });
      return;
    }
    alert.resolved = true;
    alert.resolvedAt = new Date().toISOString();
    schedulePersist();
    res.json({ ok: true });
  });

  // -------- SUBSCRIPTION REQUEST --------
  app.post('/api/subscription/request', requireUser, rateLimit('sub_req', 10, 60_000), (req: AuthedRequest, res) => {
    const company = store.companies[req.auth!.companyId!];
    const body = req.body as Record<string, unknown>;
    const planId = String(body.planId || '');
    const quantity = Math.max(1, Math.min(5000, Math.floor(Number(body.quantity) || 1)));
    const plan = PLANOS_ASSINATURA.find((p) => p.id === planId);
    if (!plan) {
      res.status(400).json({ error: 'Plano selecionado inválido.' });
      return;
    }

    const monthlyTotal = Number((plan.precoUnitario * quantity + plan.precoAdicional).toFixed(2));
    const order: SubscriptionOrder = {
      id: `ord_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      companyId: company.id,
      companyName: company.nome,
      email: req.auth!.email!,
      planId: plan.id,
      planName: plan.nome,
      quantity,
      unitLabel: plan.unidadeLabel,
      monthlyTotal,
      createdAt: new Date().toISOString(),
    };

    store.subscriptionOrders.push(order);
    if (store.subscriptionOrders.length > 200) {
      store.subscriptionOrders.splice(0, store.subscriptionOrders.length - 200);
    }
    schedulePersist();

    const formattedTotal = `R$ ${monthlyTotal.toFixed(2).replace('.', ',')}`;
    const text =
      `Quero assinar o Everton GPS\n\n` +
      `Plano escolhido: ${plan.nome}\n` +
      `Quantidade de ${plan.unidadeLabel}s: ${quantity}\n` +
      `Valor mensal calculado: ${formattedTotal}\n` +
      `ID da empresa: ${company.id}\n` +
      `E-mail da conta: ${req.auth!.email}\n\n` +
      `Este é o plano que eu quero pagar a partir de agora, mesmo que eu tenha testado outro plano nos 7 dias grátis.`;

    const whatsappUrl = `https://wa.me/${getSupportWhatsapp()}?text=${encodeURIComponent(text)}`;

    void sendTelegramNotification(
      `💳 Novo pedido de assinatura - Everton GPS\n\n🏢 ${company.nome} (${company.id})\n📦 ${plan.nome}\n🔢 ${quantity} ${plan.unidadeLabel}(s)\n💰 ${formattedTotal}/mês\n📧 ${req.auth!.email}`
    );

    res.status(201).json({ order, whatsappUrl });
  });

  // -------- RADIO / PTT CHAT --------
  app.get('/api/radio/state', requireUser, (req: AuthedRequest, res) => {
    const company = store.companies[req.auth!.companyId!];
    const channel: AppMode = req.query.channel === 'familia' ? 'familia' : 'frota';
    const liberado = canUseRadio(company);

    if (!liberado) {
      res.json({
        liberado: false,
        channel,
        messages: [],
        contacts: [],
        receipts: {},
      });
      return;
    }

    const ch = company.chat[channel];
    const now = Date.now();
    // Prune messages older than 24h
    const validMessages = ch.mensagens.filter((m) => now - m.ts <= RADIO_VALIDADE_MS);
    if (validMessages.length !== ch.mensagens.length) {
      ch.mensagens = validMessages;
      schedulePersist();
    }

    const contacts = Object.values(ch.contatos).filter((c) => now - c.ts <= 3 * 86_400_000);
    res.json({
      liberado: true,
      channel,
      messages: validMessages.slice(-RADIO_MAX_MESSAGES),
      contacts,
      receipts: ch.recibos,
    });
  });

  app.post('/api/radio/presence', requireUser, (req: AuthedRequest, res) => {
    const company = store.companies[req.auth!.companyId!];
    if (!canUseRadio(company)) {
      res.status(403).json({ error: 'Rádio não liberado para esta empresa.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const channel: AppMode = body.channel === 'familia' ? 'familia' : 'frota';
    const deviceId = sanitizeSafeKey(String(body.deviceId || ''));
    const nome = String(body.nome || 'Motorista').trim().slice(0, 24) || 'Motorista';
    if (!deviceId) {
      res.status(400).json({ error: 'Aparelho inválido.' });
      return;
    }
    company.chat[channel].contatos[deviceId] = {
      deviceId,
      nome,
      grupo: channel,
      ts: Date.now(),
    };
    schedulePersist();
    res.json({ ok: true });
  });

  app.post('/api/radio/messages', requireUser, (req: AuthedRequest, res) => {
    const company = store.companies[req.auth!.companyId!];
    if (!canUseRadio(company)) {
      res.status(403).json({ error: 'Rádio não liberado para esta empresa.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const channel: AppMode = body.channel === 'familia' ? 'familia' : 'frota';
    const deviceId = sanitizeSafeKey(String(body.deviceId || ''));
    const de = String(body.de || 'Motorista').trim().slice(0, 24) || 'Motorista';
    const tipo = body.tipo === 'audio' ? 'audio' : 'texto';
    const para = typeof body.para === 'string' && body.para.trim() ? sanitizeSafeKey(body.para) : undefined;
    const paraNome = typeof body.paraNome === 'string' ? body.paraNome.trim().slice(0, 24) : undefined;

    if (!deviceId) {
      res.status(400).json({ error: 'Aparelho inválido.' });
      return;
    }

    const msg: RadioMessage = {
      id: `m_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      de,
      deId: deviceId,
      ts: Date.now(),
      tipo,
      ...(para ? { para, paraNome } : {}),
    };

    if (tipo === 'texto') {
      const texto = String(body.texto || '').trim().slice(0, 300);
      if (!texto) {
        res.status(400).json({ error: 'Mensagem vazia.' });
        return;
      }
      msg.texto = texto;
    } else {
      const audio = String(body.audio || '');
      if (!audio.startsWith('data:audio/') || audio.length > 350_000) {
        res.status(400).json({ error: 'Áudio inválido ou excedeu o tamanho permitido.' });
        return;
      }
      msg.audio = audio;
      msg.dur = Math.max(1, Math.min(20, Math.round(Number(body.dur) || 1)));
    }

    const ch = company.chat[channel];
    ch.mensagens.push(msg);
    if (ch.mensagens.length > RADIO_MAX_MESSAGES) {
      ch.mensagens.splice(0, ch.mensagens.length - RADIO_MAX_MESSAGES);
    }
    schedulePersist();
    res.status(201).json({ message: msg });
  });

  app.post('/api/radio/receipts', requireUser, (req: AuthedRequest, res) => {
    const company = store.companies[req.auth!.companyId!];
    if (!canUseRadio(company)) {
      res.status(403).json({ error: 'Rádio não liberado.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const channel: AppMode = body.channel === 'familia' ? 'familia' : 'frota';
    const deviceId = sanitizeSafeKey(String(body.deviceId || ''));
    const updates = (body.updates || {}) as Record<string, number>;
    if (!deviceId) {
      res.status(400).json({ error: 'Aparelho inválido.' });
      return;
    }

    const recibos = company.chat[channel].recibos;
    for (const [msgId, level] of Object.entries(updates)) {
      const safeMsgId = sanitizeSafeKey(msgId);
      const lvl = Number(level);
      if (!safeMsgId || (lvl !== 1 && lvl !== 2)) continue;
      if (!recibos[safeMsgId]) recibos[safeMsgId] = {};
      recibos[safeMsgId][deviceId] = Math.max(recibos[safeMsgId][deviceId] || 0, lvl);
    }
    schedulePersist();
    res.json({ ok: true });
  });

  // -------- GEO / ROUTING / OVERPASS / WEATHER PROXIES (SSRF-SAFE) --------
  app.get('/api/geo/reverse', rateLimit('geo_rev', 90, 60_000), async (req, res) => {
    const coords = parseCoords(req.query.lat, req.query.lon);
    if (!coords) {
      res.status(400).json({ error: 'Coordenadas inválidas.' });
      return;
    }
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&extratags=1&lat=${coords.lat}&lon=${coords.lon}&zoom=18`;
      const upstream = await fetch(url, {
        headers: {
          'User-Agent': 'EvertonGPS-FleetTracker/1.0',
          'Accept-Language': 'pt-BR,pt;q=0.9',
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!upstream.ok) {
        res.status(502).json({ error: `Serviço de endereço retornou HTTP ${upstream.status}` });
        return;
      }
      const data = (await upstream.json()) as Record<string, unknown>;
      const addr = (data.address || {}) as Record<string, string>;
      const rua = addr.road || addr.pedestrian || null;
      const numero = addr.house_number || null;
      const bairro =
        addr.suburb || addr.neighbourhood || addr.residential || addr.quarter || addr.city_district || null;
      const cidade = addr.city || addr.town || addr.village || addr.municipality || addr.county || null;
      const estado = addr.state || null;
      const tipoVia = classifyRoad(rua, data);
      const limiteVia = extractMaxSpeed(data.extratags as Record<string, unknown> | undefined);

      res.json({
        rua,
        numero,
        bairro,
        cidade,
        estado,
        tipoVia,
        limiteVia,
        rawDisplayName: typeof data.display_name === 'string' ? data.display_name : null,
      });
    } catch (err) {
      res.status(504).json({ error: err instanceof Error ? err.message : 'Tempo esgotado ao buscar endereço.' });
    }
  });

  app.get('/api/geo/search', rateLimit('geo_search', 30, 60_000), async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 3 || q.length > 200) {
      res.status(400).json({ error: 'Digite pelo menos 3 caracteres do endereço.' });
      return;
    }
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(q)}`;
      const upstream = await fetch(url, {
        headers: {
          'User-Agent': 'EvertonGPS-FleetTracker/1.0',
          'Accept-Language': 'pt-BR,pt;q=0.9',
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!upstream.ok) {
        res.status(502).json({ error: 'Falha ao consultar serviço de geocodificação.' });
        return;
      }
      const list = (await upstream.json()) as Array<{ lat: string; lon: string; display_name: string }>;
      if (!list || list.length === 0) {
        res.status(404).json({ error: 'Endereço não encontrado.' });
        return;
      }
      res.json({
        lat: parseFloat(list[0].lat),
        lon: parseFloat(list[0].lon),
        nomeCompleto: list[0].display_name,
      });
    } catch {
      res.status(504).json({ error: 'Tempo esgotado ao localizar endereço.' });
    }
  });

  app.get('/api/geo/route', rateLimit('geo_route', 30, 60_000), async (req, res) => {
    const from = parseCoords(req.query.fromLat, req.query.fromLon);
    const to = parseCoords(req.query.toLat, req.query.toLon);
    if (!from || !to) {
      res.status(400).json({ error: 'Coordenadas de origem ou destino inválidas.' });
      return;
    }
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson&steps=true`;
      const upstream = await fetch(url, {
        headers: { 'User-Agent': 'EvertonGPS-FleetTracker/1.0' },
        signal: AbortSignal.timeout(12000),
      });
      if (!upstream.ok) {
        res.status(502).json({ error: 'Falha ao consultar serviço de rotas.' });
        return;
      }
      const data = (await upstream.json()) as {
        code?: string;
        routes?: Array<{
          distance: number;
          duration: number;
          geometry: { coordinates: [number, number][] };
          legs?: Array<{
            steps?: Array<{
              name?: string;
              distance?: number;
              maneuver?: { type?: string; modifier?: string; exit?: number; location?: [number, number] };
            }>;
          }>;
        }>;
      };
      if (!data || data.code !== 'Ok' || !data.routes || data.routes.length === 0) {
        res.status(404).json({ error: 'Não foi possível traçar uma rota para este destino.' });
        return;
      }
      const route = data.routes[0];
      const latLonGeom: [number, number][] = route.geometry.coordinates.map((c) => [c[1], c[0]]);
      const passos = (route.legs?.[0]?.steps || [])
        .filter((s) => s.maneuver?.location)
        .map((step) => ({
          instrucao: describeOsrmStep(step),
          icone: iconForOsrmStep(step),
          distanciaMetros: step.distance || 0,
          localizacao: [step.maneuver!.location![1], step.maneuver!.location![0]] as [number, number],
        }));

      res.json({
        distanciaMetros: route.distance,
        duracaoSegundos: route.duration,
        geometria: simplifyGeometry(latLonGeom, 150),
        passos,
      });
    } catch {
      res.status(504).json({ error: 'Tempo esgotado ao calcular rota.' });
    }
  });

  app.get('/api/geo/milestones', rateLimit('geo_km', 20, 60_000), async (req, res) => {
    const coords = parseCoords(req.query.lat, req.query.lon);
    if (!coords) {
      res.status(400).json({ error: 'Coordenadas inválidas.' });
      return;
    }
    const cacheKey = `${coords.lat.toFixed(2)},${coords.lon.toFixed(2)}`;
    const cached = milestoneCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < 6 * 3600_000) {
      res.json({ elements: cached.elements });
      return;
    }

    const query = `[out:json][timeout:10];node(around:1500,${coords.lat},${coords.lon})["highway"="milestone"];out body;`;
    for (const serverUrl of OVERPASS_SERVERS) {
      try {
        const upstream = await fetch(`${serverUrl}?data=${encodeURIComponent(query)}`, {
          headers: { 'User-Agent': 'EvertonGPS-FleetTracker/1.0' },
          signal: AbortSignal.timeout(10000),
        });
        if (!upstream.ok) continue;
        const data = (await upstream.json()) as {
          elements?: Array<{ lat: number; lon: number; tags?: Record<string, string> }>;
        };
        const elements = (data.elements || []).map((e) => ({
          lat: e.lat,
          lon: e.lon,
          tags: e.tags || {},
        }));
        milestoneCache.set(cacheKey, { ts: Date.now(), elements });
        res.json({ elements });
        return;
      } catch {
        continue;
      }
    }
    res.json({ elements: [] });
  });

  app.get('/api/geo/weather', rateLimit('geo_wx', 30, 60_000), async (req, res) => {
    const coords = parseCoords(req.query.lat, req.query.lon);
    if (!coords) {
      res.status(400).json({ error: 'Coordenadas inválidas.' });
      return;
    }
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lon}&current=temperature_2m,apparent_temperature&temperature_unit=celsius&timezone=auto`;
      const upstream = await fetch(url, { signal: AbortSignal.timeout(7000) });
      if (!upstream.ok) {
        res.json({ temperature: null, apparentTemperature: null });
        return;
      }
      const data = (await upstream.json()) as {
        current?: { temperature_2m?: number; apparent_temperature?: number };
      };
      res.json({
        temperature: typeof data.current?.temperature_2m === 'number' ? data.current.temperature_2m : null,
        apparentTemperature:
          typeof data.current?.apparent_temperature === 'number' ? data.current.apparent_temperature : null,
      });
    } catch {
      res.json({ temperature: null, apparentTemperature: null });
    }
  });

  // -------- SUPER ADMIN / PAINEL DE CLIENTES --------
  app.get('/api/admin/status', (_req, res) => {
    const hasEnv = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
    const hasClaimed = Boolean(store.adminPasscodeHash);
    res.json({
      configured: hasEnv || hasClaimed,
      mode: hasEnv ? 'env' : hasClaimed ? 'claimed' : 'unclaimed',
    });
  });

  app.post('/api/admin/claim', rateLimit('admin_claim', 6, 60_000), (req, res) => {
    if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
      res.status(409).json({ error: 'Senha administrativa já configurada via variável de ambiente.' });
      return;
    }
    if (store.adminPasscodeHash) {
      res.status(409).json({ error: 'Senha administrativa já foi definida. Faça login.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const passcode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
    if (passcode.length < 8 || passcode.length > 128) {
      res.status(400).json({ error: 'Defina uma senha administrativa com pelo menos 8 caracteres.' });
      return;
    }
    store.adminPasscodeHash = hashPassword(passcode);
    schedulePersist();

    const token = signToken({ sub: 'admin', role: 'admin' });
    res.status(201).json({ token });
  });

  app.post('/api/admin/login', rateLimit('admin_login', 10, 60_000), (req, res) => {
    const body = req.body as Record<string, unknown>;
    const passcode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
    if (!passcode) {
      res.status(400).json({ error: 'Digite a senha administrativa.' });
      return;
    }

    const envPasscode = (process.env.ADMIN_PASSCODE || '').trim();
    let valid = false;
    if (envPasscode) {
      valid = timingSafeTextEqual(passcode, envPasscode);
    } else if (store.adminPasscodeHash) {
      valid = verifyPassword(passcode, store.adminPasscodeHash);
    } else {
      res.status(400).json({ error: 'Nenhuma senha administrativa configurada ainda.' });
      return;
    }

    if (!valid) {
      res.status(401).json({ error: 'Senha administrativa incorreta.' });
      return;
    }

    const token = signToken({ sub: 'admin', role: 'admin' });
    res.json({ token });
  });

  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    const companies = Object.values(store.companies).map((c) => ({
      id: c.id,
      nome: c.nome,
      status: c.status,
      testeTipo: c.testeTipo,
      planoContratado: c.planoContratado,
      planoQuantidade: c.planoQuantidade,
      radio: c.radio,
      criadoEm: c.criadoEm,
      trialExpiraEm: c.trialExpiraEm,
      assinaturaExpiraEm: c.assinaturaExpiraEm,
      telefone: c.telefone || null,
      dispositivosLiberados: c.dispositivosLiberados,
      dispositivos: Object.values(c.dispositivos),
      veiculos: Object.values(c.veiculos),
    }));

    res.json({
      companies,
      sosAlerts: [...store.sosAlerts].reverse().slice(0, 50),
      subscriptionOrders: [...store.subscriptionOrders].reverse().slice(0, 50),
    });
  });

  app.patch('/api/admin/companies/:companyId', requireAdmin, (req, res) => {
    const company = store.companies[req.params.companyId];
    if (!company) {
      res.status(404).json({ error: 'Empresa não encontrada.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    if (body.status === 'trial' || body.status === 'ativo' || body.status === 'suspenso') {
      company.status = body.status;
    }
    if (typeof body.radio === 'boolean') {
      company.radio = body.radio;
    }
    if (body.testeTipo === 'familia' || body.testeTipo === 'frota' || body.testeTipo === 'combo') {
      company.testeTipo = body.testeTipo;
    }
    if (typeof body.planoContratado === 'string') {
      company.planoContratado = body.planoContratado.slice(0, 40) || null;
    }
    if (body.dispositivosLiberados !== undefined) {
      company.dispositivosLiberados =
        body.dispositivosLiberados === null ? null : Math.max(1, Math.floor(Number(body.dispositivosLiberados) || 1));
    }
    if (typeof body.extendDays === 'number' && Number.isFinite(body.extendDays) && body.extendDays > 0) {
      const baseMs = Math.max(
        Date.now(),
        company.assinaturaExpiraEm ? new Date(company.assinaturaExpiraEm).getTime() : 0
      );
      company.status = 'ativo';
      company.assinaturaExpiraEm = new Date(baseMs + body.extendDays * 86_400_000).toISOString();
    }
    schedulePersist();
    res.json({ ok: true });
  });

  app.patch('/api/admin/companies/:companyId/devices/:deviceId', requireAdmin, (req, res) => {
    const company = store.companies[req.params.companyId];
    if (!company) {
      res.status(404).json({ error: 'Empresa não encontrada.' });
      return;
    }
    const device = company.dispositivos[req.params.deviceId];
    if (!device) {
      res.status(404).json({ error: 'Aparelho não encontrado.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const nextStatus = body.status as DeviceStatus;
    if (!['aprovado', 'pendente', 'negado', 'revogado'].includes(nextStatus)) {
      res.status(400).json({ error: 'Status de aparelho inválido.' });
      return;
    }
    device.status = nextStatus;
    if (nextStatus === 'aprovado') {
      device.aprovadoEm = new Date().toISOString();
      device.aprovadoPor = 'painel administrativo';
    }
    schedulePersist();
    res.json({ ok: true });
  });

  app.patch('/api/admin/companies/:companyId/vehicles/:vehicleName', requireAdmin, (req, res) => {
    const company = store.companies[req.params.companyId];
    if (!company) {
      res.status(404).json({ error: 'Empresa não encontrada.' });
      return;
    }
    const key = sanitizeSafeKey(req.params.vehicleName);
    const vehicle = company.veiculos[key];
    if (!vehicle) {
      res.status(404).json({ error: 'Veículo não encontrado.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    if (typeof body.suspenso === 'boolean') {
      vehicle.suspenso = body.suspenso;
    }
    schedulePersist();
    res.json({ ok: true });
  });

  app.patch('/api/admin/sos/:alertId/resolve', requireAdmin, (req, res) => {
    const alert = store.sosAlerts.find((a) => a.id === req.params.alertId);
    if (!alert) {
      res.status(404).json({ error: 'Alerta não encontrado.' });
      return;
    }
    alert.resolved = true;
    alert.resolvedAt = new Date().toISOString();
    schedulePersist();
    res.json({ ok: true });
  });

  // -------- VITE / STATIC SERVING --------
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Everton GPS server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
