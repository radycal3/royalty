'use client';

import { useCallback, useEffect, useState } from 'react';
import { obtenerTableroAlDia, type TableroAlDia } from './actions';
import { AlDiaVista } from './vista';

export default function PonerseAlDiaPage() {
  const [tablero, setTablero] = useState<TableroAlDia | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      setTablero(await obtenerTableroAlDia());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al cargar el estado de las semanas');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  return <AlDiaVista tablero={tablero} cargando={cargando} error={error} cargar={cargar} />;
}
