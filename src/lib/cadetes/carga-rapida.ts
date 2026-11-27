// ─── Carga rápida de cadetes: interpretar texto pegado o dictado ──────────
//
// Acepta cosas como:
//   "Gustavo 10\nAdrián 5"            (pegado, una línea por cadete)
//   "Gustavo 10 Adrián 5 y Martín 7"  (dictado, todo seguido)
//   "Gustavo: 10 viajes, Adrián hizo cinco"
//   "Viernes Gustavo 10 Adrián 5. Sábado Gustavo 12"  (noches de la semana elegida)
//   "16 de noviembre, Gustavo 10, Alan 5… 17/11 Gustavo 6"  (fechas: varias semanas)
// Los números pueden venir en palabras (el dictado a veces los escribe así).

export type Noche = 0 | 1 | 2; // Vie / Sáb / Dom

export type Entrada = { nombre: string; viajes: number; fecha: string; porFecha: boolean };

export type CadeteBase = { id: string; nombre: string; activo: boolean };

export type Coincidencia =
  | { tipo: 'exacta' | 'nombre' | 'parecida'; cadete: CadeteBase }
  | { tipo: 'ambigua'; opciones: CadeteBase[] }
  | { tipo: 'nueva' };

export function normalizar(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-zñ0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ── Fechas ───────────────────────────────────────────────────────────────

export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(fecha + 'T12:00:00');
  d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 0 = viernes, 1 = sábado, 2 = domingo; null si no es noche de reparto.
export function nocheDeFecha(fecha: string): Noche | null {
  const dow = new Date(fecha + 'T12:00:00').getDay();
  return dow === 5 ? 0 : dow === 6 ? 1 : dow === 0 ? 2 : null;
}

// Viernes de la semana operativa de una fecha de finde (vie/sáb/dom).
export function viernesDe(fecha: string): string {
  const dow = new Date(fecha + 'T12:00:00').getDay();
  return sumarDias(fecha, -((dow - 5 + 7) % 7));
}

const MESES: Record<string, number> = {
  enero: 1, ene: 1, febrero: 2, feb: 2, marzo: 3, mar: 3, abril: 4, abr: 4, mayo: 5, may: 5, junio: 6, jun: 6,
  julio: 7, jul: 7, agosto: 8, ago: 8, septiembre: 9, setiembre: 9, sep: 9, set: 9, octubre: 10, oct: 10,
  noviembre: 11, nov: 11, diciembre: 12, dic: 12,
};
const NOMBRE_MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

function armarFecha(dia: number, mes: number, anio: number | null, hoy: string): string | null {
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const fmt = (y: number) => `${y}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
  let y = anio ?? Number(hoy.slice(0, 4));
  // Sin año: una fecha "en el futuro" es del año pasado (cargás cosas viejas).
  if (anio == null && fmt(y) > sumarDias(hoy, 10)) y -= 1;
  const f = fmt(y);
  const d = new Date(f + 'T12:00:00');
  return d.getDate() === dia ? f : null; // descarta 31/11 y similares
}

// ── Números en palabras → dígitos ────────────────────────────────────────

const UNIDADES: Record<string, number> = {
  cero: 0, un: 1, uno: 1, una: 1, primero: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8,
  nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17,
  dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22,
  veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28,
  veintinueve: 29,
};
const DECENAS: Record<string, number> = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60 };

type Tok = { norm: string; orig: string };

function palabrasANumeros(tokens: Tok[]): Tok[] {
  const out: Tok[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i].norm;
    if (t in DECENAS) {
      // "treinta y dos"
      const u = tokens[i + 2]?.norm;
      if (tokens[i + 1]?.norm === 'y' && u !== undefined && u in UNIDADES && UNIDADES[u] < 10) {
        const v = String(DECENAS[t] + UNIDADES[u]);
        out.push({ norm: v, orig: v });
        i += 2;
      } else out.push({ norm: String(DECENAS[t]), orig: String(DECENAS[t]) });
    } else if (t in UNIDADES) {
      out.push({ norm: String(UNIDADES[t]), orig: String(UNIDADES[t]) });
    } else out.push(tokens[i]);
  }
  return out;
}

// ── Interpretar ──────────────────────────────────────────────────────────

const NOCHES: Record<string, Noche> = {
  vie: 0, viernes: 0, sab: 1, sabado: 1, dom: 2, domingo: 2,
};

// Palabras de relleno que no son parte del nombre.
const RELLENO = new Set([
  'y', 'e', 'con', 'hizo', 'hicieron', 'tiene', 'tuvo', 'viaje', 'viajes', 'el', 'la', 'los', 'las',
  'de', 'del', 'a', 'al', 'para', 'por', 'noche', 'pedidos', 'pedido', 'envios', 'envio', 'son', 'fueron',
  'total', 'cadete', 'cadetes', 'dia', 'fecha', 'hoy', 'ayer',
]);

// Conserva tildes/mayúsculas del original para mostrar y crear el nombre.
function tokenizarConOriginal(texto: string): Tok[] {
  const crudos = texto
    // "16/11", "16/11/2026", "16.11" → "16 de noviembre [de 2026]"
    .replace(/(^|[^\d])(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2,4}))?(?!\d)/g, (m, pre, d, mo, y) => {
      const mes = Number(mo);
      if (mes < 1 || mes > 12 || Number(d) < 1 || Number(d) > 31) return m;
      const anio = y ? (y.length === 2 ? `20${y}` : y) : '';
      return `${pre} ${d} de ${NOMBRE_MES[mes - 1]}${anio ? ` de ${anio}` : ''} `;
    })
    .replace(/(\d)([^\d\s])/g, '$1 $2') // "10viajes" → "10 viajes"
    .replace(/([^\d\s])(\d)/g, '$1 $2') // "Gustavo10" → "Gustavo 10"
    .split(/[\s,;:=\n\r\t.\-–—()/|]+/)
    .filter(Boolean);
  const res: Tok[] = [];
  for (const c of crudos) {
    const n = normalizar(c);
    if (!n) continue;
    // normalizar puede partir "d'angelo" en dos: nos quedamos con la forma unida
    res.push({ norm: n.replace(/ /g, ''), orig: c.replace(/[^\p{L}\p{N}'’]/gu, '') });
  }
  return res;
}

export function capitalizar(nombre: string): string {
  return nombre
    .toLowerCase()
    .split(' ')
    .filter(Boolean)
    .map((p) => p.charAt(0).toLocaleUpperCase('es') + p.slice(1))
    .join(' ');
}

// Si en items[i] empieza una fecha ("16 de noviembre [de 2026]"), devuelve
// la fecha y cuántos tokens ocupa.
function leerFecha(items: Tok[], i: number, hoy: string): { fecha: string; largo: number } | null {
  const t = items[i]?.norm;
  if (!t || !/^\d{1,2}$/.test(t)) return null;
  let j = i + 1;
  if (items[j]?.norm === 'de') j++;
  const mes = MESES[items[j]?.norm ?? ''];
  if (!mes) return null;
  j++;
  let anio: number | null = null;
  const k = items[j]?.norm === 'de' || items[j]?.norm === 'del' ? j + 1 : j;
  if (/^\d{4}$/.test(items[k]?.norm ?? '')) {
    anio = Number(items[k].norm);
    j = k + 1;
  }
  const fecha = armarFecha(Number(t), mes, anio, hoy);
  return fecha ? { fecha, largo: j - i } : null;
}

export function interpretar(
  texto: string,
  opts: { noches: [string, string, string]; nocheInicial: Noche; hoy: string }
): { entradas: Entrada[]; sinNumero: string[] } {
  const items = palabrasANumeros(tokenizarConOriginal(texto));

  const res: Entrada[] = [];
  const sinNumero: string[] = [];
  // Sin fecha dicha, se usa la semana elegida en pantalla.
  let fecha = opts.noches[opts.nocheInicial];
  let porFecha = false;
  let nombre: string[] = [];
  const soltarNombre = () => {
    if (nombre.length) sinNumero.push(capitalizar(nombre.join(' ')));
    nombre = [];
  };

  for (let i = 0; i < items.length; i++) {
    const it = items[i];

    const f = leerFecha(items, i, opts.hoy);
    if (f) {
      soltarNombre();
      fecha = f.fecha;
      porFecha = true;
      i += f.largo - 1;
      continue;
    }

    if (/^\d+$/.test(it.norm)) {
      const n = parseInt(it.norm, 10);
      if (nombre.length && n <= 999) {
        res.push({ nombre: capitalizar(nombre.join(' ')), viajes: n, fecha, porFecha });
      }
      nombre = [];
      continue;
    }

    if (it.norm in NOCHES && nombre.length === 0) {
      // "domingo 16 de noviembre": manda la fecha, el día se ignora.
      if (leerFecha(items, i + 1, opts.hoy)) continue;
      // Día suelto: dentro del finde de la última fecha dicha (o de la semana elegida).
      const base = porFecha && nocheDeFecha(fecha) != null ? viernesDe(fecha) : opts.noches[0];
      fecha = sumarDias(base, NOCHES[it.norm]);
      continue;
    }

    if (RELLENO.has(it.norm)) {
      // "de" puede ser parte de un apellido ("Juan de la Cruz") solo en medio
      // del nombre; al principio o al final es relleno.
      if (nombre.length && ['de', 'del', 'la'].includes(it.norm)) nombre.push(it.orig);
      continue;
    }
    nombre.push(it.orig);
  }
  soltarNombre();

  // Limpia conectores colgando al final del nombre ("Juan de" → "Juan").
  for (const r of res) {
    const partes = r.nombre.split(' ');
    while (partes.length > 1 && ['de', 'del', 'la'].includes(normalizar(partes[partes.length - 1]))) partes.pop();
    r.nombre = partes.join(' ');
  }
  return { entradas: res, sinNumero };
}

// ── Asociar con cadetes existentes ───────────────────────────────────────

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

function tolerancia(s: string) {
  return s.length <= 4 ? 1 : s.length <= 8 ? 2 : 3;
}

// Prefiere activos cuando hay empate.
function unico(lista: CadeteBase[]): CadeteBase | null {
  if (lista.length === 1) return lista[0];
  const activos = lista.filter((c) => c.activo);
  return activos.length === 1 ? activos[0] : null;
}

export function asociar(nombre: string, cadetes: CadeteBase[]): Coincidencia {
  const q = normalizar(nombre);
  if (!q) return { tipo: 'nueva' };
  const qTok = q.split(' ');

  // 1) Nombre completo igual (sin tildes / mayúsculas)
  const exactas = cadetes.filter((c) => normalizar(c.nombre) === q);
  if (exactas.length) {
    const u = unico(exactas);
    return u ? { tipo: 'exacta', cadete: u } : { tipo: 'ambigua', opciones: exactas };
  }

  // 2) Todas las palabras dichas aparecen al principio de palabras del nombre
  //    ("Gustavo" → "Gustavo Pérez", "Gus P" → "Gustavo Pérez")
  const porPalabras = cadetes.filter((c) => {
    const cTok = normalizar(c.nombre).split(' ');
    return qTok.every((t, i) => (i === 0 ? cTok[0].startsWith(t) && t.length >= 3 : cTok.some((ct) => ct.startsWith(t))));
  });
  if (porPalabras.length) {
    // "Martín" prefiere a "Martín López" antes que a "Martina Ruiz".
    const enteras = porPalabras.filter((c) => {
      const cTok = normalizar(c.nombre).split(' ');
      return qTok.every((t) => cTok.includes(t));
    });
    const lista = enteras.length ? enteras : porPalabras;
    const u = unico(lista);
    return u ? { tipo: 'nombre', cadete: u } : { tipo: 'ambigua', opciones: lista };
  }

  // 3) Parecido (errores del dictado: "Adrian"/"Adriel", "Maxi"/"Macsi")
  const candidatos = cadetes
    .map((c) => {
      const n = normalizar(c.nombre);
      const primero = n.split(' ')[0];
      const d = Math.min(levenshtein(q, n), qTok.length === 1 ? levenshtein(q, primero) : Infinity);
      const ref = qTok.length === 1 ? primero : n;
      return { c, d, ok: d <= tolerancia(ref) && d < ref.length / 2 };
    })
    .filter((x) => x.ok)
    .sort((a, b) => a.d - b.d);
  if (candidatos.length) {
    const mejores = candidatos.filter((x) => x.d === candidatos[0].d).map((x) => x.c);
    const u = unico(mejores);
    return u ? { tipo: 'parecida', cadete: u } : { tipo: 'ambigua', opciones: mejores };
  }

  return { tipo: 'nueva' };
}
