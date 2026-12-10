import { setting } from '@server/common/runtime';
import { AUDIO_MAX_BYTES, AUDIO_MIME_TYPES } from '@contracts';
import { fail } from '@server/common/http';

export function audioMime(type: string) {
  const mime = type.split(';')[0].trim().toLowerCase();
  return mime === 'audio/x-m4a' ? 'audio/mp4' : mime;
}
export function validateAudio(name: string, data: Buffer, declaredMime: string) {
  const mime = audioMime(declaredMime);
  const extension = name.split('.').pop()?.toLowerCase();
  const extensions: Record<string, string[]> = { 'audio/webm': ['webm'], 'audio/ogg': ['ogg', 'oga'], 'audio/mp4': ['mp4', 'm4a'] };
  if (!AUDIO_MIME_TYPES.includes(mime as typeof AUDIO_MIME_TYPES[number]) || !extensions[mime]?.includes(extension ?? '') || !data.length || data.length > AUDIO_MAX_BYTES) {
    fail(400, 'UPLOAD_REJECTED', '음성은 1MB 이하의 WebM, Ogg, M4A 파일만 첨부할 수 있어요.');
  }
  let valid = false;
  if (mime === 'audio/webm') valid = data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (mime === 'audio/ogg') valid = data.subarray(0, 4).toString() === 'OggS';
  if (mime === 'audio/mp4' && data.length >= 16 && data.subarray(4, 8).toString() === 'ftyp') {
    const size = data.readUInt32BE(0);
    const brands = ['M4A ', 'mp42', 'isom', 'dash'];
    valid = size >= 16 && size <= data.length && (size - 16) % 4 === 0 &&
      (brands.includes(data.subarray(8, 12).toString()) || Array.from({ length: (size - 16) / 4 }, (_, i) => data.subarray(16 + i * 4, 20 + i * 4).toString()).some(brand => brands.includes(brand)));
  }
  if (!valid) fail(400, 'UPLOAD_REJECTED', '음성 파일의 MIME 형식과 내용이 일치하지 않습니다.');
  return mime;
}
export function checkAudioCount(files: { mime: string }[]) {
  if (files.filter(file => file.mime.startsWith('audio/')).length > 1) fail(400, 'UPLOAD_REJECTED', '음성은 글 하나에 1개까지 첨부할 수 있어요.');
}
export function uploadPolicy() {
  const free = setting('FREE_TIER_MODE') === 'true';
  return {
    imagesAndAudioOnly: free,
    maxBytes: free ? 1024 ** 2 : 20 * 1024 ** 2,
    boardBytes: free ? 100 * 1024 ** 2 : 1024 ** 3,
    teacherBytes: free ? 200 * 1024 ** 2 : 10 * 1024 ** 3,
    schoolBytes: free ? 800 * 1024 ** 2 : null,
  };
}
