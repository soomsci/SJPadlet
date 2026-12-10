import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile, readdir } from 'node:fs/promises';
const db = new PGlite();
const appliedMigrations: string[] = [];
beforeAll(async () => {
  // Provider-owned schemas/functions are stubbed, while PostgreSQL runs the
  // actual generated application migration and enforces its grants and RLS.
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;
    CREATE SCHEMA auth; CREATE SCHEMA realtime; CREATE SCHEMA storage;
    CREATE TABLE realtime.messages(topic text, extension text, payload jsonb);
    CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE storage.objects(id text PRIMARY KEY);
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('realtime.topic',true) $$;
    CREATE FUNCTION realtime.send(payload jsonb,event text,topic text,private boolean) RETURNS void LANGUAGE sql AS $$ INSERT INTO realtime.messages VALUES(topic,'broadcast',payload) $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;
    ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
  `);
  const folder = new URL('../../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(folder)).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, folder), 'utf8'));
    appliedMigrations.push(file);
  }
  // New version is also safe on an already upgraded database. The production runner applies by checksum once.
  await db.exec(await readFile(new URL('202612100001_padlet_gap.sql', folder), 'utf8'));
});
afterAll(async () => { await db.close(); });
async function asClient(role: 'anon' | 'authenticated', fn: () => Promise<void>) {
  await db.exec('SET ROLE ' + role);
  try { await fn(); } finally { await db.exec('RESET ROLE'); }
}
describe('Supabase client access isolation', () => {
  it('applies all three gap migrations in order and retains both expanded CHECK constraints', async () => {
    expect(appliedMigrations.filter(name => name.startsWith('20261210'))).toEqual([
      '202612100001_padlet_gap.sql', '202612100002_group_shares.sql', '202612100003_audio_attachments.sql',
    ]);
    const constraints = (await db.query<{conname:string;definition:string}>("SELECT conname,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname IN ('boards_format_check','share_links_target_type_check')")).rows;
    expect(constraints.find(row => row.conname === 'boards_format_check')?.definition).toMatch(/timeline.*table/);
    expect(constraints.find(row => row.conname === 'share_links_target_type_check')?.definition).toContain('group');
    expect((await db.query("SELECT column_name FROM information_schema.columns WHERE table_name='boards'")).rows).toEqual(expect.arrayContaining([{column_name:'reaction_mode'}, {column_name:'word_filter'}]));
    expect((await db.query("SELECT column_name FROM information_schema.columns WHERE table_name='reactions'")).rows).toContainEqual({column_name:'value'});
    expect((await db.query("SELECT column_name FROM information_schema.columns WHERE table_name='posts'")).rows).toContainEqual({column_name:'filter_reason'});
  });
  it('does not allow direct application table reads or writes with browser roles', async () => {
    for (const role of ['anon','authenticated'] as const) await asClient(role, async () => {
      for (const table of ['principals','sessions','share_links','posts','attachments','outbox_events','post_grades']) {
        await expect(db.query('SELECT * FROM public.' + table)).rejects.toThrow(/permission denied/);
        await expect(db.query('DELETE FROM public.' + table)).rejects.toThrow(/permission denied/);
      }
    });
  });
  it('enables grade RLS and keeps the security template in sync', async () => {
    expect((await db.query<{relrowsecurity:boolean}>("SELECT relrowsecurity FROM pg_class WHERE relname='post_grades'")).rows[0].relrowsecurity).toBe(true);
    expect(await readFile(new URL('../../supabase/security.sql',import.meta.url),'utf8')).toContain("'post_grades'");
  });
  it('adds audio to the private image bucket without changing either bucket limit', async () => {
    expect((await db.query<{public:boolean;file_size_limit:number;allowed_mime_types:string[]}>("SELECT * FROM storage.buckets WHERE id='classroom-images'")).rows[0]).toMatchObject({public:false,file_size_limit:1048576,allowed_mime_types:['image/jpeg','image/png','image/webp','audio/webm','audio/ogg','audio/mp4']});
    expect((await db.query("SELECT public,file_size_limit FROM storage.buckets WHERE id='school-backups'")).rows[0]).toMatchObject({public:false,file_size_limit:12582912});
    expect((await db.query("SELECT * FROM pg_policies WHERE schemaname='storage' AND tablename='objects'")).rows).toHaveLength(0);
  });
  it('mirrors the one-audio-per-post constraint and is safe to reapply', async () => {
    const migration = await readFile(new URL('../../supabase/migrations/202612100003_audio_attachments.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    expect((await db.query("SELECT indexdef FROM pg_indexes WHERE indexname='attachments_one_audio_per_post_idx'")).rows).toEqual([expect.objectContaining({indexdef:expect.stringContaining('UNIQUE INDEX')})]);
  });
  it('publishes only empty invalidation messages and restricts subscriptions to the signed topic', async () => {
    await db.query("INSERT INTO outbox_events(board_id,event_type,created_at) VALUES('board-a','changed','2026-10-12')");
    await db.query("INSERT INTO outbox_events(board_id,event_type,created_at) VALUES('board-b','changed','2026-10-12')");
    expect((await db.query('SELECT payload FROM realtime.messages')).rows).toEqual([{payload:{}},{payload:{}}]);
    await db.query("SELECT set_config('realtime.topic','moa:board:board-a',false)");
    await db.query("SELECT set_config('request.jwt.claims',$1,false)", [JSON.stringify({moa_capability:'realtime-only',moa_topic:'moa:board:board-a'})]);
    await asClient('authenticated', async () => {
      expect((await db.query('SELECT topic,payload FROM realtime.messages')).rows).toEqual([{topic:'moa:board:board-a',payload:{}}]);
      await expect(db.query("INSERT INTO realtime.messages VALUES('moa:board:board-a','broadcast','{}')")).rejects.toThrow(/permission denied/);
    });
    await db.query("SELECT set_config('realtime.topic','moa:board:board-b',false)");
    await asClient('authenticated', async () => { expect((await db.query('SELECT * FROM realtime.messages')).rows).toHaveLength(0); });
    await db.query("SELECT set_config('request.jwt.claims','{}',false)");
    await asClient('authenticated', async () => { expect((await db.query('SELECT * FROM realtime.messages')).rows).toHaveLength(0); });
  });
});
