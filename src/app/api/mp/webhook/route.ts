// Webhook de MercadoPago. No se confía en el cuerpo: con el id recibido se
// consulta el pago a la API de MP con nuestro token y solo si está aprobado
// se marca el pedido como pagado. Siempre responde 200 para que MP no
// reintente indefinidamente.

import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

async function procesar(paymentId: string) {
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token || !/^\d+$/.test(paymentId)) return;
  const res = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (!res.ok) return;
  const pago = await res.json();
  const ref = String(pago.external_reference || '');
  if (pago.status !== 'approved' || !/^[0-9a-f-]{36}$/i.test(ref)) return;

  const admin = createAdminClient();
  const { data: p } = await admin.from('tienda_pedidos').select('id, total, pagado, medio_pago').eq('id', ref).maybeSingle();
  if (!p || p.medio_pago !== 'mercadopago' || p.pagado) return;
  // El monto pagado tiene que cubrir el total del pedido
  if (Number(pago.transaction_amount) + 0.5 < Number(p.total)) return;

  await admin
    .from('tienda_pedidos')
    .update({ pagado: true, pago_ref: String(pago.id), updated_at: new Date().toISOString() })
    .eq('id', p.id);
  await admin.from('tienda_pedido_eventos').insert({ pedido_id: p.id, estado: 'pagado', detalle: `MercadoPago #${pago.id}` });
}

export async function POST(req: NextRequest) {
  try {
    const url = req.nextUrl;
    let tipo = url.searchParams.get('type') || url.searchParams.get('topic');
    let id = url.searchParams.get('data.id') || url.searchParams.get('id');
    try {
      const body = await req.json();
      tipo = body?.type || body?.topic || tipo;
      id = body?.data?.id ? String(body.data.id) : id;
    } catch {
      // sin cuerpo JSON: se usan los query params
    }
    if (tipo === 'payment' && id) await procesar(id);
  } catch {
    // nunca devolver error a MP
  }
  return NextResponse.json({ ok: true });
}

export async function GET() {
  return NextResponse.json({ ok: true });
}
