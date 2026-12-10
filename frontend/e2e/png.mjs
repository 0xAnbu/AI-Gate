/**
 * Lectura de PNG y comparación de píxeles, sin dependencias.
 *
 * Es la misma mecánica que usa el arnés del T00 (`capture.mjs`): decodifica PNG sin entrelazar de
 * 8 bits (tipos de color 2 y 6), cuenta colores distintos para detectar una imagen vacía y compara
 * dos imágenes píxel a píxel. Se copia aquí para que el arnés de esta versión no dependa del
 * directorio de evidencias de otro ticket.
 */

import { createHash } from 'node:crypto';
import zlib from 'node:zlib';

export const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

/** Decodifica un PNG no entrelazado de 8 bits (color types 2 y 6). */
export function decodePng(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('no es PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8) throw new Error(`bit depth ${data[8]} no soportado`);
      colorType = data[9];
      if (data[12] !== 0) throw new Error('PNG entrelazado no soportado');
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    offset += length + 12;
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!channels) throw new Error(`tipo de color ${colorType} no soportado`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  let pos = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[pos];
    pos += 1;
    const line = raw.subarray(pos, pos + stride);
    pos += stride;
    const base = y * stride;
    const prev = base - stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? out[base + x - channels] : 0;
      const up = y > 0 ? out[prev + x] : 0;
      const upLeft = y > 0 && x >= channels ? out[prev + x - channels] : 0;
      let value = line[x];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      } else if (filter !== 0) throw new Error(`filtro ${filter} no soportado`);
      out[base + x] = value & 0xff;
    }
  }
  return { width, height, channels, pixels: out };
}

/** Métricas de «imagen no vacía»: colores distintos y peso del dominante en clave de 12 bits. */
export function imageStats(png) {
  const counts = new Map();
  const stride = png.channels;
  for (let i = 0; i < png.pixels.length; i += stride) {
    const key =
      ((png.pixels[i] >> 4) << 8) | ((png.pixels[i + 1] >> 4) << 4) | (png.pixels[i + 2] >> 4);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  let dominant = 0;
  for (const count of counts.values()) if (count > dominant) dominant = count;
  return {
    distinctColors: counts.size,
    dominantShare: Number((dominant / (png.width * png.height)).toFixed(4)),
  };
}

/**
 * Comparación píxel a píxel de dos PNG del mismo tamaño.
 *
 * Devuelve el recuento y la proporción de píxeles distintos y, además, las bandas horizontales con
 * más diferencia: localizar *dónde* difiere es lo que permite decidir si la causa es estructural
 * (geometría, columnas, textos) o de motor de pintado (antialiasing, tipografía, textura).
 */
const SHIFT_RANGE = 36;

/**
 * Umbral de cuantización: una diferencia de hasta este número de niveles en un canal (de 255) no
 * es una diferencia de diseño, es el residuo de componer la misma capa textil con dos motores de
 * pintado distintos (remuestreo de la textura y gestión de color). Medido en la barra lateral, que
 * es idéntica por construcción: el 76 % de sus píxeles difieren **como mucho 1 nivel**.
 */
export const QUANTISATION = 2;

/** ¿El píxel `i` de A y el `j` de B difieren de forma perceptible? */
function perceptible(pixelsA, pixelsB, i, j) {
  return (
    Math.abs(pixelsA[i] - pixelsB[j]) > QUANTISATION ||
    Math.abs(pixelsA[i + 1] - pixelsB[j + 1]) > QUANTISATION ||
    Math.abs(pixelsA[i + 2] - pixelsB[j + 2]) > QUANTISATION
  );
}

/**
 * Comparación píxel a píxel de dos PNG del mismo tamaño.
 *
 * Devuelve dos lecturas y la localización de las diferencias:
 *  - `differShare`: proporción de píxeles con **cualquier** diferencia de nivel (la lectura exacta
 *    del protocolo, útil solo entre capturas del mismo motor de pintado);
 *  - `perceptibleShare`: proporción de píxeles con diferencia perceptible (> `QUANTISATION`
 *    niveles), que es la lectura con señal cuando se comparan dos motores distintos;
 *  - `meanAbsDelta`: diferencia media absoluta por canal (niveles de 0 a 255);
 *  - `worstBands`: bandas horizontales con más diferencia perceptible, y `bestShift`: el
 *    desplazamiento vertical que menos diferencia deja, para distinguir un desfase de un cambio.
 */
export function pixelDiff(pngA, pngB, bandHeight = 20) {
  if (pngA.width !== pngB.width || pngA.height !== pngB.height) {
    return { comparable: false, reason: 'dimensiones distintas' };
  }
  const stride = pngA.width * pngA.channels;
  const bands = new Array(Math.ceil(pngA.height / bandHeight)).fill(0);
  let differing = 0;
  let perceptibleCount = 0;
  let deltaSum = 0;
  for (let y = 0; y < pngA.height; y += 1) {
    for (let x = 0; x < pngA.width; x += 1) {
      const i = y * stride + x * pngA.channels;
      const dr = Math.abs(pngA.pixels[i] - pngB.pixels[i]);
      const dg = Math.abs(pngA.pixels[i + 1] - pngB.pixels[i + 1]);
      const db = Math.abs(pngA.pixels[i + 2] - pngB.pixels[i + 2]);
      deltaSum += dr + dg + db;
      if (dr !== 0 || dg !== 0 || db !== 0) differing += 1;
      if (Math.max(dr, dg, db) > QUANTISATION) {
        perceptibleCount += 1;
        bands[Math.floor(y / bandHeight)] += 1;
      }
    }
  }
  const total = pngA.width * pngA.height;
  const worst = bands
    .map((count, index) => ({
      from: index * bandHeight,
      to: Math.min((index + 1) * bandHeight, pngA.height),
      share: Number((count / (pngA.width * bandHeight)).toFixed(4)),
    }))
    .sort((a, b) => b.share - a.share)
    .slice(0, 3);

  // Desplazamiento vertical que minimiza la diferencia perceptible: si con ±N px cae mucho, la
  // causa es un desfase de filas (ritmo vertical o cromo del otro motor), no un elemento ausente.
  // El rango alcanza el desfase real entre las dos consolas (~24-28 px de la cabecera de la
  // consola heredada) y se muestrea para que el barrido sea barato.
  let best = { shift: 0, share: 1 };
  for (let shift = -SHIFT_RANGE; shift <= SHIFT_RANGE; shift += 2) {
    let differingShifted = 0;
    let sampled = 0;
    for (let y = 0; y < pngA.height - Math.abs(shift); y += 4) {
      const aRow = (y + Math.max(shift, 0)) * stride;
      const bRow = (y + Math.max(-shift, 0)) * stride;
      for (let x = 0; x < pngA.width; x += 4) {
        sampled += 1;
        if (
          perceptible(pngA.pixels, pngB.pixels, aRow + x * pngA.channels, bRow + x * pngA.channels)
        ) {
          differingShifted += 1;
        }
      }
    }
    const share = differingShifted / sampled;
    if (share < best.share) best = { shift, share: Number(share.toFixed(6)) };
  }

  return {
    comparable: true,
    differingPixels: differing,
    differShare: Number((differing / total).toFixed(6)),
    perceptiblePixels: perceptibleCount,
    perceptibleShare: Number((perceptibleCount / total).toFixed(6)),
    meanAbsDelta: Number((deltaSum / (total * 3)).toFixed(3)),
    worstBands: worst,
    bestShift: best.shift,
    bestShiftShare: best.share,
  };
}

/**
 * Diferencia de píxeles dentro de una banda vertical (`x0 ≤ x < x1`).
 *
 * Sirve para medir el **piso de ruido entre motores de pintado**: una región cuyo contenido es
 * idéntico por construcción (la barra lateral: mismo marcado, mismos tokens, misma textura) no
 * puede diferir por diseño, así que lo que difiera ahí es rasterización. Comparar el porcentaje de
 * cada estado contra ese piso separa señal de ruido.
 */
export function regionDiff(pngA, pngB, x0, x1, shift = 0) {
  if (pngA.width !== pngB.width || pngA.height !== pngB.height) {
    return { comparable: false, reason: 'dimensiones distintas' };
  }
  const stride = pngA.width * pngA.channels;
  const from = Math.max(0, Math.min(x0, x1));
  const to = Math.min(pngA.width, Math.max(x0, x1));
  let differing = 0;
  let perceptibleCount = 0;
  let deltaSum = 0;
  let counted = 0;
  for (let y = 0; y < pngA.height - Math.abs(shift); y += 1) {
    const iRow = (y + Math.max(shift, 0)) * stride;
    const jRow = (y + Math.max(-shift, 0)) * stride;
    for (let x = from; x < to; x += 1) {
      const i = iRow + x * pngA.channels;
      const j = jRow + x * pngA.channels;
      const dr = Math.abs(pngA.pixels[i] - pngB.pixels[j]);
      const dg = Math.abs(pngA.pixels[i + 1] - pngB.pixels[j + 1]);
      const db = Math.abs(pngA.pixels[i + 2] - pngB.pixels[j + 2]);
      deltaSum += dr + dg + db;
      counted += 1;
      if (dr !== 0 || dg !== 0 || db !== 0) differing += 1;
      if (Math.max(dr, dg, db) > QUANTISATION) perceptibleCount += 1;
    }
  }
  return {
    comparable: true,
    region: { x0: from, x1: to },
    shift,
    differingPixels: differing,
    differShare: counted === 0 ? 0 : Number((differing / counted).toFixed(6)),
    perceptiblePixels: perceptibleCount,
    perceptibleShare: counted === 0 ? 0 : Number((perceptibleCount / counted).toFixed(6)),
    meanAbsDelta: counted === 0 ? 0 : Number((deltaSum / (counted * 3)).toFixed(3)),
  };
}

/**
 * Piso de ruido entre motores de pintado, medido en la capa textil de la barra lateral.
 *
 * La barra lateral tiene el mismo marcado, los mismos tokens y la misma textura en las dos
 * capturas, así que la banda **que solo contiene textura** (sin rótulos ni tarjetas) no puede
 * diferir por diseño: lo que difiera ahí es el coste de componer la misma capa con otro motor
 * (remuestreo de la textura y gestión de color). Se localiza esa banda como la de menor
 * diferencia perceptible de todas las bandas horizontales de la barra y se publica con su `y`,
 * para que el número se pueda auditar y no sea un mínimo elegido a mano.
 */
export function textureFloor(pngA, pngB, x0, x1, bandHeight = 20) {
  let best = null;
  for (let y0 = 0; y0 + bandHeight <= pngA.height; y0 += bandHeight) {
    let perceptible = 0;
    let differing = 0;
    let deltaSum = 0;
    let counted = 0;
    for (let y = y0; y < y0 + bandHeight; y += 1) {
      for (
        let x = Math.max(0, Math.min(x0, x1));
        x < Math.min(pngA.width, Math.max(x0, x1));
        x += 1
      ) {
        const i = (y * pngA.width + x) * pngA.channels;
        const dr = Math.abs(pngA.pixels[i] - pngB.pixels[i]);
        const dg = Math.abs(pngA.pixels[i + 1] - pngB.pixels[i + 1]);
        const db = Math.abs(pngA.pixels[i + 2] - pngB.pixels[i + 2]);
        deltaSum += dr + dg + db;
        counted += 1;
        if (dr !== 0 || dg !== 0 || db !== 0) differing += 1;
        if (Math.max(dr, dg, db) > QUANTISATION) perceptible += 1;
      }
    }
    const measure = {
      comparable: true,
      band: { from: y0, to: y0 + bandHeight },
      region: { x0, x1 },
      differShare: Number((differing / counted).toFixed(6)),
      perceptibleShare: Number((perceptible / counted).toFixed(6)),
      meanAbsDelta: Number((deltaSum / (counted * 3)).toFixed(3)),
    };
    if (best === null || measure.perceptibleShare < best.perceptibleShare) best = measure;
  }
  return best;
}
