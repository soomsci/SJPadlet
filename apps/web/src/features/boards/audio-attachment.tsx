import type { PostView } from '@contracts';

export function AudioAttachment({ file }: { file: PostView['attachments'][number] }) {
  if (!file.mime.startsWith('audio/') || file.status !== 'ready') return null;
  return <audio controls preload="none" aria-label={`${file.name} 재생`} style={{ width: '100%', minWidth: 0 }} src={`/api/attachments/${encodeURIComponent(file.id)}/content`} />;
}
