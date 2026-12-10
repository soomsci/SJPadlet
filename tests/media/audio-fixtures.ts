// Container headers only: synthetic bytes, never real recordings.
export const webm = (size = 64) => { const data = Buffer.alloc(size); Buffer.from([0x1a, 0x45, 0xdf, 0xa3]).copy(data); return data; };
export const ogg = () => { const data = Buffer.alloc(64); data.write('OggS'); return data; };
export const m4a = (brand = 'M4A ') => { const data = Buffer.alloc(64); data.writeUInt32BE(20); data.write('ftyp', 4); data.write(brand, 8); data.write(brand, 16); return data; };
