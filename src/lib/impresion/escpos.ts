// Codificador ESC/POS mínimo para impresoras térmicas (Epson y compatibles
// chinas: Xprinter, 3nStar, Gadnic, Hasar térmicas, etc.). Sin dependencias.
//
// Texto: se codifica en la tabla de caracteres PC858 (Europa occidental con
// €), que tiene á é í ó ú ñ ü ¿ ¡ en las mismas posiciones que PC850. Lo que no
// existe en la tabla se translitera (emoji → nada, letras raras → sin tilde).

export type TablaCaracteres = 'pc858' | 'pc850';

const ESC = 0x1b;
const GS = 0x1d;

// Unicode → byte en PC850/PC858 (las diferencias entre ambas no afectan al español,
// salvo € que solo existe en 858).
const MAPA: Record<string, number> = {
  Ç: 0x80, ü: 0x81, é: 0x82, â: 0x83, ä: 0x84, à: 0x85, å: 0x86, ç: 0x87, ê: 0x88, ë: 0x89, è: 0x8a, ï: 0x8b, î: 0x8c, ì: 0x8d, Ä: 0x8e, Å: 0x8f,
  É: 0x90, æ: 0x91, Æ: 0x92, ô: 0x93, ö: 0x94, ò: 0x95, û: 0x96, ù: 0x97, ÿ: 0x98, Ö: 0x99, Ü: 0x9a, ø: 0x9b, '£': 0x9c, Ø: 0x9d,
  á: 0xa0, í: 0xa1, ó: 0xa2, ú: 0xa3, ñ: 0xa4, Ñ: 0xa5, ª: 0xa6, º: 0xa7, '¿': 0xa8, '®': 0xa9, '¬': 0xaa, '½': 0xab, '¼': 0xac, '¡': 0xad, '«': 0xae, '»': 0xaf,
  Á: 0xb5, Â: 0xb6, À: 0xb7, '©': 0xb8, ã: 0xc6, Ã: 0xc7, Ê: 0xd2, Ë: 0xd3, È: 0xd4, Í: 0xd6, Î: 0xd7, Ï: 0xd8,
  Ó: 0xe0, ß: 0xe1, Ô: 0xe2, Ò: 0xe3, õ: 0xe4, Õ: 0xe5, µ: 0xe6, Ú: 0xe9, Û: 0xea, Ù: 0xeb, ý: 0xec, Ý: 0xed, '´': 0xef,
  '±': 0xf1, '¾': 0xf3, '¶': 0xf4, '§': 0xf5, '÷': 0xf6, '°': 0xf8, '·': 0xfa, '¹': 0xfb, '³': 0xfc, '²': 0xfd,
};

const REEMPLAZOS: Record<string, string> = {
  '“': '"', '”': '"', '‘': "'", '’': "'", '–': '-', '—': '-', '…': '...', '•': '*', '×': 'x', '→': '>', '«': '"', '»': '"', ' ': ' ',
};

/** Texto Unicode → bytes de la tabla elegida. */
export function codificarTexto(texto: string, tabla: TablaCaracteres = 'pc858'): number[] {
  const out: number[] = [];
  for (const ch of texto) {
    const code = ch.codePointAt(0)!;
    if (code === 0x0a) {
      out.push(0x0a);
      continue;
    }
    if (code >= 0x20 && code < 0x7f) {
      out.push(code);
      continue;
    }
    if (ch === '€') {
      out.push(tabla === 'pc858' ? 0xd5 : 0x45); // 'E' si no hay €
      continue;
    }
    if (MAPA[ch] != null) {
      out.push(MAPA[ch]);
      continue;
    }
    const r = REEMPLAZOS[ch];
    if (r) {
      for (const c of r) out.push(c.charCodeAt(0));
      continue;
    }
    // Transliteración: quitar diacríticos; emoji y otros símbolos se omiten
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (base && base !== ch && /^[\x20-\x7e]+$/.test(base)) for (const c of base) out.push(c.charCodeAt(0));
  }
  return out;
}

/** Constructor encadenable de un trabajo de impresión. */
export class Ticket {
  private b: number[] = [];
  readonly columnas: number;
  private tabla: TablaCaracteres;
  private doble = false;

  constructor(columnas: number, tabla: TablaCaracteres = 'pc858') {
    this.columnas = columnas;
    this.tabla = tabla;
    this.b.push(ESC, 0x40); // init
    this.b.push(ESC, 0x74, tabla === 'pc858' ? 19 : 2); // tabla de caracteres
  }

  /** Columnas disponibles con el tamaño de letra actual. */
  get ancho() {
    return this.doble ? Math.floor(this.columnas / 2) : this.columnas;
  }

  alinear(a: 'izq' | 'centro' | 'der') {
    this.b.push(ESC, 0x61, a === 'izq' ? 0 : a === 'centro' ? 1 : 2);
    return this;
  }

  negrita(on = true) {
    this.b.push(ESC, 0x45, on ? 1 : 0);
    return this;
  }

  /** Blanco sobre negro (para lo que cocina no puede pasar por alto). */
  invertido(on = true) {
    this.b.push(GS, 0x42, on ? 1 : 0);
    return this;
  }

  /** Línea en negativo que ocupa todo el ancho (barra negra con texto blanco). */
  barra(s: string, centrado = false) {
    this.invertido();
    for (const l of envolver(s, this.ancho - 2)) {
      const izq = centrado ? Math.max(1, Math.floor((this.ancho - l.length) / 2)) : 1;
      this.texto(' '.repeat(izq) + l + ' '.repeat(Math.max(1, this.ancho - l.length - izq))).salto();
    }
    this.invertido(false);
    return this;
  }

  /** Tamaño: 1 = normal, 2 = doble ancho y alto, 'alto' = solo doble alto. */
  tamano(t: 1 | 2 | 'alto') {
    const n = t === 2 ? 0x11 : t === 'alto' ? 0x01 : 0x00;
    this.b.push(GS, 0x21, n);
    this.doble = t === 2;
    return this;
  }

  texto(s: string) {
    this.b.push(...codificarTexto(s, this.tabla));
    return this;
  }

  /** Texto con salto de línea, cortado en palabras al ancho actual. */
  linea(s = '') {
    for (const l of envolver(s, this.ancho)) this.texto(l).salto();
    if (!s) this.salto();
    return this;
  }

  salto(n = 1) {
    for (let i = 0; i < n; i++) this.b.push(0x0a);
    return this;
  }

  /** Izquierda y derecha en la misma línea (ej. producto ...... $1.000). */
  columnas2(izq: string, der: string) {
    const w = this.ancho;
    const derL = der.length;
    const lineas = envolver(izq, Math.max(4, w - derL - 1));
    lineas.forEach((l, i) => {
      if (i === lineas.length - 1) this.texto(l + ' '.repeat(Math.max(1, w - l.length - derL)) + der).salto();
      else this.texto(l).salto();
    });
    return this;
  }

  separador(caracter = '-') {
    this.texto(caracter.repeat(this.ancho)).salto();
    return this;
  }

  /** Avanza papel y corta (parcial). Las que no cortan, ignoran el comando. */
  cortar() {
    this.salto(4);
    this.b.push(GS, 0x56, 0x42, 0x00);
    return this;
  }

  /** Abre el cajón de dinero conectado a la impresora (pin 2). */
  abrirCajon() {
    this.b.push(ESC, 0x70, 0x00, 0x19, 0xfa);
    return this;
  }

  bytes(): Uint8Array {
    return new Uint8Array(this.b);
  }
}

/** Corta un texto en líneas de `w` caracteres respetando palabras. */
export function envolver(texto: string, w: number): string[] {
  const out: string[] = [];
  for (const parrafo of String(texto).split('\n')) {
    let actual = '';
    for (const palabra of parrafo.split(/\s+/).filter(Boolean)) {
      if (!actual) {
        actual = palabra;
      } else if ((actual + ' ' + palabra).length <= w) {
        actual += ' ' + palabra;
      } else {
        out.push(actual);
        actual = palabra;
      }
      while (actual.length > w) {
        out.push(actual.slice(0, w));
        actual = actual.slice(w);
      }
    }
    out.push(actual);
  }
  return out;
}

/** Une varios trabajos (ej. 2 copias) en un solo envío. */
export function unir(partes: Uint8Array[]): Uint8Array {
  const total = partes.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of partes) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
