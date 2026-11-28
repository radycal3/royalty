// Manifest por cadete: "Agregar a pantalla de inicio" abre directo su link.
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const limpio = /^[A-Za-z0-9]{16,128}$/.test(token) ? token : '';
  const manifest = {
    name: 'Royalty Cadete',
    short_name: 'Royalty',
    start_url: `/cadete/${limpio}`,
    scope: `/cadete/${limpio}`,
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0d0b09',
    theme_color: '#0d0b09',
    icons: [
      { src: '/icons/cadete-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
      { src: '/icons/cadete-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=3600' },
  });
}
