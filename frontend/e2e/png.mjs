/**
 * Lectura de PNG y comparación de píxeles, sin dependencias.
 *
 * Es la misma mecánica que usa el arnés del T00 (`capture.mjs`): decodifica PNG sin entrelazar de
 * 8 bits (tipos de color 2 y 6), cuenta colores distintos para detectar una imagen vacía y compara
 * dos imágenes píxel a píxel. Se copia aquí para que el arnés de esta entrega no dependa del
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
export function pixelDiff(pngA, pngB, bandHeight = 20) {
  if (pngA.width !== pngB.width || pngA.height !== pngB.height) {
    return { comparable: false, reason: 'dimensiones distintas' };
  }
  const stride = pngA.channels;
  const bands = new Array(Math.ceil(pngA.height / bandHeight)).fill(0);
  let differing = 0;
  for (let y = 0; y < pngA.height; y += 1) {
    for (let x = 0; x < pngA.width; x += 1) {
      const i = y * stride + x * stride;
      if (
        pngA.pixels[i] !== pngB.pixels[i] ||
        pngA.pixels[i + 1] !== pngB.pixels[i + 1] ||
        pngA.pixels[i + 2] !== pngB.pixels[i + 2]
      ) {
        differing += 1;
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

  // Desplazamiento vertical que minimiza la diferencia: si con ±N px el porcentaje cae mucho, la
  // causa es un desfase de filas (ritmo vertical), no un elemento ausente ni un color distinto.
  // Se muestrea 1 de cada 2 px en cada eje para que el barrido sea barato.
  let best = { shift: 0, share: 1 };
  for (let shift = -6; shift <= 6; shift += 1) {
    let differingShifted = 0;
    let sampled = 0;
    for (let y = 0; y < pngA.height - Math.abs(shift); y += 2) {
      const aRow = (y + Math.max(shift, 0)) * stride;
      const bRow = (y + Math.max(-shift, 0)) * stride;
      for (let x = 0; x < pngA.width; x += 2) {
        const i = aRow + x * stride;
        const j = bRow + x * stride;
        sampled += 1;
        if (
          pngA.pixels[i] !== pngB.pixels[j] ||
          pngA.pixels[i + 1] !== pngB.pixels[j + 1] ||
          pngA.pixels[i + 2] !== pngB.pixels[j + 2]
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
    worstBands: worst,
    bestShift: best.shift,
    bestShiftShare: best.share,
  };
}
