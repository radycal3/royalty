import { NextResponse, after } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { dispararSiguiente, ejecutarPasoReclamado, reclamarPaso } from '@/lib/mesa/motor';

// Corre UN paso de una sesión de la mesa (en segundo plano, con after) y al
// terminar se llama a sí mismo para el siguiente. Autoriza con el token propio
// de la sesión (cadena del servidor) o con un usuario admin (la pantalla, si la
// cadena se cortó).
export const maxDuration = 300;

function mismoToken(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export async function POST(req: Request) {
  if (!process.env.ANTHROPIC_API_KEY) return new NextResponse('Falta ANTHROPIC_API_KEY', { status: 500 });
  let body: { sesionId?: string; token?: string };
  try {
    body = await req.json();
  } catch {
    return new NextResponse('Body inválido', { status: 400 });
  }
  const sesionId = body.sesionId;
  if (!sesionId) return new NextResponse('Falta sesionId', { status: 400 });

  const admin = createAdminClient();
  const { data: ses } = await admin.from('mesa_sesiones').select('run_token').eq('id', sesionId).maybeSingle();
  if (!ses) return new NextResponse('No existe', { status: 404 });

  let autorizado = !!body.token && mismoToken(body.token, ses.run_token);
  if (!autorizado) {
    const supabase = await createClient();
    const { data: auth } = await supabase.auth.getUser();
    if (auth.user) {
      const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
      autorizado = yo?.rol === 'admin';
    }
  }
  if (!autorizado) return new NextResponse('No autorizado', { status: 401 });

  const s = await reclamarPaso(admin, sesionId);
  if (!s) return NextResponse.json({ ok: true, estado: 'ocupado_o_terminada' });

  const origen = new URL(req.url).origin;
  after(async () => {
    const quedan = await ejecutarPasoReclamado(admin, s);
    if (quedan) await dispararSiguiente(origen, s.id, s.run_token);
  });
  return NextResponse.json({ ok: true, estado: 'corriendo', paso: s.plan[s.paso_idx] }, { status: 202 });
}
