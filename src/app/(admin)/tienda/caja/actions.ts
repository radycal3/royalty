'use server';

// Caja y pagos: turnos con arqueo, movimientos manuales y cobros de pedidos.
// Toda acción exige admin antes de usar el cliente con service role.

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { fechaOperativa } from '@/lib/tienda/calculo';
import {
  calcularResumen,
  cobraElCadete,
  quitarCobro,
  registrarCobro,
  registrarDevolucion,
  sincronizarCobros,
  turnoAbierto,
  type MedioCaja,
  type MovimientoCaja,
  type RendicionCaja,
  type ResumenCaja,
  type TipoMovimiento,
} from '@/lib/tienda/caja';

async function exigirAdmin(): Promise<string> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  // Admin y tomador de pedidos (este módulo es parte de la operación de la noche)
  if (yo?.rol !== 'admin' && yo?.rol !== 'tomador') throw new Error('No autorizado');
  return auth.user.id;
}

type Admin = ReturnType<typeof createAdminClient>;
type Res = { ok: true } | { ok: false; mensaje: string };

const MEDIOS: MedioCaja[] = ['efectivo', 'transferencia', 'mercadopago', 'otro'];
const MANUALES: TipoMovimiento[] = ['ingreso', 'egreso', 'retiro', 'propina'];
const n = (v: unknown) => (v == null ? 0 : Number(v));

// ─── Types ─────────────────────────────────────────────────────────────────

export type MovimientoVista = MovimientoCaja & { registrado_por_nombre: string | null; pedido_numero: number | null };

export type PedidoSinCobrar = {
  id: string;
  numero: number;
  cliente_nombre: string;
  total: number;
  medio_pago: 'efectivo' | 'transferencia' | 'mercadopago';
  tipo_entrega: 'delivery' | 'retiro';
  entregado_at: string | null;
};

export type EfectivoCadete = { equipo_id: string; nombre: string; fecha: string; efectivo: number; entregado: number; pedidos: number; rendido: number | null };

export type TurnoVista = {
  id: string;
  abierto_at: string;
  abierto_por_nombre: string | null;
  saldo_inicial: number;
  cerrado_at: string | null;
  cerrado_por_nombre: string | null;
  efectivo_contado: number | null;
  efectivo_esperado: number | null;
  diferencia: number | null;
  deja_para_proximo: number | null;
  nota: string | null;
  conteo_medios: ConteoMedios;
  noche: string;
};

export type ConteoMedios = {
  billetes?: Record<string, number>;
  medios?: Partial<Record<MedioCaja, { esperado: number; real: number | null; diferencia: number | null }>>;
  resumen?: ResumenCaja;
  rendiciones?: RendicionCaja[];
};

export type EstadoCaja = {
  turno: TurnoVista | null;
  sugerenciaInicial: number;
  ultimoCierre: { cerrado_at: string; efectivo_contado: number | null; diferencia: number | null; deja_para_proximo: number | null; cerrado_por_nombre: string | null } | null;
  movimientos: MovimientoVista[];
  resumen: ResumenCaja | null;
  sinCobrar: PedidoSinCobrar[];
  efectivoCadetes: EfectivoCadete[];
  rendiciones: RendicionCaja[];
  fueraDeCaja: MovimientoVista[]; // movimientos recientes sin caja abierta
};

// ─── Lecturas ──────────────────────────────────────────────────────────────

async function nombresUsuarios(admin: Admin, ids: (string | null)[]) {
  const unicos = Array.from(new Set(ids.filter(Boolean))) as string[];
  if (!unicos.length) return new Map<string, string>();
  const { data } = await admin.from('usuarios').select('id, nombre').in('id', unicos);
  return new Map((data || []).map((u: any) => [u.id, u.nombre as string]));
}

async function enriquecer(admin: Admin, movs: any[]): Promise<MovimientoVista[]> {
  const usuarios = await nombresUsuarios(admin, movs.map((m) => m.registrado_por));
  const pedidoIds = Array.from(new Set(movs.map((m) => m.pedido_id).filter(Boolean)));
  const numeros = new Map<string, number>();
  if (pedidoIds.length) {
    const { data } = await admin.from('tienda_pedidos').select('id, numero').in('id', pedidoIds);
    for (const p of data || []) numeros.set(p.id, p.numero);
  }
  return movs.map((m) => ({
    id: m.id,
    turno_id: m.turno_id,
    tipo: m.tipo,
    medio: m.medio,
    monto: n(m.monto),
    motivo: m.motivo,
    pedido_id: m.pedido_id,
    created_at: m.created_at,
    registrado_por_nombre: m.registrado_por ? usuarios.get(m.registrado_por) ?? null : null,
    pedido_numero: m.pedido_id ? numeros.get(m.pedido_id) ?? null : null,
  }));
}

async function rendicionesEntre(admin: Admin, desde: string, hasta: string): Promise<RendicionCaja[]> {
  const { data } = await admin
    .from('cadetes_rendiciones')
    .select('equipo_id, fecha, rendido, efectivo_cobrado, pago_cadete, equipo(nombre)')
    .gte('fecha', desde)
    .lte('fecha', hasta)
    .order('fecha');
  return (data || []).map((r: any) => ({
    equipo_id: r.equipo_id,
    nombre: r.equipo?.nombre ?? 'Cadete',
    fecha: r.fecha,
    rendido: n(r.rendido),
    efectivo_cobrado: n(r.efectivo_cobrado),
    pago_cadete: n(r.pago_cadete),
  }));
}

function aTurnoVista(t: any, usuarios: Map<string, string>): TurnoVista {
  return {
    id: t.id,
    abierto_at: t.abierto_at,
    abierto_por_nombre: t.abierto_por ? usuarios.get(t.abierto_por) ?? null : null,
    saldo_inicial: n(t.saldo_inicial),
    cerrado_at: t.cerrado_at,
    cerrado_por_nombre: t.cerrado_por ? usuarios.get(t.cerrado_por) ?? null : null,
    efectivo_contado: t.efectivo_contado == null ? null : n(t.efectivo_contado),
    efectivo_esperado: t.efectivo_esperado == null ? null : n(t.efectivo_esperado),
    diferencia: t.diferencia == null ? null : n(t.diferencia),
    deja_para_proximo: t.deja_para_proximo == null ? null : n(t.deja_para_proximo),
    nota: t.nota,
    conteo_medios: (t.conteo_medios || {}) as ConteoMedios,
    noche: fechaOperativa(new Date(t.abierto_at)),
  };
}

export async function obtenerCaja(): Promise<EstadoCaja> {
  await exigirAdmin();
  const admin = createAdminClient();
  await sincronizarCobros(admin).catch(() => undefined);

  const [{ data: abierto }, { data: ultimos }] = await Promise.all([
    admin.from('caja_turnos').select('*').is('cerrado_at', null).maybeSingle(),
    admin.from('caja_turnos').select('*').not('cerrado_at', 'is', null).order('cerrado_at', { ascending: false }).limit(1),
  ]);
  const ultimo = ultimos?.[0] ?? null;
  const usuarios = await nombresUsuarios(admin, [abierto?.abierto_por, ultimo?.cerrado_por]);

  const hoy = fechaOperativa();
  const noche = abierto ? fechaOperativa(new Date(abierto.abierto_at)) : hoy;

  const [movsRes, fueraRes, pedidosRes, rendiciones] = await Promise.all([
    abierto
      ? admin.from('caja_movimientos').select('*').eq('turno_id', abierto.id).order('created_at', { ascending: false })
      : Promise.resolve({ data: [] as any[] }),
    admin
      .from('caja_movimientos')
      .select('*')
      .is('turno_id', null)
      .gte('created_at', new Date(Date.now() - 3 * 86400000).toISOString())
      .order('created_at', { ascending: false })
      .limit(20),
    admin
      .from('tienda_pedidos')
      .select('id, numero, cliente_nombre, total, medio_pago, tipo_entrega, estado, pagado, entregado_at, cadete_id, fecha_operativa, efectivo_recibido, efectivo_recibido_at')
      .gte('fecha_operativa', noche)
      .lte('fecha_operativa', hoy)
      .neq('estado', 'cancelado'),
    rendicionesEntre(admin, noche, hoy),
  ]);

  const movimientos = await enriquecer(admin, movsRes.data || []);
  const fueraDeCaja = await enriquecer(admin, fueraRes.data || []);
  const totalRendido = rendiciones.reduce((a, r) => a + r.rendido, 0);
  const resumen = abierto ? calcularResumen(n(abierto.saldo_inicial), movimientos, totalRendido) : null;

  const pedidos = (pedidosRes.data || []) as any[];
  const { data: cobros } = pedidos.length
    ? await admin.from('caja_movimientos').select('pedido_id').eq('tipo', 'cobro').in('pedido_id', pedidos.map((p) => p.id))
    : { data: [] as any[] };
  const cobrados = new Set((cobros || []).map((c: any) => c.pedido_id));

  const sinCobrar: PedidoSinCobrar[] = pedidos
    .filter((p) => p.estado === 'entregado' && !cobraElCadete(p) && !cobrados.has(p.id))
    .map((p) => ({
      id: p.id,
      numero: p.numero,
      cliente_nombre: p.cliente_nombre,
      total: n(p.total),
      medio_pago: p.medio_pago,
      tipo_entrega: p.tipo_entrega,
      entregado_at: p.entregado_at,
    }));

  // Efectivo en manos de cadetes: delivery en efectivo entregado, por cadete y noche
  const cadMap = new Map<string, EfectivoCadete>();
  for (const p of pedidos.filter((x) => x.estado === 'entregado' && cobraElCadete(x) && x.cadete_id)) {
    const k = `${p.cadete_id}|${p.fecha_operativa}`;
    const v = cadMap.get(k) ?? { equipo_id: p.cadete_id, nombre: '', fecha: p.fecha_operativa, efectivo: 0, entregado: 0, pedidos: 0, rendido: null };
    v.efectivo += n(p.total);
    if ((p as any).efectivo_recibido_at) v.entregado += n((p as any).efectivo_recibido ?? p.total);
    v.pedidos++;
    cadMap.set(k, v);
  }
  const cadIds = Array.from(new Set(Array.from(cadMap.values()).map((c) => c.equipo_id)));
  if (cadIds.length) {
    const { data } = await admin.from('equipo').select('id, nombre').in('id', cadIds);
    const nom = new Map((data || []).map((e: any) => [e.id, e.nombre]));
    for (const c of cadMap.values()) c.nombre = nom.get(c.equipo_id) ?? 'Cadete';
  }
  for (const r of rendiciones) {
    const c = cadMap.get(`${r.equipo_id}|${r.fecha}`);
    if (c) c.rendido = r.rendido;
  }

  return {
    turno: abierto ? aTurnoVista(abierto, usuarios) : null,
    sugerenciaInicial: ultimo?.deja_para_proximo != null ? n(ultimo.deja_para_proximo) : 0,
    ultimoCierre: ultimo
      ? {
          cerrado_at: ultimo.cerrado_at,
          efectivo_contado: ultimo.efectivo_contado == null ? null : n(ultimo.efectivo_contado),
          diferencia: ultimo.diferencia == null ? null : n(ultimo.diferencia),
          deja_para_proximo: ultimo.deja_para_proximo == null ? null : n(ultimo.deja_para_proximo),
          cerrado_por_nombre: ultimo.cerrado_por ? usuarios.get(ultimo.cerrado_por) ?? null : null,
        }
      : null,
    movimientos,
    resumen,
    sinCobrar,
    efectivoCadetes: Array.from(cadMap.values()).sort((a, b) => a.nombre.localeCompare(b.nombre)),
    rendiciones,
    fueraDeCaja,
  };
}

// ─── Turnos ────────────────────────────────────────────────────────────────

export async function abrirCaja(saldoInicial: number): Promise<Res> {
  const userId = await exigirAdmin();
  const admin = createAdminClient();
  const saldo = Math.round(Number(saldoInicial) * 100) / 100;
  if (!Number.isFinite(saldo) || saldo < 0 || saldo > 1e9) return { ok: false, mensaje: 'Saldo inicial inválido' };
  if (await turnoAbierto(admin)) return { ok: false, mensaje: 'Ya hay una caja abierta' };
  const { error } = await admin.from('caja_turnos').insert({ saldo_inicial: saldo, abierto_por: userId });
  if (error) return { ok: false, mensaje: error.code === '23505' ? 'Ya hay una caja abierta' : error.message };
  await sincronizarCobros(admin).catch(() => undefined);
  return { ok: true };
}

export async function registrarMovimiento(input: { tipo: TipoMovimiento; medio: MedioCaja; monto: number; motivo: string }): Promise<Res> {
  const userId = await exigirAdmin();
  if (!MANUALES.includes(input.tipo)) return { ok: false, mensaje: 'Tipo de movimiento inválido' };
  if (!MEDIOS.includes(input.medio)) return { ok: false, mensaje: 'Medio inválido' };
  if (input.tipo === 'retiro' && input.medio !== 'efectivo') return { ok: false, mensaje: 'Un retiro es siempre de efectivo' };
  const monto = Math.round(Number(input.monto) * 100) / 100;
  if (!Number.isFinite(monto) || monto <= 0 || monto > 1e9) return { ok: false, mensaje: 'Ingresá un monto mayor a 0' };
  const motivo = (input.motivo || '').trim().slice(0, 200);
  if (!motivo) return { ok: false, mensaje: 'Elegí o escribí un motivo' };
  const admin = createAdminClient();
  const turno = await turnoAbierto(admin);
  const { error } = await admin
    .from('caja_movimientos')
    .insert({ turno_id: turno?.id ?? null, tipo: input.tipo, medio: input.medio, monto, motivo, registrado_por: userId });
  if (error) return { ok: false, mensaje: error.message };
  return { ok: true };
}

export async function anularMovimiento(id: string): Promise<Res> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: m } = await admin.from('caja_movimientos').select('id, tipo, turno_id').eq('id', id).maybeSingle();
  if (!m) return { ok: false, mensaje: 'Movimiento no encontrado' };
  if (!MANUALES.includes(m.tipo)) return { ok: false, mensaje: 'Los cobros y devoluciones se corrigen desde el pedido' };
  const { error } = await admin.from('caja_movimientos').delete().eq('id', id);
  if (error) return { ok: false, mensaje: error.message.includes('cerrada') ? 'Ese movimiento ya quedó en una caja cerrada' : error.message };
  return { ok: true };
}

export async function cerrarCaja(input: {
  efectivoContado: number;
  billetes?: Record<string, number>;
  medios: Partial<Record<Exclude<MedioCaja, 'efectivo'>, number | null>>;
  dejaParaProximo: number;
  nota: string;
}): Promise<Res> {
  const userId = await exigirAdmin();
  const admin = createAdminClient();
  const { data: t } = await admin.from('caja_turnos').select('*').is('cerrado_at', null).maybeSingle();
  if (!t) return { ok: false, mensaje: 'No hay una caja abierta' };

  const contado = Math.round(Number(input.efectivoContado) * 100) / 100;
  if (!Number.isFinite(contado) || contado < 0) return { ok: false, mensaje: 'Contá el efectivo del cajón' };
  const deja = Math.round(Number(input.dejaParaProximo || 0) * 100) / 100;
  if (!Number.isFinite(deja) || deja < 0) return { ok: false, mensaje: 'Monto para el próximo turno inválido' };
  if (deja > contado) return { ok: false, mensaje: 'No podés dejar más efectivo del que contaste' };

  // Recalcular en el servidor (no confiar en lo que vio el navegador)
  await sincronizarCobros(admin).catch(() => undefined);
  const noche = fechaOperativa(new Date(t.abierto_at));
  const [{ data: movs }, rendiciones] = await Promise.all([
    admin.from('caja_movimientos').select('tipo, medio, monto').eq('turno_id', t.id),
    rendicionesEntre(admin, noche, fechaOperativa()),
  ]);
  const resumen = calcularResumen(n(t.saldo_inicial), (movs || []) as any, rendiciones.reduce((a, r) => a + r.rendido, 0));
  const diferencia = Math.round((contado - resumen.efectivoEsperado) * 100) / 100;

  const medios: ConteoMedios['medios'] = {
    efectivo: { esperado: resumen.efectivoEsperado, real: contado, diferencia },
  };
  let hayDiferencia = diferencia !== 0;
  for (const m of ['transferencia', 'mercadopago', 'otro'] as const) {
    const esperado = resumen.porMedio[m].neto;
    const raw = input.medios?.[m];
    const real = raw == null || raw === ('' as any) ? null : Math.round(Number(raw) * 100) / 100;
    const dif = real == null ? null : Math.round((real - esperado) * 100) / 100;
    if (dif) hayDiferencia = true;
    if (esperado !== 0 || real != null) medios[m] = { esperado, real, diferencia: dif };
  }
  const nota = (input.nota || '').trim().slice(0, 500);
  if (hayDiferencia && !nota) return { ok: false, mensaje: 'Hay diferencias: dejá un comentario explicando qué pasó' };

  const billetes: Record<string, number> = {};
  for (const [k, v] of Object.entries(input.billetes || {})) {
    const c = Math.floor(Number(v));
    if (/^\d+$/.test(k) && c > 0) billetes[k] = c;
  }

  const { error } = await admin
    .from('caja_turnos')
    .update({
      cerrado_at: new Date().toISOString(),
      cerrado_por: userId,
      efectivo_contado: contado,
      efectivo_esperado: resumen.efectivoEsperado,
      diferencia,
      deja_para_proximo: deja,
      nota: nota || null,
      conteo_medios: { billetes, medios, resumen, rendiciones } satisfies ConteoMedios,
    })
    .eq('id', t.id)
    .is('cerrado_at', null);
  if (error) return { ok: false, mensaje: error.message };
  return { ok: true };
}

// ─── Historial ─────────────────────────────────────────────────────────────

export async function obtenerHistorialCajas(limite = 30): Promise<TurnoVista[]> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data } = await admin
    .from('caja_turnos')
    .select('*')
    .not('cerrado_at', 'is', null)
    .order('cerrado_at', { ascending: false })
    .limit(Math.min(Math.max(limite, 1), 200));
  const usuarios = await nombresUsuarios(admin, (data || []).flatMap((t: any) => [t.abierto_por, t.cerrado_por]));
  return (data || []).map((t: any) => aTurnoVista(t, usuarios));
}

export async function obtenerTurno(id: string): Promise<{ turno: TurnoVista; movimientos: MovimientoVista[]; resumen: ResumenCaja; nombreTienda: string } | null> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: t } = await admin.from('caja_turnos').select('*').eq('id', id).maybeSingle();
  if (!t) return null;
  const usuarios = await nombresUsuarios(admin, [t.abierto_por, t.cerrado_por]);
  const { data: movs } = await admin.from('caja_movimientos').select('*').eq('turno_id', id).order('created_at');
  const movimientos = await enriquecer(admin, movs || []);
  const turno = aTurnoVista(t, usuarios);
  const rendiciones = turno.conteo_medios.rendiciones ?? (await rendicionesEntre(admin, turno.noche, fechaOperativa()));
  const resumen = turno.conteo_medios.resumen ?? calcularResumen(turno.saldo_inicial, movimientos, rendiciones.reduce((a, r) => a + r.rendido, 0));
  const { data: cfg } = await admin.from('tienda_config').select('nombre').eq('id', 1).maybeSingle();
  return { turno, movimientos, resumen, nombreTienda: cfg?.nombre ?? 'Royalty Burgers' };
}

// ─── Cobros de pedidos (usados también por el centro de pedidos) ───────────

/** Cobra un pedido: fija el medio, lo marca pagado y registra el cobro en la caja. */
export async function cobrarPedido(id: string, medio: Exclude<MedioCaja, 'otro'>): Promise<Res> {
  const userId = await exigirAdmin();
  if (!['efectivo', 'transferencia', 'mercadopago'].includes(medio)) return { ok: false, mensaje: 'Medio inválido' };
  const admin = createAdminClient();
  const { data: p } = await admin.from('tienda_pedidos').select('id, estado, medio_pago, pagado').eq('id', id).single();
  if (!p) return { ok: false, mensaje: 'Pedido no encontrado' };
  if (p.estado === 'cancelado') return { ok: false, mensaje: 'El pedido está cancelado' };
  // Si ya había un cobro con otro medio en una caja abierta, se rehace
  const q = await quitarCobro(admin, id);
  if (!q.ok) return q;
  const { error } = await admin.from('tienda_pedidos').update({ medio_pago: medio, pagado: true, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) return { ok: false, mensaje: error.message };
  const r = await registrarCobro(admin, id, userId, medio);
  if (!r.ok) return r;
  await admin.from('tienda_pedido_eventos').insert({ pedido_id: id, estado: 'pago', detalle: `Cobrado en ${medio === 'mercadopago' ? 'MercadoPago' : medio}` });
  return { ok: true };
}

export async function devolverCobro(id: string): Promise<Res> {
  const userId = await exigirAdmin();
  const admin = createAdminClient();
  const r = await registrarDevolucion(admin, id, userId);
  if (!r.ok) return r;
  await admin.from('tienda_pedido_eventos').insert({ pedido_id: id, estado: 'pago', detalle: 'Devolución registrada en caja' });
  return { ok: true };
}
