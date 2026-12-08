// Minimal fMP4 box reader: enough to find the audio track and each fragment's start time.

export function readBoxes(bytes, start = 0, end = bytes.length) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxes = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = view.getUint32(offset);
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    let headerSize = 8;
    if (size === 1) {
      if (offset + 16 > end) break;
      size = Number(view.getBigUint64(offset + 8));
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < headerSize) break;
    const boxEnd = offset + size;
    if (boxEnd > end) break;
    boxes.push({ type, start: offset, end: boxEnd, headerSize });
    offset = boxEnd;
  }
  return boxes;
}

export function findBox(bytes, path, start = 0, end = bytes.length) {
  let rangeStart = start;
  let rangeEnd = end;
  let found = null;
  for (const type of path) {
    found = readBoxes(bytes, rangeStart, rangeEnd).find((box) => box.type === type) ?? null;
    if (!found) return null;
    rangeStart = found.start + found.headerSize;
    rangeEnd = found.end;
  }
  return found;
}

export function findAll(bytes, type, start = 0, end = bytes.length) {
  return readBoxes(bytes, start, end).filter((box) => box.type === type);
}

function payload(bytes, box) {
  return new DataView(bytes.buffer, bytes.byteOffset + box.start + box.headerSize, box.end - box.start - box.headerSize);
}

export function parseInit(bytes) {
  const moov = findBox(bytes, ['moov']);
  if (!moov) return null;
  const start = moov.start + moov.headerSize;
  for (const trak of findAll(bytes, 'trak', start, moov.end)) {
    const hdlr = findBox(bytes, ['mdia', 'hdlr'], trak.start + trak.headerSize, trak.end);
    const tkhd = findBox(bytes, ['tkhd'], trak.start + trak.headerSize, trak.end);
    const mdhd = findBox(bytes, ['mdia', 'mdhd'], trak.start + trak.headerSize, trak.end);
    if (!hdlr || !tkhd || !mdhd) continue;

    const handler = String.fromCharCode(bytes[hdlr.start + hdlr.headerSize + 8], bytes[hdlr.start + hdlr.headerSize + 9], bytes[hdlr.start + hdlr.headerSize + 10], bytes[hdlr.start + hdlr.headerSize + 11]);
    if (handler !== 'soun') continue;

    const tkhdV = payload(bytes, tkhd);
    const trackIdOffset = tkhdV.getUint8(0) === 1 ? 20 : 12;
    if (tkhdV.byteLength < trackIdOffset + 4) continue;

    const mdhdV = payload(bytes, mdhd);
    const timescaleOffset = mdhdV.getUint8(0) === 1 ? 20 : 12;
    if (mdhdV.byteLength < timescaleOffset + 4) continue;

    const audioTrackId = tkhdV.getUint32(trackIdOffset);
    const timescale = mdhdV.getUint32(timescaleOffset);
    return { audioTrackId, timescale };
  }
  return null;
}

export function isInitSegment(bytes) {
  return readBoxes(bytes).some((box) => box.type === 'moov');
}

export function parseFragment(bytes, audioTrackId) {
  const moof = findBox(bytes, ['moof']);
  if (!moof) return null;
  const start = moof.start + moof.headerSize;
  for (const traf of findAll(bytes, 'traf', start, moof.end)) {
    const tfhd = findBox(bytes, ['tfhd'], traf.start + traf.headerSize, traf.end);
    if (!tfhd) continue;
    const tfhdV = payload(bytes, tfhd);
    if (tfhdV.byteLength < 8) continue;
    if (tfhdV.getUint32(4) !== audioTrackId) continue;

    const tfdt = findBox(bytes, ['tfdt'], traf.start + traf.headerSize, traf.end);
    if (!tfdt) continue;
    const tfdtV = payload(bytes, tfdt);
    if (tfdtV.byteLength < 8) continue;
    const version = tfdtV.getUint8(0);
    const baseMediaDecodeTime = version === 1 ? Number(tfdtV.getBigUint64(4)) : tfdtV.getUint32(4);
    return { baseMediaDecodeTime };
  }
  return null;
}
