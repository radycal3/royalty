import type { Metadata } from 'next';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { cargarCatalogo, cargarConfig, cargarPromociones, cargarZonas, esTokenPrueba } from '@/lib/tienda/datos';
import Tienda from './Tienda';
import PixelMeta from './PixelMeta';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  // SEO editable desde Ajustes de tienda; si no hay nada cargado, textos por defecto
  let titulo = 'Pedí online · Royalty Burgers';
  let descripcion = 'Hacé tu pedido de Royalty Burgers: smash burgers premium en Rosario. Delivery y retiro.';
  let imagen = '/carta/logo.png';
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

async function esAdmin(): Promise<boolean> {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    if (!data.user) return false;
    const { data: u } = await supabase.from('usuarios').select('rol, activo').eq('id', data.user.id).single();
    return u?.rol === 'admin' && !!u.activo;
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
    const prueba = await esTokenPrueba(admin, tokenPrueba);
    const [config, zonas, catalogo, promos] = await Promise.all([
      cargarConfig(admin),
      cargarZonas(admin),
      cargarCatalogo(admin, mostrador),
      cargarPromociones(admin),
    ]);
    return (
      <>
        {config.facebook_pixel && !mostrador && !prueba && <PixelMeta id={config.facebook_pixel} />}
        <Tienda config={config} zonas={zonas} categorias={catalogo.categorias} mostrador={mostrador} promos={promos} prueba={prueba ? tokenPrueba : null} />
      </>
    );
  } catch {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-ink px-6 text-center">
        <div>
          <p className="font-display text-3xl text-white">Volvemos en un ratito</p>
          <p className="mt-2 text-sm text-white/60">No pudimos cargar la carta. Probá de nuevo en unos minutos.</p>
        </div>
      </div>
    );
  }
}
