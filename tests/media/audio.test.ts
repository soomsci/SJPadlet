import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConnection, Socket } from 'node:net';
import { getDb, id, now } from '@db';
import type { Attachment, BoardView, PostDraft, ShareResult } from '@contracts';
import { dispatch } from '@server/dispatch';
import { validateFile } from '@server/media';
import { webm, ogg, m4a } from './audio-fixtures';
vi.mock('node:net', async original => ({ ...await original<typeof import('node:net')>(), createConnection: vi.fn() }));

let cookie: string, teacher: string, folder: string;
const origin = 'http://localhost:3000';
async function call(path: string, body?: unknown, who = cookie, method = body === undefined ? 'GET' : 'POST', headers: Record<string, string> = {}) {
  return dispatch(new Request(`${origin}/api/${path}`, { method, headers: { origin, cookie: who, ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), path.split('/'));
}
async function data<T>(response: Promise<Response>): Promise<T> { const result = await response; expect(result.status).toBeLessThan(300); return (await result.json()).data; }
async function board() {
  const created = await data<BoardView>(call('boards', { title: '합성 음성 수업', format: 'wall', moderation: true }));
  return data<BoardView>(call(`boards/${created.board.id}`, { version: 1, state: 'open' }, cookie, 'PATCH'));
}
async function student(view: BoardView) {
  const share = await data<ShareResult>(call('shares', { board_id: view.board.id, target_id: view.board.id, target_type: 'board', scope: 'write', expires_hours: 1 }));
  const response = await call('join', { code: share.code, mode: 'anonymous' }, '');
  return response.headers.get('set-cookie')!.split(';')[0];
}
async function upload(boardId: string, bytes = webm(), name = 'voice.webm', mime = 'audio/webm', who = cookie) {
  const form = new FormData(); form.set('file', new File([new Uint8Array(bytes)], name, { type: mime }));
  return dispatch(new Request(`${origin}/api/boards/${boardId}/attachments`, { method: 'POST', headers: { origin, cookie: who }, body: form }), ['boards', boardId, 'attachments']);
}
function free(backend: 'local' | 'supabase') {
  vi.stubEnv('FREE_TIER_MODE', 'true'); vi.stubEnv('MEDIA_BACKEND', backend); vi.stubEnv('UPLOAD_PATH', folder);
  vi.stubEnv('SUPABASE_URL', 'https://synthetic.supabase.co'); vi.stubEnv('SUPABASE_SECRET_KEY', 'sb_secret_synthetic');
}
function storage(honorRange = true) {
  const objects = new Map<string, Uint8Array>();
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    const key = url.replace('/object/authenticated/', '/object/');
    if (init.method === 'POST') { objects.set(key, init.body as Uint8Array); return new Response('{}'); }
    if (init.method === 'DELETE') { objects.delete(key); return new Response('{}'); }
    const bytes = objects.get(key); if (!bytes) return new Response(null, { status: 404 });
    const range = new Headers(init.headers).get('range');
    if (range && honorRange) {
      const [start, end] = range.slice(6).split('-').map(Number);
      return new Response(bytes.slice(start, end + 1), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` } });
    }
    return new Response(new Uint8Array(bytes));
  });
  vi.stubGlobal('fetch', fetcher); return fetcher;
}
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'padlet-b4-audio-'));
  teacher = id(); const token = randomBytes(32).toString('base64url'), db = await getDb();
  await db.run("INSERT INTO principals(id,role,display_name,email,created_at) VALUES($1,'teacher','합성 음성 교사','audio-test@samjeong.ms.kr',$2)", [teacher, now()]);
  await db.run('INSERT INTO sessions(id,principal_id,token_hash,expires_at,created_at) VALUES($1,$2,$3,$4,$5)', [id(), teacher, createHash('sha256').update(token).digest('hex'), new Date(Date.now() + 3600000).toISOString(), now()]);
  cookie = 'samjeong_session=' + token;
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
afterAll(async () => { await rm(folder, { recursive: true, force: true }); });

describe.each(['true', 'false'])('audio policy (FREE_TIER_MODE=%s)', mode => {
  it.each([
    ['voice.webm', 'audio/webm;codecs=opus', webm(), 'audio/webm'],
    ['voice.ogg', 'audio/ogg', ogg(), 'audio/ogg'],
    ['voice.m4a', 'audio/x-m4a', m4a(), 'audio/mp4'],
    ['voice.mp4', 'audio/mp4', m4a('mp42'), 'audio/mp4'],
    ['voice.m4a', 'audio/mp4', m4a('isom'), 'audio/mp4'],
    ['voice.mp4', 'audio/mp4', m4a('dash'), 'audio/mp4'],
  ])('accepts %s / %s', (name, mime, bytes, normalized) => {
    vi.stubEnv('FREE_TIER_MODE', mode); expect(validateFile(name, bytes, mime)).toBe(normalized);
  });
  it.each([
    ['voice.webm', 'audio/webm', ogg()], ['voice.ogg', 'audio/ogg', m4a()], ['voice.m4a', 'audio/mp4', webm()],
    ['voice.webm', 'video/webm', webm()], ['voice.mp4', 'video/mp4', m4a()], ['voice.webm', 'application/octet-stream', webm()],
    ['voice.jpg', 'audio/webm', webm()], ['voice.webm', 'image/png', webm()], ['voice.m4a', 'audio/mp4', m4a('avc1')],
    ['voice.webm', 'audio/webm', webm(1024 ** 2 + 1)], ['voice.ogg', 'audio/ogg', Buffer.alloc(0)],
  ])('rejects %s / %s mismatch, video, generic or oversize content', (name, mime, bytes) => {
    vi.stubEnv('FREE_TIER_MODE', mode); expect(() => validateFile(name, bytes, mime)).toThrow();
  });
});

describe.each(['local', 'supabase'] as const)('%s permission-checked audio downloads', backend => {
  it('limits audio ranges to active group shares and checks revocation before disclosing size or reading storage', async () => {
    free(backend); const fetcher = storage(); let view = await board();
    const first = view.sections[0].id;
    view = await data<BoardView>(call(`boards/${view.board.id}/sections`, { title: '다른 음성 모둠', version: view.board.version }));
    const second = view.sections.find(section => section.id !== first)!.id;
    const files = [];
    for (const section_id of [first, second]) {
      const file = await data<Attachment>(upload(view.board.id)); files.push(file);
      await data(call(`boards/${view.board.id}/posts`, { section_id, title: '모둠 음성', attachment_ids: [file.id] }));
    }
    const shares = [];
    let listener = '';
    for (const target_id of [first, second]) {
      const share = await data<ShareResult>(call('shares', { board_id: view.board.id, target_id, target_type: 'group' })); shares.push(share);
      const joined = await call('join', { code: share.code, mode: 'anonymous', continue: true }, listener);
      expect(joined.status).toBe(200);
      listener = joined.headers.get('set-cookie')?.split(';')[0] ?? listener;
    }
    const content = `attachments/${files[0].id}/content`;
    const allowed = await call(content, undefined, listener, 'GET', { Range: 'bytes=0-1' });
    expect(allowed.status).toBe(206); expect(Buffer.from(await allowed.arrayBuffer())).toEqual(webm().subarray(0, 2));
    expect(allowed.headers.get('content-security-policy')).toBe("default-src 'none'; media-src 'self' blob:; sandbox");
    await data(call(`shares/${shares[0].id}/revoke`, {}));
    const priorCalls = fetcher.mock.calls.length;
    for (const range of ['bytes=0-1', 'bytes=999-']) {
      const denied = await call(content, undefined, listener, 'GET', { Range: range });
      expect(denied.status).toBe(404); expect(denied.headers.has('content-range')).toBe(false);
    }
    expect(fetcher).toHaveBeenCalledTimes(priorCalls);
    const visible = await data<BoardView>(call(`boards/${view.board.id}`, undefined, listener));
    expect(visible.group_only).toBe(true);
    expect(visible.sections.map(section => section.id)).toEqual([second]);
    expect(visible.posts.flatMap(post => post.attachments.map(file => file.id))).toEqual([files[1].id]);
    const remaining = await call(`attachments/${files[1].id}/content`, undefined, listener, 'GET', { Range: 'bytes=0-1' });
    expect(remaining.status).toBe(206); expect(Buffer.from(await remaining.arrayBuffer())).toEqual(webm().subarray(0, 2));
  });
  it('uploads audio, preserves quotas and post idempotency, denies other students pending content and serves byte ranges', async () => {
    free(backend); const fetcher = storage(), view = await board(), author = await student(view), other = await student(view);
    const file = await data<Attachment>(upload(view.board.id, webm(), 'voice.webm', 'audio/webm', author));
    expect(file).toMatchObject({ mime: 'audio/webm', bytes: 64, status: 'ready' });
    const input = { body: '합성 음성 답안', attachment_ids: [file.id] }, path = `boards/${view.board.id}/posts`, key = id();
    const created = await data<{ view: BoardView }>(call(path, input, author, 'POST', { 'Idempotency-Key': key }));
    expect(created.view.posts[0].status).toBe('pending');
    const retry = await data<{ view: BoardView }>(call(path, input, author, 'POST', { 'Idempotency-Key': key }));
    expect(retry.view.posts).toHaveLength(1);
    const content = `attachments/${file.id}/content`, priorCalls = fetcher.mock.calls.length;
    expect((await call(content, undefined, other, 'GET', { Range: 'bytes=0-1' })).status).toBe(404);
    expect(fetcher).toHaveBeenCalledTimes(priorCalls);
    const response = await call(content, undefined, author);
    expect(response.headers.get('content-type')).toBe('audio/webm');
    expect(response.headers.get('content-disposition')).toMatch(/^inline;/);
    expect(response.headers.get('cache-control')).toBe('private, max-age=86400, immutable');
    expect(response.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await response.arrayBuffer())).toEqual(webm());
    for (const [range, start, end] of [['bytes=0-1', 0, 1], ['bytes=10-', 10, 63], ['bytes=-8', 56, 63], ['bytes=60-999', 60, 63]] as const) {
      const part = await call(content, undefined, author, 'GET', { Range: range });
      expect(part.status).toBe(206); expect(part.headers.get('content-range')).toBe(`bytes ${start}-${end}/64`);
      expect(part.headers.get('content-length')).toBe(String(end - start + 1)); expect(part.headers.get('cache-control')).toBe(response.headers.get('cache-control'));
      expect(Buffer.from(await part.arrayBuffer())).toEqual(webm().subarray(start, end + 1));
    }
    for (const range of ['bytes=64-', 'bytes=9-2', 'bytes=-0', 'bytes=0-1,2-3', 'bytes=wat', 'items=0-2', 'bytes=99999999999999999999-']) {
      const invalid = await call(content, undefined, author, 'GET', { Range: range });
      expect(invalid.status).toBe(416); expect(invalid.headers.get('content-range')).toBe('bytes */64');
    }
    const head = await call(content, undefined, author, 'HEAD'); expect(head.status).toBe(200); expect(head.headers.get('content-length')).toBe('64'); expect(await head.text()).toBe('');
    const db = await getDb(); expect((await db.one<{ bytes: number }>('SELECT SUM(bytes)::int AS bytes FROM attachments WHERE board_id=$1', [view.board.id]))?.bytes).toBe(64);
  });
});

describe('audio lifecycle and limits', () => {
  it.each(['ready', 'rejected', 'quarantined'])('keeps the Node ClamAV path and its %s outcome for audio', async outcome => {
    free('local'); vi.stubEnv('FREE_TIER_MODE', 'false'); vi.stubEnv('CLAMAV_HOST', 'synthetic-clamav');
    const writes: (string | Buffer)[] = [];
    vi.mocked(createConnection).mockImplementation(() => {
      const socket = new Socket();
      vi.spyOn(socket, 'setTimeout').mockReturnValue(socket);
      vi.spyOn(socket, 'write').mockImplementation(chunk => {
        writes.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk));
        if (Buffer.isBuffer(chunk) && chunk.equals(Buffer.alloc(4))) queueMicrotask(() => socket.emit('data', Buffer.from(outcome === 'ready' ? 'stream: OK\0' : outcome === 'rejected' ? 'stream: FOUND\0' : 'stream: ERROR\0')));
        return true;
      });
      vi.spyOn(socket, 'end').mockImplementation(() => { queueMicrotask(() => socket.emit('end')); return socket; });
      queueMicrotask(() => socket.emit('connect'));
      return socket;
    });
    const view = await board();
    for (const [bytes, name, mime] of [[webm(), 'voice.webm', 'audio/webm'], [ogg(), 'voice.ogg', 'audio/ogg'], [m4a(), 'voice.m4a', 'audio/x-m4a']] as const) {
      const response = await upload(view.board.id, bytes, name, mime);
      expect(response.status).toBe(outcome === 'rejected' ? 400 : 201);
      if (outcome !== 'rejected') { const file = (await response.json()).data; expect(file.status).toBe(outcome); expect((await call(`attachments/${file.id}/content`)).status).toBe(outcome === 'ready' ? 200 : 403); }
      expect(writes.some(chunk => Buffer.isBuffer(chunk) && chunk.equals(bytes))).toBe(true);
    }
    expect(writes).toContain('zINSTREAM\0');
  });
  it('normalizes the M4A alias before Storage, reserves as quarantined and serves Range even if upstream returns 200', async () => {
    free('supabase'); const view = await board(), db = await getDb();
    const fetcher = storage(false), original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url, init) => {
      if (init.method === 'POST') {
        expect(new Headers(init.headers).get('Content-Type')).toBe('audio/mp4');
        const reservation = await db.one<Attachment>('SELECT * FROM attachments WHERE board_id=$1', [view.board.id]);
        expect(reservation?.status).toBe('quarantined');
        expect((await call(`attachments/${reservation!.id}/content`)).status).toBe(403);
      }
      return original(url, init);
    });
    const file = await data<Attachment>(upload(view.board.id, m4a(), 'voice.m4a', 'audio/x-m4a'));
    const response = await call(`attachments/${file.id}/content`, undefined, cookie, 'GET', { Range: 'bytes=4-7' });
    expect(response.status).toBe(206); expect(response.headers.get('Content-Range')).toBe('bytes 4-7/64'); expect(await response.text()).toBe('ftyp');
  });
  it('rejects two audios in posts and drafts, includes audio in the five-file limit, restores MIME metadata and permits replacement', async () => {
    free('local'); const view = await board();
    const a = await data<Attachment>(upload(view.board.id)), b = await data<Attachment>(upload(view.board.id));
    const path = `boards/${view.board.id}/posts`, draftPath = `boards/${view.board.id}/drafts/${id()}`;
    expect((await call(path, { attachment_ids: [a.id, b.id] })).status).toBe(400);
    expect((await call(draftPath, { version: 0, attachment_ids: [a.id, b.id] }, cookie, 'PUT')).status).toBe(400);
    const images: string[] = [];
    for (let n = 0; n < 5; n++) { const png = Buffer.from([137,80,78,71,13,10,26,10]); images.push((await data<Attachment>(upload(view.board.id, png, 'photo.png', 'image/png'))).id); }
    expect((await call(path, { attachment_ids: [a.id, ...images] })).status).toBe(400);
    await data<PostDraft>(call(draftPath, { version: 0, attachment_ids: [a.id] }, cookie, 'PUT'));
    const restored = await data<PostDraft>(call(draftPath)); expect(restored.attachments).toEqual([expect.objectContaining({ id: a.id, mime: 'audio/webm' })]);
    expect(JSON.stringify(restored.attachments)).not.toContain('storage_key');
    const created = await data<{ view: BoardView }>(call(path, { attachment_ids: [a.id, ...images.slice(0, 4)], draft_id: restored.id, draft_version: restored.version }));
    const post = created.view.posts[0]; expect(post.attachments).toHaveLength(5);
    expect((await call(`posts/${post.id}`, { version: post.version, attachment_ids: [a.id, b.id] }, cookie, 'PATCH')).status).toBe(400);
    const updated = await data<BoardView>(call(`posts/${post.id}`, { version: post.version, attachment_ids: [b.id] }, cookie, 'PATCH'));
    expect(updated.posts[0].attachments.map(file => file.id)).toEqual([b.id]);
  });
  it.each(['board', 'teacher', 'school'])('counts audio against the unchanged %s quota', async scope => {
    free('supabase'); const fetcher = storage(), view = await board(), db = await getDb();
    const first = await data<Attachment>(upload(view.board.id));
    const sum = scope === 'board' ? await db.one<{ bytes: number }>('SELECT SUM(bytes)::int AS bytes FROM attachments WHERE board_id=$1', [view.board.id]) : scope === 'teacher' ? await db.one<{ bytes: number }>('SELECT SUM(a.bytes)::int AS bytes FROM attachments a JOIN boards b ON b.id=a.board_id WHERE b.owner_id=$1', [teacher]) : await db.one<{ bytes: number }>('SELECT SUM(bytes)::int AS bytes FROM attachments');
    const limit = (scope === 'board' ? 100 : scope === 'teacher' ? 200 : 800) * 1024 ** 2;
    const quotaBoard = scope === 'board' ? view : await board(), quotaId = id();
    if (scope === 'school') { const otherOwner = id(); await db.run("INSERT INTO principals(id,role,display_name,created_at) VALUES($1,'teacher','합성 다른 교사',$2)", [otherOwner, now()]); await db.run('UPDATE boards SET owner_id=$1 WHERE id=$2', [otherOwner, quotaBoard.board.id]); }
    await db.run("INSERT INTO attachments(id,board_id,uploader_id,name,mime,bytes,storage_key,status,created_at) VALUES($1,$2,$3,'quota.png','image/png',$4,$5,'ready',$6)", [quotaId, quotaBoard.board.id, teacher, limit - Number(sum!.bytes) - first.bytes + 1, id(), now()]);
    try { const calls = fetcher.mock.calls.length; expect((await upload(view.board.id)).status).toBe(413); expect(fetcher).toHaveBeenCalledTimes(calls); }
    finally { await db.run('DELETE FROM attachments WHERE id=$1', [quotaId]); }
  });
  it('rolls back the audio reservation when Storage fails', async () => {
    free('supabase'); const view = await board(); vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    expect((await upload(view.board.id)).status).toBe(503);
    expect(await (await getDb()).all('SELECT id FROM attachments WHERE board_id=$1', [view.board.id])).toHaveLength(0);
  });
});
