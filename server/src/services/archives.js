import zlib from 'node:zlib';

// The library store has to read what PyPI and npm publish, which is a .whl
// (zip) and a .tgz (tar+gzip). Neither is in Node's standard library, and
// adding a dependency for two archive formats the project only ever reads
// narrowly was not worth it: a wheel is opened for its .py text, a tarball for
// its .js text, and nothing else.

function findEndOfCentral(buf) {
  // EOCD is 22 bytes plus a comment of up to 65535, so scan backwards.
  const min = Math.max(0, buf.length - 22 - 65535);
  for (let at = buf.length - 22; at >= min; at--) {
    if (buf.readUInt32LE(at) === 0x06054b50) return at;
  }
  return -1;
}

export function readZip(buf) {
  const eocd = findEndOfCentral(buf);
  if (eocd < 0) throw new Error('not a zip archive');
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('broken zip central directory');
    const method = buf.readUInt16LE(at + 10);
    const compressed = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    // The sizes in the central directory are the trustworthy ones: a streaming
    // writer leaves the local header zeroed and patches it afterwards.
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(dataAt, dataAt + compressed);
    if (name.slice(-1) !== '/') {
      out.push({ name, data: method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : null });
    }
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out.filter((e) => e.data !== null);
}

function octal(text) {
  const digits = text.replace(/[^\d]/g, '');
  return digits ? Number.parseInt(digits, 8) : 0;
}

export function readTarGz(buf) {
  const tar = zlib.gunzipSync(buf);
  const out = [];
  let at = 0;
  let longName = null;
  while (at + 512 <= tar.length) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const size = octal(header.toString('ascii', 124, 136));
    const type = String.fromCharCode(header[156]);
    let name = header.toString('utf8', 0, 100).replace(/\0.*$/, '');
    const prefix = header.toString('utf8', 345, 500).replace(/\0.*$/, '');
    if (prefix) name = `${prefix}/${name}`;
    const body = tar.subarray(at + 512, at + 512 + size);
    if (type === 'L') {
      // GNU long name: the real name of the very next entry, NUL or newline
      // terminated depending on the writer.
      longName = body.toString('utf8').replace(/\0.*$/, '').replace(/[\n\r]+$/, '');
    } else if (type === '0' || type === '\0') {
      out.push({ name: longName || name.replace(/^\.\/+/, ''), data: Buffer.from(body) });
      longName = null;
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}
