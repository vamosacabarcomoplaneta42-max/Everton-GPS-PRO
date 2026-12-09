import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Maximize2, Minimize2, Crosshair } from 'lucide-react';

interface FleetMapProps {
  position: [number, number] | null;
  accuracyMeters: number | null;
  bearingDegrees: number;
  statusColor: string;
  drivenPath: [number, number][];
  plannedPath: [number, number][];
}

function createVehicleArrowIcon(angleDegrees: number, color: string): L.DivIcon {
  return L.divIcon({
    className: 'ev-vehicle-marker',
    html: `<div style="width:32px;height:32px;transform:rotate(${angleDegrees}deg);transform-origin:50% 50%;filter:drop-shadow(0 2px 6px rgba(0,0,0,0.65));">
      <svg viewBox="0 0 24 24" width="32" height="32">
        <path d="M12 1.5 L21 21 L12 16.5 L3 21 Z" fill="${color}" stroke="#04120e" stroke-width="1.4" stroke-linejoin="round"/>
      </svg>
    </div>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

export const FleetMap: React.FC<FleetMapProps> = ({
  position,
  accuracyMeters,
  bearingDegrees,
  statusColor,
  drivenPath,
  plannedPath,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const drivenPolylineRef = useRef<L.Polyline | null>(null);
  const plannedPolylineRef = useRef<L.Polyline | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [followVehicle, setFollowVehicle] = useState(true);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = position || [-29.6133, -52.1919];
    const map = L.map(containerRef.current, {
      zoomControl: false,
      attributionControl: true,
    }).setView(initialCenter, 14);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap',
    }).addTo(map);

    const marker = L.marker(initialCenter, {
      icon: createVehicleArrowIcon(bearingDegrees, statusColor),
    }).addTo(map);

    const circle = L.circle(initialCenter, {
      radius: accuracyMeters || 0,
      color: '#38bdf8',
      fillOpacity: 0.1,
      weight: 1,
    }).addTo(map);

    const drivenLine = L.polyline([], { color: '#10b981', weight: 4.5, opacity: 0.9 }).addTo(map);
    const plannedLine = L.polyline([], {
      color: '#38bdf8',
      weight: 4.5,
      opacity: 0.85,
      dashArray: '8,8',
    }).addTo(map);

    map.on('dragstart', () => {
      setFollowVehicle(false);
    });

    mapRef.current = map;
    markerRef.current = marker;
    accuracyCircleRef.current = circle;
    drivenPolylineRef.current = drivenLine;
    plannedPolylineRef.current = plannedLine;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    const circle = accuracyCircleRef.current;
    if (!map || !marker || !circle) return;

    if (position) {
      marker.setLatLng(position);
      marker.setIcon(createVehicleArrowIcon(bearingDegrees, statusColor));
      circle.setLatLng(position);
      circle.setRadius(accuracyMeters || 0);
      if (followVehicle) {
        map.setView(position, map.getZoom() < 14 ? 16 : map.getZoom(), { animate: true });
      }
    }
  }, [position, accuracyMeters, bearingDegrees, statusColor, followVehicle]);

  useEffect(() => {
    if (drivenPolylineRef.current) {
      drivenPolylineRef.current.setLatLngs(drivenPath);
    }
  }, [drivenPath]);

  useEffect(() => {
    if (plannedPolylineRef.current) {
      plannedPolylineRef.current.setLatLngs(plannedPath);
    }
  }, [plannedPath]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const t1 = setTimeout(() => map.invalidateSize(), 60);
    const t2 = setTimeout(() => map.invalidateSize(), 300);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [fullscreen]);

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-50 bg-[#080d15]'
          : 'relative w-full h-[320px] sm:h-[380px] lg:h-[440px] rounded-xl overflow-hidden border border-white/10 bg-[#080d15]'
      }
    >
      <div ref={containerRef} className="w-full h-full" />

      <div className="absolute top-3 right-3 z-[450] flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setFollowVehicle(true);
            if (position && mapRef.current) {
              mapRef.current.setView(position, Math.max(mapRef.current.getZoom(), 16));
            }
          }}
          title="Centralizar no veículo"
          className={`h-10 px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors backdrop-blur-md ${
            followVehicle
              ? 'bg-emerald-500/90 border-emerald-400 text-[#04120E]'
              : 'bg-[#111927]/90 border-white/15 text-slate-200 hover:bg-[#162032]'
          }`}
        >
          <Crosshair className="w-4 h-4" />
          <span className="hidden sm:inline whitespace-nowrap">Centralizar</span>
        </button>

        <button
          type="button"
          onClick={() => setFullscreen((f) => !f)}
          aria-label={fullscreen ? 'Sair da tela cheia' : 'Mapa em tela cheia'}
          className="h-10 w-10 rounded-lg bg-[#111927]/90 border border-white/15 text-slate-200 hover:bg-[#162032] flex items-center justify-center backdrop-blur-md transition-colors"
        >
          {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
};
