import type { TelemetryRecord } from '../types';

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem('ev_device_id');
    if (existing) return existing;
    const created = `d_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem('ev_device_id', created);
    return created;
  } catch {
    return `d_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }
}

export function getDeviceModel(): string {
  const ua = navigator.userAgent || '';
  const match = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build|\))/);
  let name = match && match[1] ? match[1] : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : 'Navegador Web';
  if (name.length < 2) name = 'Android';
  return name.slice(0, 50);
}

export function calculateDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function calculateBearingDegrees(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (g: number) => (g * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  const rumo = toDeg(Math.atan2(y, x));
  return (rumo + 360) % 360;
}

export function distanceToSegmentMeters(
  lat: number,
  lon: number,
  latA: number,
  lonA: number,
  latB: number,
  lonB: number
): number {
  const latMedia = (((latA + latB) / 2) * Math.PI) / 180;
  const mPerDegLat = 111320;
  const mPerDegLon = 111320 * Math.cos(latMedia);
  const px = (lon - lonA) * mPerDegLon;
  const py = (lat - latA) * mPerDegLat;
  const vx = (lonB - lonA) * mPerDegLon;
  const vy = (latB - latA) * mPerDegLat;
  const compQuad = vx * vx + vy * vy;
  const t = compQuad > 0 ? Math.max(0, Math.min(1, (px * vx + py * vy) / compQuad)) : 0;
  const dx = px - vx * t;
  const dy = py - vy * t;
  return Math.sqrt(dx * dx + dy * dy);
}

export function distanceToPlannedRoute(lat: number, lon: number, geometry: [number, number][]): number {
  let minDist = Infinity;
  for (let i = 0; i < geometry.length - 1; i++) {
    const d = distanceToSegmentMeters(lat, lon, geometry[i][0], geometry[i][1], geometry[i + 1][0], geometry[i + 1][1]);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

export function formatStopDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600)
    .toString()
    .padStart(2, '0');
  const mins = Math.floor((s % 3600) / 60)
    .toString()
    .padStart(2, '0');
  const secs = (s % 60).toString().padStart(2, '0');
  return `${hrs}:${mins}:${secs}`;
}

export function formatCountdown(ms: number): string {
  const safeMs = Math.max(0, ms);
  const totalMinutes = Math.floor(safeMs / 60000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (days > 0 || hours > 0) parts.push(`${hours}h`);
  parts.push(`${minutes}min`);
  return parts.join(' ');
}

export function formatShortDistance(meters: number | null | undefined): string {
  if (meters == null) return '—';
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.round(meters)} m`;
}

export function formatCurrencyBrl(v: number): string {
  return `R$ ${v.toFixed(2).replace('.', ',')}`;
}

function highwayNumbersFromText(txt: string): string[] {
  const out: string[] = [];
  const re = /\b([a-z]{2,4})[\s-]?(\d{2,4})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(txt)) !== null) {
    if (m[1].toLowerCase() !== 'km') out.push(m[2]);
  }
  return out;
}

function extractKmNumber(tags: Record<string, string>): number | null {
  if (tags.distance) {
    const d = String(tags.distance).match(/(\d+(?:[.,]\d+)?)/);
    if (d) return parseFloat(d[1].replace(',', '.'));
  }
  const fields = [tags.ref, tags.name, tags.note, tags.description, tags['addr:housenumber']];
  for (const field of fields) {
    if (!field) continue;
    const k = String(field).match(/km\s*(\d+(?:[.,]\d+)?)/i);
    if (k) return parseFloat(k[1].replace(',', '.'));
  }
  for (const field of fields) {
    if (!field) continue;
    const clean = String(field).replace(/\b[a-z]{2,4}[\s-]?\d{2,4}\b/gi, ' ');
    const m = clean.match(/(\d+(?:[.,]\d+)?)/);
    if (m) return parseFloat(m[1].replace(',', '.'));
  }
  return null;
}

export function findNearestHighwayKm(
  lat: number,
  lon: number,
  highwayName: string | null,
  elements: Array<{ lat: number; lon: number; tags: Record<string, string> }>
): number | null {
  if (!elements || elements.length === 0) return null;
  const currentNums = highwayNumbersFromText(highwayName || '');
  const candidates: Array<{ km: number; d: number; same: boolean }> = [];

  for (const el of elements) {
    const tg = el.tags || {};
    const km = extractKmNumber(tg);
    if (km === null) continue;
    const d = calculateDistanceMeters(lat, lon, el.lat, el.lon);
    const mentioned = highwayNumbersFromText(
      [tg.ref, tg.name, tg.note, tg.description, tg.route_ref, tg['highway:ref']].filter(Boolean).join(' ')
    );
    const same = currentNums.length > 0 && mentioned.some((n) => currentNums.includes(n));
    const other = mentioned.length > 0 && !same;
    if (other && currentNums.length > 0) continue;
    candidates.push({ km, d, same });
  }

  const sameList = candidates.filter((c) => c.same);
  const pool = sameList.length > 0 ? sameList : candidates.filter((c) => c.d <= 1000);
  let bestKm: number | null = null;
  let minDist = Infinity;
  for (const c of pool) {
    if (c.d < minDist) {
      minDist = c.d;
      bestKm = c.km;
    }
  }
  return bestKm;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value == null ? '' : String(value);
  // Neutralize CSV formula injection (=, +, -, @, tab, CR)
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[;"\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function downloadTelemetryCsv(records: TelemetryRecord[]): void {
  const headers = [
    'Data',
    'Hora',
    'Latitude',
    'Longitude',
    'Velocidade(km/h)',
    'Situacao',
    'Rua',
    'Bairro',
    'Cidade',
    'Estado',
    'Motivo',
    'FonteKm',
    'LimiteVia',
    'ExcessoKmh',
  ];
  const lines = [headers.join(';')];
  for (const p of records) {
    lines.push(
      [
        p.data,
        p.hora,
        p.lat,
        p.lon,
        p.velocidade,
        p.status,
        p.rua,
        p.bairro,
        p.cidade,
        p.estado,
        p.motivo || '',
        p.fonteKm || '',
        p.limiteVia ?? '',
        p.excessoKmh ?? '',
      ]
        .map(escapeCsvCell)
        .join(';')
    );
  }
  const csv = lines.join('\n');
  const filename = `rota_real_${new Date().toISOString().slice(0, 10)}.csv`;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
