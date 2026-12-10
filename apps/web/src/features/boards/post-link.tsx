import { ExternalLink } from 'lucide-react';
import { parseLinkPreview } from './link-embed';
import './post-link.css';

export function PostLink({ link }: { link: string }) {
  const preview = parseLinkPreview(link);
  if (!preview) return null;
  return <div className="board-post-link-preview">
    {preview.embed && <div className="board-embed"><iframe src={preview.embed.src} title={preview.embed.title} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-popups allow-presentation" allow="encrypted-media; picture-in-picture; fullscreen" /></div>}
    {preview.embed?.src.startsWith('https://docs.google.com/') || preview.embed?.src.startsWith('https://drive.google.com/') ? <small className="muted">보려면 Google 공유 권한이 필요할 수 있어요.</small> : null}
    <a className="board-link-card" href={preview.href} target="_blank" rel="noopener noreferrer"><span><strong>{preview.hostname}</strong><span title={preview.href}>{preview.href}</span></span><ExternalLink size={16} aria-hidden="true" /><span className="sr-only">새 탭에서 열기</span></a>
  </div>;
}
