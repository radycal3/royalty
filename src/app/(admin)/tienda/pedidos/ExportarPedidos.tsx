'use client';

import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { Button, Modal } from '@/components/ui';
import { exportarPedidos } from './actions';

export function ModalExportar({ abierto, noche, onClose, onError }: { abierto: boolean; noche: string; onClose: () => void; onError: (m: string) => void }) {
  const [desde, setDesde] = useState(noche);
  const [hasta, setHasta] = useState(noche);
  const [cargando, setCargando] = useState(false);
  useEffect(() => {
    if (abierto) {
      setDesde(noche);
      setHasta(noche);
    }
  }, [abierto, noche]);

  async function exportar() {
    setCargando(true);
    try {
      const datos = await exportarPedidos(desde, hasta);
      if (datos.pedidos.length === 0) {
        onError('No hay pedidos en ese rango');
        return;
      }
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(datos.pedidos), 'Pedidos');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(datos.items), 'Productos');
      if (datos.efectivo.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(datos.efectivo), 'Efectivo');
      if (datos.transferencia.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(datos.transferencia), 'Transferencia');
      XLSX.writeFile(wb, desde === hasta ? `pedidos-royalty-${desde}.xlsx` : `pedidos-royalty-${desde}_a_${hasta}.xlsx`);
      onClose();
    } catch (e) {
      onError(e instanceof Error ? e.message : 'No se pudo exportar');
    } finally {
      setCargando(false);
    }
  }

  return (
    <Modal
      open={abierto}
      onClose={onClose}
      title="Exportar pedidos a Excel"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="gold" onClick={exportar} loading={cargando} disabled={!desde || !hasta || desde > hasta}>
            <Download className="h-4 w-4" /> Descargar
          </Button>
        </>
      }
    >
      <p className="mb-4 text-sm text-text-secondary">Hojas: Pedidos, Productos, Efectivo (lo que tiene que haber en la caja) y Transferencia (lo que tiene que haber en la cuenta).</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs font-medium text-text-secondary">
          Desde la noche
          <input type="date" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} className="mt-1 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-gold focus:outline-none" />
        </label>
        <label className="text-xs font-medium text-text-secondary">
          Hasta la noche
          <input type="date" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} className="mt-1 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-gold focus:outline-none" />
        </label>
      </div>
    </Modal>
  );
}
