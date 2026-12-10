import { useState, type ReactNode } from 'react';
import { reactionSummaryText, type BoardView, type PostView } from '@contracts';
import { Dialog } from './dialog';
import type { SortOption } from './view-options';

export function FormatPosts({view, posts, sort = 'manual', renderPost, renderActions}: {view:BoardView; posts:PostView[]; sort?:SortOption; renderPost:(post:PostView,onOpenDialog?:()=>void)=>ReactNode; renderActions:(post:PostView)=>ReactNode}) {
  const [detailId, setDetailId] = useState<string|null>(null);
  const sections = new Map(view.sections.map(section => [section.id, section]));
  const label = (post:PostView) => post.title || post.body.trim().slice(0,30) || '제목 없는 글';
  const sectionName = (post:PostView) => sections.get(post.section_id ?? '')?.title ?? '미분류';
  // The workspace already applies the selected sort. Keep that order within each section.
  const ordered = [...posts].sort((a,b) => (sections.get(a.section_id ?? '')?.rank ?? Number.MAX_SAFE_INTEGER) - (sections.get(b.section_id ?? '')?.rank ?? Number.MAX_SAFE_INTEGER) || (sort === 'manual' ? a.rank-b.rank || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id) : 0));
  if (view.board.format === 'timeline') return <div className="board-timeline-scroll" role="region" aria-label="타임라인" tabIndex={0}><ol className="board-timeline">
    {ordered.map(post => <li key={post.id}><span className="board-timeline-section">{sectionName(post)}</span><span className="board-timeline-dot" aria-hidden="true"/>{renderPost(post)}</li>)}
  </ol></div>;
  const selected = posts.find(post => post.id === detailId);
  return <>
    <div className="board-table-scroll" role="region" aria-label="게시물 표" tabIndex={0}><table className="board-table">
      <caption className="sr-only">{view.board.title} 게시물 — 행을 선택하면 전체 글을 볼 수 있어요.</caption>
      <thead><tr>{['제목','내용(앞 80자)','섹션','작성자','시각','반응','댓글 수','게시물 작업'].map(title => <th key={title} scope="col">{title}</th>)}</tr></thead>
      <tbody>{ordered.map(post => <tr key={post.id} id={selected?.id === post.id ? undefined : `post-${post.id}`} tabIndex={0} aria-label={`${label(post)} 열기`}
        onClick={event => {if (!(event.target as HTMLElement).closest('button,a,input,select,details')) setDetailId(post.id);}}
        onKeyDown={event => {if (event.key === 'Enter' && event.target === event.currentTarget) {event.preventDefault();setDetailId(post.id);}}}>
        <th scope="row"><button className="board-table-title" onClick={() => setDetailId(post.id)}>{label(post)}</button>{post.status !== 'published' && <small>{post.status === 'pending' ? '승인 대기' : post.status === 'rejected' ? '반려' : '숨김'}</small>}{view.can_manage && post.filter_reason && <small className="badge">표현 필터</small>}</th>
        <td>{post.body.slice(0,80)}</td><td>{sectionName(post)}</td><td>{post.author_name}</td>
        <td><time dateTime={post.created_at}>{new Date(post.created_at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})}</time></td>
        <td>{view.board.allow_reactions ? post.reactions.mode === 'grade' ? ((view.can_manage || post.is_mine) && post.grade != null ? `점수 ${post.grade}` : '—') : reactionSummaryText(post.reactions) : '반응 꺼짐'}</td>
        <td>{post.comments.length}</td><td>{renderActions(post)}</td>
      </tr>)}</tbody>
    </table></div>
    {selected && <Dialog title={label(selected)} onClose={() => setDetailId(null)}>{renderPost(selected, () => setDetailId(null))}</Dialog>}
  </>;
}
