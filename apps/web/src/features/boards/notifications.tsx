import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import type { BoardView } from '@contracts';
import { Dialog } from './dialog';

type Item = { id: string; postId: string; at: string; text: string };
const epoch = '1970-01-01T00:00:00.000Z';
const newer = (at: string, since: string) => Date.parse(at) > Date.parse(since);

export function Notifications({ view, onJump }: { view: BoardView; onJump: (postId: string) => void }) {
  const key = `moa:board:${view.board.id}:lastSeen`;
  const [lastSeen, setLastSeen] = useState(() => { try { const saved = window.localStorage.getItem(key); if (saved && Number.isFinite(Date.parse(saved))) return saved; } catch { /* Use memory when storage is blocked. */ } return epoch; });
  const [opened, setOpened] = useState(false), [shownSince, setShownSince] = useState(lastSeen);
  const [previous, setPrevious] = useState(view), [changes, setChanges] = useState<Item[]>([]);
  // updated_at alone also changes on edits/moves. Only observed status transitions establish an approval/rejection.
  if (previous !== view) {
    const next = view.posts.flatMap(post => {
      const old = previous.posts.find(item => item.id === post.id);
      return post.is_mine && old?.is_mine && old.status !== post.status && ['published', 'rejected'].includes(post.status)
        ? [{ id: `status-${post.id}-${post.version}`, postId: post.id, at: post.updated_at, text: post.status === 'published' ? '내 글이 승인되었어요' : '내 글이 반려되었어요' }] : [];
    });
    setPrevious(view); setChanges(current => [...current, ...next].filter(item => view.posts.some(post => post.id === item.postId && post.is_mine)));
  }
  const comments = view.posts.filter(post => post.is_mine).flatMap(post => post.comments.filter(comment => !comment.is_mine).map(comment => ({ id: `comment-${comment.id}`, postId: post.id, at: comment.created_at, text: '내 글에 새 댓글이 달렸어요' })));
  const available = [...comments, ...changes].filter(item => view.posts.some(post => post.id === item.postId && post.is_mine));
  const items = available.filter(item => newer(item.at, opened ? shownSince : lastSeen)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const count = available.filter(item => newer(item.at, lastSeen)).length;
  const markSeen = () => { const now = new Date().toISOString(); setLastSeen(now); try { window.localStorage.setItem(key, now); } catch { /* Never persist content or identities. */ } };
  // Another tab may mark the same board read. The stored value is always just an ISO timestamp.
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === key && event.newValue && Number.isFinite(Date.parse(event.newValue))) setLastSeen(event.newValue); };
    window.addEventListener('storage', sync); return () => window.removeEventListener('storage', sync);
  }, [key]);
  return <>
    <button className="button ghost icon-button board-notification-button" aria-label={`알림 ${count}개`} title="내 글 알림" aria-haspopup="dialog" aria-expanded={opened} onClick={() => { setShownSince(lastSeen); setOpened(true); markSeen(); }}><Bell size={20} />{count > 0 && <span className="board-pending-count">{count}</span>}</button>
    {opened && <Dialog title="내 글 알림" variant="settings" onClose={() => setOpened(false)}>
      <p className="board-notification-help">내 글에 달린 새 댓글과 이 화면에서 확인한 승인·반려를 알려드려요.</p>
      {items.length ? <ol className="board-activity">{items.map(item => {
        const post = view.posts.find(post => post.id === item.postId)!;
        return <li key={item.id}><button type="button" onClick={() => { setOpened(false); onJump(item.postId); }}><strong>{item.text}</strong><span>{post.title || post.body.trim().slice(0, 30) || '제목 없는 글'}</span><time dateTime={item.at}>{new Date(item.at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}</time></button></li>;
      })}</ol> : <p className="board-notification-help">새 알림이 없어요.</p>}
    </Dialog>}
  </>;
}
