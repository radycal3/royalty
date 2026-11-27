// ─── Carga rápida de cadetes: interpretar texto pegado o dictado ──────────
//
// Acepta cosas como:
//   "Gustavo 10\nAdrián 5"            (pegado, una línea por cadete)
//   "Gustavo 10 Adrián 5 y Martín 7"  (dictado, todo seguido)
//   "Gustavo: 10 viajes, Adrián hizo cinco"
//   "Viernes Gustavo 10 Adrián 5. Sábado Gustavo 12"  (varias noches)
// Los números pueden venir en palabras (el dictado a veces los escribe así).

export type Noche = 0 | 1 | 2; // Vie / Sáb / Dom

export type Entrada = { nombre: string; viajes: number; noche: Noche };

export type CadeteBase = { id: string; nombre: string; activo: boolean };

export type Coincidencia =
  | { tipo: 'exacta' | 'nombre' | 'parecida'; cadete: CadeteBase }
  | { tipo: 'ambigua'; opciones: CadeteBase[] }
  | { tipo: 'nueva' };

export function normalizar(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-zñ0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ── Números en palabras → dígitos ────────────────────────────────────────

const UNIDADES: Record<string, number> = {
  cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17,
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
  'total', 'cadete', 'cadetes',
]);

// Conserva tildes/mayúsculas del original para mostrar y crear el nombre.
function tokenizarConOriginal(texto: string): Tok[] {
  const crudos = texto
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

export function interpretar(texto: string, nocheInicial: Noche): { entradas: Entrada[]; sinNumero: string[] } {
  const items = palabrasANumeros(tokenizarConOriginal(texto));

  const res: Entrada[] = [];
  let noche: Noche = nocheInicial;
  let nombre: string[] = [];
  for (const it of items) {
    if (/^\d+$/.test(it.norm)) {
      const n = parseInt(it.norm, 10);
      if (nombre.length && n <= 999) {
        res.push({ nombre: capitalizar(nombre.join(' ')), viajes: n, noche });
      }
      nombre = [];
      continue;
    }
    if (it.norm in NOCHES && nombre.length === 0) {
      noche = NOCHES[it.norm];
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

  const sinNumero = nombre.length ? [capitalizar(nombre.join(' '))] : [];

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
