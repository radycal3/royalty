// Links cortos de la tienda: /ir/bio, /ir/historias… llevan a /pedir con la
// etiqueta del canal. /ir/whatsapp abre el chat con un texto que lo identifica.

import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { LINKS_CANAL, TEXTO_WA_BIO } from '@/lib/tienda/canales';
import { linkWhatsApp } from '@/lib/tienda/calculo';

export const dynamic = 'force-dynamic';

function ir(destino: string | URL) {
  const r = NextResponse.redirect(destino, 302);
  r.headers.set('Cache-Control', 'no-store');
  return r;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ canal: string }> }) {
  const canal = (await params).canal.toLowerCase();
  if (canal === 'whatsapp') {
    try {
      const { data } = await createAdminClient().from('tienda_config').select('whatsapp').eq('id', 1).maybeSingle();
      const tel = String(data?.whatsapp || '').replace(/\D/g, '');
      if (/^\d{10,15}$/.test(tel)) return ir(linkWhatsApp(tel, TEXTO_WA_BIO));
    } catch {
      /* sin número disponible: va a la tienda */
    }
  }
  const link = LINKS_CANAL.find((l) => l.slug === canal);
  return ir(new URL(link ? `/pedir?${link.utm}` : '/pedir', request.url));
}
