'use server';

// Traer novedades de la tienda pública de Pedix mientras conviven los dos
// sistemas: productos nuevos, cambios de precio/oferta y visibilidad. Lee la
// misma página pública que ve cualquier cliente (pedix.app/<tienda>); no usa
// credenciales. Nunca aplica nada sin que el admin lo elija.

import { randomUUID } from 'crypto';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { sincronizarPreciosLista } from '@/lib/productos/precios';

async function exigirAdmin() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
}

type ProductoPedix = {
  nombre: string;
  categoria: string;
  descripcion: string;
  precio: number;
  oferta: number | null;
  activo: boolean;
  imagen: string | null;
  opciones: string[];
};

export type Novedad =
  | { tipo: 'nuevo'; clave: string; p: ProductoPedix }
  | { tipo: 'precio'; clave: string; id: string; nombre: string; antes: { precio: number; oferta: number | null }; despues: { precio: number; oferta: number | null } }
  | { tipo: 'visibilidad'; clave: string; id: string; nombre: string; activo: boolean };

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase();

async function leerPedix(slug: string): Promise<ProductoPedix[]> {
  if (!/^[a-z0-9-]{2,60}$/.test(slug)) throw new Error('Nombre de tienda inválido');
  const r = await fetch(`https://pedix.app/${slug}`, { headers: { 'User-Agent': 'Mozilla/5.0 (RoyaltyBurgers sync)' }, cache: 'no-store' });
  if (!r.ok) throw new Error('No se pudo leer la tienda de Pedix');
  const html = await r.text();
  const m = /<script id="ng-state"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error('Pedix cambió el formato de su página: no se encontró el catálogo');
  const estado = JSON.parse(m[1]);
  const catalogo = estado?.['app-request-context-state']?.catalog;
  if (!catalogo?.categories) throw new Error('No se encontró el catálogo en la página de Pedix');
  const out: ProductoPedix[] = [];
  for (const c of catalogo.categories) {
    for (const p of c.products || []) {
      out.push({
        nombre: String(p.name || '').trim(),
        categoria: String(c.name || '').trim(),
        descripcion: String(p.description || ''),
        precio: Number(p.price) || 0,
        oferta: p.priceDiscount ? Number(p.priceDiscount) : null,
        activo: !!p.active,
        imagen: p.image || null,
        opciones: (p.options || []).map((o: any) => String(o.name || '')),
      });
    }
  }
  return out;
}

export async function obtenerNovedadesPedix(slug = 'royalty-burgers'): Promise<{ ok: true; novedades: Novedad[]; leidos: number } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  try {
    const pedix = await leerPedix(slug);
    const admin = createAdminClient();
    const { data: nuestros } = await admin.from('tienda_productos').select('id, nombre, precio, precio_oferta, activo');
    const porNombre = new Map((nuestros || []).map((p: any) => [norm(p.nombre), p]));
    const novedades: Novedad[] = [];
    for (const p of pedix) {
      const k = norm(p.nombre);
      const n = porNombre.get(k);
      if (!n) {
        novedades.push({ tipo: 'nuevo', clave: `nuevo:${k}`, p });
        continue;
      }
      const precio = Number(n.precio);
      const oferta = n.precio_oferta == null ? null : Number(n.precio_oferta);
      if (precio !== p.precio || (oferta ?? null) !== (p.oferta ?? null)) {
        novedades.push({ tipo: 'precio', clave: `precio:${n.id}`, id: n.id, nombre: n.nombre, antes: { precio, oferta }, despues: { precio: p.precio, oferta: p.oferta } });
      }
      if (!!n.activo !== p.activo) {
        novedades.push({ tipo: 'visibilidad', clave: `vis:${n.id}`, id: n.id, nombre: n.nombre, activo: p.activo });
      }
    }
    return { ok: true, novedades, leidos: pedix.length };
  } catch (e) {
    return { ok: false, mensaje: e instanceof Error ? e.message : 'No se pudo leer Pedix' };
  }
}

async function subirFotoDesde(admin: ReturnType<typeof createAdminClient>, url: string | null): Promise<string | null> {
  if (!url || !/^https:\/\/(storage\.googleapis\.com|firebasestorage\.googleapis\.com|cdn\.pedix\.app)\//.test(url)) return null;
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const tipo = r.headers.get('content-type') || 'image/jpeg';
    if (!/^image\//.test(tipo)) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) return null;
    const ext = tipo.includes('png') ? 'png' : tipo.includes('webp') ? 'webp' : 'jpg';
    const path = `productos/${randomUUID()}.${ext}`;
    const { error } = await admin.storage.from('tienda').upload(path, buf, { contentType: tipo, cacheControl: '31536000' });
    if (error) return null;
    return admin.storage.from('tienda').getPublicUrl(path).data.publicUrl;
  } catch {
    return null;
  }
}

export async function aplicarNovedadesPedix(claves: string[], slug = 'royalty-burgers'): Promise<{ ok: true; aplicadas: number } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const r = await obtenerNovedadesPedix(slug);
  if (!r.ok) return r;
  const elegidas = r.novedades.filter((n) => claves.includes(n.clave));
  const admin = createAdminClient();
  let aplicadas = 0;

  const [{ data: cats }, { data: opcs }] = await Promise.all([
    admin.from('tienda_categorias').select('id, nombre, orden'),
    admin.from('tienda_opciones').select('id, nombre'),
  ]);
  const catPorNombre = new Map((cats || []).map((c: any) => [norm(c.nombre), c.id as string]));
  const opcPorNombre = new Map((opcs || []).map((o: any) => [norm(o.nombre), o.id as string]));

  for (const n of elegidas) {
    if (n.tipo === 'precio') {
      const { error } = await admin.from('tienda_productos').update({ precio: n.despues.precio, precio_oferta: n.despues.oferta }).eq('id', n.id);
      if (!error) aplicadas++;
    } else if (n.tipo === 'visibilidad') {
      const { error } = await admin.from('tienda_productos').update({ activo: n.activo }).eq('id', n.id);
      if (!error) aplicadas++;
    } else {
      const p = n.p;
      let categoriaId = catPorNombre.get(norm(p.categoria));
      if (!categoriaId) {
        const { data: nc } = await admin
          .from('tienda_categorias')
          .insert({ nombre: p.categoria, orden: (cats?.length || 0) + 1 })
          .select('id')
          .single();
        if (!nc) continue;
        categoriaId = nc.id as string;
        catPorNombre.set(norm(p.categoria), categoriaId);
      }
      const { data: mapeo } = await admin.from('mapeo_pedix').select('producto_id').eq('nombre_pedix', p.nombre).maybeSingle();
      const imagen = await subirFotoDesde(admin, p.imagen);
      const { data: nuevo } = await admin
        .from('tienda_productos')
        .insert({
          categoria_id: categoriaId,
          nombre: p.nombre,
          descripcion: p.descripcion || null,
          precio: p.precio,
          precio_oferta: p.oferta,
          imagen_url: imagen,
          activo: p.activo,
          orden: 0,
          producto_id: mapeo?.producto_id ?? null,
        })
        .select('id')
        .single();
      if (!nuevo) continue;
      const links = p.opciones
        .map((o, i) => ({ producto_id: nuevo.id, opcion_id: opcPorNombre.get(norm(o)), orden: i }))
        .filter((l): l is { producto_id: string; opcion_id: string; orden: number } => !!l.opcion_id);
      if (links.length) await admin.from('tienda_producto_opciones').insert(links);
      aplicadas++;
    }
  }
  await sincronizarPreciosLista(admin).catch(() => undefined); // precio de lista de Productos = precio de la tienda
  return { ok: true, aplicadas };
}
