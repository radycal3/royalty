// Cierre automático de la noche (cron de Vercel, 2 am hora argentina).
// Es público pero inofensivo: solo aplica reglas ya vencidas y es idempotente.
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { cancelarNuevosVencidos, entregarPendientes } from '@/lib/tienda/limpieza';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  const admin = createAdminClient();
  await entregarPendientes(admin, true);
  await cancelarNuevosVencidos(admin);
  return NextResponse.json({ ok: true });
}
