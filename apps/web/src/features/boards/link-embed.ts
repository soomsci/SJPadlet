export type LinkPreview = { href: string; hostname: string; embed?: { src: string; title: string } };

function seconds(value: string | null): number | undefined {
  if (!value) return;
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  const result = /^\d+$/.test(value) ? Number(value) : match ? Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0) : NaN;
  return Number.isSafeInteger(result) && result >= 0 ? result : undefined;
}

/** Only exact allowlisted hosts and validated path IDs become HTTPS embeds. No network requests. */
export function parseLinkPreview(value: string): LinkPreview | null {
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  const result: LinkPreview = { href: url.href, hostname: url.hostname };
  if (url.username || url.password || url.port) return result;
  const host = url.hostname, path = url.pathname;
  let video: string | null | undefined;
  if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host)) {
    video = path === '/watch' ? url.searchParams.get('v') : /^\/(?:shorts|embed)\/([^/]+)\/?$/.exec(path)?.[1];
  } else if (host === 'youtu.be') video = /^\/([^/]+)\/?$/.exec(path)?.[1];
  if (video && /^[A-Za-z0-9_-]{11}$/.test(video)) {
    const start = seconds(url.searchParams.get('start')) ?? seconds(url.searchParams.get('t'));
    result.embed = { src: `https://www.youtube-nocookie.com/embed/${video}${start === undefined ? '' : `?start=${start}`}`, title: 'YouTube 동영상' };
  } else if (host === 'docs.google.com') {
    const publishedForm = /^\/forms\/d\/e\/([A-Za-z0-9_-]+)(?:\/.*)?$/.exec(path);
    if (publishedForm) return { ...result, embed: { src: `https://docs.google.com/forms/d/e/${publishedForm[1]}/viewform?embedded=true`, title: 'Google 설문지' } };
    if (path.startsWith('/forms/d/e/')) return result;
    const match = /^\/(document|presentation|spreadsheets|drawings|forms)\/d\/([A-Za-z0-9_-]+)(?:\/.*)?$/.exec(path);
    if (match) {
      const [, kind, id] = match;
      const titles: Record<string, string> = { document: 'Google 문서', presentation: 'Google 프레젠테이션', spreadsheets: 'Google 스프레드시트', drawings: 'Google 드로잉', forms: 'Google 설문지' };
      result.embed = { src: `https://docs.google.com/${kind}/d/${id}/${kind === 'forms' ? 'viewform?embedded=true' : 'preview'}`, title: titles[kind] };
    }
  } else if (host === 'drive.google.com') {
    const id = /^\/file\/d\/([A-Za-z0-9_-]+)(?:\/.*)?$/.exec(path)?.[1];
    if (id) result.embed = { src: `https://drive.google.com/file/d/${id}/preview`, title: 'Google Drive 파일' };
  }
  return result;
}
