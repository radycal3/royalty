'use client';

import { Filter, Search, X } from 'lucide-react';
import type { EstadoPedido } from '@/lib/tienda/tipos';
import type { CadeteActivo, PedidoTablero } from './actions';

export type Filtros = {
  q: string;
  tipo: '' | 'delivery' | 'retiro';
  medio: '' | 'efectivo' | 'transferencia' | 'mercadopago';
  pago: '' | 'pagado' | 'pendiente';
  cadete: string; // '' | 'sin' | id
  estado: '' | EstadoPedido;
  etiqueta: string;
};

export const FILTROS_VACIOS: Filtros = { q: '', tipo: '', medio: '', pago: '', cadete: '', estado: '', etiqueta: '' };

const normalizar = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

export function hayFiltros(f: Filtros) {
  return Object.values(f).some((v) => v !== '');
}

export function filtrarPedidos(pedidos: PedidoTablero[], f: Filtros): PedidoTablero[] {
  const q = normalizar(f.q.trim().replace(/^#/, ''));
  const qDigitos = q.replace(/\D/g, '');
  return pedidos.filter((p) => {
    if (f.tipo && p.tipo_entrega !== f.tipo) return false;
    if (f.medio && p.medio_pago !== f.medio) return false;
    if (f.pago === 'pagado' && !p.pagado) return false;
    if (f.pago === 'pendiente' && p.pagado) return false;
    if (f.cadete === 'sin' && p.cadete_id) return false;
    if (f.cadete && f.cadete !== 'sin' && p.cadete_id !== f.cadete) return false;
    if (f.estado && p.estado !== f.estado) return false;
    if (f.etiqueta && !p.etiquetas.includes(f.etiqueta)) return false;
    if (q) {
      const texto = normalizar(`${p.numero} ${p.cliente_nombre} ${p.direccion ?? ''} ${p.referencia ?? ''} ${p.etiquetas.join(' ')}`);
      const tel = p.cliente_telefono.replace(/^549/, '');
      const coincide = texto.includes(q) || (qDigitos.length >= 3 && (tel.includes(qDigitos) || String(p.numero) === qDigitos));
      if (!coincide) return false;
    }
    return true;
  });
}

const sel =
  'rounded-xl border border-border bg-surface px-2.5 py-2 text-xs font-medium text-text-secondary focus:border-gold focus:outline-none';

export function BarraFiltros({
  filtros,
  onChange,
  cadetes,
  etiquetas,
  visibles,
  total,
}: {
  filtros: Filtros;
  onChange: (f: Filtros) => void;
  cadetes: CadeteActivo[];
  etiquetas: string[];
  visibles: number;
  total: number;
}) {
  const set = <K extends keyof Filtros>(k: K, v: Filtros[K]) => onChange({ ...filtros, [k]: v });
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface p-2 shadow-[var(--shadow-card)]">
      <label className="relative flex min-w-[220px] flex-1 items-center">
        <Search className="pointer-events-none absolute left-3 h-4 w-4 text-text-muted" />
        <input
          value={filtros.q}
          onChange={(e) => set('q', e.target.value)}
          placeholder="Buscar por número, nombre, teléfono o dirección"
          aria-label="Buscar pedido"
          className="w-full rounded-xl border border-transparent bg-surface-alt py-2 pl-9 pr-8 text-sm focus:border-gold focus:bg-surface focus:outline-none"
        />
        {filtros.q && (
          <button onClick={() => set('q', '')} aria-label="Limpiar búsqueda" className="absolute right-2 rounded p-1 text-text-muted hover:text-text-primary">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </label>
      <Filter className="ml-1 h-4 w-4 text-text-muted" aria-hidden />
      <select aria-label="Entrega" className={sel} value={filtros.tipo} onChange={(e) => set('tipo', e.target.value as Filtros['tipo'])}>
        <option value="">Toda entrega</option>
        <option value="delivery">Delivery</option>
        <option value="retiro">Retiro</option>
      </select>
      <select aria-label="Medio de pago" className={sel} value={filtros.medio} onChange={(e) => set('medio', e.target.value as Filtros['medio'])}>
        <option value="">Todo medio</option>
        <option value="efectivo">Efectivo</option>
        <option value="transferencia">Transferencia</option>
        <option value="mercadopago">MercadoPago</option>
      </select>
      <select aria-label="Pago" className={sel} value={filtros.pago} onChange={(e) => set('pago', e.target.value as Filtros['pago'])}>
        <option value="">Pagado o no</option>
        <option value="pagado">Pagados</option>
        <option value="pendiente">Sin pagar</option>
      </select>
      <select aria-label="Cadete" className={sel} value={filtros.cadete} onChange={(e) => set('cadete', e.target.value)}>
        <option value="">Todo cadete</option>
        <option value="sin">Sin cadete</option>
        {cadetes.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nombre}
          </option>
        ))}
      </select>
      <select aria-label="Estado" className={sel} value={filtros.estado} onChange={(e) => set('estado', e.target.value as Filtros['estado'])}>
        <option value="">Todo estado</option>
        <option value="nuevo">Nuevos</option>
        <option value="preparando">En preparación</option>
        <option value="listo">Listos</option>
        <option value="en_camino">En camino</option>
        <option value="entregado">Entregados</option>
        <option value="cancelado">Cancelados</option>
      </select>
      {etiquetas.length > 0 && (
        <select aria-label="Etiqueta" className={sel} value={filtros.etiqueta} onChange={(e) => set('etiqueta', e.target.value)}>
          <option value="">Toda etiqueta</option>
          {etiquetas.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      )}
      {hayFiltros(filtros) && (
        <button onClick={() => onChange(FILTROS_VACIOS)} className="rounded-xl px-2.5 py-2 text-xs font-semibold text-brand hover:bg-gold-bg">
          Limpiar ({visibles} de {total})
        </button>
      )}
    </div>
  );
}
