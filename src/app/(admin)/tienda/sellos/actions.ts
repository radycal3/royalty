'use server';

// Club Royalty: configuración de la tarjeta de sellos y ranking de clientes.

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { cargarConfig } from '@/lib/tienda/datos';
import { contarSellos } from '@/lib/tienda/sellos';

async function exigirAdmin() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
}

export type ClienteClub = {
  telefono: string;
  nombre: string;
  sellos: number;
  enCamino: number;
  premioDisponible: boolean;
  canjes: number;
  pedidos: number;
  ultimo: string;
};

export type DatosClub = {
  activo: boolean;
  meta: number;
  premios: string[];
  minimo: number;
  desde: string;
  productos: { id: string; nombre: string; categoria: string; precio: number; imagen_url: string | null }[];
  clientes: ClienteClub[];
  totales: { clientes: number; conPremio: number; canjes: number; aUnPedido: number };
};

export async function obtenerClub(): Promise<DatosClub> {
  await exigirAdmin();
  const admin = createAdminClient();
  const config = await cargarConfig(admin);
  const [{ data: prods }, { data: peds }] = await Promise.all([
    admin.from('tienda_productos').select('id, nombre, precio, imagen_url, activo, orden, tienda_categorias(nombre, orden)').eq('activo', true).order('orden'),
    admin
      .from('tienda_pedidos')
      .select('id, cliente_telefono, cliente_nombre, estado, premio_sello, subtotal, created_at')
      .eq('es_prueba', false)
      .gte('fecha_operativa', config.sellos_desde)
      .order('created_at')
      .limit(20000),
  ]);

  const porTel = new Map<string, any[]>();
  for (const p of peds || []) {
    const l = porTel.get(p.cliente_telefono) ?? [];
    l.push(p);
    porTel.set(p.cliente_telefono, l);
  }
  const clientes: ClienteClub[] = [];
  for (const [tel, lista] of porTel) {
    const c = contarSellos(lista, config);
    const validos = lista.filter((x) => x.estado !== 'cancelado');
    if (!validos.length) continue;
    const ultimo = validos[validos.length - 1];
    clientes.push({
      telefono: tel,
      nombre: ultimo.cliente_nombre,
      sellos: c.sellos,
      enCamino: c.enCamino,
      premioDisponible: c.premioDisponible,
      canjes: c.canjes,
      pedidos: validos.filter((x) => x.estado === 'entregado').length,
      ultimo: ultimo.created_at,
    });
  }
  clientes.sort((a, b) => Number(b.premioDisponible) - Number(a.premioDisponible) || b.sellos - a.sellos || b.ultimo.localeCompare(a.ultimo));

  const productos = (prods || [])
    .map((p: any) => ({
      id: p.id,
      nombre: p.nombre,
      categoria: p.tienda_categorias?.nombre ?? '',
      corden: p.tienda_categorias?.orden ?? 0,
      precio: Number(p.precio),
      imagen_url: p.imagen_url,
    }))
    .sort((a, b) => a.corden - b.corden)
    .map(({ corden: _c, ...p }) => p);

  return {
    activo: config.sellos_activo,
    meta: config.sellos_meta,
    premios: config.sellos_premios,
    minimo: config.sellos_minimo,
    desde: config.sellos_desde,
    productos,
    clientes: clientes.slice(0, 300),
    totales: {
      clientes: clientes.length,
      conPremio: clientes.filter((c) => c.premioDisponible).length,
      canjes: clientes.reduce((a, c) => a + c.canjes, 0),
      aUnPedido: clientes.filter((c) => !c.premioDisponible && c.sellos === config.sellos_meta - 2).length,
    },
  };
}

export async function guardarClub(input: {
  activo: boolean;
  meta: number;
  premios: string[];
  minimo: number;
  desde: string;
}): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const meta = Math.round(Number(input.meta));
  if (!(meta >= 2 && meta <= 30)) return { ok: false, mensaje: 'El pedido con regalo tiene que ser entre el 2° y el 30°' };
  if (input.activo && !input.premios.length) return { ok: false, mensaje: 'Elegí al menos una burger de regalo' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.desde || '')) return { ok: false, mensaje: 'Fecha inválida' };
  const minimo = Math.max(0, Math.round(Number(input.minimo) || 0));
  const admin = createAdminClient();
  const { error } = await admin
    .from('tienda_config')
    .update({ sellos_activo: !!input.activo, sellos_meta: meta, sellos_premios: input.premios.slice(0, 30), sellos_minimo: minimo, sellos_desde: input.desde })
    .eq('id', 1);
  if (error) return { ok: false, mensaje: error.message };
  return { ok: true };
}
