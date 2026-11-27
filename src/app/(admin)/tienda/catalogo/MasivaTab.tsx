'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Search, Upload } from 'lucide-react';
import { Badge, Button, Card, Input, Modal, Select } from '@/components/ui';
import { formatARS } from '@/lib/utils/format';
import { guardarCambiosMasivos, guardarProducto } from './actions';
import type { CambioPresentacion, CambioProducto, CtxCatalogo, ProductoInput } from './tipos';

// Planilla de edición masiva: una fila por producto (o por presentación si el
// producto tiene varias). Se edita en borrador y se guarda todo junto.

type Fila = {
  key: string;
  tipo: 'producto' | 'presentacion';
  id: string;
  productoId: string;
  nombre: string;
  presentacion: string | null;
  categoria_id: string;
  precio: number;
  precio_oferta: number | null;
  visible: boolean;
  sin_stock: boolean;
  stock: number | null;
};

type Borrador = Partial<Pick<Fila, 'precio' | 'precio_oferta' | 'visible' | 'sin_stock' | 'stock' | 'categoria_id'>>;

const redondear100 = (n: number) => Math.max(0, Math.round(n / 100) * 100);

function normalizar(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

const siNo = (v: unknown) => /^(si|sí|s|1|true|x|yes)$/i.test(String(v ?? '').trim());

export default function MasivaTab({ catalogo, recargar, toast }: CtxCatalogo) {
  const [borrador, setBorrador] = useState<Record<string, Borrador>>({});
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busqueda, setBusqueda] = useState('');
  const [catFiltro, setCatFiltro] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [ajuste, setAjuste] = useState({ modo: 'pct' as 'pct' | 'monto', valor: '', signo: 1 as 1 | -1 });
  const [ofertaPct, setOfertaPct] = useState('');
  const [importacion, setImportacion] = useState<{ cambios: Record<string, Borrador>; nuevas: ProductoInput[]; errores: string[] } | null>(null);
  const [confirmarNuevas, setConfirmarNuevas] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const filas = useMemo<Fila[]>(() => {
    const out: Fila[] = [];
    for (const p of catalogo.productos) {
      if (p.presentaciones.length) {
        for (const pr of p.presentaciones) {
          if (!pr.id) continue;
          out.push({
            key: `pr:${pr.id}`,
            tipo: 'presentacion',
            id: pr.id,
            productoId: p.id,
            nombre: p.nombre,
            presentacion: pr.nombre,
            categoria_id: p.categoria_id,
            precio: pr.precio,
            precio_oferta: pr.precio_oferta,
            visible: pr.activa,
            sin_stock: pr.sin_stock,
            stock: pr.stock,
          });
        }
      } else {
        out.push({
          key: `p:${p.id}`,
          tipo: 'producto',
          id: p.id,
          productoId: p.id,
          nombre: p.nombre,
          presentacion: null,
          categoria_id: p.categoria_id,
          precio: p.precio,
          precio_oferta: p.precio_oferta,
          visible: p.activo,
          sin_stock: p.sin_stock,
          stock: p.stock,
        });
      }
    }
    return out;
  }, [catalogo]);

  // Si se recarga el catálogo, se descarta el borrador de filas que ya no existen
  useEffect(() => {
    const keys = new Set(filas.map((f) => f.key));
    setBorrador((b) => Object.fromEntries(Object.entries(b).filter(([k]) => keys.has(k))));
    setSel((s) => new Set(Array.from(s).filter((k) => keys.has(k))));
  }, [filas]);

  const valor = <K extends keyof Borrador>(f: Fila, k: K): Fila[K] => (borrador[f.key]?.[k] !== undefined ? (borrador[f.key]![k] as Fila[K]) : f[k]);
  const setCampo = (f: Fila, cambio: Borrador) =>
    setBorrador((b) => {
      const n = { ...(b[f.key] || {}), ...cambio };
      // limpiar campos que volvieron al valor original
      for (const k of Object.keys(n) as (keyof Borrador)[]) if (n[k] === f[k]) delete n[k];
      const out = { ...b };
      if (Object.keys(n).length) out[f.key] = n;
      else delete out[f.key];
      return out;
    });

  const q = normalizar(busqueda.trim());
  const visibles = filas.filter((f) => (!catFiltro || f.categoria_id === catFiltro) && (!q || normalizar(`${f.nombre} ${f.presentacion ?? ''}`).includes(q)));
  const cambios = Object.keys(borrador).length;
  const seleccionadas = filas.filter((f) => sel.has(f.key));
  const nombreCat = new Map(catalogo.categorias.map((c) => [c.id, c.nombre]));

  function aplicarASeleccion(fn: (f: Fila) => Borrador) {
    if (!seleccionadas.length) return toast('Seleccioná filas primero', 'error');
    for (const f of seleccionadas) setCampo(f, fn(f));
  }

  async function guardar() {
    const prods: CambioProducto[] = [];
    const pres: CambioPresentacion[] = [];
    for (const f of filas) {
      const b = borrador[f.key];
      if (!b) continue;
      if (f.tipo === 'producto') {
        prods.push({
          id: f.id,
          ...(b.precio !== undefined && { precio: b.precio }),
          ...(b.precio_oferta !== undefined && { precio_oferta: b.precio_oferta }),
          ...(b.visible !== undefined && { activo: b.visible }),
          ...(b.sin_stock !== undefined && { sin_stock: b.sin_stock }),
          ...(b.stock !== undefined && { stock: b.stock }),
          ...(b.categoria_id !== undefined && { categoria_id: b.categoria_id }),
        });
      } else {
        pres.push({
          id: f.id,
          ...(b.precio !== undefined && { precio: b.precio }),
          ...(b.precio_oferta !== undefined && { precio_oferta: b.precio_oferta }),
          ...(b.visible !== undefined && { activa: b.visible }),
          ...(b.sin_stock !== undefined && { sin_stock: b.sin_stock }),
          ...(b.stock !== undefined && { stock: b.stock }),
        });
        if (b.categoria_id !== undefined) prods.push({ id: f.productoId, categoria_id: b.categoria_id });
      }
    }
    setGuardando(true);
    const r = await guardarCambiosMasivos({ productos: prods, presentaciones: pres });
    setGuardando(false);
    if (!r.ok) return toast(r.mensaje, 'error');
    toast(`Listo: ${r.data?.aplicados ?? 0} cambios guardados`);
    setBorrador({});
    setSel(new Set());
    await recargar();
  }

  // ─── Excel ───────────────────────────────────────────────────────────────

  async function exportar() {
    const XLSX = await import('xlsx');
    const datos = filas.map((f) => ({
      id: f.id,
      tipo: f.tipo,
      producto: f.nombre,
      presentacion: f.presentacion ?? '',
      categoria: nombreCat.get(f.categoria_id) ?? '',
      precio: f.precio,
      oferta: f.precio_oferta ?? '',
      visible: f.visible ? 'SI' : 'NO',
      sin_stock: f.sin_stock ? 'SI' : 'NO',
      stock: f.stock ?? '',
    }));
    const ws = XLSX.utils.json_to_sheet(datos);
    ws['!cols'] = [{ wch: 38 }, { wch: 12 }, { wch: 46 }, { wch: 14 }, { wch: 16 }, { wch: 10 }, { wch: 10 }, { wch: 8 }, { wch: 10 }, { wch: 8 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Carta');
    const hoy = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `carta-royalty-${hoy}.xlsx`);
  }

  async function importar(file: File) {
    const XLSX = await import('xlsx');
    const wb = XLSX.read(await file.arrayBuffer());
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
    const porKey = new Map(filas.map((f) => [f.key, f]));
    const catPorNombre = new Map(catalogo.categorias.map((c) => [normalizar(c.nombre), c.id]));
    const cambiosImp: Record<string, Borrador> = {};
    const nuevas: ProductoInput[] = [];
    const errores: string[] = [];
    const num = (v: unknown) => {
      const s = String(v ?? '').replace(/[^\d.,-]/g, '').replace(/\./g, '').replace(',', '.');
      return s === '' ? null : Number(s);
    };

    rows.forEach((r, i) => {
      const fila = i + 2;
      const id = String(r.id ?? '').trim();
      const tipo = String(r.tipo ?? '').trim() === 'presentacion' ? 'presentacion' : 'producto';
      const precio = num(r.precio);
      const oferta = num(r.oferta);
      const stockRaw = String(r.stock ?? '').trim();
      const stock = stockRaw === '' ? null : Number(stockRaw);
      const catId = catPorNombre.get(normalizar(String(r.categoria ?? '')));
      if (precio == null || !Number.isFinite(precio) || precio < 0) return errores.push(`Fila ${fila}: precio inválido`);
      if (oferta != null && (oferta <= 0 || oferta >= precio)) return errores.push(`Fila ${fila}: la oferta tiene que ser menor que el precio`);
      if (stock != null && (!Number.isInteger(stock) || stock < 0)) return errores.push(`Fila ${fila}: stock inválido`);

      if (!id) {
        const nombre = String(r.producto ?? '').trim();
        if (!nombre) return errores.push(`Fila ${fila}: falta el nombre del producto nuevo`);
        if (!catId) return errores.push(`Fila ${fila}: la categoría «${r.categoria}» no existe`);
        nuevas.push({
          categoria_id: catId,
          nombre,
          descripcion: '',
          precio,
          precio_oferta: oferta,
          imagen_url: null,
          activo: r.visible === '' ? false : siNo(r.visible),
          sin_stock: siNo(r.sin_stock),
          destacado: false,
          etiqueta: null,
          producto_id: null,
          opcion_ids: [],
          grupo: null,
          solo_entregas: null,
          solo_pagos: null,
          stock,
          imagenes: [],
          presentaciones: [],
        });
        return;
      }
      const f = porKey.get(`${tipo === 'presentacion' ? 'pr' : 'p'}:${id}`);
      if (!f) return errores.push(`Fila ${fila}: no encontré el id ${id.slice(0, 8)}… (¿lo borraron?)`);
      const b: Borrador = {};
      if (precio !== f.precio) b.precio = precio;
      if ((oferta ?? null) !== (f.precio_oferta ?? null)) b.precio_oferta = oferta;
      if (siNo(r.visible) !== f.visible) b.visible = siNo(r.visible);
      if (siNo(r.sin_stock) !== f.sin_stock) b.sin_stock = siNo(r.sin_stock);
      if ((stock ?? null) !== (f.stock ?? null)) b.stock = stock;
      if (catId && catId !== f.categoria_id) b.categoria_id = catId;
      if (Object.keys(b).length) cambiosImp[f.key] = b;
    });
    setConfirmarNuevas(false);
    setImportacion({ cambios: cambiosImp, nuevas, errores });
  }

  async function aplicarImportacion() {
    if (!importacion) return;
    // 1) cambios a filas existentes → al borrador (se revisan y se guardan con el botón)
    setBorrador((b) => ({ ...b, ...importacion.cambios }));
    // 2) productos nuevos: solo si se confirmó explícitamente
    let creados = 0;
    if (confirmarNuevas) {
      for (const n of importacion.nuevas) {
        const r = await guardarProducto(n);
        if (r.ok) creados++;
        else toast(`No se pudo crear «${n.nombre}»: ${r.mensaje}`, 'error');
      }
    }
    const nCambios = Object.keys(importacion.cambios).length;
    setImportacion(null);
    toast(`${nCambios} filas con cambios cargadas en la planilla${creados ? ` · ${creados} productos nuevos creados (ocultos si no decías visible)` : ''}. Revisá y tocá «Guardar cambios».`);
    if (creados) await recargar();
  }

  const celdaNum = 'w-24 rounded-lg border bg-surface px-2 py-1.5 text-right text-sm tabular-nums focus:border-gold focus:outline-none';

  return (
    <div className="space-y-4 pb-20">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
          <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar…" className="pl-10" aria-label="Buscar" />
        </div>
        <Select value={catFiltro} onChange={(e) => setCatFiltro(e.target.value)} aria-label="Filtrar por categoría" className="!w-auto">
          <option value="">Todas las categorías</option>
          {catalogo.categorias.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
            </option>
          ))}
        </Select>
        <Button variant="secondary" onClick={exportar}>
          <Download className="h-4 w-4" /> Exportar Excel
        </Button>
        <Button variant="secondary" onClick={() => inputRef.current?.click()}>
          <Upload className="h-4 w-4" /> Importar Excel
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) importar(f).catch(() => toast('No pude leer el archivo. Usá el Excel exportado desde acá.', 'error'));
          }}
        />
      </div>

      {/* Acciones sobre la selección */}
      <Card className="!p-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm">
          <span className="font-semibold text-text-primary">{seleccionadas.length} seleccionadas</span>
          <div className="flex items-center gap-1.5">
            <Select value={String(ajuste.signo)} onChange={(e) => setAjuste({ ...ajuste, signo: Number(e.target.value) as 1 | -1 })} className="!w-auto !py-1.5 text-xs" aria-label="Subir o bajar">
              <option value="1">Subir</option>
              <option value="-1">Bajar</option>
            </Select>
            <input
              value={ajuste.valor}
              onChange={(e) => setAjuste({ ...ajuste, valor: e.target.value.replace(/[^\d.]/g, '').slice(0, 7) })}
              placeholder="10"
              aria-label="Cuánto"
              className="w-16 rounded-lg border border-border bg-surface px-2 py-1.5 text-right text-xs tabular-nums focus:border-gold focus:outline-none"
            />
            <Select value={ajuste.modo} onChange={(e) => setAjuste({ ...ajuste, modo: e.target.value as 'pct' | 'monto' })} className="!w-auto !py-1.5 text-xs" aria-label="Unidad">
              <option value="pct">%</option>
              <option value="monto">$</option>
            </Select>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const v = Number(ajuste.valor);
                if (!v) return toast('Indicá cuánto', 'error');
                aplicarASeleccion((f) => {
                  const actual = valor(f, 'precio') as number;
                  const nuevo = ajuste.modo === 'pct' ? actual * (1 + (ajuste.signo * v) / 100) : actual + ajuste.signo * v;
                  const precio = redondear100(nuevo);
                  const of = valor(f, 'precio_oferta') as number | null;
                  return { precio, ...(of != null && of >= precio ? { precio_oferta: null } : {}) };
                });
              }}
            >
              Aplicar (redondea a $100)
            </Button>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              value={ofertaPct}
              onChange={(e) => setOfertaPct(e.target.value.replace(/\D/g, '').slice(0, 2))}
              placeholder="15"
              aria-label="Porcentaje de oferta"
              className="w-14 rounded-lg border border-border bg-surface px-2 py-1.5 text-right text-xs tabular-nums focus:border-gold focus:outline-none"
            />
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const v = Number(ofertaPct);
                if (!v || v >= 100) return toast('Indicá un % entre 1 y 99', 'error');
                aplicarASeleccion((f) => ({ precio_oferta: redondear100((valor(f, 'precio') as number) * (1 - v / 100)) }));
              }}
            >
              % de oferta
            </Button>
            <Button size="sm" variant="ghost" onClick={() => aplicarASeleccion(() => ({ precio_oferta: null }))}>
              Quitar oferta
            </Button>
          </div>
          <Select
            value=""
            onChange={(e) => {
              const c = e.target.value;
              if (c) aplicarASeleccion(() => ({ categoria_id: c }));
            }}
            className="!w-auto !py-1.5 text-xs"
            aria-label="Mover a categoría"
          >
            <option value="">Mover a categoría…</option>
            {catalogo.categorias.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nombre}
              </option>
            ))}
          </Select>
          <Button size="sm" variant="ghost" onClick={() => aplicarASeleccion(() => ({ visible: true }))}>
            Mostrar
          </Button>
          <Button size="sm" variant="ghost" onClick={() => aplicarASeleccion(() => ({ visible: false }))}>
            Ocultar
          </Button>
        </div>
      </Card>

      <Card padded={false} className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-border bg-surface-alt text-left">
                <th className="w-10 px-3 py-3">
                  <input
                    type="checkbox"
                    aria-label="Seleccionar todas las visibles"
                    checked={visibles.length > 0 && visibles.every((f) => sel.has(f.key))}
                    onChange={(e) => {
                      const n = new Set(sel);
                      for (const f of visibles) {
                        if (e.target.checked) n.add(f.key);
                        else n.delete(f.key);
                      }
                      setSel(n);
                    }}
                    className="h-4 w-4 accent-[var(--color-gold-dark)]"
                  />
                </th>
                <th className="px-3 py-3">Producto</th>
                <th className="px-3 py-3">Categoría</th>
                <th className="px-3 py-3 text-right">Precio</th>
                <th className="px-3 py-3 text-right">Oferta</th>
                <th className="px-3 py-3 text-center">Visible</th>
                <th className="px-3 py-3 text-center">Sin stock</th>
                <th className="px-3 py-3 text-right">Stock</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((f) => {
                const b = borrador[f.key] || {};
                const cls = (k: keyof Borrador) => (b[k] !== undefined ? 'border-gold/60 bg-gold-bg/50' : 'border-border');
                return (
                  <tr key={f.key} className={`border-b border-border/60 last:border-0 ${sel.has(f.key) ? 'bg-gold-bg/20' : ''}`}>
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label={`Seleccionar ${f.nombre}`}
                        checked={sel.has(f.key)}
                        onChange={(e) => {
                          const n = new Set(sel);
                          if (e.target.checked) n.add(f.key);
                          else n.delete(f.key);
                          setSel(n);
                        }}
                        className="h-4 w-4 accent-[var(--color-gold-dark)]"
                      />
                    </td>
                    <td className="max-w-[320px] px-3 py-2">
                      <p className="truncate font-medium text-text-primary">{f.nombre}</p>
                      {f.presentacion && <p className="text-[11px] text-gold-dark">{f.presentacion}</p>}
                    </td>
                    <td className="px-3 py-2">
                      <select
                        value={valor(f, 'categoria_id') as string}
                        onChange={(e) => setCampo(f, { categoria_id: e.target.value })}
                        aria-label={`Categoría de ${f.nombre}`}
                        className={`rounded-lg border bg-surface px-2 py-1.5 text-xs focus:border-gold focus:outline-none ${cls('categoria_id')}`}
                      >
                        {catalogo.categorias.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.nombre}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input
                        inputMode="numeric"
                        value={(valor(f, 'precio') as number).toLocaleString('es-AR')}
                        onChange={(e) => setCampo(f, { precio: Number(e.target.value.replace(/\D/g, '') || 0) })}
                        aria-label={`Precio de ${f.nombre}`}
                        className={`${celdaNum} ${cls('precio')}`}
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input
                        inputMode="numeric"
                        value={valor(f, 'precio_oferta') == null ? '' : (valor(f, 'precio_oferta') as number).toLocaleString('es-AR')}
                        onChange={(e) => {
                          const d = e.target.value.replace(/\D/g, '');
                          setCampo(f, { precio_oferta: d ? Number(d) : null });
                        }}
                        placeholder="—"
                        aria-label={`Oferta de ${f.nombre}`}
                        className={`${celdaNum} ${cls('precio_oferta')}`}
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={valor(f, 'visible') as boolean}
                        onChange={(e) => setCampo(f, { visible: e.target.checked })}
                        aria-label={`Visible: ${f.nombre}`}
                        className={`h-4 w-4 accent-[var(--color-gold-dark)] ${b.visible !== undefined ? 'ring-2 ring-gold/50' : ''}`}
                      />
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={valor(f, 'sin_stock') as boolean}
                        onChange={(e) => setCampo(f, { sin_stock: e.target.checked })}
                        aria-label={`Sin stock: ${f.nombre}`}
                        className={`h-4 w-4 accent-[var(--color-gold-dark)] ${b.sin_stock !== undefined ? 'ring-2 ring-gold/50' : ''}`}
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <input
                        inputMode="numeric"
                        value={valor(f, 'stock') == null ? '' : String(valor(f, 'stock'))}
                        onChange={(e) => {
                          const d = e.target.value.replace(/\D/g, '').slice(0, 6);
                          setCampo(f, { stock: d === '' ? null : Number(d) });
                        }}
                        placeholder="∞"
                        aria-label={`Stock de ${f.nombre}`}
                        className={`w-20 rounded-lg border bg-surface px-2 py-1.5 text-right text-sm tabular-nums focus:border-gold focus:outline-none ${cls('stock')}`}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Barra de guardado */}
      {cambios > 0 && (
        <div className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 lg:pl-64">
          <div className="flex items-center gap-3 rounded-2xl bg-ink px-4 py-3 text-white shadow-[var(--shadow-pop)] ring-1 ring-gold/30">
            <span className="text-sm">
              <strong className="text-gold-light">{cambios}</strong> fila{cambios > 1 ? 's' : ''} con cambios
            </span>
            <Button size="sm" variant="ghost" className="!text-white/70 hover:!bg-white/10" onClick={() => setBorrador({})} disabled={guardando}>
              Descartar
            </Button>
            <Button size="sm" variant="gold" onClick={guardar} loading={guardando}>
              Guardar cambios
            </Button>
          </div>
        </div>
      )}

      <Modal
        open={!!importacion}
        onClose={() => setImportacion(null)}
        title="Revisar importación"
        footer={
          <>
            <Button variant="secondary" onClick={() => setImportacion(null)}>
              Cancelar
            </Button>
            <Button
              variant="gold"
              onClick={aplicarImportacion}
              disabled={!importacion || (Object.keys(importacion.cambios).length === 0 && (!confirmarNuevas || importacion.nuevas.length === 0))}
            >
              Cargar cambios
            </Button>
          </>
        }
      >
        {importacion && (
          <div className="space-y-3 text-sm">
            <p className="text-text-secondary">
              Nada se guarda todavía: los cambios pasan a la planilla (resaltados) y los confirmás con «Guardar cambios».
            </p>
            <div className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-border p-2">
              {Object.keys(importacion.cambios).length === 0 && <p className="px-2 py-1 text-text-muted">No hay cambios en productos existentes.</p>}
              {Object.entries(importacion.cambios).map(([k, b]) => {
                const f = filas.find((x) => x.key === k)!;
                const partes: string[] = [];
                if (b.precio !== undefined) partes.push(`precio ${formatARS(f.precio)} → ${formatARS(b.precio)}`);
                if (b.precio_oferta !== undefined) partes.push(`oferta ${f.precio_oferta ? formatARS(f.precio_oferta) : '—'} → ${b.precio_oferta ? formatARS(b.precio_oferta) : '—'}`);
                if (b.visible !== undefined) partes.push(b.visible ? 'mostrar' : 'ocultar');
                if (b.sin_stock !== undefined) partes.push(b.sin_stock ? 'sin stock' : 'con stock');
                if (b.stock !== undefined) partes.push(`stock ${f.stock ?? '∞'} → ${b.stock ?? '∞'}`);
                if (b.categoria_id !== undefined) partes.push(`→ ${nombreCat.get(b.categoria_id)}`);
                return (
                  <p key={k} className="px-2 py-1">
                    <strong className="text-text-primary">
                      {f.nombre}
                      {f.presentacion ? ` · ${f.presentacion}` : ''}
                    </strong>
                    <span className="text-text-muted"> — {partes.join(', ')}</span>
                  </p>
                );
              })}
            </div>
            {importacion.nuevas.length > 0 && (
              <label className="flex items-start gap-2 rounded-xl bg-warning-bg px-3 py-2.5 text-warning">
                <input type="checkbox" checked={confirmarNuevas} onChange={(e) => setConfirmarNuevas(e.target.checked)} className="mt-0.5 h-4 w-4" />
                <span>
                  Crear <strong>{importacion.nuevas.length}</strong> producto{importacion.nuevas.length > 1 ? 's' : ''} nuevo{importacion.nuevas.length > 1 ? 's' : ''} (filas sin id):{' '}
                  {importacion.nuevas.map((n) => n.nombre).join(', ')}
                </span>
              </label>
            )}
            {importacion.errores.length > 0 && (
              <div className="rounded-xl bg-negative-bg px-3 py-2.5 text-negative">
                <p className="font-semibold">Filas ignoradas ({importacion.errores.length})</p>
                <ul className="mt-1 list-disc pl-5 text-xs">
                  {importacion.errores.slice(0, 8).map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            )}
            <Badge color="gold">Tip: exportá, editá en Excel y volvé a importar</Badge>
          </div>
        )}
      </Modal>
    </div>
  );
}
