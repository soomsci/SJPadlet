import { mkdir, writeFile, readFile, unlink, open } from 'node:fs/promises';
import { join } from 'node:path';
import { dataPath } from '@server/common/config';
import { setting } from '@server/common/runtime';
import { fail } from '@server/common/http';
import { rangeHeaders, sliceBody, type ByteRange } from './range';

function storageUrl(key: string) {
  const base = setting('SUPABASE_URL'), secret = setting('SUPABASE_SECRET_KEY');
  if (!base || !secret || new URL(base).protocol !== 'https:') fail(503, 'STORAGE_NOT_CONFIGURED', '파일 저장소 설정이 필요합니다.');
  const bucket = setting('SUPABASE_STORAGE_BUCKET') || 'classroom-images';
  const url = `${base.replace(/\/$/, '')}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeURIComponent(key)}`;
  // New sb_secret keys are API keys, not JWTs. Legacy service_role is also supported.
  return { url, headers: { apikey: secret, ...(secret.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${secret}` }) } };
}
export async function putObject(key: string, data: Buffer, mime: string) {
  if (setting('MEDIA_BACKEND') === 'supabase') {
    const { url, headers } = storageUrl(key);
    const response = await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': mime, 'x-upsert': 'false' }, body: new Uint8Array(data), signal: AbortSignal.timeout(15000) });
    if (!response.ok) fail(503, 'STORAGE_UNAVAILABLE', '파일을 저장하지 못했습니다. 잠시 후 다시 시도해주세요.');
    return;
  }
  const root = dataPath(setting('UPLOAD_PATH') || '.data/uploads');
  await mkdir(root, { recursive: true });
  await writeFile(join(root, key), data, { mode: 0o600 });
}
export async function getObject(key: string, range?: ByteRange): Promise<Response> {
  if (setting('MEDIA_BACKEND') === 'supabase') {
    const { url, headers } = storageUrl(key);
    const response = await fetch(url.replace('/storage/v1/object/', '/storage/v1/object/authenticated/'), { headers: { ...headers, ...(range ? { Range: `bytes=${range.start}-${range.end}`, 'Accept-Encoding': 'identity' } : {}) }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) fail(response.status === 404 ? 404 : 503, 'STORAGE_UNAVAILABLE', '파일을 불러오지 못했습니다.');
    if (range) {
      const partialHeaders = rangeHeaders(range.size, range);
      if (response.status === 206 && response.headers.get('content-range') === partialHeaders['Content-Range']) return response;
      if (response.status === 200 && response.body) return new Response(sliceBody(response.body, range), { status: 206, headers: partialHeaders });
      await response.body?.cancel();
      fail(503, 'STORAGE_UNAVAILABLE', '파일의 요청 범위를 불러오지 못했습니다.');
    }
    return response;
  }
  const path = join(dataPath(setting('UPLOAD_PATH') || '.data/uploads'), key);
  if (range) {
    const file = await open(path, 'r');
    try {
      const data = Buffer.alloc(range.end - range.start + 1);
      let offset = 0;
      while (offset < data.length) {
        const { bytesRead } = await file.read(data, offset, data.length - offset, range.start + offset);
        if (!bytesRead) fail(503, 'STORAGE_UNAVAILABLE', '파일의 요청 범위를 불러오지 못했습니다.');
        offset += bytesRead;
      }
      return new Response(new Uint8Array(data), { status: 206, headers: rangeHeaders(range.size, range) });
    } finally { await file.close(); }
  }
  return new Response(new Uint8Array(await readFile(path)));
}
export async function deleteObject(key: string) {
  if (setting('MEDIA_BACKEND') === 'supabase') {
    const { url, headers } = storageUrl(key);
    const response = await fetch(url, { method: 'DELETE', headers, signal: AbortSignal.timeout(15000) });
    if (!response.ok && response.status !== 404) throw new Error('Storage cleanup failed');
    return;
  }
  await unlink(join(dataPath(setting('UPLOAD_PATH') || '.data/uploads'), key));
}
