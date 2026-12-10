export interface ByteRange { start: number; end: number; size: number; }

/** One byte range (including Safari's bytes=0-1 probe). Multiple ranges are not supported. */
export function parseRange(value: string | null, size: number): ByteRange | null | 'invalid' {
  if (value === null) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2]) || size <= 0) return 'invalid';
  const first = match[1] ? Number(match[1]) : null, last = match[2] ? Number(match[2]) : null;
  if ((first !== null && !Number.isSafeInteger(first)) || (last !== null && !Number.isSafeInteger(last))) return 'invalid';
  const start = first ?? Math.max(0, size - last!);
  const end = first === null || last === null ? size - 1 : Math.min(last, size - 1);
  if (start >= size || start > end) return 'invalid';
  return { start, end, size };
}
export function rangeHeaders(size: number, range: ByteRange | null) {
  return { 'Accept-Ranges': 'bytes', 'Content-Length': String(range ? range.end - range.start + 1 : size), ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${size}` } : {}) };
}

/** A Storage backend may ignore Range and return 200. Slice its stream without buffering the object. */
export function sliceBody(body: ReadableStream<Uint8Array>, range: ByteRange) {
  const reader = body.getReader();
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) { controller.error(new Error('Incomplete storage object')); return; }
          const from = Math.max(0, range.start - offset), to = Math.min(value.length, range.end + 1 - offset);
          offset += value.length;
          if (to > from) controller.enqueue(value.subarray(from, to));
          if (offset > range.end) { controller.close(); await reader.cancel(); return; }
          if (to > from) return;
        }
      } catch (error) { controller.error(error); await reader.cancel().catch(() => {}); }
    },
    cancel(reason) { return reader.cancel(reason); },
  });
}
