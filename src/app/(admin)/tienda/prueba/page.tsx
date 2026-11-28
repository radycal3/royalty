'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Copy, ExternalLink, FlaskConical, Trash2 } from 'lucide-react';
import { Button, Card, Modal, PageHeader, Skeleton, useToast } from '@/components/ui';
import { activarPrueba, borrarPrueba, obtenerPrueba, type EstadoPrueba } from './actions';

export default function DiaDePruebaPage() {
  const { show, Toast } = useToast();
  const [e, setE] = useState<EstadoPrueba | null>(null);
  const [cargando, setCargando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [origen, setOrigen] = useState('');

  const cargar = useCallback(async () => setE(await obtenerPrueba()), []);
  useEffect(() => {
    setOrigen(window.location.origin);
    cargar();
  }, [cargar]);

  const linkTienda = e?.tokenTienda ? `${origen}/pedir?prueba=${e.tokenTienda}` : '';

  async function copiar(t: string) {
    try {
      await navigator.clipboard.writeText(t);
      show('Link copiado');
    } catch {
      show('No se pudo copiar', 'error');
    }
  }

  const Paso = ({ n, titulo, children }: { n: number; titulo: string; children: React.ReactNode }) => (
    <li className="flex gap-4">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink text-sm font-bold text-gold-light">{n}</span>
      <div className="min-w-0 flex-1 pb-6">
        <p className="font-semibold text-text-primary">{titulo}</p>
        <div className="mt-1 space-y-2 text-sm text-text-secondary">{children}</div>
      </div>
    </li>
  );

  const LinkBox = ({ url, etiqueta }: { url: string; etiqueta: string }) => (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface-alt px-3 py-2">
      <code className="min-w-0 flex-1 truncate text-xs text-text-primary">{url}</code>
      <Button size="sm" variant="secondary" onClick={() => copiar(url)}>
        <Copy className="h-3.5 w-3.5" /> Copiar
      </Button>
      <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-brand hover:bg-gold-bg">
        <ExternalLink className="h-3.5 w-3.5" /> Abrir {etiqueta}
      </a>
    </div>
  );

  return (
    <div className="space-y-6 pb-16">
      <Toast />
      <PageHeader
        eyebrow="Tienda online"
        title="Día de prueba"
        description="Recorré el circuito completo con pedidos ficticios: el cliente pide, te llega, lo despachás, el cadete sale y Lord Aurelius se mueve en el mapa. Nada de esto entra a tus ventas, y al final se borra todo con un botón."
      />
      {e?.tokenRapida && origen && (
        <Card className="border-gold/40">
          <p className="font-semibold text-text-primary">Tienda de pruebas · siempre abierta</p>
          <p className="mt-1 text-sm text-text-secondary">
            Link fijo para probar cuando quieras, aunque la tienda esté cerrada o en pausa. Los pedidos entran al Centro de pedidos con la etiqueta PRUEBA y{' '}
            <strong>se borran solos a los 5 minutos</strong>. No suman a ventas, caja ni métricas. Los pedidos de la tienda normal nunca se borran.
          </p>
          <div className="mt-3">
            <LinkBox url={`${origen}/pedir?prueba=${e.tokenRapida}`} etiqueta="tienda de pruebas" />
          </div>
        </Card>
      )}
      {!e ? (
        <Skeleton className="h-72 rounded-2xl" />
      ) : !e.activa ? (
        <Card className="text-center">
          <FlaskConical className="mx-auto h-10 w-10 text-gold-dark" />
          <p className="mt-3 font-display text-2xl text-text-primary">Armá tu día ficticio</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-text-secondary">
            Se crea un link secreto de la tienda (solo para vos, funciona aunque esté cerrada) y un “Cadete de prueba” con su propio link.
          </p>
          <Button
            variant="gold"
            className="mt-5"
            loading={cargando}
            onClick={async () => {
              setCargando(true);
              const r = await activarPrueba();
              setCargando(false);
              if (!r.ok) show(r.mensaje, 'error');
              await cargar();
            }}
          >
            Empezar el día de prueba
          </Button>
        </Card>
      ) : (
        <>
          <Card>
            <ol>
              <Paso n={1} titulo="Pedí como un cliente">
                <p>Abrí este link en tu celular (o en otra pestaña). Armá el pedido, poné una dirección real y elegí cómo pagar.</p>
                <LinkBox url={linkTienda} etiqueta="tienda" />
              </Paso>
              <Paso n={2} titulo="Mirá cómo te llega">
                <p>
                  En el <Link href="/tienda/pedidos" className="font-semibold text-brand hover:underline">Centro de pedidos</Link> suena y aparece con la etiqueta{' '}
                  <strong>PRUEBA</strong>. Aceptalo, marcalo listo e imprimí la comanda.
                </p>
              </Paso>
              <Paso n={3} titulo="Asignalo a un cadete de prueba">
                <p>Con “Armar viaje” o desde la tarjeta, elegí uno de los tres cadetes <strong>Prueba · …</strong> y despachá. Te va a ofrecer mandarle el seguimiento al cliente por WhatsApp.</p>
              </Paso>
              <Paso n={4} titulo="Mirá lo que ve el cadete">
                <p>Abrí el link del cadete en otro celular: ve sus pedidos, cuánto cobrar, el recorrido y el botón para navegar con Google Maps.</p>
                {(e?.cadetes ?? []).map((c) => (
                  <LinkBox key={c.id} url={`${origen}/cadete/${c.token}`} etiqueta={`app de ${c.nombre}`} />
                ))}
              </Paso>
              <Paso n={5} titulo="Hacé que se mueva">
                <p>
                  Dos opciones: caminá con el celular del cadete (con la app abierta o con Traccar Client configurado), o usá el{' '}
                  <Link href="/tienda/simulador" className="font-semibold text-brand hover:underline">Simulador de cadete</Link> en la computadora (dejá esa pestaña visible).
                  En el link de seguimiento del cliente vas a ver a Lord Aurelius en camino.
                </p>
              </Paso>
              <Paso n={6} titulo="Entregá y cerrá la noche">
                <p>Marcá entregado desde la app del cadete. Mirá “Mi noche” del cadete y la rendición en Cadetes en vivo.</p>
              </Paso>
            </ol>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface-alt px-4 py-3">
              <p className="text-sm text-text-secondary">
                Pedidos de prueba: <strong className="text-text-primary">{e.pedidos.total}</strong>
                {Object.entries(e.pedidos.porEstado).map(([k, v]) => (
                  <span key={k} className="ml-2 text-xs text-text-muted">
                    {k.replace('_', ' ')}: {v}
                  </span>
                ))}
              </p>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={cargar}>
                  Actualizar
                </Button>
                <Button variant="danger" size="sm" onClick={() => setConfirmar(true)}>
                  <Trash2 className="h-4 w-4" /> Terminar y borrar todo
                </Button>
              </div>
            </div>
          </Card>
        </>
      )}

      <Modal
        open={confirmar}
        onClose={() => !cargando && setConfirmar(false)}
        title="¿Borrar el día de prueba?"
        tone="danger"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmar(false)} disabled={cargando}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={cargando}
              onClick={async () => {
                setCargando(true);
                const r = await borrarPrueba();
                setCargando(false);
                setConfirmar(false);
                if (!r.ok) show(r.mensaje, 'error');
                else show(`Listo: se borraron ${r.borrados} pedido(s) de prueba, el cadete de prueba y el link secreto`);
                await cargar();
              }}
            >
              Sí, borrar todo
            </Button>
          </>
        }
      >
        <p className="text-sm text-text-secondary">
          Se borran los pedidos de prueba, sus cobros en caja, el Cadete de prueba y su ubicación, y el link secreto deja de funcionar. Tus pedidos reales no se tocan.
        </p>
      </Modal>
    </div>
  );
}
