import '../../pedir/tienda.css';

// Mismo tema "lujo nocturno" que la tienda.
export default function SeguimientoLayout({ children }: { children: React.ReactNode }) {
  return <div className="rb-tienda min-h-dvh">{children}</div>;
}
