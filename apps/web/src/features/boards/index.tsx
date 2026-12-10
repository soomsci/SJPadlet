'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type CSSProperties, type HTMLAttributes } from 'react';
import { Activity, ArrowLeft, ArrowRight, Check, CheckCheck, ChevronDown, Columns3, Copy, Download, FileText, Grid2X2, GitCommitHorizontal, Table2, LayoutDashboard, LockKeyhole, MessageCircle, MonitorPlay, MoreHorizontal, Plus, Printer, QrCode, RotateCcw, Search, Settings2, Share2, ShieldCheck, Star, Trash2, Users, Pencil } from 'lucide-react';
import { FILTERED_POST_MESSAGE, type BoardTemplateId } from '@contracts';
import type { Board, BoardActivity, BoardFormat, BoardView, PostDraft, PostView, Section, Share } from '@contracts';
import { api, EmptyState, Notice, Spinner } from '@ui';
import { ShareDialog } from '@features/share';
import { GroupShareAction, GroupSpaceLabel } from '@features/share/group-shares';
import { ParticipantsDialog } from '@features/participants';
import './boards.css';
import { Dialog } from './dialog';
import { BoardChrome } from './chrome';
import { PostLink } from './post-link';
import { useBoardOption, sortPosts, type SortOption, type StatusOption, sortOptions, statusOptions } from './view-options';
import { Notifications } from './notifications';
import { scrollToPost } from './scroll-to-post';
import { useTouchDrag, type BoardDrag } from './touch-drag';
import { AudioAttachment } from './audio-attachment';
import { DraftCompose } from './draft-compose';
import { Presentation } from './presentation';
import { MembersPanel } from './members';
import './workspace.css';
import './gap-formats.css';
import { TemplatePicker } from './template-picker';
import { InteractionSettings } from './interaction-settings';
import { FormatPosts } from './format-posts';
import { PostActions } from './post-actions';
import { ReactionControls } from './reaction-controls';
import { watchBoard } from '@features/live';

const labels: Record<Board['state'], string> = { draft: '준비 중', open: '참여 중', closed: '참여 종료', archived: '보관됨' };
const formats: { value: BoardFormat; label: string; description: string; icon: typeof Grid2X2 }[] = [
  { value: 'wall', label: '벽', description: '각자의 생각을 자유롭게 모아요', icon: LayoutDashboard },
  { value: 'grid', label: '격자', description: '카드를 가지런하게 살펴봐요', icon: Grid2X2 },
  { value: 'columns', label: '열', description: '주제별로 나누어 정리해요', icon: Columns3 },
  { value: 'timeline', label: '타임라인', description: '생각의 흐름을 한 줄로 살펴봐요', icon: GitCommitHorizontal },
  { value: 'table', label: '표', description: '글과 반응을 표로 비교해요', icon: Table2 },
];
const colors = ['#e9eee7', '#f4e6cd', '#e2eafa', '#f4e2e7', '#e5def3', '#dcf0ec'];
const stamp = (value: string) => new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Seoul' }).format(new Date(value));
const message = (error: unknown) => error instanceof Error ? error.message : '잠시 후 다시 시도해주세요.';
const body = (value: unknown) => JSON.stringify(value);


function CreateBoard({ onClose }: { onClose: () => void }) {
  const [template, setTemplate] = useState<BoardTemplateId>('blank');
  const [title, setTitle] = useState(''), [description, setDescription] = useState(''), [format, setFormat] = useState<BoardFormat>('wall'), [color, setColor] = useState(colors[0]);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError('');
    try { const result = await api<BoardView>('/api/boards', { method: 'POST', body: body({ title, description, format, color, template }) }); window.location.assign(`/boards/${result.board.id}`); }
    catch (error) { setError(message(error)); setBusy(false); }
  };
  return <Dialog title="새로운 수업 공간 만들기" onClose={onClose} wide><p className="muted">작은 질문 하나로 시작해보세요. 준비가 되면 학생에게 열 수 있어요.</p><form onSubmit={submit} className="boards-form">
    <label className="field">게시판 이름<input className="input" value={title} onChange={event => setTitle(event.target.value)} placeholder="예: 우리가 발견한 생태계" maxLength={200} required /></label>
    <label className="field">활동 안내<textarea className="textarea" value={description} onChange={event => setDescription(event.target.value)} placeholder="학생들에게 어떤 생각을 나누고 싶은지 알려주세요." maxLength={5000} rows={3} /></label>
    <TemplatePicker value={template} onChange={item => { setTemplate(item.id); setFormat(item.format); setDescription(item.description); }} />
    <fieldset className="boards-fieldset"><legend>생각을 모으는 방식</legend><div className="boards-format-options">{formats.map(item => <button type="button" key={item.value} aria-pressed={format === item.value} className={`boards-format-option ${format === item.value ? 'selected' : ''}`} onClick={() => setFormat(item.value)}><item.icon size={26} /><strong>{item.label}</strong><span>{item.description}</span></button>)}</div></fieldset>
    <fieldset className="boards-fieldset"><legend>게시판 색</legend><div className="boards-colors">{colors.map((value, index) => <button key={value} type="button" className={`boards-color${color === value ? ' selected' : ''}`} style={{ backgroundColor: value }} onClick={() => setColor(value)} aria-label={`게시판 색 ${index + 1}`} aria-pressed={color === value}>{color === value && <Check size={18} />}</button>)}</div></fieldset>
    {error && <Notice>{error}</Notice>}<div className="boards-dialog-actions"><button type="button" className="button secondary" onClick={onClose}>취소</button><button className="button primary" disabled={busy}>{busy ? '만드는 중…' : '게시판 만들기'}<ArrowRight size={17} /></button></div>
  </form></Dialog>;
}

type ListBoard = Board & { favorite: boolean; post_count: number; my_role?: 'owner' | 'editor' | 'reader'; owner_name?: string };
type BoardList = { boards: ListBoard[]; next_cursor: string | null };
export function Dashboard() {
  const [data, setData] = useState<BoardList | null>(null), [query, setQuery] = useState(''), [filter, setFilter] = useState<'all' | 'favorite' | 'shared' | 'trash'>('all');
  const [create, setCreate] = useState(false), [error, setError] = useState(''), [pending, setPending] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => { const timer = setTimeout(() => setSearch(query), 250); return () => clearTimeout(timer); }, [query]);
  const load = useCallback(async (cursor?: string) => { const result = await api<BoardList>(`/api/boards?q=${encodeURIComponent(search)}&trash=${filter === 'trash'}&shared=${filter === 'shared'}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`); setData(current => cursor && current ? { boards: [...current.boards, ...result.boards], next_cursor: result.next_cursor } : result); }, [search, filter]);
  useEffect(() => { let active = true; setError(''); setData(null); api<BoardList>(`/api/boards?q=${encodeURIComponent(search)}&trash=${filter === 'trash'}&shared=${filter === 'shared'}`).then(result => { if (active) setData(result); }).catch(error => { if (active) setError(message(error)); }); return () => { active = false; }; }, [search, filter]);
  const action = async (board: ListBoard, kind: 'favorite' | 'restore' | 'delete') => {
    if (kind === 'delete' && !window.confirm(`“${board.title}” 게시판을 휴지통으로 옮길까요? 학생 접근도 중지됩니다.`)) return;
    setPending(board.id); setError('');
    try { await api(`/api/boards/${board.id}${kind === 'delete' ? '' : `/${kind}`}`, { method: kind === 'favorite' ? 'PUT' : kind === 'delete' ? 'DELETE' : 'POST', body: body(kind === 'favorite' ? { favorite: !board.favorite } : { version: board.version }) }); await load(); } catch (error) { setError(message(error)); } finally { setPending(''); }
  };
  const list = data?.boards.filter(board => filter !== 'favorite' || board.favorite) ?? [];
  return <main className="boards-dashboard" data-library="true">
    <aside className="boards-library-sidebar"><h2>내 공간</h2><div className="boards-tabs" role="group" aria-label="게시판 분류"><button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}><LayoutDashboard size={16} />전체 게시판</button><button className={filter === 'favorite' ? 'active' : ''} onClick={() => setFilter('favorite')}><Star size={16} />즐겨찾기</button><button className={filter === 'shared' ? 'active' : ''} onClick={() => setFilter('shared')}><Users size={16} />공유받은 게시판</button><button className={filter === 'trash' ? 'active' : ''} onClick={() => setFilter('trash')}><Trash2 size={16} />휴지통</button></div><p>모아 · 삼정중학교<br />수업 게시판</p></aside>
    <section className="boards-library-main">
    <div className="page-header"><div><h1>{filter === 'trash' ? '휴지통' : filter === 'favorite' ? '즐겨찾기' : filter === 'shared' ? '공유받은 게시판' : '내 게시판'}{' '}<span className="board-library-total">{list.length}</span></h1></div><div className="board-library-tools"><label className="boards-search"><Search size={18} /><input value={query} onChange={event => setQuery(event.target.value)} aria-label="게시판 검색" placeholder="게시판 검색" /></label><button className="button primary" onClick={() => setCreate(true)}><Plus size={19} />만들기</button></div></div>
    {error && <Notice>{error}</Notice>}{!data && !error && <Spinner />}
    {data && <div className="boards-library">{list.map(board => <article className="boards-library-card card" key={board.id}>
      {filter === 'trash' ? <div className="boards-cover" style={{ backgroundColor: board.color }}><Trash2 size={35} /><span>휴지통</span></div> : <a href={`/boards/${board.id}`} className={`boards-cover boards-cover-${board.format}`} style={{ backgroundColor: board.color }} aria-label={`${board.title} 열기`}><div className="boards-miniature" aria-hidden="true">{[0, 1, 2, 3, 4].map(i => <div key={i}><i /><b /><b /></div>)}</div><span className={`badge state-${board.state}`}><i />{labels[board.state]}</span></a>}
      <div className="boards-library-card-body"><div className="boards-card-title">{filter === 'trash' ? <h3>{board.title}</h3> : <h3><a href={`/boards/${board.id}`}>{board.title}</a></h3>}<button className={`button ghost icon-button ${board.favorite ? 'favorite' : ''}`} aria-label={board.favorite ? '즐겨찾기 해제' : '즐겨찾기 추가'} disabled={!!pending || filter === 'trash'} onClick={() => void action(board, 'favorite')}><Star size={18} fill={board.favorite ? 'currentColor' : 'none'} /></button></div><p>{board.description || '함께 생각을 나누는 새로운 수업 공간'}</p><div className="boards-card-meta"><span><FileText size={14} />{board.post_count}개의 생각</span><span>{formats.find(item => item.value === board.format)?.label}</span>{board.my_role && board.my_role !== 'owner' && <span className="boards-shared-badge"><Users size={14} />{board.my_role === 'editor' ? '공동 편집' : '보기 전용'} · {board.owner_name}</span>}</div><div className="boards-card-footer"><small>{stamp(board.updated_at)} 수정</small>{filter === 'trash' ? <button className="button ghost" disabled={!!pending} onClick={() => void action(board, 'restore')}>복원하기</button> : (!board.my_role || board.my_role === 'owner') && <button className="button ghost icon-button" title="휴지통으로 이동 (소유 교사)" aria-label={`${board.title} 휴지통으로 이동`} disabled={!!pending} onClick={() => void action(board, 'delete')}><Trash2 size={15} /></button>}</div></div>
    </article>)}{filter === 'all' && !search && <button className="boards-create-card" onClick={() => setCreate(true)}><span><Plus size={25} /></span><strong>새로운 생각을 모아볼까요?</strong><small>나만의 수업 게시판 만들기</small></button>}</div>}
    {data && !list.length && (filter !== 'all' || !!search) && <EmptyState title={filter === 'trash' ? '휴지통이 비어 있어요' : filter === 'favorite' ? '자주 쓰는 게시판에 별을 달아주세요' : filter === 'shared' ? '다른 선생님이 초대한 게시판이 여기에 보여요' : '검색한 게시판이 없어요'}>다른 검색어를 입력하거나 새로운 게시판을 만들어보세요.</EmptyState>}
    {data?.next_cursor && <div className="boards-load-more"><button className="button secondary" onClick={() => void load(data.next_cursor!).catch(error => setError(message(error)))}>더 보기<ChevronDown size={16} /></button></div>}
    {create && <CreateBoard onClose={() => setCreate(false)} />}
    </section>
  </main>;
}

function Settings({ view, onClose, onSaved }: { view: BoardView; onClose: () => void; onSaved: (view: BoardView) => void }) {
  const [form, setForm] = useState(view.board), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => { event.preventDefault();
    // Turning approval off: ask whether posts still waiting should become public now (otherwise they stay pending).
    const waiting = view.board.moderation && !form.moderation ? view.posts.filter(post => post.status === 'pending').length : 0;
    const publish_pending = waiting > 0 && window.confirm(`승인 대기 중인 글 ${waiting}개가 있어요. 함께 공개할까요?\n취소를 누르면 대기 상태로 남아요.`);
    setBusy(true); setError(''); try { onSaved(await api<BoardView>(`/api/boards/${view.board.id}`, { method: 'PATCH', body: body({ publish_pending, title: form.title, description: form.description, format: form.format, participation_mode: form.participation_mode, moderation: form.moderation, allow_comments: form.allow_comments, allow_reactions: form.allow_reactions, reaction_mode:form.reaction_mode, word_filter:form.word_filter, anonymous_display: form.anonymous_display, color: form.color, column_width: form.column_width, font_scale: form.font_scale, card_density: form.card_density, background_style: form.background_style, version: view.board.version }) })); onClose(); } catch (error) { setError(message(error)); } finally { setBusy(false); } };
  return <Dialog title="수업 공간 설정" onClose={onClose} variant="settings"><form className="boards-form" onSubmit={submit}>
    <label className="field">게시판 이름<input className="input" required maxLength={200} value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} /></label><label className="field">활동 안내<textarea className="textarea" maxLength={5000} rows={3} value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} /></label>
    <div className="boards-form-row"><label className="field">배치 방식<select className="select" value={form.format} onChange={event => setForm({ ...form, format: event.target.value as BoardFormat })}>{formats.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label><label className="field">학생 참여<select className="select" value={form.participation_mode} onChange={event => setForm({ ...form, participation_mode: event.target.value as Board['participation_mode'] })}><option value="both">로그인 또는 익명</option><option value="login">Google 로그인 필수</option></select></label></div>
    {([{ key: 'moderation', title: '교사 승인 후 공개', detail: '새 글과 수정 글을 먼저 확인해요.' }, { key: 'allow_comments', title: '댓글 허용', detail: '서로의 생각에 이야기를 이어가요.' }, { key: 'allow_reactions', title: '반응 허용', detail: '좋아요·투표·별점·점수 기능을 사용해요.' }, { key: 'anonymous_display', title: '학생에게 작성자 이름 숨기기', detail: '로그인 여부와 별개이며 교사에게는 이름이 보여요.' }] as const).map(item => <label className="boards-switch-row" key={item.key}><span><strong>{item.title}</strong><small>{item.detail}</small></span><input type="checkbox" role="switch" checked={form[item.key]} onChange={event => setForm({ ...form, [item.key]: event.target.checked })} /></label>)}
    <InteractionSettings form={form} onChange={setForm} />
    <fieldset className="boards-fieldset"><legend>외형</legend>
      <div className="boards-form-row"><label className="field">배경 색<input type="color" value={form.color} onChange={event => setForm({ ...form, color: event.target.value })} /></label><label className="field">배경 스타일<select className="select" value={form.background_style ?? 'gradient'} onChange={event => setForm({ ...form, background_style: event.target.value as Board['background_style'] })}><option value="gradient">은은한 빛</option><option value="solid">단색</option><option value="paper">줄 노트</option></select></label></div>
      <label className="field">열 너비 {form.column_width ?? 300}px<input type="range" min={260} max={440} step={20} value={form.column_width ?? 300} onChange={event => setForm({ ...form, column_width: Number(event.target.value) })} /></label>
      <div className="boards-form-row"><label className="field">글자 크기<select className="select" value={form.font_scale ?? 'normal'} onChange={event => setForm({ ...form, font_scale: event.target.value as Board['font_scale'] })}><option value="small">작게</option><option value="normal">보통</option><option value="large">크게 (프로젝터)</option></select></label><label className="field">카드 간격<select className="select" value={form.card_density ?? 'comfortable'} onChange={event => setForm({ ...form, card_density: event.target.value as Board['card_density'] })}><option value="comfortable">여유 있게</option><option value="compact">촘촘하게</option></select></label></div>
    </fieldset>
    {error && <Notice>{error}</Notice>}<div className="boards-dialog-actions"><button className="button secondary" type="button" onClick={onClose}>취소</button><button className="button primary" disabled={busy}>설정 저장</button></div>
  </form><MembersPanel view={view} /></Dialog>;
}

const teacherActions: Record<string, string> = {
  'post.grade': '점수를 변경했어요', 'post.filtered': '표현 필터로 확인할 글이 있어요',
  'post.published': '글을 승인했어요', 'post.rejected': '글을 반려했어요', 'post.hidden': '글을 숨겼어요', 'post.move': '글을 다른 섹션으로 옮겼어요', 'post.order': '글 순서를 바꿨어요', 'post.delete': '글을 삭제했어요', 'comment.delete': '댓글을 삭제했어요', 'post.publish_pending': '승인 대기 글을 모두 공개했어요',
  'section.create': '섹션을 만들었어요', 'section.rename': '섹션 이름을 바꿨어요', 'section.delete': '섹션을 삭제했어요', 'section.restore': '섹션을 복원했어요', 'section.order': '섹션 순서를 바꿨어요',
  'board.update': '게시판 설정을 바꿨어요', 'board.open': '참여를 열었어요', 'board.closed': '참여를 종료했어요', 'board.archived': '게시판을 보관했어요', 'board.restore': '게시판을 복원했어요',
  'share.create': '공유 링크를 만들었어요', 'share.revoke': '공유 링크를 회수했어요', 'participant.block': '참여자를 제한했어요', 'participant.unblock': '참여 제한을 풀었어요',
  'member.editor': '선생님을 편집자로 추가했어요', 'member.reader': '선생님을 보기 전용으로 추가했어요', 'member.remove': '선생님을 내보냈어요', 'member.leave': '게시판에서 나갔어요',
};
function ActivityPanel({ view, onClose }: { view: BoardView; onClose: () => void }) {
  // Students get only items derived from their permission-filtered BoardView; managers also see teacher actions.
  const [actions, setActions] = useState<BoardActivity[]>([]);
  useEffect(() => { if (view.can_manage) api<BoardActivity[]>(`/api/boards/${view.board.id}/activity`).then(setActions).catch(() => setActions([])); }, [view.board.id, view.can_manage]);
  const items = [
    ...view.posts.flatMap(post => [
      { id: `post-${post.id}`, postId: post.id as string | undefined, at: post.created_at, text: `${post.author_name}님이 글을 올렸어요`, detail: `${postLabel(post)}${post.status === 'pending' ? ' · 승인 대기' : ''}`, teacher: false },
      ...post.comments.map(item => ({ id: `comment-${item.id}`, postId: post.id as string | undefined, at: item.created_at, text: `${item.author_name}님이 댓글을 남겼어요`, detail: postLabel(post), teacher: false })),
    ]),
    ...actions.map(item => { const post = view.posts.find(entry => entry.id === item.target_id), section = [...view.sections, ...(view.deleted_sections ?? [])].find(entry => entry.id === item.target_id);
      return { id: `action-${item.id}`, postId: post?.id, at: item.created_at, text: `${item.actor_name} 선생님이 ${teacherActions[item.action] ?? '게시판을 변경했어요'}`, detail: post?.title ?? section?.title ?? '', teacher: true }; }),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50);
  const jump = (postId: string) => { onClose(); scrollToPost(postId); };
  const row = (item: typeof items[number]) => <><strong>{item.text}</strong>{item.detail && <span>{item.detail}</span>}<time dateTime={item.at}>{stamp(item.at)}</time></>;
  return <Dialog title="최근 활동" onClose={onClose} variant="settings">
    {items.length ? <ol className="board-activity">{items.map(item => <li key={item.id} className={item.teacher ? 'teacher' : undefined}>{item.postId ? <button type="button" onClick={() => jump(item.postId!)}>{row(item)}</button> : <div>{row(item)}</div>}</li>)}</ol> : <p className="muted">아직 활동이 없어요.</p>}
  </Dialog>;
}

/** Card label for untitled posts (menus, activity, share titles). */
export const postLabel = (post: { title: string; body: string }) => post.title || post.body.trim().slice(0, 30) || '제목 없는 글';

/** Managers rename the board by clicking its title; Enter or leaving the field saves, Escape cancels. */
function BoardTitle({ view, onSaved }: { view: BoardView; onSaved: (view: BoardView) => void }) {
  const [draft, setDraft] = useState<string | null>(null), [error, setError] = useState(''), cancelled = useRef(false);
  if (!view.can_manage) return <h1>{view.board.title}</h1>;
  const save = async () => {
    const title = draft?.trim();
    setDraft(null);
    if (cancelled.current) { cancelled.current = false; return; }
    if (!title || title === view.board.title) return;
    try { onSaved(await api<BoardView>(`/api/boards/${view.board.id}`, { method: 'PATCH', body: body({ title, version: view.board.version }) })); setError(''); }
    catch (error) { setError(message(error)); }
  };
  return <>
    {draft === null
      ? <h1><button type="button" className="board-title-edit" title="눌러서 제목 수정" onClick={() => setDraft(view.board.title)}>{view.board.title}<Pencil size={18} aria-hidden="true" /></button></h1>
      : <h1><input className="input board-title-input" aria-label="게시판 이름" autoFocus required maxLength={200} value={draft} onChange={event => setDraft(event.target.value)} onBlur={() => void save()} onKeyDown={event => { if (event.nativeEvent.isComposing) return; if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { cancelled.current = true; event.currentTarget.blur(); } }} /></h1>}
    {error && <Notice>{error}</Notice>}
  </>;
}

function PostCard({ post, view, onEdit, onChange, onShare, drag }: { post: PostView; view: BoardView; onEdit: () => void; onChange: (view: BoardView) => void; onShare: () => void; drag?: HTMLAttributes<HTMLElement> }) {
  const [expanded, setExpanded] = useState(view.board.allow_comments || post.comments.length > 0), [comment, setComment] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [commentKey, setCommentKey] = useState(() => crypto.randomUUID());
  const mutate = async (path: string, method: string, value: unknown, headers?: HeadersInit) => { setBusy(true); setError(''); try { onChange(await api<BoardView>(path, { method, body: body(value), headers })); return true; } catch (error) { setError(message(error)); return false; } finally { setBusy(false); } };
  const submitComment = async (event: FormEvent) => { event.preventDefault(); if (await mutate(`/api/posts/${post.id}/comments`, 'POST', { body: comment }, { 'Idempotency-Key': commentKey })) { setComment(''); setCommentKey(crypto.randomUUID()); } };
  const status = { pending: '승인 대기', rejected: '다시 확인해주세요', hidden: '숨긴 글', deleted: '삭제됨', published: '' }[post.status];
  return <article data-post-id={post.id} id={`post-${post.id}`} className={`card boards-post boards-post-${post.status}`} style={{ backgroundColor: post.color }} {...drag}>
    <div className="boards-post-author"><span className="boards-avatar">{post.is_mine ? '나' : post.author_name.slice(0, 1)}</span><div><strong>{post.author_name}{post.is_mine && <span className="boards-mine">내 글</span>}</strong><small>{stamp(post.updated_at)}</small></div><PostActions post={post} view={view} onEdit={onEdit} onChange={onChange} onShare={onShare} /></div>
    {status && <span className={`badge post-state-${post.status}`}>{status}</span>}{view.can_manage && post.filter_reason && <span className="badge board-filter-badge">표현 필터</span>}{post.title && <h3>{post.title}</h3>}<p className="boards-post-text">{post.body}</p>
    {post.link && <PostLink link={post.link} />}
    {post.attachments.map(file => <div className="boards-file-preview" key={file.id}><AudioAttachment file={file} />{file.mime.startsWith('image/') && <a href={`/api/attachments/${file.id}/content`} target="_blank" rel="noopener noreferrer"><img className="boards-post-image" src={`/api/attachments/${file.id}/content`} alt={file.name} loading="lazy" /></a>}<a className="boards-attachment-link" href={`/api/attachments/${file.id}/content`} target="_blank" rel="noopener noreferrer"><FileText size={18} /><span>{file.name}<small>{Math.max(1, Math.round(file.bytes / 1024))}KB</small></span><Download size={16} /></a></div>)}
    <div className="boards-post-tools"><div><ReactionControls key={`${post.id}:${view.board.reaction_mode}`} post={post} view={view} onChange={onChange} /><button className="button ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><MessageCircle size={17} />{post.comments.length || ''}<span className="sr-only">댓글</span></button></div></div>

    {expanded && <div className="boards-comments">{post.comments.map(item => <div className="boards-comment" key={item.id}><strong>{item.author_name}</strong><p>{item.body}</p><small>{stamp(item.created_at)}</small>{(view.can_manage || (item.is_mine && view.can_write)) && <button type="button" className="button ghost icon-button boards-comment-delete" aria-label={`${item.author_name} 댓글 삭제`} disabled={busy} onClick={() => { if (window.confirm('이 댓글을 삭제할까요?')) void mutate(`/api/posts/${post.id}/comments/${item.id}`, 'DELETE', {}); }}><Trash2 size={14} /></button>}</div>)}{view.can_write && view.board.allow_comments ? <form onSubmit={submitComment}><label className="sr-only" htmlFor={`comment-${post.id}`}>댓글 내용</label><input id={`comment-${post.id}`} className="input" required maxLength={2000} value={comment} onChange={event => setComment(event.target.value)} placeholder="댓글" /><button className="button primary icon-button" aria-label="댓글 등록" disabled={busy}><ArrowRight size={17} /></button></form> : <p className="muted">지금은 댓글을 작성할 수 없어요.</p>}</div>}{error && <Notice>{error}</Notice>}
  </article>;
}

type WorkspaceProps = { boardId: string; postId?: string; sectionId?: string; submission?: boolean };
export function BoardWorkspace(props: WorkspaceProps) { return <BoardWorkspaceContent key={props.boardId} {...props} />; }
function BoardWorkspaceContent({ boardId, postId, sectionId, submission = false }: WorkspaceProps) {
  const [view, setView] = useState<BoardView | null>(null), [error, setError] = useState(''), [connected, setConnected] = useState(false), [busy, setBusy] = useState(false);
  const [filteredNotice, setFilteredNotice] = useState(false);
  const [compose, setCompose] = useState(false), [editing, setEditing] = useState<PostView | undefined>(), [settings, setSettings] = useState(false), [query, setQuery] = useState('');
  const [share, setShare] = useState<{ type: Share['target_type']; target: string; title: string } | null>(null), [addSection, setAddSection] = useState(false), [sectionTitle, setSectionTitle] = useState(''), [sectionEditing, setSectionEditing] = useState<string | null>(null), [composeSection, setComposeSection] = useState<string | undefined>(sectionId), [participants, setParticipants] = useState(false);
  const [drafts, setDrafts] = useState<PostDraft[]>([]), [draftId, setDraftId] = useState<string>(), [presenting, setPresenting] = useState<string | null>(null);
  const [sort, setSort] = useBoardOption<SortOption>(boardId, 'sort', sortOptions, 'manual');
  const [statusFilter, setStatusFilter] = useBoardOption<StatusOption>(boardId, 'status', statusOptions, 'all');
  const [activity, setActivity] = useState(false), [dragging, setDragging] = useState<BoardDrag | null>(null), [dropTarget, setDropTarget] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Section | null>(null), [moveTo, setMoveTo] = useState(''), [insert, setInsert] = useState<{ before_id?: string; after_id?: string }>({});
  const generation = useRef(0), canWrite = view?.can_write;
  const loadDrafts = useCallback(() => { api<PostDraft[]>(`/api/boards/${boardId}/drafts`).then(setDrafts).catch(() => setDrafts([])); }, [boardId]);
  useEffect(() => { if (canWrite) loadDrafts(); }, [canWrite, loadDrafts]);
  const refresh = useCallback(async () => { const current = ++generation.current; try { const next = await api<BoardView>(`/api/boards/${boardId}`); if (current === generation.current) { setView(next); setError(''); } } catch (error) { if (current === generation.current) { setError(message(error)); setView(null); } } }, [boardId]);
  useEffect(() => { void refresh(); const stop = watchBoard(boardId, refresh, setConnected); const cancelRequests = () => { ++generation.current; }; return () => { cancelRequests(); stop(); }; }, [boardId, refresh]);
  const closeCompose = useCallback(() => { setCompose(false); setEditing(undefined); setDraftId(undefined); loadDrafts(); }, [loadDrafts]);
  const minimize = (draft: PostDraft) => { setCompose(false); setEditing(undefined); setDraftId(undefined); setDrafts(current => [draft, ...current.filter(item => item.id !== draft.id)]); };
  const openSection = (position: { before_id?: string; after_id?: string } = {}, target?: Section) => { setInsert(position); setSectionEditing(target?.id ?? null); setSectionTitle(target?.title ?? ''); setAddSection(true); };
  const accept = (next: BoardView) => { ++generation.current; setView(next); };
  const changeState = async () => { if (!view) return; setBusy(true); setError(''); try { accept(await api<BoardView>(`/api/boards/${boardId}`, { method: 'PATCH', body: body({ state: view.board.state === 'open' ? 'closed' : 'open', version: view.board.version }) })); } catch (error) { setError(message(error)); } finally { setBusy(false); } };
  const duplicate = async (includePosts = false) => { setBusy(true); try { const next = await api<BoardView>(`/api/boards/${boardId}/duplicate`, { method: 'POST', body: body({ include_posts: includePosts }) }); window.location.assign(`/boards/${next.board.id}`); } catch (error) { setError(message(error)); setBusy(false); } };
  const newSection = async (event: FormEvent) => { event.preventDefault(); setBusy(true); try { accept(await api<BoardView>(`/api/boards/${boardId}/sections${sectionEditing ? `/${sectionEditing}` : ''}`, { method: sectionEditing ? 'PATCH' : 'POST', body: body({ title: sectionTitle, ...(sectionEditing ? {} : insert) }) })); setSectionTitle(''); setSectionEditing(null); setAddSection(false); } catch (error) { setError(message(error)); } finally { setBusy(false); } };
  const moveSection = async (section: string, direction: 'up' | 'down') => { if (!view) return; setBusy(true); setError(''); try { accept(await api<BoardView>(`/api/boards/${boardId}/sections/${section}/order`, { method: 'POST', body: body({ direction, version: view.board.version }) })); } catch (error) { setError(message(error)); } finally { setBusy(false); } };
  const removeSection = async (event: FormEvent) => { event.preventDefault(); if (!view || !removing) return; setBusy(true); setError(''); try { accept(await api<BoardView>(`/api/boards/${boardId}/sections/${removing.id}`, { method: 'DELETE', body: body({ version: view.board.version, move_to: moveTo || null }) })); setRemoving(null); } catch (error) { setError(message(error)); } finally { setBusy(false); } };
  const restoreSection = async (section: string) => { if (!view) return; setBusy(true); setError(''); try { accept(await api<BoardView>(`/api/boards/${boardId}/sections/${section}/restore`, { method: 'POST', body: body({ version: view.board.version }) })); setAddSection(false); } catch (error) { setError(message(error)); } finally { setBusy(false); } };
  const run = async (request: () => Promise<BoardView>) => { setBusy(true); setError(''); try { accept(await request()); } catch (error) { setError(message(error)); } finally { setBusy(false); } };
  const endDrag = () => { setDragging(null); setDropTarget(null); };
  // Drag is a teacher-only alternative to the move buttons; the server re-validates the full order and version.
  const draggable = !!view?.can_manage && view.board.format === 'columns' && !busy && sort === 'manual';
  useEffect(() => { if (!draggable) { setDragging(null); setDropTarget(null); } }, [draggable]);
  const drop = (current: BoardDrag | null, sectionId: string, beforePostId?: string) => {
    endDrag();
    if (!view || !draggable || !current || current.id === beforePostId) return;
    if (current.kind === 'section') {
      if (current.id === sectionId || !view.sections.some(item => item.id === current.id) || !view.sections.some(item => item.id === sectionId)) return;
      const ids = view.sections.map(item => item.id).filter(item => item !== current.id);
      ids.splice(ids.indexOf(sectionId), 0, current.id);
      return void run(() => api<BoardView>(`/api/boards/${boardId}/sections/reorder`, { method: 'POST', body: body({ version: view.board.version, section_ids: ids }) }));
    }
    const moving = view.posts.find(post => post.id === current.id);
    if (!moving) return;
    const destination = sectionId || null;
    const siblings = view.posts.filter(post => post.section_id === destination && post.id !== moving.id);
    const found = beforePostId ? siblings.findIndex(post => post.id === beforePostId) : -1, index = found < 0 ? siblings.length : found;
    if (moving.section_id === destination) {
      const ids = siblings.map(post => post.id); ids.splice(index, 0, moving.id);
      return void run(() => api<BoardView>(`/api/boards/${boardId}/posts/reorder`, { method: 'POST', body: body({ version: view.board.version, section_id: destination, post_ids: ids }) }));
    }
    // ponytail: rank just before the drop target can tie with its neighbour (then created_at decides); reorder normalizes ranks.
    const rank = index < siblings.length ? Math.max(0, siblings[index].rank - 1) : (siblings.at(-1)?.rank ?? 0) + 100;
    void run(() => api<BoardView>(`/api/posts/${moving.id}`, { method: 'PATCH', body: body({ version: moving.version, section_id: destination, rank }) }));
  };
  const touchDown = useTouchDrag(draggable, setDragging, setDropTarget, (current, target) => drop(current, target.sectionId, target.beforePostId), endDrag);
  const askRemove = (section: Section) => { setMoveTo(''); setError(''); setRemoving(section); };
  if (!view) return <main className="boards-workspace">{error ? <><Notice>{error}</Notice><button className="button secondary" onClick={() => void refresh()}>다시 불러오기</button></> : <Spinner />}</main>;
  const scopedPosts = view.posts.filter(post => (!submission || view.can_manage || post.is_mine) && (!postId || post.id === postId) && (!sectionId || post.section_id === sectionId));
  const posts = sortPosts(scopedPosts.filter(post => (!view.can_manage || statusFilter === 'all' || post.status === statusFilter) && (!query || `${post.title} ${post.body}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))), sort);
  const visibleSections = view.sections.filter(item => !sectionId || item.id === sectionId);
  const visibleDrafts = view.group_only ? drafts.filter(draft => view.sections.some(section => section.id === draft.section_id) && (!draft.edit_post_id || view.posts.some(post => post.id === draft.edit_post_id))) : drafts;
  const countPending = view.posts.filter(post => post.status === 'pending').length;
  const canCompose = view.can_write && (view.can_manage || !postId);
  const postDrag = (post: PostView): HTMLAttributes<HTMLElement> | undefined => draggable ? {
    draggable: true,
    onPointerDown: event => touchDown(event, { kind: 'post', id: post.id }),
    onDragStart: event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', post.id); setDragging({ kind: 'post', id: post.id }); },
    onDragEnd: endDrag,
    onDragOver: event => { if (dragging?.kind === 'post') { event.preventDefault(); event.stopPropagation(); setDropTarget(post.section_id ?? ''); } },
    onDrop: event => { if (dragging?.kind === 'post') { event.preventDefault(); event.stopPropagation(); drop(dragging, post.section_id ?? '', post.id); } },
  } : undefined;
  const editPost = (post:PostView) => { setEditing(post); setDraftId(drafts.find(draft => draft.edit_post_id === post.id)?.id); setCompose(true); };
  const renderActions = (post:PostView) => <PostActions post={post} view={view} onEdit={() => editPost(post)} onChange={accept} onShare={() => setShare({ type: 'post', target:post.id, title:postLabel(post) })} />;
  const renderPost = (post: PostView, onOpenDialog?:()=>void) => <PostCard key={post.id} drag={postDrag(post)} post={post} view={view} onEdit={() => {onOpenDialog?.();editPost(post);}} onChange={accept} onShare={() => {onOpenDialog?.();setShare({ type: 'post', target: post.id, title: postLabel(post) });}} />;
  return <main className="boards-workspace" data-ready="true" data-dragging={dragging?.kind} data-font={view.board.font_scale ?? 'normal'} data-density={view.board.card_density ?? 'comfortable'} data-background={view.board.background_style ?? 'gradient'} style={{ '--board-background': view.board.color, '--board-column': `${view.board.column_width ?? 300}px` } as CSSProperties}>

    <BoardChrome principal={view.principal} query={query} onQuery={setQuery} sort={sort} onSort={setSort} status={statusFilter} onStatus={setStatusFilter} canManage={view.can_manage}>
      <Notifications key={view.principal.id} view={{ ...view, posts: scopedPosts }} onJump={id => { setQuery(''); setStatusFilter('all'); scrollToPost(id); }} />
      <button className="button ghost icon-button" aria-label="최근 활동" title="최근 활동" onClick={() => setActivity(true)}><Activity size={20} /></button>
      {view.can_manage && <>
        <button className="button board-share" onClick={() => setShare({ type: submission ? 'submission' : 'board', target: boardId, title: view.board.title })}><Share2 size={19} /><span>공유</span></button>
        <div className="board-control-group">
          <button className="button ghost icon-button" aria-label="게시판 설정" title="게시판 설정" onClick={() => setSettings(true)}><Settings2 size={20} /></button>
          <button className="button ghost icon-button" aria-label="참여 관리" title="참여 관리" onClick={() => setParticipants(true)}><Users size={20} /></button>
          <button className={`button ghost icon-button ${statusFilter === 'pending' ? 'active' : ''}`} aria-label={`승인 대기 ${countPending}`} aria-pressed={statusFilter === 'pending'} title="승인 대기 글 보기" onClick={() => setStatusFilter(statusFilter === 'pending' ? 'all' : 'pending')}><CheckCheck size={20} />{!!countPending && <span className="board-pending-count">{countPending}</span>}</button>
          <details className="boards-more"><summary className="button ghost"><MoreHorizontal size={19} /><span className="sr-only">추가 도구</span></summary><div><GroupShareAction view={view} /><button onClick={() => setPresenting('')}><MonitorPlay size={16} />발표 모드</button><a href={`/api/boards/${boardId}/export`}><Download size={16} />CSV 내보내기</a><button onClick={() => window.print()}><Printer size={16} />인쇄 · PDF 저장</button><button disabled={busy} onClick={() => void duplicate()}><Copy size={16} />설정과 섹션 복제</button><button disabled={busy} title="공개 글의 텍스트와 링크를 복제해요. 파일과 댓글은 포함되지 않아요." onClick={() => void duplicate(true)}><Copy size={16} />공개 글 포함 복제</button><small className="boards-duplicate-help">글 복제에 파일 · 댓글은 포함되지 않아요.</small><button disabled={busy} onClick={() => void changeState()}><LockKeyhole size={16} />{view.board.state === 'open' ? '참여 종료하기' : '참여 열기'}</button><button onClick={() => setShare({ type: 'submission', target: boardId, title: `${view.board.title} · 제출` })}><FileText size={16} />제출 페이지 QR</button></div></details>
        </div>
      </>}
    </BoardChrome>
    <header className="board-heading">
      <div className="board-heading-meta"><span>{view.principal.display_name}</span><span>·</span><span>{labels[view.board.state]}</span><span className="boards-connection" role="status" title={connected ? '실시간 연결됨' : '연결 확인 중'}><i className={connected ? 'connected' : ''} /><span className="sr-only">{connected ? '실시간 연결됨' : '연결 확인 중'}</span></span>{view.board.moderation && <span>승인 후 공개</span>}{(view.submission_only || submission) && <span>나만의 제출</span>}</div>
      <GroupSpaceLabel view={view} />
      <BoardTitle view={view} onSaved={accept} />
      {view.board.description && <p>{view.board.description}</p>}
    </header>
    {error && <Notice>{error}</Notice>}{!view.can_manage && view.principal.role === 'anonymous' && <p className="boards-participation-note"><ShieldCheck size={16} />익명으로 참여 중이에요. 내 글은 오늘 이 브라우저에서 수정할 수 있어요. 함께 쓰는 기기라면 마친 뒤 로그아웃해주세요.</p>}
    {!view.can_manage && view.board.state !== 'open' && <p className="notice">참여가 종료되었어요. 작성한 생각은 계속 확인할 수 있어요.</p>}
    {(view.submission_only || submission) && <p className="boards-participation-note"><LockKeyhole size={16} />내가 작성한 제출만 보여요. 선생님은 전체 답안을 확인할 수 있어요.</p>}

    {view.board.state === 'draft' && view.can_manage && <div className="board-open-strip"><LockKeyhole size={15} /><span>학생 참여가 닫혀 있어요.</span><button className="button ghost" disabled={busy} onClick={() => void changeState()}>참여 열기<ArrowRight size={15} /></button></div>}
    {view.board.format === 'columns' ? <div className="boards-columns">{visibleSections.map(item => <section key={item.id} data-drop-section={item.id} className={`boards-column${dropTarget === item.id ? ' drop-target' : ''}`} onDragOver={event => { if (draggable && dragging) { event.preventDefault(); setDropTarget(item.id); } }} onDrop={event => { event.preventDefault(); drop(dragging, item.id); }}><div className="boards-section-heading" {...(draggable ? { draggable: true, title: '끌거나 길게 눌러 섹션 순서 바꾸기', onPointerDown: event => touchDown(event, { kind: 'section', id: item.id }), onDragStart: event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', item.id); setDragging({ kind: 'section', id: item.id }); }, onDragEnd: endDrag } : {})}><h2>{view.can_manage ? <button className="boards-section-rename" onClick={() => openSection({}, item)} title="섹션 이름 수정">{item.title}</button> : item.title}<span>{posts.filter(post => post.section_id === item.id).length}</span></h2>{view.can_manage && <details className="boards-more boards-section-menu"><summary className="button ghost icon-button" aria-label={`${item.title} 섹션 작업`}><MoreHorizontal size={21} /></summary><div onClick={event => { if ((event.target as HTMLElement).closest('button')) event.currentTarget.closest('details')?.removeAttribute('open'); }}><button onClick={() => openSection({}, item)}>섹션 이름 변경</button><button disabled={busy} onClick={() => void moveSection(item.id, 'up')}><ArrowLeft size={16} />왼쪽으로 이동</button><button disabled={busy} onClick={() => void moveSection(item.id, 'down')}><ArrowRight size={16} />오른쪽으로 이동</button><button onClick={() => openSection({ before_id: item.id })}><Plus size={16} />왼쪽에 섹션 추가</button><button onClick={() => openSection({ after_id: item.id })}><Plus size={16} />오른쪽에 섹션 추가</button><button onClick={() => setShare({ type: 'section', target: item.id, title: item.title })}><QrCode size={16} />이 섹션 QR 공유</button><button onClick={() => setShare({ type: 'group', target: item.id, title: item.title })}><QrCode size={16} />모둠 전용 QR</button><button onClick={() => setPresenting(item.id)}><MonitorPlay size={16} />이 섹션 발표</button><button onClick={() => askRemove(item)}><Trash2 size={16} />섹션 삭제</button></div></details>}</div>{canCompose && <button className="boards-column-add" onClick={() => { setComposeSection(item.id); setEditing(undefined); setCompose(true); }}><Plus size={20} /><span>게시물 추가</span></button>}{posts.filter(post => post.section_id === item.id).map(post => renderPost(post))}</section>)}{posts.some(post => !post.section_id) && <section data-drop-section="" className={`boards-column${dropTarget === '' ? ' drop-target' : ''}`} onDragOver={event => { if (draggable && dragging?.kind === 'post') { event.preventDefault(); setDropTarget(''); } }} onDrop={event => { if (dragging?.kind === 'post') { event.preventDefault(); drop(dragging, ''); } }}><h2>미분류</h2>{posts.filter(post => !post.section_id).map(post => renderPost(post))}</section>}{view.can_manage && <button className="boards-new-section" onClick={() => openSection()}><Plus size={18} />섹션 추가</button>}</div> : <><div className="boards-section-pills">{visibleSections.map(item => <div key={item.id}><span>{view.can_manage ? <button className="boards-section-rename" onClick={() => openSection({}, item)} title="섹션 이름 수정">{item.title}</button> : item.title}</span>{view.can_manage && <div className="boards-section-actions"><button className="button ghost icon-button" aria-label={`${item.title} 섹션 앞으로 이동`} disabled={busy} onClick={() => void moveSection(item.id, 'up')}><ArrowLeft size={12} /></button><button className="button ghost icon-button" aria-label={`${item.title} 섹션 뒤로 이동`} disabled={busy} onClick={() => void moveSection(item.id, 'down')}><ArrowRight size={12} /></button><button className="button ghost icon-button" aria-label={`${item.title} QR 공유`} onClick={() => setShare({ type: 'section', target: item.id, title: item.title })}><Share2 size={14} /></button><button className="button ghost icon-button" aria-label={`${item.title} 모둠 전용 QR`} onClick={() => setShare({ type: 'group', target: item.id, title: item.title })}><QrCode size={14} /></button><button className="button ghost icon-button" aria-label={`${item.title} 섹션 삭제`} onClick={() => askRemove(item)}><Trash2 size={13} /></button></div>}</div>)}{view.can_manage && <button className="button ghost" onClick={() => openSection()}><Plus size={15} />섹션</button>}</div>{view.board.format === 'timeline' || view.board.format === 'table' ? <FormatPosts view={view} posts={posts} sort={sort} renderPost={renderPost} renderActions={renderActions} /> : <div className={`boards-posts boards-posts-${view.board.format}`}>{posts.map(post => renderPost(post))}</div>}</>}
    {filteredNotice && <p className="board-filtered-notice" role="status">{FILTERED_POST_MESSAGE}</p>}
    {!posts.length && (view.board.format !== 'columns' || !visibleSections.length) && <EmptyState title={view.can_manage && statusFilter !== 'all' ? '해당 상태의 생각이 없어요' : query ? '검색한 생각이 없어요' : '첫 번째 생각을 기다리고 있어요'}>{view.can_manage ? '학생들에게 QR을 공유하거나 먼저 질문을 남겨보세요.' : view.submission_only || submission ? '답안을 제출하면 여기에서 내 제출을 확인할 수 있어요.' : '작은 발견도 좋아요. 여러분의 생각을 남겨주세요.'}</EmptyState>}
    {canCompose && <button className="boards-floating-add button primary" aria-label="새 생각 올리기" onClick={() => { setEditing(undefined); setCompose(true); }}><Plus size={25} /><span>{view.submission_only || submission ? '답안 제출' : '게시'}</span></button>}
    {!!visibleDrafts.length && canCompose && !compose && <div className="board-drafts" role="group" aria-label="작성 중인 초안">{visibleDrafts.map(draft => <button key={draft.id} className="button secondary" onClick={() => { setEditing(view.posts.find(post => post.id === draft.edit_post_id)); setDraftId(draft.id); setCompose(true); }}><FileText size={15} /><span>{draft.title || '제목 없는 초안'}</span></button>)}</div>}
    {compose && <DraftCompose key={draftId ?? editing?.id ?? 'new'} view={view} post={editing} sectionId={composeSection} draftId={draftId} onClose={closeCompose} onSaved={next => {accept(next);setFilteredNotice(Boolean(next.filtered));}} onMinimize={minimize} />}{activity && <ActivityPanel view={view} onClose={() => setActivity(false)} />}{presenting !== null && <Presentation view={view} initialSectionId={presenting || undefined} onClose={() => setPresenting(null)} />}{settings && <Settings view={view} onClose={() => setSettings(false)} onSaved={accept} />}{share && <ShareDialog boardId={boardId} targetType={share.type} targetId={share.target} title={share.title} onClose={() => setShare(null)} />}
    {participants && <ParticipantsDialog boardId={boardId} onClose={() => setParticipants(false)} />}{addSection && <Dialog title={sectionEditing ? '섹션 이름 수정' : '새 섹션 만들기'} onClose={() => setAddSection(false)}><form className="boards-form" onSubmit={newSection}><label className="field">섹션 이름<input className="input" required value={sectionTitle} maxLength={120} onChange={event => setSectionTitle(event.target.value)} placeholder="예: 모둠별 질문" /></label><p className="muted">섹션 QR은 게시판 전체를, 모둠 전용 QR은 해당 섹션만 볼 수 있어요.</p><button className="button primary" disabled={busy}>{sectionEditing ? '섹션 저장' : '섹션 만들기'}</button></form>{!sectionEditing && !!view.deleted_sections?.length && <div className="boards-deleted-sections"><h3>삭제된 섹션</h3><p className="muted">복원해도 옮겨진 게시물과 회수된 QR은 되돌아가지 않아요.</p><ul>{view.deleted_sections.map(item => <li key={item.id}><span>{item.title}</span><button type="button" className="button ghost" disabled={busy} onClick={() => void restoreSection(item.id)}><RotateCcw size={15} />복원</button></li>)}</ul></div>}</Dialog>}
    {removing && <Dialog title="섹션 삭제" onClose={() => setRemoving(null)}><form className="boards-form" onSubmit={removeSection}><p>“{removing.title}” 섹션을 삭제해요. 이 섹션의 QR 공유는 회수되고, 섹션은 나중에 복원할 수 있어요.</p><label className="field">게시물 {view.posts.filter(post => post.section_id === removing.id).length}개를 옮길 곳<select className="select" value={moveTo} onChange={event => setMoveTo(event.target.value)}><option value="">미분류</option>{view.sections.filter(item => item.id !== removing.id).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>{error && <Notice>{error}</Notice>}<div className="boards-dialog-actions"><button type="button" className="button secondary" onClick={() => setRemoving(null)}>취소</button><button className="button primary" disabled={busy}>섹션 삭제</button></div></form></Dialog>}
  </main>;
}
