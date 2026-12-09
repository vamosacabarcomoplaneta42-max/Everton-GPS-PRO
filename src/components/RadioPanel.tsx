import React, { useEffect, useRef, useState } from 'react';
import { Mic, Send, Lock, Check, CheckCheck, Radio as RadioIcon, X } from 'lucide-react';
import { apiRequest } from '../utils/api';
import type { AppMode, RadioContact, RadioMessage, RadioStateResponse } from '../types';

interface RadioPanelProps {
  token: string;
  deviceId: string;
  channel: AppMode;
  defaultDisplayName: string;
  onJumpToPlans: () => void;
  onUnreadCountChange: (count: number) => void;
  isOpen: boolean;
  onClose: () => void;
}

const MAX_AUDIO_SECONDS = 20;
const AUDIO_BITRATE = 16000;

function pickAudioMime(): string {
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  for (const mime of options) {
    try {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      continue;
    }
  }
  return '';
}

export const RadioPanel: React.FC<RadioPanelProps> = ({
  token,
  deviceId,
  channel,
  defaultDisplayName,
  onJumpToPlans,
  onUnreadCountChange,
  isOpen,
  onClose,
}) => {
  const [displayName, setDisplayName] = useState<string>(() => {
    try {
      return localStorage.getItem('ev_chat_nome') || defaultDisplayName;
    } catch {
      return defaultDisplayName;
    }
  });
  const [liberado, setLiberado] = useState(false);
  const [messages, setMessages] = useState<RadioMessage[]>([]);
  const [contacts, setContacts] = useState<RadioContact[]>([]);
  const [receipts, setReceipts] = useState<Record<string, Record<string, number>>>({});
  const [recipientId, setRecipientId] = useState<string>('');
  const [textInput, setTextInput] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [recording, setRecording] = useState(false);
  const [inspectMsg, setInspectMsg] = useState<RadioMessage | null>(null);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const knownIdsRef = useRef<Set<string>>(new Set());
  const initialLoadedRef = useRef(false);
  const unreadRef = useRef(0);
  const audioQueueRef = useRef<Array<{ src: string; id: string; de: string }>>([]);
  const isPlayingRef = useRef(false);
  const playerRef = useRef<HTMLAudioElement | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const holdRef = useRef(false);
  const recordStartRef = useRef(0);
  const recordTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!displayName && defaultDisplayName) {
      setDisplayName(defaultDisplayName);
    }
  }, [defaultDisplayName, displayName]);

  useEffect(() => {
    knownIdsRef.current.clear();
    initialLoadedRef.current = false;
    setRecipientId('');
  }, [channel]);

  useEffect(() => {
    if (isOpen) {
      unreadRef.current = 0;
      onUnreadCountChange(0);
      setTimeout(() => listEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    }
  }, [isOpen, onUnreadCountChange]);

  function getSenderName(): string {
    return (displayName || defaultDisplayName || 'Operador').trim().slice(0, 24);
  }

  async function sendReceipts(updates: Record<string, number>) {
    if (!liberado || Object.keys(updates).length === 0) return;
    try {
      await apiRequest('/api/radio/receipts', {
        method: 'POST',
        token,
        body: { channel, deviceId, updates },
      });
    } catch {
      // Non-blocking receipt update
    }
  }

  function playNextQueuedAudio() {
    if (isPlayingRef.current || audioQueueRef.current.length === 0) return;
    if (recording) {
      setTimeout(playNextQueuedAudio, 600);
      return;
    }
    const item = audioQueueRef.current.shift();
    if (!item) return;

    isPlayingRef.current = true;
    if (!playerRef.current) {
      playerRef.current = new Audio();
    }
    const audio = playerRef.current;
    audio.onended = () => {
      void sendReceipts({ [item.id]: 2 });
      isPlayingRef.current = false;
      playNextQueuedAudio();
    };
    audio.onerror = () => {
      isPlayingRef.current = false;
      playNextQueuedAudio();
    };
    audio.src = item.src;
    audio.play().catch(() => {
      setStatusMsg(`Toque no play do áudio recebido de ${item.de}.`);
      isPlayingRef.current = false;
      playNextQueuedAudio();
    });
  }

  useEffect(() => {
    let active = true;

    async function fetchRadio() {
      try {
        const data = await apiRequest<RadioStateResponse>(`/api/radio/state?channel=${channel}`, {
          token,
        });
        if (!active) return;

        setLiberado(data.liberado);
        setContacts(data.contacts);
        setReceipts(data.receipts);

        const visible = data.messages.filter(
          (m) => m.deId === deviceId || !m.para || m.para === deviceId
        );
        setMessages(visible);

        const receiptBatch: Record<string, number> = {};
        let newCount = 0;

        for (const m of visible) {
          const isNew = initialLoadedRef.current && !knownIdsRef.current.has(m.id);
          knownIdsRef.current.add(m.id);

          if (m.deId !== deviceId) {
            const currentLvl = data.receipts[m.id]?.[deviceId] || 0;
            if (currentLvl < 1) receiptBatch[m.id] = 1;
            if (m.tipo !== 'audio' && isOpen && currentLvl < 2) {
              receiptBatch[m.id] = 2;
            }
            if (isNew) {
              if (m.tipo === 'audio' && m.audio) {
                audioQueueRef.current.push({ src: m.audio, id: m.id, de: m.de });
                playNextQueuedAudio();
              }
              if (!isOpen) newCount += 1;
            }
          }
        }

        if (!initialLoadedRef.current) {
          initialLoadedRef.current = true;
        }

        if (newCount > 0) {
          unreadRef.current += newCount;
          onUnreadCountChange(unreadRef.current);
        }

        if (Object.keys(receiptBatch).length > 0 && data.liberado) {
          void sendReceipts(receiptBatch);
        }
      } catch {
        // Keep current view during transient disconnects
      }
    }

    void fetchRadio();
    const pollId = window.setInterval(fetchRadio, 3500);
    return () => {
      active = false;
      window.clearInterval(pollId);
    };
  }, [token, channel, deviceId, isOpen]);

  useEffect(() => {
    if (!liberado) return;
    const pingPresence = () => {
      void apiRequest('/api/radio/presence', {
        method: 'POST',
        token,
        body: { channel, deviceId, nome: getSenderName() },
      }).catch(() => {});
    };
    pingPresence();
    const id = window.setInterval(pingPresence, 45000);
    return () => window.clearInterval(id);
  }, [liberado, token, channel, deviceId, displayName]);

  async function handleSendText(e: React.FormEvent) {
    e.preventDefault();
    const txt = textInput.trim();
    if (!txt || !liberado) return;
    setTextInput('');
    setStatusMsg('');

    const target = contacts.find((c) => c.deviceId === recipientId);
    try {
      const res = await apiRequest<{ message: RadioMessage }>('/api/radio/messages', {
        method: 'POST',
        token,
        body: {
          channel,
          deviceId,
          de: getSenderName(),
          tipo: 'texto',
          texto: txt,
          ...(recipientId ? { para: recipientId, paraNome: target?.nome || 'Privado' } : {}),
        },
      });
      knownIdsRef.current.add(res.message.id);
      setMessages((prev) => [...prev, res.message]);
      setTimeout(() => listEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Falha ao enviar mensagem.');
    }
  }

  async function startRecording() {
    if (recording || holdRef.current || !liberado) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setStatusMsg('Este navegador não suporta gravação de voz.');
      return;
    }
    holdRef.current = true;
    setStatusMsg('Liberando microfone...');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (!holdRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        setStatusMsg('');
        return;
      }
      streamRef.current = stream;
      chunksRef.current = [];
      const mime = pickAudioMime();
      const recorder = new MediaRecorder(stream, {
        audioBitsPerSecond: AUDIO_BITRATE,
        ...(mime ? { mimeType: mime } : {}),
      });
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        const durSec = (Date.now() - recordStartRef.current) / 1000;
        if (durSec < 0.6 || chunksRef.current.length === 0) {
          setStatusMsg('Áudio muito curto — segure o botão para falar.');
          return;
        }
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onloadend = async () => {
          setStatusMsg('Enviando áudio...');
          const target = contacts.find((c) => c.deviceId === recipientId);
          try {
            const res = await apiRequest<{ message: RadioMessage }>('/api/radio/messages', {
              method: 'POST',
              token,
              body: {
                channel,
                deviceId,
                de: getSenderName(),
                tipo: 'audio',
                audio: reader.result,
                dur: Math.round(durSec),
                ...(recipientId ? { para: recipientId, paraNome: target?.nome || 'Privado' } : {}),
              },
            });
            knownIdsRef.current.add(res.message.id);
            setMessages((prev) => [...prev, res.message]);
            setStatusMsg('Áudio enviado.');
            setTimeout(() => listEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 40);
          } catch (err) {
            setStatusMsg(err instanceof Error ? err.message : 'Falha ao enviar áudio.');
          }
        };
        reader.readAsDataURL(blob);
      };

      recorderRef.current = recorder;
      recorder.start();
      recordStartRef.current = Date.now();
      setRecording(true);
      setStatusMsg(`Gravando (máx. ${MAX_AUDIO_SECONDS}s)...`);
      recordTimerRef.current = window.setTimeout(stopRecording, MAX_AUDIO_SECONDS * 1000);
    } catch (err) {
      holdRef.current = false;
      setStatusMsg(err instanceof Error ? `Microfone indisponível: ${err.message}` : 'Sem acesso ao microfone.');
    }
  }

  function stopRecording() {
    holdRef.current = false;
    if (!recording) return;
    setRecording(false);
    if (recordTimerRef.current) {
      window.clearTimeout(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    try {
      recorderRef.current?.stop();
    } catch {
      setStatusMsg('Erro ao encerrar gravação.');
    }
  }

  const otherContacts = contacts.filter((c) => c.deviceId !== deviceId);
  const now = Date.now();
  const channelLabel = channel === 'familia' ? 'da família' : 'da frota';

  function getRecipientsForMessage(m: RadioMessage): Array<{ id: string; nome: string }> {
    if (m.para) {
      const c = contacts.find((x) => x.deviceId === m.para);
      return [{ id: m.para, nome: m.paraNome || c?.nome || 'Destinatário' }];
    }
    return otherContacts.map((c) => ({ id: c.deviceId, nome: c.nome }));
  }

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4">
      <div className="w-full sm:max-w-lg h-[82vh] sm:h-[640px] bg-[#111927] border border-white/15 rounded-t-2xl sm:rounded-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <RadioIcon className="w-4 h-4 text-emerald-400 shrink-0" />
            <h3 className="font-display font-bold text-sm text-white truncate">
              Rádio {channelLabel}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              maxLength={20}
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                try {
                  localStorage.setItem('ev_chat_nome', e.target.value);
                } catch {
                  // ignore
                }
              }}
              placeholder="Seu nome"
              className="w-28 rounded-lg bg-[#162032] border border-white/10 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-400"
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar rádio"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-white/10 bg-[#0e1522] text-xs">
          <span className="text-slate-400 shrink-0">Para:</span>
          <select
            value={recipientId}
            onChange={(e) => setRecipientId(e.target.value)}
            className="flex-1 rounded-lg bg-[#162032] border border-white/10 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-400"
          >
            <option value="">Todos {channelLabel}</option>
            {otherContacts.map((c) => {
              const online = now - c.ts < 180_000;
              return (
                <option key={c.deviceId} value={c.deviceId}>
                  {online ? '● ' : '○ '}
                  {c.nome}
                </option>
              );
            })}
          </select>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {messages.length === 0 ? (
            <div className="text-center py-12 text-xs text-slate-500">
              {liberado
                ? 'Nenhuma mensagem nas últimas 24 horas. Segure o botão abaixo para falar ou envie um texto.'
                : 'O canal de rádio está bloqueado no plano atual.'}
            </div>
          ) : (
            messages.map((m) => {
              const isMine = m.deId === deviceId;
              const hora = new Date(m.ts).toLocaleTimeString('pt-BR', {
                hour: '2-digit',
                minute: '2-digit',
              });
              const dests = isMine ? getRecipientsForMessage(m) : [];
              const recMap = receipts[m.id] || {};
              const delivered = dests.filter((d) => (recMap[d.id] || 0) >= 1).length;
              const read = dests.filter((d) => (recMap[d.id] || 0) >= 2).length;
              const allRead = dests.length > 0 && read === dests.length;

              return (
                <div
                  key={m.id}
                  className={`max-w-[85%] rounded-xl px-3.5 py-2.5 border text-sm ${
                    isMine
                      ? 'ml-auto bg-emerald-500/12 border-emerald-500/30 text-white'
                      : 'mr-auto bg-[#162032] border-white/10 text-slate-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 text-[11px] text-slate-400 mb-1">
                    <button
                      type="button"
                      disabled={isMine}
                      onClick={() => {
                        if (!isMine && otherContacts.some((c) => c.deviceId === m.deId)) {
                          setRecipientId(m.deId);
                          setStatusMsg(`Respondendo privado para ${m.de}`);
                        }
                      }}
                      className="font-medium text-left truncate disabled:cursor-default hover:text-emerald-300"
                    >
                      {isMine ? `Você${m.para ? ` → ${m.paraNome || 'Privado'}` : ''}` : m.de}
                      {m.para ? ' (Privado)' : ''} · {hora}
                    </button>

                    {isMine && (
                      <button
                        type="button"
                        onClick={() => setInspectMsg(m)}
                        title="Ver recibos de entrega"
                        className={`flex items-center gap-0.5 shrink-0 ${
                          allRead ? 'text-sky-400' : 'text-slate-400'
                        }`}
                      >
                        {delivered > 0 ? <CheckCheck className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                        {!m.para && dests.length > 0 && delivered > 0 && (
                          <span className="font-mono text-[10px]">
                            {delivered}/{dests.length}
                          </span>
                        )}
                      </button>
                    )}
                  </div>

                  {m.tipo === 'audio' && m.audio ? (
                    <audio
                      controls
                      preload="none"
                      src={m.audio}
                      onPlay={() => {
                        if (!isMine) void sendReceipts({ [m.id]: 2 });
                      }}
                      className="w-56 max-w-full h-9 mt-1"
                    />
                  ) : (
                    <p className="break-words leading-relaxed">{m.texto}</p>
                  )}
                </div>
              );
            })
          )}
          <div ref={listEndRef} />
        </div>

        <div className="p-3.5 border-t border-white/10 bg-[#0e1522] space-y-2.5">
          {liberado ? (
            <>
              <form onSubmit={handleSendText} className="flex gap-2">
                <input
                  type="text"
                  maxLength={300}
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder="Digite uma mensagem..."
                  className="flex-1 rounded-lg bg-[#162032] border border-white/10 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04120E] font-display font-bold text-xs px-4 py-2 flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Enviar</span>
                </button>
              </form>

              <button
                type="button"
                onPointerDown={(e) => {
                  e.preventDefault();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                  void startRecording();
                }}
                onPointerUp={stopRecording}
                onPointerCancel={stopRecording}
                onContextMenu={(e) => e.preventDefault()}
                className={`w-full rounded-xl py-4 font-display font-bold text-sm flex items-center justify-center gap-2 select-none touch-none transition-colors ${
                  recording
                    ? 'bg-rose-600 text-white'
                    : 'bg-sky-500 hover:bg-sky-400 text-[#04141F]'
                }`}
              >
                <Mic className="w-4 h-4" />
                <span>{recording ? 'FALANDO... solte para enviar' : 'SEGURE PARA FALAR'}</span>
              </button>
            </>
          ) : (
            <div className="space-y-2 text-center py-2">
              <div className="flex items-center justify-center gap-2 text-xs text-amber-300">
                <Lock className="w-4 h-4" />
                <span>Rádio disponível apenas para planos com Rádio ou durante o teste grátis.</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJumpToPlans();
                }}
                className="w-full rounded-lg bg-sky-500 hover:bg-sky-400 text-[#04141F] font-display font-bold text-sm py-3"
              >
                Ver planos com Rádio
              </button>
            </div>
          )}

          {statusMsg && <p className="text-[11px] text-center text-slate-400">{statusMsg}</p>}
        </div>

        {inspectMsg && (
          <div className="absolute inset-0 bg-black/70 flex items-center justify-center p-4">
            <div className="bg-[#111927] border border-white/15 rounded-xl p-4 max-w-sm w-full space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-display text-sm font-bold text-white">Confirmação de leitura</h4>
                <button
                  type="button"
                  onClick={() => setInspectMsg(null)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-1.5 text-xs text-slate-300 max-h-48 overflow-y-auto">
                {getRecipientsForMessage(inspectMsg).length === 0 ? (
                  <p className="text-slate-400">Ninguém mais está no canal no momento.</p>
                ) : (
                  getRecipientsForMessage(inspectMsg).map((d) => {
                    const lvl = receipts[inspectMsg.id]?.[d.id] || 0;
                    const label =
                      lvl >= 2
                        ? inspectMsg.tipo === 'audio'
                          ? 'ouviu'
                          : 'viu'
                        : lvl >= 1
                          ? 'chegou no aparelho'
                          : 'ainda não chegou';
                    return (
                      <div key={d.id} className="flex items-center justify-between py-1 border-b border-white/5">
                        <span className="font-medium text-white">{d.nome}</span>
                        <span className={lvl >= 2 ? 'text-sky-400' : 'text-slate-400'}>{label}</span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
