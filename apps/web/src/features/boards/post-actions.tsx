import { useState } from 'react';
import { ArrowDown, ArrowUp, MoreHorizontal, QrCode, Trash2 } from 'lucide-react';
import type { BoardView, PostView } from '@contracts';
import { api, Notice } from '@ui';

export function PostActions({ post, view, onEdit, onChange, onShare }: { post:PostView; view:BoardView; onEdit:()=>void; onChange:(view:BoardView)=>void; onShare:()=>void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  if (!view.can_manage && !post.can_edit) return null;
  const label = post.title || post.body.trim().slice(0, 30) || '제목 없는 글';
  const mutate = async (suffix:string, method:string, data:object) => {
    setBusy(true); setError('');
    try { onChange(await api<BoardView>(`/api/posts/${post.id}${suffix}`, {method, body:JSON.stringify({version:post.version, ...data})})); }
    catch (error) { setError(error instanceof Error ? error.message : '잠시 후 다시 시도해주세요.'); }
    finally { setBusy(false); }
  };
  return <div className="board-post-actions">
    <details className="boards-more board-post-menu"><summary className="button ghost icon-button" aria-label={`${label} 게시물 작업`}><MoreHorizontal size={20}/></summary><div onClick={event => { if ((event.target as HTMLElement).closest('button')) event.currentTarget.closest('details')?.removeAttribute('open'); }}>
      {post.can_edit && <><button onClick={onEdit}>게시물 수정</button><button aria-label="글 삭제" disabled={busy} onClick={() => { if (window.confirm('이 글을 삭제할까요?')) void mutate('', 'DELETE', {}); }}><Trash2 size={15}/>게시물 삭제</button></>}
      {view.can_manage && <>
        <button aria-label={`${label} QR 공유`} onClick={onShare}><QrCode size={16}/>게시물 QR 공유</button>
        <button aria-label="글 앞으로 이동" disabled={busy} onClick={() => void mutate('/order', 'POST', {direction:'up'})}><ArrowUp size={15}/>앞으로 이동</button>
        <button aria-label="글 뒤로 이동" disabled={busy} onClick={() => void mutate('/order', 'POST', {direction:'down'})}><ArrowDown size={15}/>뒤로 이동</button>
        {post.status !== 'published' && <button disabled={busy} onClick={() => void mutate('/moderation', 'POST', {status:'published'})}>공개 승인</button>}
        {post.status === 'pending' && <button disabled={busy} onClick={() => void mutate('/moderation', 'POST', {status:'rejected'})}>반려</button>}
        {post.status === 'published' && <button disabled={busy} onClick={() => void mutate('/moderation', 'POST', {status:'hidden'})}>숨기기</button>}
      </>}
    </div></details>{error && <Notice>{error}</Notice>}
  </div>;
}
