// Parser de reportes CSV de Meta Ads Manager. CSV puro, sin dependencias.
//
// El nombre exacto de las columnas varía según idioma de la cuenta, así que
// se busca por nombre con múltiples candidatos (igual que pedix-parser.ts).

export type MetaAdsFilaDetalle = {
  nombreCampana: string;
  nombreConjunto: string;
  nombreAnuncio: string;
  gastoUsd: number;
  alcance: number | null;
  impresiones: number | null;
  conversaciones: number | null;
  costoResultadoUsd: number | null;
  ctrEnlace: number | null;
  clicsEnlace: number | null;
};

export type MetaAdsParseResult = {
  gastoUsd: number;
  alcance: number | null;
  impresiones: number | null;
  clics: number | null;
  resultados: number | null;
  filasDetectadas: number;
  filas: MetaAdsFilaDetalle[];
  conjuntosDetectados: string[];
};

const CANDIDATOS: Record<string, string[]> = {
  gasto:         ['amount spent (usd)', 'importe gastado (usd)', 'amount spent', 'importe gastado'],
  alcance:       ['reach', 'alcance'],
  impresiones:   ['impressions', 'impresiones'],
  clics:         ['link clicks', 'clics en el enlace', 'clicks (all)', 'clics (todos)', 'clicks', 'clics'],
  resultados:    ['results', 'resultados'],
  conjunto:      ['nombre del conjunto de anuncios', 'ad set name', 'adset name'],
  campana:       ['nombre de la campaña', 'nombre de la campana', 'campaign name'],
  anuncio:       ['nombre del anuncio', 'ad name'],
  costoResultado:['coste por resultados', 'cost per result', 'coste por resultado'],
  ctr:           ['ctr (tasa de clics en el enlace)', 'ctr (link click-through rate)', 'link ctr'],
  clicsEnlace:   ['clics en el enlace', 'link clicks'],
};

function detectarDelimitador(headerLine: string): string {
  const comas = headerLine.split(',').length;
  const puntoYComa = headerLine.split(';').length;
  return puntoYComa > comas ? ';' : ',';
}

function parseLineaCsv(line: string, delimitador: string): string[] {
  const result: string[] = [];
  let actual = '';
  let entreComillas = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (entreComillas) {
      if (char === '"') {
        if (line[i + 1] === '"') {
          actual += '"';
          i++;
        } else {
          entreComillas = false;
        }
      } else {
        actual += char;
      }
    } else if (char === '"') {
      entreComillas = true;
    } else if (char === delimitador) {
      result.push(actual);
      actual = '';
    } else {
      actual += char;
    }
  }
  result.push(actual);
  return result;
}

function findColumn(headers: string[], posiblesNombres: string[]): number {
  // Coincidencia EXACTA primero (en orden de candidatos), después substring.
  // Evita que un candidato corto ('resultados', 'impresiones', 'clics en el
  // enlace') enganche una columna DERIVADA que lo contiene como substring
  // ("Coste por resultados", "Costo por mil impresiones (CPM)", "CTR (tasa de
  // clics en el enlace)") cuando la columna real existe — mismo tipo de bug
  // que tenía el parser de Pedix.
  for (const nombre of posiblesNombres) {
    const idx = headers.findIndex((h) => h === nombre);
    if (idx !== -1) return idx;
  }
  for (const nombre of posiblesNombres) {
    const idx = headers.findIndex((h) => h.includes(nombre));
    if (idx !== -1) return idx;
  }
  return -1;
}

// Acepta "1.234,56", "1,234.56", "1234.56", "$ 1.234" etc.
function parseNumeroFlexible(raw: string): number {
  let s = (raw || '').trim().replace(/[^0-9.,-]/g, '');
  if (!s) return 0;

  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');

  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (lastComma > -1) {
    const decimales = s.length - lastComma - 1;
    s = decimales <= 2 ? s.replace(',', '.') : s.replace(/,/g, '');
  } else if (lastDot > -1) {
    const decimales = s.length - lastDot - 1;
    if (decimales > 2) s = s.replace(/\./g, '');
  }

  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

function parseNumeroOpcional(raw: string): number | null {
  const s = (raw || '').trim();
  if (!s) return null;
  const n = parseNumeroFlexible(raw);
  return n === 0 ? null : n;
}

export function parseMetaAdsCsv(texto: string): MetaAdsParseResult {
  const lineas = texto.split(/\r\n|\r|\n/).filter((l) => l.trim().length > 0);
  if (lineas.length < 2) {
    throw new Error('El archivo está vacío o no tiene filas de datos.');
  }

  const delimitador = detectarDelimitador(lineas[0]);
  const headersRaw = parseLineaCsv(lineas[0], delimitador);
  const headers = headersRaw.map((h) => h.trim().toLowerCase());

  const idxGasto = findColumn(headers, CANDIDATOS.gasto);
  if (idxGasto === -1) {
    throw new Error(
      'No encontré la columna de gasto (esperaba algo como "Amount spent (USD)" o "Importe gastado (USD)"). Revisá que el CSV sea un export de Meta Ads Manager.'
    );
  }

  // Guard de moneda: el sistema trata el gasto como USD y lo multiplica por el
  // tipo de cambio. Si la columna de gasto trae un marcador de moneda que NO
  // es USD (ej. "Importe gastado (ARS)" porque la cuenta de Meta está en
  // pesos), tomarla como USD inflaría el gasto ~1000×. Mejor frenar con un
  // error claro que cargar un disparate silencioso.
  const monedaMatch = /\(([a-z]{3})\)/.exec(headers[idxGasto]);
  if (monedaMatch && monedaMatch[1] !== 'usd') {
    throw new Error(
      `La columna de gasto detectada es "${headersRaw[idxGasto].trim()}" (moneda ${monedaMatch[1].toUpperCase()}, no USD). ` +
        `El sistema espera el gasto en USD y lo multiplica por el tipo de cambio. ` +
        `Exportá el reporte de Meta Ads en USD, o avisá para manejar ${monedaMatch[1].toUpperCase()} directo.`
    );
  }

  const idxAlcance      = findColumn(headers, CANDIDATOS.alcance);
  const idxImpresiones  = findColumn(headers, CANDIDATOS.impresiones);
  const idxClics        = findColumn(headers, CANDIDATOS.clics);
  const idxResultados   = findColumn(headers, CANDIDATOS.resultados);
  const idxConjunto     = findColumn(headers, CANDIDATOS.conjunto);
  const idxCampana      = findColumn(headers, CANDIDATOS.campana);
  const idxAnuncio      = findColumn(headers, CANDIDATOS.anuncio);
  const idxCostoRes     = findColumn(headers, CANDIDATOS.costoResultado);
  const idxCtr          = findColumn(headers, CANDIDATOS.ctr);
  const idxClicsEnlace  = findColumn(headers, CANDIDATOS.clicsEnlace);

  let gastoUsd = 0;
  let alcance = 0;
  let impresiones = 0;
  let clics = 0;
  let resultados = 0;
  let filasDetectadas = 0;

  const filas: MetaAdsFilaDetalle[] = [];
  const conjuntosVistos = new Set<string>();

  for (let i = 1; i < lineas.length; i++) {
    const fila = parseLineaCsv(lineas[i], delimitador);
    if (fila.every((c) => !c.trim())) continue;

    const gastoFila = parseNumeroFlexible(fila[idxGasto]);
    const convFila  = idxResultados !== -1 ? parseNumeroOpcional(fila[idxResultados]) : null;

    gastoUsd    += gastoFila;
    if (idxAlcance !== -1)     alcance     += parseNumeroFlexible(fila[idxAlcance]);
    if (idxImpresiones !== -1) impresiones += parseNumeroFlexible(fila[idxImpresiones]);
    if (idxClics !== -1)       clics       += parseNumeroFlexible(fila[idxClics]);
    if (idxResultados !== -1)  resultados  += parseNumeroFlexible(fila[idxResultados]);
    filasDetectadas++;

    // Guardar detalle solo si la fila tiene actividad real
    if (gastoFila > 0 || (convFila !== null && convFila > 0)) {
      // Export a nivel campaña (sin columna de conjunto): se usa la campaña
      const nombreConjunto =
        idxConjunto !== -1 ? (fila[idxConjunto] || '').trim() : idxCampana !== -1 ? (fila[idxCampana] || '').trim() : '';
      if (!nombreConjunto) continue;

      filas.push({
        nombreCampana:    idxCampana    !== -1 ? (fila[idxCampana]   || '').trim() : '',
        nombreConjunto,
        nombreAnuncio:    idxAnuncio    !== -1 ? (fila[idxAnuncio]   || '').trim() : '',
        gastoUsd:         gastoFila,
        alcance:          idxAlcance     !== -1 ? (parseNumeroFlexible(fila[idxAlcance]) || null) : null,
        impresiones:      idxImpresiones !== -1 ? (parseNumeroFlexible(fila[idxImpresiones]) || null) : null,
        conversaciones:   convFila,
        costoResultadoUsd: idxCostoRes  !== -1 ? parseNumeroOpcional(fila[idxCostoRes]) : null,
        ctrEnlace:        idxCtr         !== -1 ? parseNumeroOpcional(fila[idxCtr])     : null,
        clicsEnlace:      idxClicsEnlace !== -1 ? (parseNumeroFlexible(fila[idxClicsEnlace]) || null) : null,
      });
      conjuntosVistos.add(nombreConjunto);
    }
  }

  if (filasDetectadas === 0) {
    throw new Error('No encontré filas de datos para sumar.');
  }

  return {
    gastoUsd:    Math.round(gastoUsd * 100) / 100,
    alcance:     idxAlcance     !== -1 ? Math.round(alcance)     : null,
    impresiones: idxImpresiones !== -1 ? Math.round(impresiones) : null,
    clics:       idxClics       !== -1 ? Math.round(clics)       : null,
    resultados:  idxResultados  !== -1 ? Math.round(resultados)  : null,
    filasDetectadas,
    filas,
    conjuntosDetectados: Array.from(conjuntosVistos),
  };
}

// ─── Varias semanas en un solo CSV ──────────────────────────────────────────
// Para ponerse al día: el usuario exporta de Meta Ads Manager el período
// entero con desglose por DÍA (Desglose → Por tiempo → Día). Cada fila trae
// su fecha; la agrupamos por semana operativa (viernes → jueves, igual que
// periodo_de() en SQL) y cada grupo se parsea con parseMetaAdsCsv, así las
// reglas de columnas, moneda y detalle son exactamente las mismas que en la
// importación semanal.
//
// Si el CSV no trae columna "Día" pero sí "Inicio/Fin del informe", se acepta
// mientras cada fila caiga entera dentro de una sola semana operativa (export
// diario o semanal ya alineado). Si una fila cruza semanas, error claro: no
// hay forma honesta de repartir ese gasto.

export type MetaAdsSemana = {
  viernes: string;          // YYYY-MM-DD, inicio de la semana operativa
  desdeDato: string;        // primer día con filas
  hastaDato: string;        // último día con filas
  parse: MetaAdsParseResult;
};

const CANDIDATOS_FECHA = {
  dia:    ['día', 'dia', 'day', 'fecha', 'date'],
  inicio: ['inicio del informe', 'reporting starts', 'inicio de los informes'],
  fin:    ['fin del informe', 'reporting ends', 'fin de los informes'],
};

function normalizarFecha(raw: string): string | null {
  const s = (raw || '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s); // dd/mm/yyyy (cuentas en español)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

export function viernesDe(fecha: string): string {
  const d = new Date(fecha + 'T12:00:00Z');
  const offset = (d.getUTCDay() - 5 + 7) % 7; // 5 = viernes
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}

export function parseMetaAdsCsvPorSemana(texto: string): MetaAdsSemana[] {
  const lineas = texto.split(/\r\n|\r|\n/).filter((l) => l.trim().length > 0);
  if (lineas.length < 2) throw new Error('El archivo está vacío o no tiene filas de datos.');

  const delimitador = detectarDelimitador(lineas[0]);
  const headers = parseLineaCsv(lineas[0], delimitador).map((h) => h.trim().toLowerCase());

  // Columna de día: solo coincidencia exacta (evita enganchar "Días activos" etc.)
  const idxDia = headers.findIndex((h) => CANDIDATOS_FECHA.dia.includes(h));
  const idxInicio = findColumn(headers, CANDIDATOS_FECHA.inicio);
  const idxFin = findColumn(headers, CANDIDATOS_FECHA.fin);

  if (idxDia === -1 && (idxInicio === -1 || idxFin === -1)) {
    throw new Error(
      'El archivo no trae fechas por fila. En Meta Ads Manager usá "Desglose → Por tiempo → Día" antes de exportar, así la app reparte el gasto en cada semana.'
    );
  }

  const grupos = new Map<string, { lineas: string[]; min: string; max: string }>();

  for (let i = 1; i < lineas.length; i++) {
    const fila = parseLineaCsv(lineas[i], delimitador);
    if (fila.every((c) => !c.trim())) continue;

    let fecha: string | null;
    if (idxDia !== -1) {
      fecha = normalizarFecha(fila[idxDia]);
    } else {
      const ini = normalizarFecha(fila[idxInicio]);
      const fin = normalizarFecha(fila[idxFin]);
      if (ini && fin && viernesDe(ini) !== viernesDe(fin)) {
        throw new Error(
          `Hay filas que abarcan más de una semana (${ini} a ${fin}). Exportá con "Desglose → Por tiempo → Día" para poder repartir el gasto.`
        );
      }
      fecha = ini;
    }
    // Filas sin fecha válida = fila de totales que agrega Meta al final → se ignoran.
    if (!fecha) continue;

    const v = viernesDe(fecha);
    const g = grupos.get(v) ?? { lineas: [], min: fecha, max: fecha };
    g.lineas.push(lineas[i]);
    if (fecha < g.min) g.min = fecha;
    if (fecha > g.max) g.max = fecha;
    grupos.set(v, g);
  }

  if (grupos.size === 0) throw new Error('No encontré filas con fecha válida en el archivo.');

  return Array.from(grupos.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([viernes, g]) => ({
      viernes,
      desdeDato: g.min,
      hastaDato: g.max,
      parse: parseMetaAdsCsv([lineas[0], ...g.lineas].join('\n')),
    }));
}
