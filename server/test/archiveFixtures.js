import zlib from 'node:zlib';

// Bytes, not opinions: archives.js is only trusted if it reads what a real
// writer produces, so the fixtures build valid zip/tar payloads here instead of
// hand-waving a parser against a hand-written one.

let crcTable = null;

export function crc32(buf) {
  if (!crcTable) {
    crcTable = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c;
    }
  }
  let crc = -1;
  for (const byte of buf) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ -1) >>> 0;
}

/// entries: [{ name, text, deflate }] -> a zip file, stored or deflated.
export function zip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = Buffer.from(e.text ?? '', 'utf8');
    const body = e.deflate ? zlib.deflateRawSync(raw) : raw;
    const method = e.deflate ? 8 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);

    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(method, 10);
    head.writeUInt32LE(crc32(raw), 16);
    head.writeUInt32LE(body.length, 20);
    head.writeUInt32LE(raw.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([head, name]));
    offset += local.length + name.length + body.length;
  }

  const table = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(table.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, table, end]);
}

function tarHeader(fields) {
  const block = Buffer.alloc(512);
  const put = (at, text, len) => block.write(String(text).slice(0, len), at, len, 'ascii');
  put(0, fields.name, 100);
  put(100, '0000644', 8);
  put(108, '0000000', 8);
  put(116, '0000000', 8);
  block.write(Number(fields.size).toString(8).padStart(11, '0'), 124, 12, 'ascii');
  put(136, '00000000000', 12);
  put(148, '        ', 8);
  put(156, fields.type || '0', 1);
  put(257, 'ustar\0', 6);
  put(263, '00', 2);
  if (fields.prefix) put(345, fields.prefix, 155);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return block;
}

/// entries: [{ name, text, type, prefix }] -> tar.gz, GNU long names included.
export function tarGz(entries) {
  const blocks = [];
  for (const e of entries) {
    const body = Buffer.from(e.text ?? '', 'utf8');
    if (e.type === 'L' || e.name.length > 99) {
      const long = Buffer.from(`${e.name}\n`, 'utf8');
      blocks.push(tarHeader({ name: '././@LongLink', size: long.length, type: 'L' }), pad(long));
      // The long-name record describes the entry that follows, which is itself a
      // plain file - writing 'L' into it too would hide the payload.
      blocks.push(tarHeader({ name: e.name.slice(0, 99), size: body.length, type: '0', prefix: e.prefix }), pad(body));
      continue;
    }
    blocks.push(tarHeader({ name: e.name, size: body.length, type: e.type, prefix: e.prefix }), pad(body));
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks));
}

function pad(body) {
  const rest = body.length % 512;
  return rest === 0 ? body : Buffer.concat([body, Buffer.alloc(512 - rest)]);
}
