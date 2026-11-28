import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { obtenerSeguimiento } from './actions';
import SeguimientoVivo from './SeguimientoVivo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ codigo: string }> }): Promise<Metadata> {
  const { codigo } = await params;
  const s = await obtenerSeguimiento(codigo);
  return {
    title: { absolute: s ? `Pedido #${s.numero} · Royalty Burgers` : 'Pedido · Royalty Burgers' },
    robots: { index: false, follow: false },
  };
}

export const viewport: Viewport = { themeColor: '#0d0b08', colorScheme: 'dark' };

export default async function SeguimientoPage({ params }: { params: Promise<{ codigo: string }> }) {
  const { codigo } = await params;
  const inicial = await obtenerSeguimiento(codigo);

  if (!inicial) {
    return (
      <div className="flex min-h-dvh items-center justify-center px-6 text-center">
        <div>
          <p className="font-display text-3xl text-white">No encontramos ese pedido</p>
          <p className="mt-2 text-sm text-white/60">Revisá el link que te llegó o hacé un pedido nuevo.</p>
          <Link href="/pedir" className="rb-oro mt-6 inline-flex min-h-12 items-center rounded-full px-6 text-sm font-bold">
            Ir a la tienda
          </Link>
        </div>
      </div>
    );
  }

  return <SeguimientoVivo codigo={codigo} inicial={inicial} />;
}
