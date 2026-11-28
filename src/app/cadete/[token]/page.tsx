import type { Metadata, Viewport } from 'next';
import AppCadete from './AppCadete';

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  return {
    title: 'Royalty Cadete',
    robots: { index: false, follow: false },
    manifest: `/cadete/${encodeURIComponent(token)}/manifest.webmanifest`,
    appleWebApp: { capable: true, title: 'Royalty', statusBarStyle: 'black-translucent' },
    icons: { apple: '/icons/cadete-180.png', icon: '/icons/cadete-192.png' },
  };
}

export const viewport: Viewport = {
  themeColor: '#0d0b09',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
};

export default async function CadetePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <AppCadete token={token} />;
}
