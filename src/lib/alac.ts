export interface AlacConfig {
  frameLength: number;
  compatibleVersion: number;
  bitDepth: number;
  pb: number;
  mb: number;
  kb: number;
  numChannels: number;
  maxRun: number;
  maxFrameBytes: number;
  avgBitRate: number;
  sampleRate: number;
}

export interface AlacTrackInfo {
  config: AlacConfig;
  duration: number;
  bitrateKbps?: number;
}

export interface DecodedAlacAudio {
  sampleRate: number;
  channels: number;
  bitDepth: number;
  frameCount: number;
  duration: number;
  /** Interleaved signed 32-bit samples in native ALAC bitDepth scale (e.g. -32768..32767 for 16-bit). */
  interleaved: Int32Array;
}

interface AlacPacketEntry {
  offset: number;
  size: number;
}

interface ParsedAlacContainer extends AlacTrackInfo {
  packets: AlacPacketEntry[];
}

// Element tags in ALAC frame bitstreams (match MPEG-4 syntax)
const ID_SCE = 0; // Single Channel Element (1 channel)
const ID_CPE = 1; // Channel Pair Element (2 channels)
const ID_LFE = 3; // LFE Channel Element (1 channel)
const ID_DSE = 4; // Data Stream Element
const ID_FIL = 6; // Fill Element
const ID_END = 7; // End of frame

// Adaptive Golomb-Rice constants
const QBSHIFT = 9;
const QB = 1 << QBSHIFT;
const MMULSHIFT = 2;
const MDENSHIFT = QBSHIFT - MMULSHIFT - 1; // 6
const MOFF = 1 << (MDENSHIFT - 2); // 16
const MAX_PREFIX_16 = 9;
const MAX_PREFIX_32 = 9;
const MAX_DATATYPE_BITS_16 = 16;
const BITOFF = 24;
const N_MAX_MEAN_CLAMP = 0xffff;
const N_MEAN_CLAMP_VAL = 0xffff;
const PBFACTOR_DEFAULT = 4;

const CONTAINER_BOXES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);

// Maps ALAC internal element channel order -> standard WAVE channel order when > 2 channels.
const ALAC_TO_WAVE_CHANNEL_MAP: Record<number, readonly number[]> = {
  1: [0],
  2: [0, 1],
  3: [1, 2, 0], // C, L, R -> L, R, C
  4: [1, 2, 0, 3], // C, L, R, Cs -> L, R, C, Cs
  5: [1, 2, 0, 3, 4], // C, L, R, Ls, Rs -> L, R, C, Ls, Rs
  6: [1, 2, 0, 5, 3, 4], // C, L, R, Ls, Rs, LFE -> L, R, C, LFE, Ls, Rs
  7: [1, 2, 0, 6, 3, 4, 5], // C, L, R, Ls, Rs, Cs, LFE -> L, R, C, LFE, Ls, Rs, Cs
  8: [1, 2, 0, 7, 5, 6, 3, 4], // C, L, R, Lc, Rc, Ls, Rs, LFE -> L, R, C, LFE, Ls, Rs, Lc, Rc
};

function readFourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function readUint64AsNumber(view: DataView, offset: number): number {
  const high = view.getUint32(offset, false);
  const low = view.getUint32(offset + 4, false);
  return high * 0x100000000 + low;
}

function readBoxHeader(
  view: DataView,
  offset: number,
  end: number,
): { type: string; headerSize: number; boxEnd: number } | null {
  if (offset + 8 > end) return null;
  const size32 = view.getUint32(offset, false);
  const type = readFourCC(view, offset + 4);
  if (size32 === 1) {
    if (offset + 16 > end) return null;
    const size64 = readUint64AsNumber(view, offset + 8);
    if (size64 < 16 || offset + size64 > end) return null;
    return { type, headerSize: 16, boxEnd: offset + size64 };
  }
  if (size32 === 0) {
    return { type, headerSize: 8, boxEnd: end };
  }
  if (size32 < 8 || offset + size32 > end) return null;
  return { type, headerSize: 8, boxEnd: offset + size32 };
}

function parseAlacConfigBox(view: DataView, offset: number, end: number): AlacConfig | null {
  const len = end - offset;
  // Standard Apple cookie has a 4-byte version/flags field followed by the 24-byte ALACSpecificConfig.
  const cfgStart = len >= 28 ? offset + 4 : len >= 24 ? offset : -1;
  if (cfgStart < 0 || cfgStart + 24 > end) return null;

  const frameLength = view.getUint32(cfgStart, false);
  const compatibleVersion = view.getUint8(cfgStart + 4);
  const bitDepth = view.getUint8(cfgStart + 5);
  const pb = view.getUint8(cfgStart + 6);
  const mb = view.getUint8(cfgStart + 7);
  const kb = view.getUint8(cfgStart + 8);
  const numChannels = view.getUint8(cfgStart + 9);
  const maxRun = view.getUint16(cfgStart + 10, false);
  const maxFrameBytes = view.getUint32(cfgStart + 12, false);
  const avgBitRate = view.getUint32(cfgStart + 16, false);
  const sampleRate = view.getUint32(cfgStart + 20, false);

  if (
    frameLength === 0 ||
    sampleRate === 0 ||
    numChannels < 1 ||
    numChannels > 8 ||
    (bitDepth !== 16 && bitDepth !== 20 && bitDepth !== 24 && bitDepth !== 32)
  ) {
    return null;
  }

  return {
    frameLength,
    compatibleVersion,
    bitDepth,
    pb,
    mb,
    kb,
    numChannels,
    maxRun,
    maxFrameBytes,
    avgBitRate,
    sampleRate,
  };
}

function findAlacConfigInChildren(view: DataView, start: number, end: number): AlacConfig | null {
  let pos = start;
  while (pos < end) {
    const box = readBoxHeader(view, pos, end);
    if (!box) break;
    const payloadStart = pos + box.headerSize;
    if (box.type === 'alac') {
      const cfg = parseAlacConfigBox(view, payloadStart, box.boxEnd);
      if (cfg) return cfg;
    } else if (box.type === 'wave') {
      const nested = findAlacConfigInChildren(view, payloadStart, box.boxEnd);
      if (nested) return nested;
    }
    pos = box.boxEnd;
  }
  return null;
}

function parseStsdAlacConfig(view: DataView, start: number, end: number): AlacConfig | null {
  if (start + 16 > end) return null;
  const entryCount = view.getUint32(start + 4, false);
  let pos = start + 8;

  for (let i = 0; i < entryCount && pos < end; i++) {
    const entry = readBoxHeader(view, pos, end);
    if (!entry) break;
    if (entry.type === 'alac') {
      // AudioSampleEntry v0 body is 28 bytes after the 8-byte box header (36 bytes total from pos).
      const childrenStart = pos + entry.headerSize + 28;
      if (childrenStart <= entry.boxEnd) {
        return findAlacConfigInChildren(view, childrenStart, entry.boxEnd);
      }
    }
    pos = entry.boxEnd;
  }
  return null;
}

interface RawStbl {
  config: AlacConfig | null;
  sttsDurationTicks: number;
  stsc: { firstChunk: number; samplesPerChunk: number }[];
  defaultSampleSize: number;
  sampleCount: number;
  sampleSizes: Uint32Array | null;
  chunkOffsets: number[];
}

function parseStbl(view: DataView, start: number, end: number): RawStbl {
  const result: RawStbl = {
    config: null,
    sttsDurationTicks: 0,
    stsc: [],
    defaultSampleSize: 0,
    sampleCount: 0,
    sampleSizes: null,
    chunkOffsets: [],
  };

  let pos = start;
  while (pos < end) {
    const box = readBoxHeader(view, pos, end);
    if (!box) break;
    const p = pos + box.headerSize;

    if (box.type === 'stsd') {
      result.config = parseStsdAlacConfig(view, p, box.boxEnd);
    } else if (box.type === 'stts' && p + 8 <= box.boxEnd) {
      const count = view.getUint32(p + 4, false);
      let cursor = p + 8;
      for (let i = 0; i < count && cursor + 8 <= box.boxEnd; i++, cursor += 8) {
        const sampleCnt = view.getUint32(cursor, false);
        const sampleDelta = view.getUint32(cursor + 4, false);
        result.sttsDurationTicks += sampleCnt * sampleDelta;
      }
    } else if (box.type === 'stsc' && p + 8 <= box.boxEnd) {
      const count = view.getUint32(p + 4, false);
      let cursor = p + 8;
      for (let i = 0; i < count && cursor + 12 <= box.boxEnd; i++, cursor += 12) {
        result.stsc.push({
          firstChunk: view.getUint32(cursor, false),
          samplesPerChunk: view.getUint32(cursor + 4, false),
        });
      }
    } else if (box.type === 'stsz' && p + 12 <= box.boxEnd) {
      const defaultSize = view.getUint32(p + 4, false);
      const count = view.getUint32(p + 8, false);
      result.defaultSampleSize = defaultSize;
      result.sampleCount = count;
      if (defaultSize === 0 && count > 0) {
        const available = Math.min(count, Math.floor((box.boxEnd - (p + 12)) / 4));
        const sizes = new Uint32Array(available);
        for (let i = 0; i < available; i++) {
          sizes[i] = view.getUint32(p + 12 + i * 4, false);
        }
        result.sampleSizes = sizes;
        result.sampleCount = available;
      }
    } else if (box.type === 'stco' && p + 8 <= box.boxEnd) {
      const count = view.getUint32(p + 4, false);
      let cursor = p + 8;
      for (let i = 0; i < count && cursor + 4 <= box.boxEnd; i++, cursor += 4) {
        result.chunkOffsets.push(view.getUint32(cursor, false));
      }
    } else if (box.type === 'co64' && p + 8 <= box.boxEnd) {
      const count = view.getUint32(p + 4, false);
      let cursor = p + 8;
      for (let i = 0; i < count && cursor + 8 <= box.boxEnd; i++, cursor += 8) {
        result.chunkOffsets.push(readUint64AsNumber(view, cursor));
      }
    }

    pos = box.boxEnd;
  }

  return result;
}

function parseMdhdDuration(view: DataView, p: number, end: number): number {
  if (p + 20 > end) return 0;
  const version = view.getUint8(p);
  if (version === 0) {
    const timescale = view.getUint32(p + 12, false);
    const dur = view.getUint32(p + 16, false);
    return timescale > 0 ? dur / timescale : 0;
  }
  if (version === 1 && p + 32 <= end) {
    const timescale = view.getUint32(p + 20, false);
    const dur = readUint64AsNumber(view, p + 24);
    return timescale > 0 ? dur / timescale : 0;
  }
  return 0;
}

function parseMdhdTimescale(view: DataView, p: number, end: number): number {
  if (p + 16 > end) return 0;
  const version = view.getUint8(p);
  if (version === 0) return view.getUint32(p + 12, false);
  if (version === 1 && p + 24 <= end) return view.getUint32(p + 20, false);
  return 0;
}

function parseMoovForAlac(
  moovView: DataView,
  moovStart: number,
  moovEnd: number,
  fileSize: number,
  includePackets: boolean,
): ParsedAlacContainer | null {
  let pos = moovStart;
  while (pos < moovEnd) {
    const box = readBoxHeader(moovView, pos, moovEnd);
    if (!box) break;
    if (box.type === 'trak') {
      const trak = parseTrakForAlac(moovView, pos + box.headerSize, box.boxEnd, fileSize, includePackets);
      if (trak) return trak;
    }
    pos = box.boxEnd;
  }
  return null;
}

function parseTrakForAlac(
  view: DataView,
  trakStart: number,
  trakEnd: number,
  fileSize: number,
  includePackets: boolean,
): ParsedAlacContainer | null {
  let mdhdTimescale = 0;
  let mdhdDuration = 0;
  let stbl: RawStbl | null = null;

  const walk = (start: number, end: number) => {
    let pos = start;
    while (pos < end) {
      const box = readBoxHeader(view, pos, end);
      if (!box) break;
      const p = pos + box.headerSize;
      if (box.type === 'mdhd') {
        mdhdTimescale = parseMdhdTimescale(view, p, box.boxEnd);
        mdhdDuration = parseMdhdDuration(view, p, box.boxEnd);
      } else if (box.type === 'stbl') {
        stbl = parseStbl(view, p, box.boxEnd);
      } else if (CONTAINER_BOXES.has(box.type)) {
        walk(p, box.boxEnd);
      }
      pos = box.boxEnd;
    }
  };

  walk(trakStart, trakEnd);

  if (!stbl) return null;
  const resolvedStbl: RawStbl = stbl;
  if (!resolvedStbl.config) return null;

  const duration =
    mdhdDuration > 0
      ? mdhdDuration
      : mdhdTimescale > 0 && resolvedStbl.sttsDurationTicks > 0
        ? resolvedStbl.sttsDurationTicks / mdhdTimescale
        : 0;

  const bitrateKbps = duration > 0 ? Math.round((fileSize * 8) / duration / 1000) : undefined;

  if (!includePackets) {
    return { config: resolvedStbl.config, duration, bitrateKbps, packets: [] };
  }

  const packets: AlacPacketEntry[] = [];
  const { stsc, chunkOffsets, sampleCount, defaultSampleSize, sampleSizes } = resolvedStbl;
  if (chunkOffsets.length === 0 || stsc.length === 0 || sampleCount === 0) {
    throw new Error('This ALAC file is missing valid sample table entries.');
  }

  let sampleIdx = 0;
  let stscIdx = 0;

  for (let chunkIdx = 0; chunkIdx < chunkOffsets.length && sampleIdx < sampleCount; chunkIdx++) {
    const chunkNumber = chunkIdx + 1;
    while (stscIdx + 1 < stsc.length && stsc[stscIdx + 1].firstChunk <= chunkNumber) {
      stscIdx += 1;
    }
    const samplesInChunk = stsc[stscIdx].samplesPerChunk;
    let offset = chunkOffsets[chunkIdx];

    for (let s = 0; s < samplesInChunk && sampleIdx < sampleCount; s++) {
      const size = sampleSizes ? sampleSizes[sampleIdx] : defaultSampleSize;
      if (offset + size > fileSize) {
        throw new Error('This ALAC file appears to be truncated or corrupted.');
      }
      packets.push({ offset, size });
      offset += size;
      sampleIdx += 1;
    }
  }

  if (packets.length === 0) {
    throw new Error('No audio packets were found inside this ALAC file.');
  }

  return { config: resolvedStbl.config, duration, bitrateKbps, packets };
}

/**
 * Checks whether a Blob is an MP4/M4A file containing an ALAC audio stream by reading
 * only top-level box headers and the `moov` box (skips `mdat` without loading it).
 */
export async function inspectMp4AlacHeader(file: Blob): Promise<AlacTrackInfo | null> {
  if (file.size < 16) return null;

  let pos = 0;
  let sawFtyp = false;
  while (pos + 8 <= file.size) {
    const hdrBuf = await file.slice(pos, Math.min(file.size, pos + 16)).arrayBuffer();
    const hdrView = new DataView(hdrBuf);
    const size32 = hdrView.getUint32(0, false);
    const type = readFourCC(hdrView, 4);

    let boxSize: number;
    let headerSize = 8;
    if (size32 === 1) {
      if (hdrBuf.byteLength < 16) return null;
      boxSize = readUint64AsNumber(hdrView, 8);
      headerSize = 16;
    } else if (size32 === 0) {
      boxSize = file.size - pos;
    } else {
      boxSize = size32;
    }

    if (boxSize < headerSize || pos + boxSize > file.size) return null;

    if (pos === 0) {
      if (type !== 'ftyp') return null;
      sawFtyp = true;
    } else if (!sawFtyp) {
      return null;
    }

    if (type === 'moov') {
      const moovBuf = await file.slice(pos + headerSize, pos + boxSize).arrayBuffer();
      const parsed = parseMoovForAlac(new DataView(moovBuf), 0, moovBuf.byteLength, file.size, false);
      return parsed ? { config: parsed.config, duration: parsed.duration, bitrateKbps: parsed.bitrateKbps } : null;
    }

    pos += boxSize;
  }

  return null;
}

class BitReader {
  private readonly bytes: Uint8Array;
  private readonly endByte: number;
  bitPos: number;

  constructor(bytes: Uint8Array, startByte: number, endByte: number) {
    this.bytes = bytes;
    this.endByte = endByte;
    this.bitPos = startByte * 8;
  }

  private getByte(index: number): number {
    return index < this.endByte ? this.bytes[index] : 0;
  }

  peek32(): number {
    const byteIdx = this.bitPos >>> 3;
    const bitOff = this.bitPos & 7;
    if (byteIdx + 4 < this.endByte) {
      const b = this.bytes;
      const w = ((b[byteIdx] << 24) | (b[byteIdx + 1] << 16) | (b[byteIdx + 2] << 8) | b[byteIdx + 3]) >>> 0;
      return bitOff === 0 ? w : ((w << bitOff) | (b[byteIdx + 4] >>> (8 - bitOff))) >>> 0;
    }
    const b0 = this.getByte(byteIdx);
    const b1 = this.getByte(byteIdx + 1);
    const b2 = this.getByte(byteIdx + 2);
    const b3 = this.getByte(byteIdx + 3);
    const w = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
    if (bitOff === 0) return w;
    const b4 = this.getByte(byteIdx + 4);
    return ((w << bitOff) | (b4 >>> (8 - bitOff))) >>> 0;
  }

  readBits(count: number): number {
    if (count === 0) return 0;
    const val = this.peek32() >>> (32 - count);
    this.bitPos += count;
    return val;
  }

  advance(count: number): void {
    this.bitPos += count;
  }

  byteAlign(): void {
    const rem = this.bitPos & 7;
    if (rem !== 0) {
      this.bitPos += 8 - rem;
    }
  }

  get bytesRemaining(): number {
    return this.endByte - (this.bitPos >>> 3);
  }
}

function lg3a(x: number): number {
  return 31 - Math.clz32((x + 3) >>> 0);
}

function dynGet16(reader: BitReader, m: number, k: number): number {
  let stream = reader.peek32();
  const pre = Math.clz32((~stream) >>> 0);
  if (pre >= MAX_PREFIX_16) {
    reader.advance(MAX_PREFIX_16);
    return reader.readBits(MAX_DATATYPE_BITS_16);
  }
  reader.advance(pre + 1);
  stream = (stream << (pre + 1)) >>> 0;
  const v = k === 0 ? 0 : stream >>> (32 - k);
  if (v < 2) {
    if (k > 1) reader.advance(k - 1);
    return Math.imul(pre, m) >>> 0;
  }
  reader.advance(k);
  return (Math.imul(pre, m) + v - 1) >>> 0;
}

function dynGet32(reader: BitReader, m: number, k: number, maxBits: number): number {
  let stream = reader.peek32();
  const pre = Math.clz32((~stream) >>> 0);
  if (pre >= MAX_PREFIX_32) {
    reader.advance(MAX_PREFIX_32);
    return reader.readBits(maxBits);
  }
  reader.advance(pre + 1);
  if (k === 0) return Math.imul(pre, m) >>> 0;
  stream = (stream << (pre + 1)) >>> 0;
  const v = stream >>> (32 - k);
  if (v < 2) {
    if (k > 1) reader.advance(k - 1);
    return Math.imul(pre, m) >>> 0;
  }
  reader.advance(k);
  return (Math.imul(pre, m) + v - 1) >>> 0;
}

function dynDecomp(
  reader: BitReader,
  out: Int32Array,
  numSamples: number,
  maxBits: number,
  mbInit: number,
  pb: number,
  kb: number,
): void {
  const wb = (1 << kb) - 1;
  let mb = mbInit >>> 0;
  let zmode = 0;
  let c = 0;

  while (c < numSamples) {
    const m = mb >>> QBSHIFT;
    let k = lg3a(m);
    if (k > kb) k = kb;
    const n = dynGet32(reader, (1 << k) - 1, k, maxBits);

    const nz = (n + zmode) >>> 0;
    const signed = ((nz >>> 1) ^ -(nz & 1)) | 0;
    out[c++] = signed;

    // Match 32-bit unsigned arithmetic from Apple's reference ALAC decoder.
    const pbMb = Math.imul(pb, mb) >>> 0;
    mb = (Math.imul(pb, nz) + mb - (pbMb >>> QBSHIFT)) >>> 0;
    if (n > N_MAX_MEAN_CLAMP) {
      mb = N_MEAN_CLAMP_VAL;
    }

    zmode = 0;
    if (((mb << MMULSHIFT) >>> 0) < QB && c < numSamples) {
      let kz = Math.clz32(mb >>> 0) - BITOFF + ((mb + MOFF) >>> MDENSHIFT);
      if (kz < 0) kz = 0;
      const mz = ((1 << kz) - 1) & wb;
      const zeroRun = dynGet16(reader, mz, kz);
      const runEnd = Math.min(numSamples, c + zeroRun);
      while (c < runEnd) {
        out[c++] = 0;
      }
      zmode = zeroRun <= 65535 ? 1 : 0;
      mb = 0;
    }
  }
}

function signOfInt(v: number): number {
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

function unpcBlock(
  pc1: Int32Array,
  out: Int32Array,
  num: number,
  coefs: Int16Array,
  numActive: number,
  chanBits: number,
  denShift: number,
): void {
  if (num === 0) return;
  const chanShift = chanBits < 32 ? 32 - chanBits : 0;
  out[0] = pc1[0];
  if (num === 1) return;

  if (numActive === 0) {
    for (let i = 1; i < num; i++) {
      out[i] = pc1[i];
    }
    return;
  }

  if (numActive === 31) {
    let prev = out[0];
    for (let i = 1; i < num; i++) {
      prev = ((prev + pc1[i]) << chanShift) >> chanShift;
      out[i] = prev;
    }
    return;
  }

  const warmEnd = Math.min(num - 1, numActive);
  let prev = out[0];
  for (let i = 1; i <= warmEnd; i++) {
    prev = ((prev + pc1[i]) << chanShift) >> chanShift;
    out[i] = prev;
  }

  const denHalf = denShift > 0 ? 1 << (denShift - 1) : 0;

  for (let i = numActive + 1; i < num; i++) {
    const top = out[i - numActive - 1];
    let sum1 = 0;
    for (let j = 0; j < numActive; j++) {
      sum1 = (sum1 + Math.imul(out[i - 1 - j] - top, coefs[j])) | 0;
    }

    const del = pc1[i];
    const pred = (sum1 + denHalf) >> denShift;
    out[i] = ((top + pred + del) << chanShift) >> chanShift;

    if (del !== 0) {
      let errorVal = del;
      const errorSign = signOfInt(errorVal);
      for (let j = numActive - 1; j >= 0 && Math.imul(errorVal, errorSign) > 0; j--) {
        let val = (top - out[i - 1 - j]) | 0;
        const sgn = Math.imul(signOfInt(val), errorSign);
        coefs[j] = (coefs[j] - sgn) | 0;
        val = Math.imul(val, sgn);
        errorVal = (errorVal - Math.imul(val >> denShift, numActive - j)) | 0;
      }
    }
  }
}

function skipFillElement(reader: BitReader): void {
  let count = reader.readBits(4);
  if (count === 15) {
    count += reader.readBits(8) - 1;
  }
  reader.advance(count * 8);
}

function skipDataStreamElement(reader: BitReader): void {
  reader.readBits(4); // element_instance_tag
  const byteAlign = reader.readBits(1);
  let count = reader.readBits(8);
  if (count === 255) {
    count += reader.readBits(8);
  }
  if (byteAlign) {
    reader.byteAlign();
  }
  reader.advance(count * 8);
}

function decodeAlacPackets(buffer: ArrayBuffer, parsed: ParsedAlacContainer): DecodedAlacAudio {
  const { config, packets } = parsed;
  const bytes = new Uint8Array(buffer);
  const { frameLength, bitDepth, pb, mb, kb, numChannels, sampleRate } = config;

  // Scratch buffers sized to one ALAC frame.
  const predictor = new Int32Array(frameLength);
  const mixBufferU = new Int32Array(frameLength);
  const mixBufferV = new Int32Array(frameLength);
  const shiftUV = new Int32Array(frameLength * 2);
  const coefsU = new Int16Array(32);
  const coefsV = new Int16Array(32);

  // Allocate exact upper bound and trim if the final frame is shorter.
  const decodedChunks: Int32Array[] = [];
  let totalFrames = 0;

  for (let pIdx = 0; pIdx < packets.length; pIdx++) {
    const packet = packets[pIdx];
    const reader = new BitReader(bytes, packet.offset, packet.offset + packet.size);
    const frameOut = new Int32Array(frameLength * numChannels);
    let outFrameSamples = frameLength;
    let channelIndex = 0;
    let sawEnd = false;

    while (!sawEnd && reader.bytesRemaining > -1) {
      const tag = reader.readBits(3);

      if (tag === ID_END) {
        sawEnd = true;
        break;
      }

      if (tag === ID_FIL) {
        skipFillElement(reader);
        continue;
      }

      if (tag === ID_DSE) {
        skipDataStreamElement(reader);
        continue;
      }

      if (tag === ID_SCE || tag === ID_LFE) {
        if (channelIndex >= numChannels) {
          throw new Error('ALAC frame contains more channels than declared.');
        }

        reader.readBits(4); // element_instance_tag
        const header = reader.readBits(12);
        if (header !== 0) {
          throw new Error('Unsupported ALAC frame header flags.');
        }
        const partialFrame = reader.readBits(1);
        const bytesShifted = reader.readBits(2);
        const escapeFlag = reader.readBits(1);
        const numSamples = partialFrame ? reader.readBits(32) : frameLength;

        if (numSamples > frameLength) {
          throw new Error('ALAC partial frame exceeds configured frameLength.');
        }
        if (channelIndex === 0) outFrameSamples = numSamples;

        if (!escapeFlag) {
          const shift = bytesShifted * 8;
          const chanBits = bitDepth - shift;

          reader.readBits(16); // mixBits (8) + mixRes (8), unused for mono
          const modeU = reader.readBits(4);
          const denShiftU = reader.readBits(4);
          const pbFactorU = reader.readBits(3);
          const numU = reader.readBits(5);
          for (let i = 0; i < numU; i++) {
            coefsU[i] = (reader.readBits(16) << 16) >> 16;
          }

          if (bytesShifted !== 0) {
            for (let i = 0; i < numSamples; i++) {
              shiftUV[i] = reader.readBits(shift);
            }
          }

          dynDecomp(
            reader,
            predictor,
            numSamples,
            chanBits,
            mb,
            Math.floor((pb * pbFactorU) / PBFACTOR_DEFAULT),
            kb,
          );

          if (modeU === 0) {
            unpcBlock(predictor, mixBufferU, numSamples, coefsU, numU, chanBits, denShiftU);
          } else {
            // Mode 15 (order 31) followed by main predictor pass.
            unpcBlock(predictor, mixBufferU, numSamples, coefsU, 31, chanBits, 0);
            unpcBlock(mixBufferU, mixBufferU, numSamples, coefsU, numU, chanBits, denShiftU);
          }

          for (let i = 0; i < numSamples; i++) {
            let sample = mixBufferU[i];
            if (bytesShifted !== 0) {
              sample = (sample << shift) | shiftUV[i];
            }
            frameOut[i * numChannels + channelIndex] = sample;
          }
        } else {
          // Uncompressed escape frame: read raw bitDepth samples directly.
          const shift = 32 - bitDepth;
          for (let i = 0; i < numSamples; i++) {
            frameOut[i * numChannels + channelIndex] = (reader.readBits(bitDepth) << shift) >> shift;
          }
        }

        channelIndex += 1;
        continue;
      }

      if (tag === ID_CPE) {
        if (channelIndex + 2 > numChannels) {
          throw new Error('ALAC stereo element exceeds declared channel count.');
        }

        reader.readBits(4); // element_instance_tag
        const header = reader.readBits(12);
        if (header !== 0) {
          throw new Error('Unsupported ALAC stereo frame header flags.');
        }
        const partialFrame = reader.readBits(1);
        const bytesShifted = reader.readBits(2);
        const escapeFlag = reader.readBits(1);
        const numSamples = partialFrame ? reader.readBits(32) : frameLength;

        if (numSamples > frameLength) {
          throw new Error('ALAC partial stereo frame exceeds configured frameLength.');
        }
        if (channelIndex === 0) outFrameSamples = numSamples;

        if (!escapeFlag) {
          const shift = bytesShifted * 8;
          const chanBits = bitDepth - shift + 1;

          const mixBits = reader.readBits(8);
          const mixRes = (reader.readBits(8) << 24) >> 24;

          const modeU = reader.readBits(4);
          const denShiftU = reader.readBits(4);
          const pbFactorU = reader.readBits(3);
          const numU = reader.readBits(5);
          for (let i = 0; i < numU; i++) {
            coefsU[i] = (reader.readBits(16) << 16) >> 16;
          }

          const modeV = reader.readBits(4);
          const denShiftV = reader.readBits(4);
          const pbFactorV = reader.readBits(3);
          const numV = reader.readBits(5);
          for (let i = 0; i < numV; i++) {
            coefsV[i] = (reader.readBits(16) << 16) >> 16;
          }

          if (bytesShifted !== 0) {
            for (let i = 0; i < numSamples; i++) {
              shiftUV[i * 2] = reader.readBits(shift);
              shiftUV[i * 2 + 1] = reader.readBits(shift);
            }
          }

          dynDecomp(
            reader,
            predictor,
            numSamples,
            chanBits,
            mb,
            Math.floor((pb * pbFactorU) / PBFACTOR_DEFAULT),
            kb,
          );
          if (modeU === 0) {
            unpcBlock(predictor, mixBufferU, numSamples, coefsU, numU, chanBits, denShiftU);
          } else {
            unpcBlock(predictor, mixBufferU, numSamples, coefsU, 31, chanBits, 0);
            unpcBlock(mixBufferU, mixBufferU, numSamples, coefsU, numU, chanBits, denShiftU);
          }

          dynDecomp(
            reader,
            predictor,
            numSamples,
            chanBits,
            mb,
            Math.floor((pb * pbFactorV) / PBFACTOR_DEFAULT),
            kb,
          );
          if (modeV === 0) {
            unpcBlock(predictor, mixBufferV, numSamples, coefsV, numV, chanBits, denShiftV);
          } else {
            unpcBlock(predictor, mixBufferV, numSamples, coefsV, 31, chanBits, 0);
            unpcBlock(mixBufferV, mixBufferV, numSamples, coefsV, numV, chanBits, denShiftV);
          }

          for (let i = 0; i < numSamples; i++) {
            let left: number;
            let right: number;
            if (mixRes !== 0) {
              const l = (mixBufferU[i] + mixBufferV[i] - ((Math.imul(mixRes, mixBufferV[i])) >> mixBits)) | 0;
              right = (l - mixBufferV[i]) | 0;
              left = l;
            } else {
              left = mixBufferU[i];
              right = mixBufferV[i];
            }

            if (bytesShifted !== 0) {
              left = (left << shift) | shiftUV[i * 2];
              right = (right << shift) | shiftUV[i * 2 + 1];
            }

            const base = i * numChannels + channelIndex;
            frameOut[base] = left;
            frameOut[base + 1] = right;
          }
        } else {
          const shift = 32 - bitDepth;
          for (let i = 0; i < numSamples; i++) {
            const base = i * numChannels + channelIndex;
            frameOut[base] = (reader.readBits(bitDepth) << shift) >> shift;
            frameOut[base + 1] = (reader.readBits(bitDepth) << shift) >> shift;
          }
        }

        channelIndex += 2;
        continue;
      }

      throw new Error(`Unsupported ALAC bitstream element tag (${tag}) in packet ${pIdx}.`);
    }

    if (!sawEnd) {
      throw new Error(`ALAC packet ${pIdx} is missing its end-of-frame marker.`);
    }

    if (outFrameSamples === frameLength) {
      decodedChunks.push(frameOut);
    } else {
      decodedChunks.push(frameOut.subarray(0, outFrameSamples * numChannels));
    }
    totalFrames += outFrameSamples;
  }

  const interleaved = new Int32Array(totalFrames * numChannels);
  let writeOffset = 0;
  for (const chunk of decodedChunks) {
    interleaved.set(chunk, writeOffset);
    writeOffset += chunk.length;
  }

  return {
    sampleRate,
    channels: numChannels,
    bitDepth,
    frameCount: totalFrames,
    duration: totalFrames / sampleRate,
    interleaved,
  };
}

/**
 * Decodes an ALAC `.m4a` ArrayBuffer into signed integer PCM samples.
 * Returns `null` if the buffer is not an ALAC MP4/M4A file.
 */
export function decodeAlacBuffer(buffer: ArrayBuffer): DecodedAlacAudio | null {
  const view = new DataView(buffer);
  let pos = 0;
  let parsed: ParsedAlacContainer | null = null;

  while (pos < buffer.byteLength) {
    const box = readBoxHeader(view, pos, buffer.byteLength);
    if (!box) break;
    if (pos === 0 && box.type !== 'ftyp') return null;
    if (box.type === 'moov') {
      parsed = parseMoovForAlac(view, pos + box.headerSize, box.boxEnd, buffer.byteLength, true);
      break;
    }
    pos = box.boxEnd;
  }

  if (!parsed) return null;
  return decodeAlacPackets(buffer, parsed);
}

/**
 * Encodes decoded ALAC samples into a lossless PCM WAV Blob so browsers without
 * native ALAC playback can play, seek, loop, and pitch-preserve speed changes via `<audio>`.
 */
export function encodeDecodedAlacToWavBlob(decoded: DecodedAlacAudio): Blob {
  const { sampleRate, channels, bitDepth, frameCount, interleaved } = decoded;
  // 20-bit ALAC packs losslessly into 24-bit signed little-endian PCM WAV.
  const wavBitDepth = bitDepth === 16 ? 16 : bitDepth <= 24 ? 24 : 32;
  const bytesPerSample = wavBitDepth / 8;
  const blockAlign = channels * bytesPerSample;
  const dataSize = frameCount * blockAlign;
  const wavBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(wavBuffer);
  const outBytes = new Uint8Array(wavBuffer);

  // RIFF/WAVE header
  outBytes.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  view.setUint32(4, 36 + dataSize, true);
  outBytes.set([0x57, 0x41, 0x56, 0x45], 8); // "WAVE"
  outBytes.set([0x66, 0x6d, 0x74, 0x20], 12); // "fmt "
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, wavBitDepth, true);
  outBytes.set([0x64, 0x61, 0x74, 0x61], 36); // "data"
  view.setUint32(40, dataSize, true);

  const channelMap = ALAC_TO_WAVE_CHANNEL_MAP[channels];
  const leftShift20 = bitDepth === 20 ? 4 : 0;
  let offset = 44;

  if (wavBitDepth === 16) {
    for (let i = 0; i < frameCount; i++) {
      const base = i * channels;
      for (let c = 0; c < channels; c++) {
        const srcIdx = channelMap ? channelMap[c] : c;
        view.setInt16(offset, interleaved[base + srcIdx], true);
        offset += 2;
      }
    }
  } else if (wavBitDepth === 24) {
    for (let i = 0; i < frameCount; i++) {
      const base = i * channels;
      for (let c = 0; c < channels; c++) {
        const srcIdx = channelMap ? channelMap[c] : c;
        const s = interleaved[base + srcIdx] << leftShift20;
        outBytes[offset] = s & 0xff;
        outBytes[offset + 1] = (s >> 8) & 0xff;
        outBytes[offset + 2] = (s >> 16) & 0xff;
        offset += 3;
      }
    }
  } else {
    for (let i = 0; i < frameCount; i++) {
      const base = i * channels;
      for (let c = 0; c < channels; c++) {
        const srcIdx = channelMap ? channelMap[c] : c;
        view.setInt32(offset, interleaved[base + srcIdx], true);
        offset += 4;
      }
    }
  }

  return new Blob([wavBuffer], { type: 'audio/wav' });
}

export function decodedAlacToChannelData(decoded: DecodedAlacAudio): Float32Array[] {
  const { channels, bitDepth, frameCount, interleaved } = decoded;
  const scale = 1 / Math.pow(2, bitDepth - 1);
  const channelMap = ALAC_TO_WAVE_CHANNEL_MAP[channels];
  const result: Float32Array[] = [];

  for (let c = 0; c < channels; c++) {
    const srcIdx = channelMap ? channelMap[c] : c;
    const ch = new Float32Array(frameCount);
    for (let i = 0; i < frameCount; i++) {
      ch[i] = interleaved[i * channels + srcIdx] * scale;
    }
    result.push(ch);
  }
  return result;
}
