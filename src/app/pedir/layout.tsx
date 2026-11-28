import './tienda.css';

// Tema "lujo nocturno" de la tienda: re-mapea los tokens solo en estas rutas.
export default function TiendaLayout({ children }: { children: React.ReactNode }) {
  return <div className="rb-tienda min-h-dvh">{children}</div>;
}
