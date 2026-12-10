import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair, jwtVerify } from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardView, Post, PostCreateResult, PostDraft, PostView, Principal, Share, ShareResult } from '@contracts';
import { getDb, id, now, type Database } from '@db';
import { schema } from '../../packages/db/schema';
import { createAnonymousSession } from '@server/auth';
import { dispatch } from '@server/dispatch';
import { getObject } from '@server/media/storage';

vi.mock('@server/media/storage', () => ({ getObject: vi.fn(async () => new Response(new Uint8Array([137, 80, 78, 71]))), putObject: vi.fn(), deleteObject: vi.fn() }));
let db: Database, teacher: string, student: string, peer: string, boardId: string, a: string, b: string, foreign: string;
let studentId: string, peerId: string, group: ShareResult;
function request(path: string, body?: unknown, cookie = teacher, method = body === undefined ? 'GET' : 'POST', signal?: AbortSignal) {
  return new Request('http://localhost:3000/api/' + path, { method, signal, headers: { cookie, origin: 'http://localhost:3000', 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
function raw(path: string, body?: unknown, cookie = teacher, method = body === undefined ? 'GET' : 'POST', signal?: AbortSignal) {
  return dispatch(request(path, body, cookie, method, signal), path.split('/'));
}
async function call<T = BoardView>(path: string, body?: unknown, cookie = teacher, method = body === undefined ? 'GET' : 'POST', status = 200): Promise<T> {
  const response = await raw(path, body, cookie, method);
  expect(response.status, `${method} ${path}`).toBe(status);
  return (await response.json()).data as T;
}
async function invite(type: Share['target_type'] = 'group', target = a, scope: Share['scope'] = 'write') {
  return call<ShareResult>('shares', { board_id: boardId, target_type: type, target_id: target, scope }, teacher, 'POST', 201);
}
async function join(share: ShareResult, cookie = student) {
  return call<{ destination: string }>('join', { code: share.code, mode: 'anonymous', continue: true }, cookie);
}
const view = (cookie = student) => call(`boards/${boardId}`, undefined, cookie);
const version = async () => (await view(teacher)).board.version;
async function post(sectionId: string | null, author = peerId, status: Post['status'] = 'published') {
  const postId = id();
  await db.run('INSERT INTO posts(id,board_id,section_id,author_id,title,body,status,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8)', [postId, boardId, sectionId, author, '합성 글 ' + postId, '합성 본문 ' + postId, status, now()]);
  return postId;
}
async function attachment(postId: string, uploader = peerId) {
  const fileId = id();
  await db.run("INSERT INTO attachments(id,board_id,post_id,uploader_id,name,mime,bytes,storage_key,status,created_at) VALUES($1,$2,$3,$4,$5,'image/png',4,$1,'ready',$6)", [fileId, boardId, postId, uploader, '합성-' + fileId + '.png', now()]);
  return fileId;
}
beforeAll(async () => { db = await getDb(); });
beforeEach(async () => {
  vi.clearAllMocks();
  await db.run('TRUNCATE principals CASCADE'); await db.run('TRUNCATE rate_limits');
  const teacherId = id(), token = randomBytes(32).toString('base64url');
  await db.run("INSERT INTO principals(id,role,display_name,created_at) VALUES($1,'teacher','합성 교사',$2)", [teacherId, now()]);
  await db.run('INSERT INTO sessions(id,principal_id,token_hash,expires_at,created_at) VALUES($1,$2,$3,$4,$5)', [id(), teacherId, createHash('sha256').update(token).digest('hex'), new Date(Date.now() + 3600000).toISOString(), now()]);
  teacher = 'samjeong_session=' + token;
  const s = await createAnonymousSession('합성 학생'), p = await createAnonymousSession('합성 동료');
  student = s.cookie; studentId = s.principal.id; peer = p.cookie; peerId = p.principal.id;
  let result = await call('boards', { title: '합성 모둠 수업', format: 'columns', moderation: true }, teacher, 'POST', 201);
  boardId = result.board.id; a = result.sections[0].id;
  result = await call(`boards/${boardId}`, { state: 'open', version: result.board.version }, teacher, 'PATCH');
  result = await call(`boards/${boardId}/sections`, { title: '다른 모둠', version: result.board.version });
  b = result.sections.find(section => section.id !== a)!.id;
  foreign = (await call('boards', { title: '다른 게시판' }, teacher, 'POST', 201)).sections[0].id;
  group = await invite(); await join(group);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('GROUP-01 isolated share read paths', () => {
  it('filters sections, published/own pending posts, comments, reaction counts and attachment metadata', async () => {
    const visible = await post(a), pending = await post(a, studentId, 'pending'), rejected = await post(a, studentId, 'rejected');
    const hidden = [await post(b), await post(null), await post(b, studentId, 'pending'), await post(a, peerId, 'pending'), await post(a, studentId, 'hidden')];
    const image = await attachment(visible), hiddenImage = await attachment(hidden[0]);
    for (const target of [visible, ...hidden]) {
      await db.run('INSERT INTO comments(id,post_id,author_id,body,created_at) VALUES($1,$2,$3,$4,$5)', [id(), target, peerId, '댓글 ' + target, now()]);
      await db.run('INSERT INTO reactions(post_id,principal_id) VALUES($1,$2)', [target, peerId]);
    }
    const result = await view();
    expect(result.group_only).toBe(true); expect(result.sections.map(s => s.id)).toEqual([a]);
    expect(result.posts.map(p => p.id).sort()).toEqual([visible, pending, rejected].sort());
    const shown = result.posts.find(p => p.id === visible)!;
    expect(shown.comments.map(c => c.body)).toEqual(['댓글 ' + visible]); expect(shown.likes).toBe(1); expect(shown.attachments.map(f => f.id)).toEqual([image]);
    for (const forbidden of [...hidden, hiddenImage, b]) expect(JSON.stringify(result)).not.toContain(forbidden);
    expect(result).not.toHaveProperty('deleted_sections');
    expect(await call(`boards/${boardId}/posts`, undefined, student)).toEqual(result.posts);
  });
  it('filters direct post fetches and denies comment/reaction mutations on another group', async () => {
    const ownGroup = await post(a), other = await post(b);
    expect((await call<Post>(`posts/${ownGroup}`, undefined, student)).id).toBe(ownGroup);
    await call(`posts/${other}`, undefined, student, 'GET', 404);
    await call(`posts/${other}/comments`, { body: '범위 밖' }, student, 'POST', 404);
    await call(`posts/${other}/reaction`, { version: 1, liked: true }, student, 'PUT', 404);
    const result = await call(`posts/${ownGroup}/comments`, { body: '모둠 댓글' }, student);
    expect(result.posts[0].comments[0].body).toBe('모둠 댓글');
    const reacted = (await call(`posts/${ownGroup}/reaction`, { version: 1, liked: true }, student, 'PUT')).posts[0];
    expect(reacted.likes).toBe(1); expect(reacted.reactions).toEqual({mode:'like',count:1,mine:1});
  });
  it('checks image downloads before object storage, including own posts moved to another group', async () => {
    const ownPost = await post(a, studentId), image = await attachment(ownPost, studentId), otherImage = await attachment(await post(b));
    const downloaded = await raw(`attachments/${image}/content`, undefined, student);
    expect(downloaded.status).toBe(200); expect((await downloaded.arrayBuffer()).byteLength).toBe(4);
    expect((await raw(`attachments/${otherImage}/content`, undefined, student)).status).toBe(404);
    await call(`posts/${ownPost}`, { version: 1, section_id: b }, teacher, 'PATCH');
    expect((await raw(`attachments/${image}/content`, undefined, student)).status).toBe(404);
    expect(getObject).toHaveBeenCalledTimes(1);
  });
  it('issues a content-free realtime ticket, refetches filtered data, and denies tickets/refetch after revoke', async () => {
    const pair = await generateKeyPair('ES256', { extractable: true });
    vi.stubEnv('FREE_TIER_MODE', 'true'); vi.stubEnv('SUPABASE_URL', 'https://synthetic.invalid'); vi.stubEnv('SUPABASE_PUBLISHABLE_KEY', 'synthetic-public');
    vi.stubEnv('SUPABASE_SIGNING_JWK', JSON.stringify({ ...await exportJWK(pair.privateKey), kid: id() }));
    const visible = await post(a), other = await post(b);
    const ticket = await call<{ token: string }>(`boards/${boardId}/realtime-ticket`, undefined, student);
    const { payload } = await jwtVerify(ticket.token, pair.publicKey, { audience: 'authenticated' });
    expect(payload.moa_capability).toBe('realtime-only'); expect(payload.exp! - payload.iat!).toBe(60);
    expect(Object.keys(payload).sort()).toEqual(['aud', 'exp', 'iat', 'moa_capability', 'moa_topic', 'role', 'sub']);
    expect(JSON.stringify(payload)).not.toContain(other);
    expect((await view()).posts.map(p => p.id)).toEqual([visible]);
    await call(`shares/${group.id}/revoke`, {});
    await call(`boards/${boardId}/realtime-ticket`, undefined, student, 'GET', 404);
    await call(`boards/${boardId}`, undefined, student, 'GET', 404);
  });
  it('sends only empty/version SSE notifications and closes an open connection on revocation', async () => {
    const abort = new AbortController();
    const response = await raw(`boards/${boardId}/events`, undefined, student, 'GET', abort.signal), reader = response.body!.getReader();
    const decoder = new TextDecoder();
    try {
      expect(decoder.decode((await reader.read()).value)).toContain('data: {}');
      const changed = await call<{ post_id: string }>(`boards/${boardId}/posts`, { section_id: b, title: '모둠 밖 내용' }, teacher, 'POST', 201);
      const notice = decoder.decode((await reader.read()).value);
      expect(notice).toMatch(/data: \{"version":"\d+"\}/); expect(notice).not.toContain(changed.post_id); expect(notice).not.toContain('모둠 밖 내용');
      expect((await view()).posts).toHaveLength(0);
      await call(`shares/${group.id}/revoke`, {});
      expect(decoder.decode((await reader.read()).value)).toContain('event: revoked');
      expect((await reader.read()).done).toBe(true);
    } finally { abort.abort(); await reader.cancel(); }
  });
  it('keeps exports, raw teacher activity and participation metadata teacher-only', async () => {
    const visible = await post(a), other = await post(b);
    for (const path of ['export', 'activity', 'participants', 'members']) await call(`boards/${boardId}/${path}`, undefined, student, 'GET', 403);
    const csv = await raw(`boards/${boardId}/export`); expect(csv.status).toBe(200);
    const text = await csv.text(); expect(text).toContain(visible); expect(text).toContain(other);
    expect((await view(teacher)).sections).toHaveLength(2); expect((await view(teacher)).posts).toHaveLength(2);
    expect((await view(teacher)).group_only).toBe(false);
  });
});

describe('group creation, moves and drafts', () => {
  it.each(['other', 'null', 'missing', 'foreign'])('rejects post creation in %s section with 403', async location => {
    const body = { title: '범위 밖 글', ...(location === 'missing' ? {} : { section_id: location === 'null' ? null : location === 'foreign' ? foreign : b }) };
    await call(`boards/${boardId}/posts`, body, student, 'POST', 403);
    expect((await view(teacher)).posts).toHaveLength(0);
  });
  it('allows own-group creation/edit, retains version conflicts, and rejects moves and all student reordering', async () => {
    const created = await call<{ post_id: string; view: BoardView }>(`boards/${boardId}/posts`, { section_id: a, title: '내 모둠 글' }, student, 'POST', 201);
    expect(created.view.posts[0].status).toBe('pending');
    await call(`posts/${created.post_id}`, { version: 8, title: '충돌' }, student, 'PATCH', 409);
    for (const section_id of [b, null, foreign]) await call(`posts/${created.post_id}`, { version: 1, section_id }, student, 'PATCH', 403);
    await call(`posts/${created.post_id}`, { version: 1, rank: 0 }, student, 'PATCH', 403);
    await call(`posts/${created.post_id}/order`, { version: 1, direction: 'down' }, student, 'POST', 403);
    for (const section_id of [a, b, null]) await call(`boards/${boardId}/posts/reorder`, { version: await version(), section_id, post_ids: [created.post_id] }, student, 'POST', 403);
    const updated = await call(`posts/${created.post_id}`, { version: 1, title: '수정 완료' }, student, 'PATCH');
    expect(updated.posts[0].version).toBe(2); expect(updated.sections.map(s => s.id)).toEqual([a]);
  });
  it('checks draft create/update destinations and versions, then consumes a valid own-group draft', async () => {
    for (const section_id of [b, null, foreign, undefined]) await call(`boards/${boardId}/drafts/${id()}`, { version: 0, section_id, title: '범위 밖 초안' }, student, 'PUT', 403);
    const draftId = id(), path = `boards/${boardId}/drafts/${draftId}`;
    const saved = await call<PostDraft>(path, { version: 0, section_id: a, title: '내 초안' }, student, 'PUT');
    await call(path, { version: saved.version, section_id: b }, student, 'PUT', 403);
    await call(path, { version: 0, section_id: a }, student, 'PUT', 409);
    expect((await call<PostDraft[]>(`boards/${boardId}/drafts`, undefined, student)).map(d => d.id)).toEqual([draftId]);
    await call(`boards/${boardId}/posts`, { section_id: a, title: '내 초안', draft_id: draftId, draft_version: saved.version }, student, 'POST', 201);
    expect(await call(`boards/${boardId}/drafts`, undefined, student)).toEqual([]);
  });
  it('hides previously saved other-group drafts after a broader share is revoked, even with a forged edit target', async () => {
    const boardShare = await invite('board', boardId); await join(boardShare);
    const otherDraft = id(), ownDraft = id(), editing = id(), otherPost = await post(b, studentId);
    await call(`boards/${boardId}/drafts/${otherDraft}`, { version: 0, section_id: b, title: '다른 모둠 초안' }, student, 'PUT');
    await call(`boards/${boardId}/drafts/${ownDraft}`, { version: 0, section_id: a, title: '내 모둠 초안' }, student, 'PUT');
    await call(`boards/${boardId}/drafts/${editing}`, { version: 0, section_id: a, edit_post_id: otherPost, edit_post_version: 1 }, student, 'PUT');
    await call(`shares/${boardShare.id}/revoke`, {});
    expect((await call<PostDraft[]>(`boards/${boardId}/drafts`, undefined, student)).map(d => d.id)).toEqual([ownDraft]);
    for (const draftId of [otherDraft, editing]) await call(`boards/${boardId}/drafts/${draftId}`, undefined, student, 'GET', 404);
    await call(`boards/${boardId}/drafts/${id()}`, { version: 0, section_id: a, edit_post_id: otherPost, edit_post_version: 1 }, student, 'PUT', 403);
  });
});

describe('group lifecycle and existing share regressions', () => {
  it('validates active section ownership and preserves the section destination and group metadata', async () => {
    for (const target_id of [foreign, boardId, id()]) await call('shares', { board_id: boardId, target_type: 'group', target_id }, teacher, 'POST', 404);
    await db.run('UPDATE sections SET deleted_at=$2 WHERE id=$1', [b, now()]);
    await call('shares', { board_id: boardId, target_type: 'group', target_id: b }, teacher, 'POST', 404);
    expect((await join(group)).destination).toBe(`/boards/${boardId}?section=${a}`);
    const shares = await call<Share[]>(`boards/${boardId}/shares`);
    expect(shares[0].target_type).toBe('group'); expect(shares[0]).not.toHaveProperty('token_hash');
    expect(await db.one("SELECT 1 FROM audit_events WHERE action='share.create' AND target_id=$1", [group.id])).not.toBeNull();
  });
  it.each(['expire', 'version', 'revoke'])('invalidates existing access and all read paths on %s', async change => {
    const ownPost = await post(a), image = await attachment(ownPost), draft = id();
    await call(`boards/${boardId}/drafts/${draft}`, { version: 0, section_id: a, title: '초안' }, student, 'PUT');
    if (change === 'expire') await db.run('UPDATE share_links SET expires_at=$2 WHERE id=$1', [group.id, new Date(0).toISOString()]);
    else if (change === 'version') await db.run('UPDATE share_links SET version=version+1 WHERE id=$1', [group.id]);
    else await call(`shares/${group.id}/revoke`, {});
    for (const path of [`boards/${boardId}`, `posts/${ownPost}`, `attachments/${image}/content`, `boards/${boardId}/drafts`, `boards/${boardId}/drafts/${draft}`, `boards/${boardId}/realtime-ticket`, `boards/${boardId}/events`]) expect((await raw(path, undefined, student)).status, path).toBe(404);
    if (change !== 'version') {
      await call('join', { code: group.code, mode: 'anonymous', continue: true }, student, 'POST', 404);
      const preview = await dispatch(request('share-preview?token=' + group.url.split('/').at(-1)), ['share-preview']); expect(preview.status).toBe(404);
    }
    expect(getObject).not.toHaveBeenCalled();
  });
  it('revokes section and group grants when deleting a section; restore does not revive either', async () => {
    const sectionShare = await invite('section'); await join(sectionShare, peer);
    await post(a); const expected = await version();
    await call(`boards/${boardId}/sections/${a}`, { version: expected - 1, move_to: b }, teacher, 'DELETE', 409);
    const deleted = await call(`boards/${boardId}/sections/${a}`, { version: expected, move_to: b }, teacher, 'DELETE');
    expect(deleted.posts[0].section_id).toBe(b);
    for (const cookie of [student, peer]) await call(`boards/${boardId}`, undefined, cookie, 'GET', 404);
    for (const share of [group, sectionShare]) expect(await db.one<Share>('SELECT * FROM share_links WHERE id=$1', [share.id])).toMatchObject({ version: 2, revoked_at: expect.any(String) });
    await call(`boards/${boardId}/sections/${a}/restore`, { version: deleted.board.version });
    for (const cookie of [student, peer]) await call(`boards/${boardId}`, undefined, cookie, 'GET', 404);
    await join(await invite()); expect((await view()).posts).toHaveLength(0);
    expect(await db.one("SELECT 1 FROM audit_events WHERE action='section.delete' AND target_id=$1", [a])).not.toBeNull();
    expect(await db.one("SELECT 1 FROM outbox_events WHERE board_id=$1 AND event_type='section.delete'", [boardId])).not.toBeNull();
  });
  it('unions multiple group and board shares; revocation removes only that grant', async () => {
    const pa = await post(a), pb = await post(b), loose = await post(null);
    const second = await invite('group', b); await join(second);
    expect((await view()).sections).toHaveLength(2); expect((await view()).posts.map(p => p.id).sort()).toEqual([pa, pb].sort());
    const broad = await invite('board', boardId, 'read'); await join(broad);
    expect((await view()).group_only).toBe(false); expect((await view()).posts.map(p => p.id)).toContain(loose);
    await call(`boards/${boardId}/posts`, { title: '읽기 초대는 쓰기를 넓히지 않음', section_id: null }, student, 'POST', 403);
    await call(`shares/${group.id}/revoke`, {}); expect((await view()).posts).toHaveLength(3);
    await call(`shares/${broad.id}/revoke`, {}); expect((await view()).sections.map(s => s.id)).toEqual([b]);
  });
  it('keeps a read-only group read-only and existing section shares board-wide readable but section-writable', async () => {
    await post(a); await post(b);
    await join(await invite('group', b, 'read'), peer);
    expect((await view(peer)).can_write).toBe(false); expect((await view(peer)).sections.map(s => s.id)).toEqual([b]);
    await call(`boards/${boardId}/posts`, { title: '읽기 전용', section_id: b }, peer, 'POST', 403);
    await join(await invite('section', a), peer);
    expect((await view(peer)).posts).toHaveLength(2); expect((await view(peer)).sections).toHaveLength(2);
    await call(`boards/${boardId}/posts`, { title: '섹션 쓰기', section_id: a }, peer, 'POST', 201);
    await call(`boards/${boardId}/posts`, { title: '범위 밖', section_id: b }, peer, 'POST', 403);
  });
  it('preserves submission-only privacy and unions it with group access without exposing peer submissions', async () => {
    const own = await post(b, peerId, 'pending'), outside = await post(b, studentId), inside = await post(a, studentId);
    await join(await invite('submission', boardId), peer);
    expect((await view(peer)).submission_only).toBe(true); expect((await view(peer)).posts.map(p => p.id)).toEqual([own]);
    await join(group, peer);
    const combined = await view(peer); expect(combined.submission_only).toBe(false); expect(combined.group_only).toBe(false);
    expect(combined.posts.map(p => p.id).sort()).toEqual([own, inside].sort()); expect(JSON.stringify(combined)).not.toContain(outside);
  });
  it('supports a logged-in group participant with the same policy', async () => {
    await db.run("UPDATE principals SET role='student' WHERE id=$1", [studentId]);
    await call('join', { code: group.code, mode: 'login' }, student);
    await post(a); await post(b);
    const result = await view(); expect(result.principal.role).toBe('student'); expect(result.posts).toHaveLength(1);
  });
});

it('applies the new CHECK migration and schema idempotently to fresh and existing PGlite databases', async () => {
  const engine = new PGlite();
  try {
    await engine.exec(schema); await engine.exec(schema);
    const migration = await readFile(new URL('../../supabase/migrations/202612100002_group_shares.sql', import.meta.url), 'utf8');
    await engine.exec("ALTER TABLE share_links DROP CONSTRAINT share_links_target_type_check; ALTER TABLE share_links ADD CONSTRAINT share_links_target_type_check CHECK(target_type IN ('board','post','section','submission'));");
    await engine.exec(migration); await engine.exec(migration); await engine.exec(schema);
    const result = await engine.query<{ definition: string }>("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname='share_links_target_type_check'");
    expect(result.rows).toHaveLength(1);
    for (const type of ['board', 'post', 'section', 'submission', 'group']) expect(result.rows[0].definition).toContain(type);
    expect(await db.one<Principal>('SELECT * FROM principals WHERE id=$1', [studentId])).not.toBeNull();
  } finally { await engine.close(); }
});

describe('batch 2 interactions within group shares', () => {
  it('queries grades only for already-visible own posts and removes grades after moves and revocation', async () => {
    await call(`boards/${boardId}`, {version:await version(),reaction_mode:'grade'}, teacher, 'PATCH');
    const own = await post(a, studentId), pending = await post(a, studentId, 'pending'), otherAuthor = await post(a);
    const outside = await post(b, studentId), hidden = await post(a, studentId, 'hidden'), deleted = await post(a, studentId, 'deleted');
    const teacherId = (await view(teacher)).board.owner_id;
    for (const [index, target] of [own,pending,otherAuthor,outside,hidden,deleted].entries()) {
      await db.run('INSERT INTO post_grades(post_id,grader_id,value,updated_at) VALUES($1,$2,$3,$4)', [target,teacherId,80+index,now()]);
    }
    const queries = vi.spyOn(db, 'all');
    const gradeQueries = () => queries.mock.calls.filter(([sql]) => sql.includes('FROM post_grades'));
    try {
      const studentView = await view();
      expect(studentView.sections.map(section => section.id)).toEqual([a]);
      expect(studentView.posts.map(post => post.id).sort()).toEqual([own,pending,otherAuthor].sort());
      expect(studentView.posts.find(post => post.id === own)?.grade).toBe(80);
      expect(studentView.posts.find(post => post.id === pending)?.grade).toBe(81);
      expect(studentView.posts.find(post => post.id === otherAuthor)).not.toHaveProperty('grade');
      expect(gradeQueries()).toHaveLength(1);
      expect((gradeQueries()[0][1]?.[0] as string[]).sort()).toEqual([own,pending].sort());
      expect(await call<PostView>(`posts/${otherAuthor}`, undefined, student)).not.toHaveProperty('grade');
      await call(`posts/${outside}`, undefined, student, 'GET', 404);
      const managerView = await view(teacher);
      expect(managerView.posts.map(post => [post.id,post.grade])).toEqual(expect.arrayContaining([[own,80],[pending,81],[otherAuthor,82],[outside,83],[hidden,84]]));
      expect(managerView.posts.some(post => post.id === deleted)).toBe(false);

      await call(`posts/${own}`, {version:1,section_id:b}, teacher, 'PATCH');
      queries.mockClear();
      expect((await view()).posts.some(post => post.id === own)).toBe(false);
      expect(gradeQueries().map(([,params]) => params?.[0])).toEqual([[pending]]);
      const secondGroup = await invite('group', b); await join(secondGroup);
      await call(`shares/${group.id}/revoke`, {}, teacher);
      queries.mockClear();
      const remaining = await view();
      expect(remaining.group_only).toBe(true); expect(remaining.sections.map(section => section.id)).toEqual([b]);
      expect(remaining.posts.map(post => [post.id,post.grade])).toEqual(expect.arrayContaining([[own,80],[outside,83]]));
      expect(remaining.posts).toHaveLength(2);
      expect(gradeQueries()).toHaveLength(1);
      expect((gradeQueries()[0][1]?.[0] as string[]).sort()).toEqual([own,outside].sort());

      await join(secondGroup, peer); queries.mockClear();
      expect((await view(peer)).posts.every(post => !Object.hasOwn(post, 'grade'))).toBe(true);
      expect(gradeQueries()).toHaveLength(0);
    } finally { queries.mockRestore(); }
  });
  it('filters group post creation and edits while enforcing destination write grants', async () => {
    await call(`boards/${boardId}`, {version:await version(),moderation:false}, teacher, 'PATCH');
    await join(group, peer);
    const created = await call<PostCreateResult>(`boards/${boardId}/posts`, {section_id:a,title:'씨 발'}, student, 'POST', 201);
    expect(created).toMatchObject({filtered:true,view:{group_only:true}});
    expect(created.view.posts[0]).toMatchObject({status:'pending',filtered:true});
    expect(created.view.posts[0]).not.toHaveProperty('filter_reason');
    expect((await view(peer)).posts).toHaveLength(0);
    expect((await view(teacher)).posts[0].filter_reason).toBe('word_filter');
    await call(`boards/${boardId}/posts`, {section_id:b,title:'합성 글'}, student, 'POST', 403);
    await call(`posts/${created.post_id}`, {version:1,section_id:b,body:'합성 수정'}, student, 'PATCH', 403);
    const clean = await call<PostCreateResult>(`boards/${boardId}/posts`, {section_id:a,title:'합성 글'}, student, 'POST', 201);
    expect(clean.view.posts.find(post => post.id === clean.post_id)?.status).toBe('published');
    const edited = await call(`posts/${clean.post_id}`, {version:1,body:'병!신'}, student, 'PATCH');
    expect(edited.filtered).toBe(true); expect((await view(peer)).posts).toHaveLength(0);
    const secondGroup = await invite('group', b); await join(secondGroup);
    const moved = await call(`posts/${clean.post_id}`, {version:2,section_id:b}, student, 'PATCH');
    expect(moved.posts.find(post => post.id === clean.post_id)).toMatchObject({section_id:b,status:'pending',filtered:true});
    await call(`posts/${clean.post_id}/moderation`, {version:3,status:'published'}, teacher);
    const approved = (await view()).posts.find(post => post.id === clean.post_id)!;
    expect(approved).toMatchObject({status:'published',filtered:false});
  });
});
