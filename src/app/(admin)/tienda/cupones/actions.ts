'use server';

// Cupones de descuento de la tienda online.

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { fechaOperativa } from '@/lib/tienda/calculo';
import type { CuponAdmin, CuponInput } from './tipos';

async function exigirAdmin(): Promise<string> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
  return auth.user.id;
}

export async function obtenerCupones(): Promise<CuponAdmin[]> {
  await exigirAdmin();
  const admin = createAdminClient();
  const [cup, ped] = await Promise.all([
    admin.from('tienda_cupones').select('*').order('created_at', { ascending: false }),
    admin.from('tienda_pedidos').select('cupon_codigo, descuento').not('cupon_codigo', 'is', null).neq('estado', 'cancelado'),
  ]);
  if (cup.error) throw new Error(cup.error.message);
  const porCodigo = new Map<string, { n: number; d: number }>();
  for (const p of ped.data || []) {
    const k = String(p.cupon_codigo).toUpperCase();
    const a = porCodigo.get(k) || { n: 0, d: 0 };
    a.n += 1;
    a.d += Number(p.descuento || 0);
    porCodigo.set(k, a);
  }
  const hoy = fechaOperativa();
  return (cup.data || []).map((c: any) => {
    const usoMax = c.usos_max == null ? null : Number(c.usos_max);
    const estado: CuponAdmin['estado'] = !c.activo
      ? 'inactivo'
      : c.hasta && hoy > c.hasta
        ? 'vencido'
        : usoMax != null && c.usos >= usoMax
          ? 'agotado'
          : c.desde && hoy < c.desde
            ? 'programado'
            : 'activo';
    const st = porCodigo.get(String(c.codigo).toUpperCase());
    return {
      id: c.id,
      codigo: c.codigo,
      descripcion: c.descripcion,
      tipo: c.tipo,
      valor: Number(c.valor),
      minimo: Number(c.minimo || 0),
      desde: c.desde,
      hasta: c.hasta,
      usos_max: usoMax,
      usos: Number(c.usos || 0),
      un_uso_por_cliente: c.un_uso_por_cliente,
      activo: c.activo,
      estado,
      descuento_total: st?.d || 0,
      pedidos: st?.n || 0,
    };
  });
}

export async function guardarCupon(input: CuponInput): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const codigo = (input.codigo || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z0-9_-]{3,30}$/.test(codigo)) return { ok: false, mensaje: 'El código va de 3 a 30 letras o números, sin espacios' };
  if (!['porcentaje', 'monto', 'envio_gratis'].includes(input.tipo)) return { ok: false, mensaje: 'Tipo inválido' };
  const valor = input.tipo === 'envio_gratis' ? 0 : Number(input.valor);
  if (input.tipo !== 'envio_gratis' && (!Number.isFinite(valor) || valor <= 0)) return { ok: false, mensaje: 'Indicá el valor del descuento' };
  if (input.tipo === 'porcentaje' && valor > 100) return { ok: false, mensaje: 'El porcentaje no puede pasar de 100' };
  if (input.desde && input.hasta && input.desde > input.hasta) return { ok: false, mensaje: 'La fecha "hasta" es anterior a "desde"' };
  const usosMax = input.usos_max == null || (input.usos_max as unknown) === '' ? null : Math.floor(Number(input.usos_max));
  if (usosMax != null && (!Number.isFinite(usosMax) || usosMax < 1)) return { ok: false, mensaje: 'Los usos máximos tienen que ser 1 o más (o vacío)' };

  const admin = createAdminClient();
  const { data: dup } = await admin.from('tienda_cupones').select('id').ilike('codigo', codigo);
  if ((dup || []).some((d: any) => d.id !== input.id)) return { ok: false, mensaje: `Ya existe un cupón ${codigo}` };

  const fila = {
    codigo,
    descripcion: (input.descripcion || '').trim().slice(0, 120) || null,
    tipo: input.tipo,
    valor,
    minimo: Math.max(0, Number(input.minimo) || 0),
    desde: input.desde || null,
    hasta: input.hasta || null,
    usos_max: usosMax,
    un_uso_por_cliente: !!input.un_uso_por_cliente,
    activo: !!input.activo,
  };
  const { error } = input.id ? await admin.from('tienda_cupones').update(fila).eq('id', input.id) : await admin.from('tienda_cupones').insert(fila);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

export async function activarCupon(id: string, activo: boolean): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const { error } = await createAdminClient().from('tienda_cupones').update({ activo }).eq('id', id);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

export async function eliminarCupon(id: string): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data } = await admin.from('tienda_cupones').select('codigo, usos').eq('id', id).single();
  if (!data) return { ok: false, mensaje: 'Cupón no encontrado' };
  const { count } = await admin.from('tienda_pedidos').select('id', { count: 'exact', head: true }).ilike('cupon_codigo', data.codigo);
  if ((data.usos || 0) > 0 || (count || 0) > 0) return { ok: false, mensaje: 'Este cupón ya se usó: desactivalo en vez de borrarlo, así queda el historial.' };
  const { error } = await admin.from('tienda_cupones').delete().eq('id', id);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}
