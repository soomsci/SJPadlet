import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Heart, Star } from 'lucide-react';
import { reactionSummaryText, type BoardView, type PostView } from '@contracts';
import { api, Notice } from '@ui';

export function ReactionControls({ post, view, onChange }: {post:PostView;view:BoardView;onChange:(view:BoardView)=>void}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [grade, setGrade] = useState<string|null>(null);
  const attempt = useRef<{payload:string;key:string}|null>(null);
  if (!view.board.allow_reactions) return null;
  const mode = view.board.reaction_mode, summary = post.reactions;
  const mutate = async (kind:'reaction'|'grade', value?:number, method = 'PUT') => {
    if (busy) return;
    const data = JSON.stringify({version:post.version, ...(value === undefined ? {} : {value})});
    const payload = `${kind}:${method}:${data}`;
    if (attempt.current?.payload !== payload) attempt.current = {payload, key:crypto.randomUUID()};
    setBusy(true); setError('');
    try {
      onChange(await api<BoardView>(`/api/posts/${post.id}/${kind}`, {method, body:data, headers:{'Idempotency-Key':attempt.current.key}}));
      attempt.current = null; setGrade(null);
    } catch (error) { setError(error instanceof Error ? error.message : '잠시 후 다시 시도해주세요.'); }
    finally { setBusy(false); }
  };
  const disabled = busy || !view.can_write;
  return <div className="board-reactions">
    {mode === 'like' && <button className={`button ghost${post.liked ? ' liked' : ''}`} aria-label={post.liked ? '좋아요 취소' : '좋아요'} aria-pressed={post.liked} disabled={disabled} onClick={() => void mutate('reaction', 1)}><Heart size={17} fill={post.liked ? 'currentColor' : 'none'}/>{summary.count || ''}</button>}
    {mode === 'vote' && <div className="board-reaction-options" role="group" aria-label="투표">
      <button className="button secondary" aria-label="찬성" aria-pressed={summary.mine === 1} disabled={disabled} onClick={() => void mutate('reaction', 1)}><ArrowUp size={17}/>찬성 {summary.up ?? 0}</button>
      <button className="button secondary" aria-label="반대" aria-pressed={summary.mine === -1} disabled={disabled} onClick={() => void mutate('reaction', -1)}><ArrowDown size={17}/>반대 {summary.down ?? 0}</button>
    </div>}
    {mode === 'star' && <><span className="board-reaction-summary">{reactionSummaryText(summary)}</span><div className="board-reaction-options" role="group" aria-label="별점">
      {[1,2,3,4,5].map(value => <button key={value} className="button ghost" aria-label={`별점 ${value}점`} aria-pressed={summary.mine === value} disabled={disabled} onClick={() => void mutate('reaction', value)}><Star size={17} fill={summary.mine !== null && value <= summary.mine ? 'currentColor' : 'none'}/>{value}</button>)}
      {summary.mine !== null && <button className="button ghost" disabled={disabled} onClick={() => void mutate('reaction')}>별점 삭제</button>}
    </div></>}
    {mode === 'grade' && view.can_manage && <form className="board-grade" onSubmit={event => {event.preventDefault(); const value = grade ?? (post.grade === null || post.grade === undefined ? '' : String(post.grade)); if (value !== '') void mutate('grade', Number(value));}}>
      <label>점수<input className="input" aria-label="점수 (0–100)" type="number" min={0} max={100} step={1} required value={grade ?? (post.grade ?? '')} onChange={event => setGrade(event.target.value)}/></label>
      <button className="button secondary" disabled={busy}>저장</button><button type="button" className="button ghost" disabled={busy || post.grade == null} onClick={() => void mutate('grade', undefined, 'DELETE')}>삭제</button>
    </form>}
    {mode === 'grade' && !view.can_manage && post.is_mine && post.grade != null && <p className="board-grade-result">점수 {post.grade}</p>}
    {error && <Notice>{error}</Notice>}
  </div>;
}
