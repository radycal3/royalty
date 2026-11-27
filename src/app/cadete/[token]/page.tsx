import type { Metadata, Viewport } from 'next';
import AppCadete from './AppCadete';

export const metadata: Metadata = {
  title: 'Cadete',
  robots: { index: false, follow: false },
};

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
