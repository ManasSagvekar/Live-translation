// Draws the toolbar icons: a dark green tile with two caption bars.
import { deflateSync, crc32 } from "node:zlib";
import { writeFileSync } from "node:fs";
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
const inRect = (x, y, l, t, r, b, rad) => {
  if (x < l || x > r || y < t || y > b) return false;
  const dx = Math.max(l + rad - x, 0, x - (r - rad));
  const dy = Math.max(t + rad - y, 0, y - (b - rad));
  return dx * dx + dy * dy <= rad * rad;
};
for (const size of [16, 32, 48, 128]) {
  const rows = [];
  const S = 4;
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let i = 0; i < S * S; i++) {
        const u = (x + ((i % S) + 0.5) / S) / size;
        const v = (y + (Math.floor(i / S) + 0.5) / S) / size;
        let c = null;
        if (inRect(u, v, 0.03, 0.09, 0.97, 0.91, 0.28)) c = [18, 66, 49];
        if (inRect(u, v, 0.19, 0.36, 0.81, 0.48, 0.06)) c = [255, 255, 255];
        if (inRect(u, v, 0.19, 0.58, 0.62, 0.7, 0.06)) c = [255, 212, 71];
        if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
      }
      if (a) row.set([r / a, g / a, b / a, (a / (S * S)) * 255].map(Math.round), 1 + x * 4);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  writeFileSync(`extension/icons/${size}.png`, Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0)),
  ]));
}
