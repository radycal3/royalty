import type { Metadata, Viewport } from 'next';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { cargarCatalogo, cargarConfig, cargarPromociones, cargarZonas, tipoPrueba } from '@/lib/tienda/datos';
import { limpiarPruebasVencidas } from '@/lib/tienda/limpieza';
import Tienda from './Tienda';
import PixelMeta from './PixelMeta';

export const dynamic = 'force-dynamic';

// Barra del navegador en negro, a tono con el tema nocturno de la tienda
export const viewport: Viewport = { themeColor: '#0d0b08', colorScheme: 'dark' };

export async function generateMetadata(): Promise<Metadata> {
  // SEO editable desde Ajustes de tienda; si no hay nada cargado, textos por defecto
  let titulo = 'Pedí online · Royalty Burgers';
  let descripcion = 'Hacé tu pedido de Royalty Burgers: smash burgers premium en Rosario. Delivery y retiro.';
  let imagen = '/carta/logo-royalty.jpg';
  try {
    const cfg = await cargarConfig(createAdminClient());
    titulo = cfg.seo_titulo || titulo;
    descripcion = cfg.seo_descripcion || descripcion;
    imagen = cfg.og_imagen || imagen;
  } catch {
    /* defaults */
  }
  return {
    title: { absolute: titulo },
    description: descripcion,
    openGraph: { title: titulo, description: descripcion, images: [{ url: imagen }] },
    twitter: { card: 'summary_large_image', title: titulo, description: descripcion, images: [imagen] },
  };
}

// "Las más pedidas": unidades vendidas de verdad en los últimos 45 días (ventas
// del sistema, incluye lo histórico de Pedix). Cacheado 1 hora en memoria.
let cacheTop: { t: number; v: Record<string, number> } | null = null;
async function masPedidas(admin: ReturnType<typeof createAdminClient>): Promise<Record<string, number>> {
  if (cacheTop && Date.now() - cacheTop.t < 60 * 60 * 1000) return cacheTop.v;
  try {
    const desde = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
    const [{ data: lineas }, { data: prods }] = await Promise.all([
      admin.from('pedidos_lineas').select('producto_id, cantidad, pedidos!inner(fecha)').gte('pedidos.fecha', desde).limit(20000),
      admin.from('tienda_productos').select('id, producto_id').eq('activo', true).not('producto_id', 'is', null),
    ]);
    const porSistema = new Map<string, number>();
    for (const l of (lineas || []) as { producto_id: string | null; cantidad: number }[]) {
      if (l.producto_id) porSistema.set(l.producto_id, (porSistema.get(l.producto_id) || 0) + Number(l.cantidad || 0));
    }
    const v: Record<string, number> = {};
    for (const p of prods || []) {
      const u = porSistema.get(p.producto_id as string);
      if (u) v[p.id] = u;
    }
    cacheTop = { t: Date.now(), v };
    return v;
  } catch {
    return {};
  }
}

async function esAdmin(): Promise<boolean> {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    if (!data.user) return false;
    const { data: u } = await supabase.from('usuarios').select('rol, activo').eq('id', data.user.id).single();
    return (u?.rol === 'admin' || u?.rol === 'tomador') && !!u.activo; // carga de pedidos de WhatsApp
  } catch {
    return false;
  }
}

export default async function PedirPage({ searchParams }: { searchParams: Promise<{ mostrador?: string; prueba?: string }> }) {
  const sp = await searchParams;
  const mostrador = sp.mostrador === '1' && (await esAdmin());
  const tokenPrueba = typeof sp.prueba === 'string' && /^[A-Za-z0-9]{16,64}$/.test(sp.prueba) ? sp.prueba : null;
  const admin = createAdminClient();

  try {
    const tipo = await tipoPrueba(admin, tokenPrueba);
    const prueba = tipo != null;
    if (prueba) limpiarPruebasVencidas(admin).catch(() => undefined);
    const [config, zonas, catalogo, promos, vendidas] = await Promise.all([
      cargarConfig(admin),
      cargarZonas(admin),
      cargarCatalogo(admin, mostrador),
      cargarPromociones(admin),
      masPedidas(admin),
    ]);
    return (
      <>
        {config.facebook_pixel && !mostrador && !prueba && <PixelMeta id={config.facebook_pixel} />}
        <Tienda config={config} zonas={zonas} categorias={catalogo.categorias} mostrador={mostrador} promos={promos} prueba={prueba ? tokenPrueba : null} pruebaRapida={tipo === 'rapida'} vendidas={vendidas} />
      </>
    );
  } catch {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-ink px-6 text-center">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/carta/logo-royalty.png" alt="Royalty Burgers" className="mx-auto mb-4 w-28" />
          <p className="font-display text-3xl text-white">Volvemos en un ratito</p>
          <p className="mt-2 text-sm text-white/60">No pudimos cargar la carta. Probá de nuevo en unos minutos.</p>
        </div>
      </div>
    );
  }
}
