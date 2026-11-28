'use client';

// Aviso de pedido nuevo para el tomador de pedidos:
//  - Campana de conserje sintetizada con Web Audio (parciales de campana real
//    + reverb de sala), sin archivos.
//  - Ticker en un Web Worker: Chrome frena los setInterval de las pestañas en
//    segundo plano (hasta 1 vez por minuto); los mensajes de un worker no, así
//    el panel sigue revisando aunque esté minimizado o detrás de otra ventana.
//  - Notificación del sistema (macOS / Windows) cuando la pestaña no está a la
//    vista: aparece arriba de todo y al tocarla vuelve al panel.

import { useCallback, useEffect, useRef, useState } from 'react';

// Parciales de una campana (relación con la fundamental, volumen, duración en s)
const PARCIALES: [number, number, number][] = [
  [0.5, 0.18, 2.6], // hum
  [1, 1, 2.4],
  [2.01, 0.55, 1.7],
  [2.76, 0.38, 1.25],
  [4.07, 0.2, 0.8],
  [5.42, 0.12, 0.5],
];

function impulsoSala(ctx: AudioContext, segundos = 2.4): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * segundos);
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2);
  }
  return buf;
}

export function useCampana() {
  const ctxRef = useRef<AudioContext | null>(null);
  const salidaRef = useRef<AudioNode | null>(null);
  const [bloqueado, setBloqueado] = useState(false);

  const asegurar = useCallback(() => {
    if (typeof window === 'undefined') return null;
    if (!ctxRef.current) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (!AC) return null;
      const ctx: AudioContext = new AC();
      // Cadena: seco + reverb → compresor suave → salida
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 3;
      const master = ctx.createGain();
      master.gain.value = 0.9;
      const seco = ctx.createGain();
      seco.gain.value = 0.8;
      const rev = ctx.createConvolver();
      rev.buffer = impulsoSala(ctx);
      const humedo = ctx.createGain();
      humedo.gain.value = 0.32;
      const entrada = ctx.createGain();
      entrada.connect(seco).connect(comp);
      entrada.connect(rev).connect(humedo).connect(comp);
      comp.connect(master).connect(ctx.destination);
      ctxRef.current = ctx;
      salidaRef.current = entrada;
    }
    setBloqueado(ctxRef.current.state === 'suspended');
    return ctxRef.current;
  }, []);

  const activar = useCallback(async () => {
    const ctx = asegurar();
    if (ctx && ctx.state === 'suspended') await ctx.resume().catch(() => {});
    setBloqueado(ctx?.state === 'suspended');
  }, [asegurar]);

  const golpe = useCallback((ctx: AudioContext, salida: AudioNode, f: number, t: number, vol: number) => {
    // Ataque metálico: un clic de ruido filtrado muy corto
    const n = Math.floor(ctx.sampleRate * 0.03);
    const b = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const ruido = ctx.createBufferSource();
    ruido.buffer = b;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = f * 3;
    bp.Q.value = 2;
    const gr = ctx.createGain();
    gr.gain.value = vol * 0.25;
    ruido.connect(bp).connect(gr).connect(salida);
    ruido.start(t);

    for (const [rel, amp, dur] of PARCIALES) {
      for (const det of [-1.5, 1.5]) {
        // dos osciladores apenas desafinados = brillo/“shimmer” de metal
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.value = f * rel;
        o.detune.value = det;
        const a = (vol * amp) / 2;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(a, t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(salida);
        o.start(t);
        o.stop(t + dur + 0.05);
      }
    }
  }, []);

  const sonar = useCallback(() => {
    const ctx = asegurar();
    const salida = salidaRef.current;
    if (!ctx || !salida || ctx.state === 'suspended') return;
    const t0 = ctx.currentTime + 0.02;
    // Campanada doble de conserje (Sol → Mi agudo) y un eco más suave
    golpe(ctx, salida, 784, t0, 0.32);
    golpe(ctx, salida, 1318.5, t0 + 0.2, 0.26);
    golpe(ctx, salida, 1046.5, t0 + 0.62, 0.12);
  }, [asegurar, golpe]);

  useEffect(() => {
    asegurar();
    const desbloquear = () => activar();
    window.addEventListener('pointerdown', desbloquear, { once: true });
    window.addEventListener('keydown', desbloquear, { once: true });
    return () => {
      window.removeEventListener('pointerdown', desbloquear);
      window.removeEventListener('keydown', desbloquear);
    };
  }, [asegurar, activar]);

  return { sonar, activar, bloqueado };
}

/** Llama a `fn` cada `ms` incluso con la pestaña en segundo plano. */
export function useTickerFondo(fn: () => void, ms: number) {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    let worker: Worker | null = null;
    let url: string | null = null;
    let iv: ReturnType<typeof setInterval> | null = null;
    try {
      url = URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0),${ms})`], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = () => fnRef.current();
    } catch {
      iv = setInterval(() => fnRef.current(), ms);
    }
    return () => {
      worker?.terminate();
      if (url) URL.revokeObjectURL(url);
      if (iv) clearInterval(iv);
    };
  }, [ms]);
}

export type PermisoAviso = 'granted' | 'denied' | 'default' | 'no-soportado';

export function usePermisoAvisos() {
  const [permiso, setPermiso] = useState<PermisoAviso>('default');
  useEffect(() => {
    setPermiso(typeof Notification === 'undefined' ? 'no-soportado' : (Notification.permission as PermisoAviso));
  }, []);
  const pedir = useCallback(async () => {
    if (typeof Notification === 'undefined') return;
    const r = await Notification.requestPermission().catch(() => 'denied' as const);
    setPermiso(r as PermisoAviso);
  }, []);
  return { permiso, pedir };
}

/** Notificación del sistema (solo si la pestaña no está a la vista). */
export function avisarSistema(titulo: string, cuerpo: string) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  try {
    const n = new Notification(titulo, {
      body: cuerpo,
      icon: '/carta/logo-royalty.png',
      badge: '/carta/logo-royalty.png',
      tag: 'royalty-pedido-nuevo',
      requireInteraction: true,
    } as NotificationOptions);
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    /* algunos navegadores solo permiten notificaciones desde un service worker */
  }
}
