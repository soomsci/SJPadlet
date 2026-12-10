// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { BoardView, ShareResult } from '@contracts';
import { BoardWorkspace } from '@features/boards';
import { Presentation } from '@features/boards/presentation';
import { GroupSharesDialog } from '@features/share/group-shares';
import { renderShareQr } from '@features/share/qr';
import { boardFixture } from './board-fixture';

vi.mock('@features/live', () => ({ watchBoard: () => () => undefined }));
vi.mock('@features/share/qr', () => ({ renderShareQr: vi.fn(async () => 'data:image/png;base64,c3ludGhldGlj') }));
let invitations: ShareResult[];
beforeEach(() => {
  invitations = []; vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/shares') {
      const data = JSON.parse(String(init?.body));
      const result = { ...data, id: 'share-' + data.target_id, url: 'http://localhost/s/synthetic-' + data.target_id, code: 'ABCDE12345', expires_at: new Date(Date.now() + 86400000).toISOString() };
      invitations.push(result); return Response.json({ data: result }, { status: 201 });
    }
    if (path.endsWith('/revoke')) { invitations = invitations.filter(item => !path.includes(item.id)); return Response.json({ data: { revoked: true } }); }
    if (path.endsWith('/shares')) return Response.json({ data: invitations.map(item => ({ ...item, scope: 'write', revoked_at: null })) });
    if (path.endsWith('/drafts')) return Response.json({ data: [] });
    if (path === '/api/upload-policy') return Response.json({ data: { images_only: true, max_bytes: 1048576 } });
    return Response.json({ data: boardFixture });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('creates a group share from the section menu through the existing QR dialog and labels/revokes it', async () => {
  render(<BoardWorkspace boardId="preview-board" />);
  const heading = await screen.findByRole('heading', { name: '1조 1' });
  const menu = heading.closest('section')!.querySelector('details')!; menu.open = true;
  expect(within(menu).getByRole('button', { name: '이 섹션 QR 공유' })).toBeTruthy();
  fireEvent.click(within(menu).getByRole('button', { name: '모둠 전용 QR' }));
  const dialog = screen.getByRole('dialog', { name: '링크 · QR 공유' });
  expect(within(dialog).getByText('1조 · 모둠 전용')).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '새 초대 만들기' }));
  await within(dialog).findByAltText('1조 참여 QR 코드');
  expect(fetch).toHaveBeenCalledWith('/api/shares', expect.objectContaining({ method: 'POST', body: JSON.stringify({ board_id: 'preview-board', target_type: 'group', target_id: 'section-1', scope: 'write', expires_hours: 24 }) }));
  expect(renderShareQr).toHaveBeenCalledWith('http://localhost/s/synthetic-section-1');
  expect(within(dialog).getByText('모둠 전용 · 보기와 작성')).toBeTruthy();
  expect(within(dialog).getByRole('link', { name: 'PNG 저장' })).toBeTruthy();
  expect(within(dialog).getByRole('button', { name: '크게 보기' })).toBeTruthy();
  expect(within(dialog).getByRole('button', { name: '인쇄' })).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: '회수' }));
  await waitFor(() => expect(within(dialog).queryByRole('button', { name: '회수' })).toBeNull());
  expect(fetch).toHaveBeenCalledWith('/api/shares/share-section-1/revoke', expect.objectContaining({ method: 'POST' }));
});

it('creates one printable QR card per active section from the board teacher action', async () => {
  const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
  render(<BoardWorkspace boardId="preview-board" />);
  await screen.findByRole('heading', { name: boardFixture.board.title });
  screen.getByText('추가 도구').closest('details')!.open = true;
  fireEvent.click(screen.getByRole('button', { name: '모둠별 QR 한 번에 만들기' }));
  const dialog = screen.getByRole('dialog', { name: '모둠별 QR 한 번에 만들기' });
  fireEvent.click(within(dialog).getByRole('button', { name: '모둠 QR 만들기' }));
  await within(dialog).findByText('4 / 4개 준비됨');
  expect(within(dialog).getAllByRole('article')).toHaveLength(4);
  for (const section of boardFixture.sections) {
    const card = within(dialog).getByRole('article', { name: `${section.title} 모둠 QR 카드` });
    expect(within(card).getByRole('heading', { name: section.title })).toBeTruthy();
    expect(within(card).getByAltText(`${section.title} 참여 QR 코드`)).toBeTruthy();
    expect(within(card).getByText('ABCDE 12345')).toBeTruthy();
  }
  expect(invitations.map(item => item.target_id)).toEqual(boardFixture.sections.map(section => section.id));
  expect(invitations.every(item => item.target_type === 'group')).toBe(true);
  expect(document.body.classList.contains('group-qr-open')).toBe(true);
  fireEvent.click(within(dialog).getByRole('button', { name: 'QR 카드 인쇄' })); expect(print).toHaveBeenCalledOnce();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull(); expect(document.body.classList.contains('group-qr-open')).toBe(false);
});

it('retains issued invitations and retries QR rendering without issuing duplicates', async () => {
  vi.mocked(renderShareQr).mockRejectedValueOnce(new Error('합성 QR 오류'));
  render(<GroupSharesDialog boardId="preview-board" title="수업" sections={boardFixture.sections} onClose={() => undefined} />);
  fireEvent.click(screen.getByRole('button', { name: '모둠 QR 만들기' }));
  await screen.findByRole('alert'); expect(invitations).toHaveLength(1);
  expect(screen.getByRole('link', { name: invitations[0].url })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '남은 QR 다시 만들기' }));
  await screen.findByText('4 / 4개 준비됨');
  expect(invitations).toHaveLength(4); expect(new Set(invitations.map(item => item.target_id)).size).toBe(4);
});

it('handles an empty board without issuing invitations or allowing printing', () => {
  render(<GroupSharesDialog boardId="preview-board" title="수업" sections={[]} onClose={() => undefined} />);
  expect(screen.getByText('먼저 섹션을 만들어주세요.')).toBeTruthy();
  expect((screen.getByRole('button', { name: '모둠 QR 만들기' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'QR 카드 인쇄' }) as HTMLButtonElement).disabled).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
});

function studentView(): BoardView {
  return { ...boardFixture, can_manage: false, group_only: true, principal: { id: 'student', role: 'student', display_name: '합성 학생' }, sections: [boardFixture.sections[0]], posts: [{ ...boardFixture.posts[0], can_edit: false }] };
}
it('shows the group-only student one section, the scope label, and only permitted compose choices', async () => {
  const original = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation((path, init) => path === '/api/boards/preview-board' ? Promise.resolve(Response.json({ data: studentView() })) : original(path, init));
  render(<BoardWorkspace boardId="preview-board" />);
  await screen.findByText('1조 모둠 전용 공간');
  expect(screen.getAllByRole('heading', { level: 2 }).map(item => item.textContent)).toEqual(['1조1']);
  expect(screen.queryByText(boardFixture.posts[1].title)).toBeNull();
  expect(screen.queryByRole('button', { name: '모둠별 QR 한 번에 만들기' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '게시물 추가' }));
  const dialog = screen.getByRole('dialog', { name: '새로운 생각 남기기' });
  const select = within(dialog).getByRole('combobox', { name: '섹션' });
  expect(within(select).getAllByRole('option').map(item => item.textContent)).toEqual(['1조']);
  expect((select as HTMLSelectElement).value).toBe('section-1');
});

it('derives student activity only from the filtered BoardView without querying teacher audit records', async () => {
  const original = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation((path, init) => path === '/api/boards/preview-board' ? Promise.resolve(Response.json({ data: studentView() })) : original(path, init));
  render(<BoardWorkspace boardId="preview-board" />);
  fireEvent.click(await screen.findByRole('button', { name: '최근 활동' }));
  const panel = screen.getByRole('dialog', { name: '최근 활동' });
  expect(within(panel).getByText(boardFixture.posts[0].title)).toBeTruthy();
  expect(within(panel).queryByText(boardFixture.posts[1].title)).toBeNull();
  expect(vi.mocked(fetch).mock.calls.some(([path]) => String(path).endsWith('/activity'))).toBe(false);
});

it('hides cached draft titles outside the current group scope', async () => {
  const original = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation((path, init) => {
    if (path === '/api/boards/preview-board') return Promise.resolve(Response.json({ data: studentView() }));
    if (String(path).endsWith('/drafts')) return Promise.resolve(Response.json({ data: [
      { id: 'own', title: '내 모둠 초안', section_id: 'section-1', edit_post_id: null },
      { id: 'other', title: '다른 모둠 초안', section_id: 'section-2', edit_post_id: null },
    ] }));
    return original(path, init);
  });
  render(<BoardWorkspace boardId="preview-board" />);
  await screen.findByRole('button', { name: '내 모둠 초안' });
  expect(screen.queryByRole('button', { name: '다른 모둠 초안' })).toBeNull();
});

it('presents only the server-filtered group posts even when another section is requested', () => {
  render(<Presentation view={studentView()} initialSectionId="section-2" onClose={() => undefined} />);
  expect(screen.getByRole('heading', { name: boardFixture.posts[0].title })).toBeTruthy();
  expect(screen.queryByText(boardFixture.posts[1].title)).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('1 / 1');
  expect(screen.queryByRole('option', { name: '2조' })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
