import {
  LayoutDashboard,
  Upload,
  Beef,
  Receipt,
  Package,
  Users,
  Bike,
  FlaskConical,
  Settings,
  UtensilsCrossed,
  UserCog,
  Phone,
  CalendarCheck,
  ShoppingBag,
  BookOpen,
  MapPin,
  Ticket,
  Navigation,
  Store,
  LineChart,
  Wallet,
  TestTube2,
  Gift,
  type LucideIcon,
} from 'lucide-react'

// Fuente única de la navegación admin: la usan el Sidebar, el menú móvil y
// el buscador rápido (⌘K). Agrupado por el ritmo real del negocio:
// lo que se carga cada semana, lo que se analiza, y lo que casi no cambia.

export type NavItem = {
  href: string
  label: string
  icon: LucideIcon
  description: string
  keywords?: string
}

export type NavGroup = { title: string; items: NavItem[] }

export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'General',
    items: [
      {
        href: '/dashboard',
        label: 'Dashboard',
        icon: LayoutDashboard,
        description: 'Ventas, margen y beneficio de la semana',
        keywords: 'inicio resumen kpi resultados margen beneficio cierre semana',
      },
    ],
  },
  {
    title: 'Tienda online',
    items: [
      {
        href: '/tienda/pedidos',
        label: 'Pedidos',
        icon: ShoppingBag,
        description: 'Centro de pedidos en vivo',
        keywords: 'pedidos online tienda comanda cocina despachar delivery retiro',
      },
      {
        href: '/tienda/caja',
        label: 'Caja',
        icon: Wallet,
        description: 'Turnos, cobros, movimientos y arqueo',
        keywords: 'caja arqueo turno efectivo cobros retiros gastos propinas',
      },
      {
        href: '/tienda/metricas',
        label: 'Métricas de la tienda',
        icon: LineChart,
        description: 'Visitas, conversión, embudo y clientes',
        keywords: 'metricas conversion visitas embudo trafico fuentes instagram heatmap clientes productos',
      },
      {
        href: '/tienda/catalogo',
        label: 'Carta',
        icon: BookOpen,
        description: 'Productos, opciones y fotos de la tienda',
        keywords: 'menu carta productos precios fotos extras opciones stock',
      },
      {
        href: '/tienda/cadetes',
        label: 'Cadetes en vivo',
        icon: Navigation,
        description: 'Mapa, links de acceso y rendición de la noche',
        keywords: 'gps mapa rendicion efectivo cuentas cadetes links',
      },
      {
        href: '/tienda/envios',
        label: 'Envíos',
        icon: MapPin,
        description: 'Precio por km de ruta y viajes del cadete',
        keywords: 'zonas envio delivery costo radio mapa',
      },
      {
        href: '/tienda/cupones',
        label: 'Cupones',
        icon: Ticket,
        description: 'Descuentos con código',
        keywords: 'cupon descuento codigo promo',
      },
      {
        href: '/tienda/sellos',
        label: 'Club de sellos',
        icon: Gift,
        description: 'Tarjeta de sellos: el 7° pedido trae una burger de regalo',
        keywords: 'sellos club fidelizacion premio regalo clientes frecuentes tarjeta',
      },
      {
        href: '/tienda/prueba',
        label: 'Día de prueba',
        icon: TestTube2,
        description: 'Simulá el circuito completo y después borralo',
        keywords: 'prueba simulacion simulador test ficticio demo',
      },
      {
        href: '/tienda/configuracion',
        label: 'Ajustes de tienda',
        icon: Store,
        description: 'Horarios, abrir/cerrar, pagos y link',
        keywords: 'horario abierto cerrado pagos alias mercadopago anuncio link qr',
      },
    ],
  },
  {
    title: 'Carga semanal',
    items: [
      {
        href: '/al-dia',
        label: 'Ponerse al día',
        icon: CalendarCheck,
        description: 'Semanas atrasadas: qué falta y carga en lote',
        keywords: 'atrasado pendientes semanas lote cierre masivo acumuladas',
      },
      {
        href: '/importar',
        label: 'Importar Pedix',
        icon: Upload,
        description: 'Subí el Excel de pedidos del finde',
        keywords: 'ventas pedidos excel archivo',
      },
      {
        href: '/cadetes',
        label: 'Cadetes',
        icon: Bike,
        description: 'Viajes de Vie/Sáb/Dom en una sola carga',
        keywords: 'delivery viajes envios royal premio',
      },
      {
        href: '/gastos',
        label: 'Gastos',
        icon: Receipt,
        description: 'Publicidad, sueldos y gastos fijos',
        keywords: 'meta ads publicidad sueldos alquiler',
      },
      {
        href: '/consumo-interno',
        label: 'Consumo interno',
        icon: UtensilsCrossed,
        description: 'Comida del equipo',
        keywords: 'cena equipo comida',
      },
      {
        href: '/stock',
        label: 'Stock',
        icon: Package,
        description: 'Compras, conteos y merma',
        keywords: 'compras conteo merma ingredientes',
      },
    ],
  },
  {
    title: 'Crecimiento',
    items: [
      {
        href: '/laboratorio',
        label: 'Tu socio',
        icon: FlaskConical,
        description: 'Analista con IA y decisiones',
        keywords: 'laboratorio analista ia chat recomendaciones decisiones',
      },
      {
        href: '/clientes/exportar',
        label: 'Clientes',
        icon: Phone,
        description: 'Listas para WhatsApp por recencia',
        keywords: 'exportar whatsapp difusion recuperar',
      },
    ],
  },
  {
    title: 'Negocio',
    items: [
      {
        href: '/productos',
        label: 'Productos',
        icon: Beef,
        description: 'Carta, recetas y costos',
        keywords: 'ingredientes recetas precios carta costos',
      },
      {
        href: '/equipo',
        label: 'Equipo',
        icon: Users,
        description: 'Personas y métricas del equipo',
        keywords: 'empleados metas metricas',
      },
      {
        href: '/usuarios',
        label: 'Usuarios',
        icon: UserCog,
        description: 'Accesos a la app',
        keywords: 'login cuentas accesos',
      },
    ],
  },
]

export const NAV_CONFIG: NavItem = {
  href: '/configuracion',
  label: 'Configuración',
  icon: Settings,
  description: 'Tarifas de cadetes, alertas y metas',
  keywords: 'ajustes base minima viaje alertas metas royal',
}

export const ALL_NAV: NavItem[] = [...NAV_GROUPS.flatMap((g) => g.items), NAV_CONFIG]

export function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(href + '/')
}

// Tomador de pedidos: solo lo que usa en la noche
const RUTAS_TOMADOR = ['/tienda/pedidos', '/tienda/cadetes', '/tienda/caja'];
export function gruposPara(rol: string | null | undefined): NavGroup[] {
  if (rol !== 'tomador') return NAV_GROUPS;
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => RUTAS_TOMADOR.includes(i.href)) })).filter((g) => g.items.length);
}
export function navPara(rol: string | null | undefined): NavItem[] {
  return rol === 'tomador' ? gruposPara(rol).flatMap((g) => g.items) : ALL_NAV;
}
