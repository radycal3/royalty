'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { PageHeader, Skeleton, Tabs, useToast } from '@/components/ui';
import { obtenerCatalogoAdmin, subirImagen } from './actions';
import type { CatalogoAdmin } from './tipos';
import ProductosTab from './ProductosTab';
import OpcionesTab from './OpcionesTab';
import CategoriasTab from './CategoriasTab';
import PromocionesTab from './PromocionesTab';
import InventarioTab from './InventarioTab';
import MasivaTab from './MasivaTab';
import NovedadesPedix from './NovedadesPedix';


export default function CatalogoTiendaPage() {
  const { show, Toast } = useToast();
  const [tab, setTab] = useState('productos');
  const [catalogo, setCatalogo] = useState<CatalogoAdmin | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recargar = useCallback(async () => {
    try {
      setCatalogo(await obtenerCatalogoAdmin());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar el catálogo');
    }
  }, []);

  useEffect(() => {
    recargar();
  }, [recargar]);

  const subir = useCallback(
    async (file: File, carpeta: 'productos' | 'categorias' = 'productos') => {
      const fd = new FormData();
      fd.append('archivo', file);
      fd.append('carpeta', carpeta);
      const r = await subirImagen(fd);
      if (!r.ok) {
        show(r.mensaje, 'error');
        return null;
      }
      return r.data ?? null;
    },
    [show]
  );

  return (
    <div className="space-y-6 pb-16">
      <Toast />
      <PageHeader
        eyebrow="Tienda online"
        title="Catálogo"
        description="Lo que ve el cliente en tu tienda: productos, tamaños, extras, promos y stock. Los cambios se ven al instante; los pedidos ya hechos conservan el precio con el que se compraron."
        actions={
          <div className="flex flex-wrap items-center gap-2">
          <NovedadesPedix onAplicado={recargar} showToast={show} />
          <Link
            href="/pedir"
            target="_blank"
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface px-4 py-2.5 text-sm font-medium text-text-primary transition-colors hover:bg-surface-alt"
          >
            <ExternalLink className="h-4 w-4" /> Ver tienda
          </Link>
          </div>
        }
      />

      <Tabs
        tabs={[
          { key: 'productos', label: 'Productos' },
          { key: 'opciones', label: 'Opciones y extras' },
          { key: 'categorias', label: 'Categorías' },
          { key: 'promociones', label: 'Promociones' },
          { key: 'inventario', label: 'Inventario' },
          { key: 'masiva', label: 'Edición masiva' },
        ]}
        activeTab={tab}
        onChange={setTab}
      />

      {error && <div className="rounded-2xl border border-negative/20 bg-negative-bg px-4 py-3 text-sm text-negative">{error}</div>}

      {!catalogo ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-2xl" />
          ))}
        </div>
      ) : tab === 'productos' ? (
        <ProductosTab catalogo={catalogo} recargar={recargar} toast={show} subir={subir} />
      ) : tab === 'opciones' ? (
        <OpcionesTab catalogo={catalogo} recargar={recargar} toast={show} subir={subir} />
      ) : tab === 'promociones' ? (
        <PromocionesTab catalogo={catalogo} recargar={recargar} toast={show} subir={subir} />
      ) : tab === 'inventario' ? (
        <InventarioTab catalogo={catalogo} recargar={recargar} toast={show} subir={subir} />
      ) : tab === 'masiva' ? (
        <MasivaTab catalogo={catalogo} recargar={recargar} toast={show} subir={subir} />
      ) : (
        <CategoriasTab catalogo={catalogo} recargar={recargar} toast={show} subir={subir} />
      )}
    </div>
  );
}
