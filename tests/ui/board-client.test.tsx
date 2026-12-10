// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { BoardView } from '@contracts';
import { BoardWorkspace } from '../../apps/web/src/features/boards';
import { Presentation } from '../../apps/web/src/features/boards/presentation';
import { boardFixture } from './board-fixture';

const live = vi.hoisted(() => ({ refresh: () => Promise.resolve() }));
vi.mock('@features/live', () => ({ watchBoard: (_id: string, refresh: () => Promise<void>) => { live.refresh = refresh; return () => undefined; } }));
let view: BoardView;
beforeEach(() => {
  // Node's optional global localStorage shadows jsdom's storage in this runner.
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value), clear: () => saved.clear(), get length() { return saved.size; } });
  view = structuredClone(boardFixture); window.sessionStorage.clear(); window.localStorage.clear();
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerId: number; pointerType: string; isPrimary: boolean;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; this.pointerType = init.pointerType ?? 'touch'; this.isPrimary = init.isPrimary ?? true; }
  });
  vi.stubGlobal('fetch', vi.fn(async (path: string) => new Response(JSON.stringify({ data: path.endsWith('/drafts') ? [] : view }))));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); window.sessionStorage.clear(); window.localStorage.clear(); vi.unstubAllGlobals(); });
const card = (id: string) => document.getElementById(`post-${id}`)!;
const ready = async () => { render(<BoardWorkspace boardId={view.board.id} />); await screen.findByRole('navigation', { name: '게시판 도구' }); };
const pointer = { pointerId: 1, pointerType: 'touch', button: 0, clientX: 30, clientY: 100 };
const transfer = { setData: vi.fn(), effectAllowed: 'move' };
const requests = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'POST' || init?.method === 'PATCH');
function pointAt(element: Element | null) { Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: vi.fn(() => element) }); }
async function hold(source: Element, pointerType = 'touch') {
  vi.useFakeTimers(); fireEvent.pointerDown(source, { ...pointer, pointerType });
  await act(async () => { vi.advanceTimersByTime(400); });
}

it('uses the identical full reorder request for touch and HTML5 drops, including filtered-out siblings', async () => {
  view.posts = [view.posts[0], { ...view.posts[0], id: 'hidden-sibling', title: '다른 제목' }, { ...view.posts[0], id: 'last' }];
  await ready();
  fireEvent.change(screen.getByRole('textbox', { name: '생각 검색' }), { target: { value: '얼음' } });
  const first = card('post-0'), last = card('last');
  fireEvent.dragStart(last, { dataTransfer: transfer }); fireEvent.drop(first, { dataTransfer: transfer });
  await waitFor(() => expect(requests()).toHaveLength(1));
  await waitFor(() => expect(last.draggable).toBe(true));
  const desktop = requests()[0];
  pointAt(first); await hold(last);
  fireEvent.pointerMove(document, { ...pointer, clientX: 75, clientY: 140 });
  expect(last.style.transform).toBe('translate(45px, 40px)');
  expect(first.closest('section')!.classList.contains('drop-target')).toBe(true);
  await act(async () => { fireEvent.pointerUp(document, { ...pointer, clientX: 75, clientY: 140 }); });
  expect(requests()[1]).toEqual(desktop);
  expect(JSON.parse(String(desktop[1]?.body))).toEqual({ version: 1, section_id: 'section-1', post_ids: ['last', 'post-0', 'hidden-sibling'] });
  expect(last.classList.contains('board-touch-dragging')).toBe(false);
});
it('moves a pen-held card to another column through the existing PATCH path', async () => {
  await ready(); pointAt(card('post-1')); await hold(card('post-0'), 'pen');
  await act(async () => { fireEvent.pointerUp(document, { ...pointer, pointerType: 'pen' }); });
  expect(fetch).toHaveBeenCalledWith('/api/posts/post-0', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ version: 1, section_id: 'section-2', rank: 99 }) }));
});
it('reorders a long-pressed section and suppresses the subsequent rename click', async () => {
  await ready(); const source = screen.getByRole('button', { name: '3조' });
  pointAt(card('post-0')); await hold(source);
  await act(async () => { fireEvent.pointerUp(document, pointer); });
  fireEvent.click(source);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(fetch).toHaveBeenCalledWith('/api/boards/preview-board/sections/reorder', expect.objectContaining({ body: JSON.stringify({ version: 1, section_ids: ['section-3', 'section-1', 'section-2', 'section-4'] }) }));
});
it.each(['movement', 'scroll', 'pointercancel', 'early release'])('cancels a pending touch hold on %s', async kind => {
  await ready(); vi.useFakeTimers(); pointAt(card('post-1'));
  fireEvent.pointerDown(card('post-0'), pointer);
  if (kind === 'movement') fireEvent.pointerMove(document, { ...pointer, clientY: 120 });
  if (kind === 'scroll') fireEvent.scroll(document);
  if (kind === 'pointercancel') fireEvent.pointerCancel(document, pointer);
  if (kind === 'early release') fireEvent.pointerUp(document, pointer);
  await act(async () => { vi.advanceTimersByTime(500); });
  fireEvent.pointerUp(document, pointer);
  expect(document.querySelector('.board-touch-dragging')).toBeNull(); expect(requests()).toHaveLength(0);
});
it('cancels an active drag on pointercancel and cleans up document handlers', async () => {
  await ready(); pointAt(card('post-1')); await hold(card('post-0'));
  fireEvent.pointerCancel(document, pointer); fireEvent.pointerUp(document, pointer);
  expect(document.querySelector('[data-dragging]')).toBeNull(); expect(requests()).toHaveLength(0);
});
it('leaves student cards, section headers, and comment controls free of touch drag affordances', async () => {
  view.can_manage = false; view.principal.role = 'student'; await ready();
  pointAt(card('post-1')); await hold(card('post-0'));
  fireEvent.pointerUp(document, pointer);
  expect(document.querySelector('[draggable="true"]')).toBeNull(); expect(requests()).toHaveLength(0);
  expect(screen.queryByRole('combobox', { name: '글 상태' })).toBeNull();
});
it('does not start touch dragging from interactive card controls', async () => {
  await ready(); await hold(within(card('post-0')).getByRole('textbox', { name: '댓글 내용' }));
  expect(document.querySelector('.board-touch-dragging')).toBeNull();
});
it('leaves native audio controls free of long-press card dragging', async () => {
  view.posts[0].attachments = [{ id: 'voice', name: 'voice.webm', mime: 'audio/webm', bytes: 64, status: 'ready' }];
  await ready(); pointAt(card('post-1'));
  await hold(card('post-0').querySelector('audio')!);
  expect(document.querySelector('.board-touch-dragging')).toBeNull();
  fireEvent.pointerUp(document, pointer);
  expect(requests()).toHaveLength(0);
});
it('cancels a hold when sorting changes or the workspace unmounts', async () => {
  await ready(); pointAt(card('post-1')); await hold(card('post-0'));
  fireEvent.change(screen.getByRole('combobox', { name: '글 정렬' }), { target: { value: 'newest' } });
  fireEvent.pointerUp(document, pointer); expect(requests()).toHaveLength(0);
  expect(document.querySelector('.board-touch-dragging')).toBeNull();
  fireEvent.change(screen.getByRole('combobox', { name: '글 정렬' }), { target: { value: 'manual' } });
  fireEvent.pointerDown(card('post-0'), pointer); cleanup();
  await act(async () => { vi.advanceTimersByTime(500); }); fireEvent.pointerUp(document, pointer);
  expect(requests()).toHaveLength(0);
});
it('reorders unclassified cards with a null section using the existing API', async () => {
  view.posts[0].section_id = null; view.posts[1].section_id = null;
  await ready(); pointAt(card('post-0')); await hold(card('post-1'));
  await act(async () => { fireEvent.pointerUp(document, pointer); });
  expect(fetch).toHaveBeenCalledWith('/api/boards/preview-board/posts/reorder', expect.objectContaining({ body: JSON.stringify({ version: 1, section_id: null, post_ids: ['post-1', 'post-0'] }) }));
});

it('renders YouTube, Docs, and ordinary link cards without fetching previews', async () => {
  view.posts[0].link = 'https://youtu.be/Abc123_-xyz?t=20'; view.posts[1].link = 'https://docs.google.com/document/d/test_doc/edit'; view.posts[2].link = 'https://example.org/full/path';
  await ready();
  const youtube = screen.getByTitle('YouTube 동영상'), docs = screen.getByTitle('Google 문서');
  expect(youtube.getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/Abc123_-xyz?start=20');
  expect(docs.getAttribute('src')).toBe('https://docs.google.com/document/d/test_doc/preview');
  for (const iframe of [youtube, docs]) {
    expect(iframe.getAttribute('loading')).toBe('lazy'); expect(iframe.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-popups allow-presentation');
    expect(iframe.getAttribute('allow')).toBe('encrypted-media; picture-in-picture; fullscreen');
  }
  const plain = within(card('post-2')).getByRole('link');
  expect(plain.querySelector('strong')?.textContent).toBe('example.org'); expect(plain.textContent).toContain('https://example.org/full/path');
  expect(plain.getAttribute('target')).toBe('_blank'); expect(plain.getAttribute('rel')).toBe('noopener noreferrer');
  expect(within(card('post-1')).getByRole('link').getAttribute('href')).toBe(view.posts[1].link);
  expect(vi.mocked(fetch).mock.calls.every(([path]) => String(path).startsWith('/api/'))).toBe(true);
});
it('keeps link embeds and audio together in the same card and presentation slide', async () => {
  view.posts[0].link = 'https://youtu.be/Abc123_-xyz';
  view.posts[0].attachments = [{ id: 'voice', name: 'voice.webm', mime: 'audio/webm', bytes: 64, status: 'ready' }];
  await ready();
  const checkMedia = (container: HTMLElement) => {
    expect(within(container).getByTitle('YouTube 동영상').getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/Abc123_-xyz');
    const audio = container.querySelector('audio')!;
    expect(audio.getAttribute('src')).toBe('/api/attachments/voice/content');
    expect(audio.controls).toBe(true); expect(audio.preload).toBe('none');
  };
  checkMedia(card('post-0'));
  cleanup();
  render(<Presentation view={view} onClose={() => undefined} />);
  checkMedia(screen.getByRole('article', { name: '발표 슬라이드' }));
});
it('uses the same embed in presentation mode and excludes pending posts', () => {
  view.posts[0].link = 'https://youtube.com/embed/Abc123_-xyz'; view.posts[1].status = 'pending';
  render(<Presentation view={view} onClose={() => undefined} />);
  expect(screen.getByTitle('YouTube 동영상').getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/Abc123_-xyz');
  expect(screen.getByText('1 / 3')).toBeTruthy();
});
it.each(['columns', 'wall', 'grid', 'timeline', 'table'] as const)('sorts within sections in %s and limits manual dragging to columns', async format => {
  view.board.format = format;
  view.posts = [0, 1, 2].map((n) => ({ ...view.posts[n], section_id: 'section-1', rank: (n + 1) * 100, created_at: `2026-10-${[14, 12, 13][n]}T00:00:00Z`, likes: [2, 5, 1][n], reactions: {mode:'like',count:[2, 5, 1][n],mine:null} }));
  await ready(); const select = screen.getByRole('combobox', { name: '글 정렬' });
  const order = () => Array.from(document.querySelectorAll('article[data-post-id], tbody tr[id]')).map(item => item.id.slice('post-'.length));
  expect(order()).toEqual(['post-0', 'post-1', 'post-2']);
  for (const [value, expected] of [['newest', ['post-0', 'post-2', 'post-1']], ['oldest', ['post-1', 'post-2', 'post-0']], ['likes', ['post-1', 'post-0', 'post-2']]] as const) {
    fireEvent.change(select, { target: { value } }); expect(order()).toEqual(expected); expect(document.querySelector('[draggable="true"]')).toBeNull();
  }
  await hold(card('post-0')); fireEvent.pointerUp(document, pointer); expect(requests()).toHaveLength(0);
  fireEvent.change(select, { target: { value: 'manual' } }); expect(order()).toEqual(['post-0', 'post-1', 'post-2']); expect(card('post-0').draggable).toBe(format === 'columns');
});
it.each(['columns', 'timeline', 'table'] as const)('includes word-filter pending posts in %s status filters and persists only option keys', async format => {
  view.board.format = format;
  view.posts[3].status = 'pending'; view.posts[3].filter_reason = 'word_filter';
  view.posts[0].status = 'pending'; view.posts[1].status = 'hidden'; view.posts[2].status = 'rejected';
  await ready(); const status = screen.getByRole('combobox', { name: '글 상태' });
  expect(screen.getByRole('button', { name: '승인 대기 2' }).textContent).toBe('2');
  for (const [value, id] of [['pending', 'post-0'], ['hidden', 'post-1'], ['rejected', 'post-2']]) {
    fireEvent.change(status, { target: { value } }); expect(document.querySelectorAll('article[data-post-id], tbody tr[id]')).toHaveLength(value === 'pending' ? 2 : 1); expect(card(id)).toBeTruthy();
    if (value === 'pending') { expect(card('post-3')).toBeTruthy(); expect(screen.getByText('표현 필터')).toBeTruthy(); }
  }
  fireEvent.change(screen.getByRole('combobox', { name: '글 정렬' }), { target: { value: 'likes' } });
  expect(Object.values(window.sessionStorage).sort()).toEqual(['likes', 'rejected']);
  cleanup(); await ready(); expect((screen.getByRole('combobox', { name: '글 상태' }) as HTMLSelectElement).value).toBe('rejected');
  cleanup(); view.board.id = 'another-board'; await ready(); expect((screen.getByRole('combobox', { name: '글 정렬' }) as HTMLSelectElement).value).toBe('manual');
});
it('ignores a saved teacher filter after switching to a student and keeps keyboard move buttons for teachers', async () => {
  window.sessionStorage.setItem('moa:board:preview-board:status', 'pending'); view.can_manage = false; view.principal.role = 'student';
  await ready(); expect(document.querySelectorAll('article[data-post-id]')).toHaveLength(4); expect(screen.queryByRole('combobox', { name: '글 상태' })).toBeNull();
  cleanup(); window.sessionStorage.clear(); view.can_manage = true; await ready();
  fireEvent.change(screen.getByRole('combobox', { name: '글 정렬' }), { target: { value: 'likes' } });
  const menu = card('post-0').querySelector('details')!; menu.open = true;
  fireEvent.click(within(menu).getByRole('button', { name: '글 앞으로 이동' }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/posts/post-0/order', expect.objectContaining({ method: 'POST', body: expect.any(String) })));
  const move = vi.mocked(fetch).mock.calls.find(([path]) => path === '/api/posts/post-0/order')!;
  expect(JSON.parse(String(move[1]?.body))).toEqual({direction:'up',version:1});
});

it('counts only new comments on my posts, marks them read on opening and jumps through hidden filters', async () => {
  window.localStorage.setItem('moa:board:preview-board:lastSeen', '2026-10-12T00:00:00.000Z');
  const comment = { id: 'new', body: '합성 댓글', author_name: '합성 참여자', is_mine: false, created_at: '2026-10-13T00:00:00Z' };
  view.posts[0].is_mine = true; view.posts[0].comments = [comment, { ...comment, id: 'own', is_mine: true }, { ...comment, id: 'old', created_at: '2026-10-11T00:00:00Z' }];
  view.posts[1].comments = [{ ...comment, id: 'other-post' }];
  await ready(); const scroll = vi.fn(); card('post-0').scrollIntoView = scroll;
  fireEvent.change(screen.getByRole('textbox', { name: '생각 검색' }), { target: { value: 'no matches' } });
  fireEvent.click(screen.getByRole('button', { name: '알림 1개' }));
  const panel = screen.getByRole('dialog', { name: '내 글 알림' });
  expect(within(panel).getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByRole('button', { name: '알림 0개' })).toBeTruthy();
  const stored = window.localStorage.getItem('moa:board:preview-board:lastSeen')!;
  expect(new Date(stored).toISOString()).toBe(stored); expect(window.localStorage.length).toBe(1);
  fireEvent.click(within(panel).getByRole('button', { name: /내 글에 새 댓글/ }));
  card('post-0').scrollIntoView = scroll;
  await waitFor(() => expect(scroll).toHaveBeenCalled());
  cleanup(); await ready(); expect(screen.getByRole('button', { name: '알림 0개' })).toBeTruthy();
});
it.each(['like', 'vote', 'star', 'grade'] as const)('keeps filtered-post notifications with %s reactions and ignores interaction changes', async mode => {
  view.board.reaction_mode = mode;
  view.posts = view.posts.map(post => ({...post,reactions:{mode,count:0,mine:null}}));
  view.posts[0].is_mine = true; view.posts[0].status = 'pending'; view.posts[0].filtered = true; await ready();
  view = structuredClone(view); view.posts[0].version++;
  if (mode === 'grade') view.posts[0].grade = 91;
  else { view.posts[0].likes = 1; view.posts[0].reactions = {mode,count:1,mine:1,up:1,down:0,average:1}; }
  await act(async () => { await live.refresh(); }); expect(screen.getByRole('button', {name:'알림 0개'})).toBeTruthy();
  view = structuredClone(view); view.posts[0].status = 'published'; view.posts[0].version++; view.posts[0].updated_at = '2026-10-13T00:00:00Z';
  await act(async () => { await live.refresh(); }); expect(screen.getByRole('button', { name: '알림 1개' })).toBeTruthy();
  view = structuredClone(view); view.posts[0].body = '수정된 글'; view.posts[0].version++; view.posts[0].updated_at = '2026-10-14T00:00:00Z';
  await act(async () => { await live.refresh(); }); expect(screen.getByRole('button', { name: '알림 1개' })).toBeTruthy();
  view = structuredClone(view); view.posts[0].status = 'rejected'; view.posts[0].version++; view.posts[0].updated_at = '2026-10-15T00:00:00Z';
  await act(async () => { await live.refresh(); }); fireEvent.click(screen.getByRole('button', { name: '알림 2개' }));
  expect(screen.getByText('내 글이 승인되었어요')).toBeTruthy(); expect(screen.getByText('내 글이 반려되었어요')).toBeTruthy();
});
it('works when browser storage is blocked', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  await ready(); fireEvent.change(screen.getByRole('combobox', { name: '글 정렬' }), { target: { value: 'newest' } });
  fireEvent.click(screen.getByRole('button', { name: '알림 0개' })); expect(screen.getByText('새 알림이 없어요.')).toBeTruthy();
});
it('keeps only currently visible notifications when permission-filtered posts disappear', async () => {
  view.posts[0].is_mine = true; view.posts[0].status = 'pending'; await ready();
  view = structuredClone(view); view.posts[0].status = 'published'; view.posts[0].updated_at = '2026-10-13T00:00:00Z'; view.posts[0].version++;
  await act(async () => { await live.refresh(); }); fireEvent.click(screen.getByRole('button', { name: '알림 1개' }));
  view = { ...view, posts: [] }; await act(async () => { await live.refresh(); });
  expect(screen.queryByText('내 글이 승인되었어요')).toBeNull(); expect(screen.getByText('새 알림이 없어요.')).toBeTruthy();
});
it('keeps notifications inside a section-scoped workspace so every item has a destination card', async () => {
  const comment = { id: 'scoped-comment', body: '합성 댓글', author_name: '합성 참여자', is_mine: false, created_at: '2026-10-13T00:00:00Z' };
  view.posts[0].is_mine = true; view.posts[0].comments = [comment]; view.posts[1].is_mine = true; view.posts[1].comments = [{ ...comment, id: 'outside-comment' }];
  render(<BoardWorkspace boardId={view.board.id} sectionId="section-1" />);
  expect(await screen.findByRole('button', { name: '알림 1개' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '알림 1개' }));
  expect(within(screen.getByRole('dialog', { name: '내 글 알림' })).getAllByRole('listitem')).toHaveLength(1);
});

it('keeps sorting and notifications within the remaining group after a group share is revoked', async () => {
  view.can_manage = false; view.group_only = true; view.principal.role = 'student';
  view.sections = view.sections.slice(0, 2);
  view.posts = view.posts.slice(0, 2).map((post, index) => ({ ...post, is_mine: true, status: 'pending', comments: [
    { id: `group-comment-${index}`, body: '합성 댓글', author_name: '합성 참여자', is_mine: false, created_at: '2026-10-13T00:00:00Z' },
  ] }));
  const removedTitle = view.posts[1].title;
  await ready(); expect(screen.getByRole('button', { name: '알림 2개' })).toBeTruthy();
  view = { ...view, posts: view.posts.map(post => ({ ...post, status: 'published', version: post.version + 1, updated_at: '2026-10-14T00:00:00Z' })) };
  await act(async () => { await live.refresh(); });
  expect(screen.getByRole('button', { name: '알림 4개' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '알림 4개' }));
  view = { ...view, sections: view.sections.slice(0, 1), posts: view.posts.slice(0, 1) };
  await act(async () => { await live.refresh(); });
  const panel = screen.getByRole('dialog', { name: '내 글 알림' });
  expect(within(panel).getAllByRole('listitem')).toHaveLength(2);
  expect(within(panel).queryByText(removedTitle)).toBeNull();
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.change(screen.getByRole('combobox', { name: '글 정렬' }), { target: { value: 'newest' } });
  expect(screen.getByText('1조 모둠 전용 공간')).toBeTruthy();
  expect(screen.getAllByRole('heading', { level: 2 }).map(item => item.textContent)).toEqual(['1조1']);
  expect(card('post-0')).toBeTruthy(); expect(card('post-1')).toBeNull();
  expect(screen.queryByRole('combobox', { name: '글 상태' })).toBeNull();
  expect(document.querySelector('[draggable="true"]')).toBeNull(); expect(requests()).toHaveLength(0);
});

it.each(['timeline', 'table'] as const)('renders embeds and audio in %s cards/details without enabling touch drag', async format => {
  view.board.format = format;
  view.posts[0].link = 'https://youtu.be/Abc123_-xyz';
  view.posts[0].attachments = [{id:'voice',name:'voice.webm',mime:'audio/webm',bytes:64,status:'ready'}];
  await ready();
  if (format === 'table') fireEvent.click(within(screen.getByRole('table')).getByRole('button', {name:view.posts[0].title}));
  const mediaCard = card('post-0');
  expect(within(mediaCard).getByTitle('YouTube 동영상').getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/Abc123_-xyz');
  expect(within(mediaCard).getByRole('link', {name:/youtu.be/}).getAttribute('href')).toBe(view.posts[0].link);
  const audio = mediaCard.querySelector('audio')!;
  expect(audio.getAttribute('src')).toBe('/api/attachments/voice/content');
  expect(audio.controls).toBe(true); expect(audio.preload).toBe('none');
  expect(document.querySelector('[draggable="true"]')).toBeNull();
  await hold(mediaCard); fireEvent.pointerUp(document, pointer);
  expect(document.querySelector('.board-touch-dragging')).toBeNull(); expect(requests()).toHaveLength(0);
});

it('resorts by likes after a versioned reaction response without creating a notification', async () => {
  view.posts = view.posts.slice(0, 2).map(post => ({...post,section_id:'section-1',is_mine:true}));
  await ready();
  fireEvent.change(screen.getByRole('combobox', {name:'글 정렬'}), {target:{value:'likes'}});
  const order = () => [...document.querySelectorAll('article[data-post-id]')].map(post => post.id);
  expect(order()).toEqual(['post-post-1','post-post-0']);
  view = structuredClone(view);
  view.posts[0] = {...view.posts[0],version:2,likes:3,liked:true,reactions:{mode:'like',count:3,mine:1}};
  fireEvent.click(within(card('post-0')).getByRole('button', {name:'좋아요'}));
  await waitFor(() => expect(order()).toEqual(['post-post-0','post-post-1']));
  expect(fetch).toHaveBeenCalledWith('/api/posts/post-0/reaction', expect.objectContaining({method:'PUT',body:JSON.stringify({version:1,value:1}),headers:expect.objectContaining({'Idempotency-Key':expect.any(String)})}));
  expect(within(card('post-0')).getByRole('button', {name:'좋아요 취소'}).textContent).toBe('3');
  expect(screen.getByRole('button', {name:'알림 0개'})).toBeTruthy();
});
