import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { BOARD_TEMPLATES, type BoardView, type PostCreateResult, type PostView, type Principal } from '@contracts';
import { getDb, id, now, type Database } from '@db';
import { schema } from '../../packages/db/schema';
import { createAnonymousSession } from '@server/auth';
import { getBoardView } from '@server/boards';
import { schoolSnapshot, mergeSchoolSnapshot, validateSnapshot } from '@server/operations/snapshot';
import { snapshot } from '../../packages/db/backup';
import { dispatch } from '@server/dispatch';

type Actor = {principal:Principal;cookie:string};
let db:Database, teacher:Actor, student:Actor, other:Actor, boardId:string, sectionId:string;
async function request(path:string, method='GET', data?:unknown, actor=teacher, status=200, key?:string) {
  const response = await dispatch(new Request(`http://localhost:3000/api/${path}`, {method, headers:{cookie:actor.cookie, origin:'http://localhost:3000','Content-Type':'application/json', ...(key ? {'Idempotency-Key':key} : {})}, ...(data === undefined ? {} : {body:JSON.stringify(data)})}), path.split('/'));
  expect(response.status).toBe(status);
  return response;
}
async function call<T=BoardView>(path:string, method='GET', data?:unknown, actor=teacher, status=200, key?:string):Promise<T> {
  return (await (await request(path,method,data,actor,status,key)).json()).data;
}
const read = (actor=teacher) => getBoardView(actor.principal,boardId);
async function settings(data:object) {const view=await read(); return call(`boards/${boardId}`,'PATCH',{version:view.board.version,...data});}
async function post(data:object={}, actor=student, key?:string) {return call<PostCreateResult>(`boards/${boardId}/posts`,'POST',{title:'합성 질문',body:'합성 내용',section_id:sectionId,...data},actor,201,key);}
async function react(postId:string,value?:number,actor=student,key?:string) {
  const current=(await read(actor)).posts.find(post=>post.id===postId)!;
  return call(`posts/${postId}/reaction`,'PUT',{version:current.version,...(value === undefined ? {} : {value})},actor,200,key);
}
async function grade(postId:string,value:number,actor=teacher,status=200,key?:string) {
  const current=(await read()).posts.find(post=>post.id===postId)!;
  return call(`posts/${postId}/grade`,'PUT',{version:current.version,value},actor,status,key);
}
beforeAll(async()=>{db=await getDb();});
beforeEach(async()=>{
  const principal:Principal={id:id(),role:'teacher',display_name:'합성 교사',email:`${id()}@samjeong.ms.kr`,disabled_at:null,provider_subject:id(),created_at:now()};
  await db.run('INSERT INTO principals(id,role,display_name,email,provider_subject,created_at) VALUES($1,$2,$3,$4,$5,$6)',[principal.id,principal.role,principal.display_name,principal.email,principal.provider_subject,principal.created_at]);
  const token=randomBytes(32).toString('base64url'); teacher={principal,cookie:`samjeong_session=${token}`};
  await db.run('INSERT INTO sessions(id,principal_id,token_hash,expires_at,created_at) VALUES($1,$2,$3,$4,$5)',[id(),principal.id,createHash('sha256').update(token).digest('hex'),new Date(Date.now()+3600000).toISOString(),now()]);
  student=await createAnonymousSession('합성 학생'); other=await createAnonymousSession('합성 동료');
  const created=await call('boards','POST',{title:'합성 배치 2'},teacher,201); boardId=created.board.id;sectionId=created.sections[0].id;
  await settings({state:'open'});
  const share=id();
  await db.run("INSERT INTO share_links(id,board_id,target_type,target_id,scope,token_hash,code_hash,expires_at,created_at) VALUES($1,$2,'board',$2,'write',$3,$4,$5,$6)",[share,boardId,id(),id(),new Date(Date.now()+3600000).toISOString(),now()]);
  for(const actor of [student,other]) await db.run('INSERT INTO participations(id,principal_id,board_id,share_id,share_version,created_at) VALUES($1,$2,$3,$4,1,$5)',[id(),actor.principal.id,boardId,share,now()]);
});

describe('formats and templates',()=>{
  it('accepts timeline/table in CREATE and PATCH without changing posts, and rejects unknown formats',async()=>{
    const created=await post();
    for(const format of ['timeline','table']) {
      const view=await settings({format}); expect(view.board.format).toBe(format);expect(view.posts[0].id).toBe(created.post_id);
      expect((await call('boards','POST',{title:'합성 형식',format},teacher,201)).board.format).toBe(format);
    }
    await expect(db.run("UPDATE boards SET format='invalid' WHERE id=$1",[boardId])).rejects.toThrow(/check constraint/);
  });
  it('reapplies schema idempotently to fresh and upgraded PGlite databases',async()=>{
    const local=new PGlite();
    try {await local.exec(schema);await local.exec(schema); const columns=await local.query("SELECT column_name FROM information_schema.columns WHERE table_name='boards'");expect(columns.rows).toContainEqual({column_name:'word_filter'});}
    finally {await local.close();}
  });
  it.each(BOARD_TEMPLATES.map(template=>[template.id,template] as const))('creates %s sections in template order',async(_id,template)=>{
    const view=await call('boards','POST',{template:template.id},teacher,201);
    expect(view.sections.map(section=>section.title)).toEqual(template.sections);
    expect(view.sections.map(section=>section.rank)).toEqual(template.sections.map((_,index)=>index*100));
    expect(view.board).toMatchObject({title:template.title,format:template.format,moderation:template.moderation,allow_comments:template.allow_comments,reaction_mode:template.reaction_mode});
  });
  it('honours explicit template overrides and rejects unknown template IDs',async()=>{
    const view=await call('boards','POST',{template:'questions',title:'우리 질문',description:'직접 안내',format:'timeline',moderation:false,allow_comments:false,reaction_mode:'star'},teacher,201);
    expect(view.board).toMatchObject({title:'우리 질문',description:'직접 안내',format:'timeline',moderation:false,allow_comments:false,reaction_mode:'star'});
    await request('boards','POST',{title:'invalid',template:'unknown'},teacher,400);
  });
});
describe('reaction modes and private grading',()=>{
  it('toggles like and rejects values outside its range',async()=>{
    const {post_id}=await post();
    expect((await react(post_id,1)).posts[0].reactions).toEqual({mode:'like',count:1,mine:1});
    expect((await react(post_id,1)).posts[0].reactions).toEqual({mode:'like',count:0,mine:null});
    await request(`posts/${post_id}/reaction`,'PUT',{version:(await read()).posts[0].version,value:-1},student,400);
  });
  it('counts vote up/down, changes a selection and removes the same vote',async()=>{
    await settings({reaction_mode:'vote'}); const {post_id}=await post();
    await react(post_id,1);await react(post_id,-1,other);
    expect((await read()).posts[0].reactions).toMatchObject({count:2,up:1,down:1});
    expect((await react(post_id,-1)).posts[0].reactions).toMatchObject({count:2,up:0,down:2,mine:-1});
    expect((await react(post_id,-1)).posts[0].reactions).toMatchObject({count:1,up:0,down:1,mine:null});
    await request(`posts/${post_id}/reaction`,'PUT',{version:(await read()).posts[0].version,value:0},student,400);
  });
  it('validates stars, computes one-decimal averages, and clears a selection',async()=>{
    await settings({reaction_mode:'star'});const {post_id}=await post();
    for(const value of [0,6,2.5]) await request(`posts/${post_id}/reaction`,'PUT',{version:1,value},student,400);
    await react(post_id,4);await react(post_id,5,other);await react(post_id,1,teacher);
    expect((await read(student)).posts[0].reactions).toMatchObject({average:3.3,count:3,mine:4});
    await react(post_id,4);expect((await read(student)).posts[0].reactions).toMatchObject({average:3.3,count:3,mine:4});
    await react(post_id,undefined);expect((await read()).posts[0].reactions).toMatchObject({average:3,count:2});
  });
  it('keeps rows and counts only valid values when switching mode',async()=>{
    await settings({reaction_mode:'vote'});const {post_id}=await post();await react(post_id,-1);await react(post_id,1,other);
    expect((await settings({reaction_mode:'like'})).posts[0].reactions).toMatchObject({count:1});
    await settings({reaction_mode:'star'});await react(post_id,5);
    expect((await settings({reaction_mode:'vote'})).posts[0].reactions).toMatchObject({count:1,up:1,down:0});
    expect((await settings({reaction_mode:'star'})).posts[0].reactions).toMatchObject({count:2,average:3});
    expect(await db.all('SELECT value FROM reactions WHERE post_id=$1 ORDER BY value',[post_id])).toEqual([{value:1},{value:5}]);
    const starCsv=await (await request(`boards/${boardId}/export`)).text();expect(starCsv).toContain('별점 3.0 · 2명');
    await settings({reaction_mode:'vote'});const voteCsv=await (await request(`boards/${boardId}/export`)).text();expect(voteCsv).toContain('찬성 1 · 반대 0');
  });
  it('deduplicates reaction retries, rejects changed payloads and stale versions',async()=>{
    const {post_id}=await post();const payload={value:1,version:1};
    await request(`posts/${post_id}/reaction`,'PUT',{value:1},student,400);
    await request(`posts/${post_id}/reaction`,'PUT',{liked:true},student,400);
    await call(`posts/${post_id}/reaction`,'PUT',payload,student,200,'reaction-retry-01');
    await call(`posts/${post_id}/reaction`,'PUT',payload,student,200,'reaction-retry-01');
    expect((await read()).posts[0].reactions.count).toBe(1);
    await request(`posts/${post_id}/reaction`,'PUT',{value:1,version:2},student,409,'reaction-retry-01');
    await request(`posts/${post_id}/reaction`,'PUT',payload,student,409);
    expect(await db.all("SELECT action FROM audit_events WHERE target_id=$1 AND action='post.reaction'",[post_id])).toHaveLength(1);
  });
  it('requires managers for grades, validates range and never stores grades as reactions',async()=>{
    await settings({reaction_mode:'grade'});const {post_id}=await post();
    await grade(post_id,95,student,403);for(const value of [-1,101,1.5]) await grade(post_id,value,teacher,400);
    const view=await grade(post_id,0);expect(view.posts[0].grade).toBe(0);
    await request(`posts/${post_id}/reaction`,'PUT',{version:view.posts[0].version,value:1},student,403);
    expect(await db.all('SELECT * FROM reactions WHERE post_id=$1',[post_id])).toHaveLength(0);
    expect(await db.all("SELECT action FROM audit_events WHERE target_id=$1 AND action='post.grade'",[post_id])).toHaveLength(1);
  });
  it('exposes grades only to managers and the author on board, post and realtime refetch paths',async()=>{
    await settings({reaction_mode:'grade'});const {post_id}=await post();await grade(post_id,93);
    expect((await read()).posts[0].grade).toBe(93); expect((await read(student)).posts[0].grade).toBe(93);
    expect((await read(other)).posts[0]).not.toHaveProperty('grade');
    expect(await call<PostView>(`posts/${post_id}`,'GET',undefined,other)).not.toHaveProperty('grade');
    expect((await call<PostView[]>(`boards/${boardId}/posts`,'GET',undefined,other))[0]).not.toHaveProperty('grade');
    // Realtime sends invalidations; clients use exactly this permission-filtered GET again.
    expect((await call(`boards/${boardId}`,'GET',undefined,other)).posts[0]).not.toHaveProperty('grade');
    const events=await db.all<{event_type:string}>('SELECT event_type FROM outbox_events WHERE board_id=$1',[boardId]);expect(events.at(-1)?.event_type).toBe('grade');
    await request(`boards/${boardId}/activity`,'GET',undefined,other,403);
    for(const actor of [student,other]) await request(`boards/${boardId}/export`,'GET',undefined,actor,403);
    const csv=await (await request(`boards/${boardId}/export`)).text();expect(csv).toContain('"점수"');expect(csv).toContain('"93"');
  });
  it('deduplicates grade writes, rejects stale versions and supports deletion',async()=>{
    await settings({reaction_mode:'grade'});const {post_id}=await post();
    const payload={version:1,value:80};await call(`posts/${post_id}/grade`,'PUT',payload,teacher,200,'grade-retry-01');
    await call(`posts/${post_id}/grade`,'PUT',payload,teacher,200,'grade-retry-01');
    await request(`posts/${post_id}/grade`,'PUT',payload,teacher,409);
    const version=(await read()).posts[0].version;
    await request(`posts/${post_id}/grade`,'DELETE',{version},student,403);
    const view=await call(`posts/${post_id}/grade`,'DELETE',{version},teacher,200,'grade-delete-01'); expect(view.posts[0].grade).toBeNull();
    await call(`posts/${post_id}/grade`,'DELETE',{version},teacher,200,'grade-delete-01');
    expect((await read(other)).posts[0]).not.toHaveProperty('grade');
  });
  it('fetches grades once for all eligible visible posts without a read lock',async()=>{
    await settings({reaction_mode:'grade'});
    for (let index=0;index<4;index++) {const created=await post({title:`합성 점수 ${index}`});await grade(created.post_id,80+index);}
    const sql:string[]=[], global=globalThis as {samjeongDb?:Promise<Database>}, saved=global.samjeongDb;
    const counted:Database={all:(query,params)=>{sql.push(query);return db.all(query,params);},one:(query,params)=>{sql.push(query);return db.one(query,params);},run:(query,params)=>db.run(query,params),transaction:fn=>db.transaction(fn)};
    global.samjeongDb=Promise.resolve(counted);
    try {
      expect((await read(student)).posts.map(post=>post.grade)).toEqual([80,81,82,83]);
      expect(sql.filter(query=>query.includes('FROM post_grades'))).toHaveLength(1);
      expect(sql.some(query=>query.includes('FOR UPDATE'))).toBe(false);
      sql.length=0;await read(other);expect(sql.filter(query=>query.includes('FROM post_grades'))).toHaveLength(0);
    } finally {global.samjeongDb=saved;}
  });
  it('keeps grades in backups and restores them while accepting older archives',async()=>{
    await settings({reaction_mode:'grade'});const {post_id}=await post();await grade(post_id,88);
    const school=await schoolSnapshot(db), raw=await snapshot(db);
    expect(school.tables.post_grades.find(row=>row.post_id===post_id)?.value).toBe(88);
    expect(raw.tables.post_grades.find(row=>row.post_id===post_id)?.value).toBe(88);
    // A small synthetic archive exercises the same merge as admin recovery without touching other boards.
    const minimal={...school,tables:Object.fromEntries(Object.keys(school.tables).map(table=>[table,[]]))} as typeof school;
    minimal.tables.principals=school.tables.principals.filter(row=>[teacher.principal.id,student.principal.id].includes(String(row.id)));
    minimal.tables.boards=school.tables.boards.filter(row=>row.id===boardId);
    minimal.tables.sections=school.tables.sections.filter(row=>row.board_id===boardId);
    minimal.tables.posts=school.tables.posts.filter(row=>row.id===post_id);
    minimal.tables.post_grades=school.tables.post_grades.filter(row=>row.post_id===post_id);
    await db.run("UPDATE principals SET role='admin' WHERE id=$1",[teacher.principal.id]);
    await db.run('UPDATE post_grades SET value=10 WHERE post_id=$1',[post_id]);
    await mergeSchoolSnapshot(db,minimal,teacher.principal.id);
    expect((await db.one<{value:number}>('SELECT value FROM post_grades WHERE post_id=$1',[post_id]))?.value).toBe(88);
    const legacy=structuredClone(minimal);delete legacy.tables.post_grades;
    expect(validateSnapshot(legacy).tables.post_grades).toEqual([]);
    await mergeSchoolSnapshot(db,legacy,teacher.principal.id);
    expect((await db.one<{value:number}>('SELECT value FROM post_grades WHERE post_id=$1',[post_id]))?.value).toBe(88);
  });
  it('enforces reaction off and manager-only settings and preserves grades across modes',async()=>{
    await settings({reaction_mode:'grade'});const {post_id}=await post();await grade(post_id,87);
    await settings({reaction_mode:'like'});expect((await read()).posts[0]).not.toHaveProperty('grade');
    expect((await settings({reaction_mode:'grade'})).posts[0].grade).toBe(87);
    const view=await settings({allow_reactions:false});await grade(post_id,40,teacher,403);
    await request(`boards/${boardId}`,'PATCH',{version:view.board.version,reaction_mode:'like',word_filter:false},student,403);
    await settings({reaction_mode:'vote'});await request(`posts/${post_id}/reaction`,'PUT',{value:1,version:(await read()).posts[0].version},student,403);
  });
});
describe('expression moderation',()=>{
  it.each([{title:'씨 발'}, {body:'ㅂㅅ'}, {link:'https://example.invalid/fuck'}])('holds filtered post fields %j without moderation',async(data)=>{
    const result=await post(data,student,'filtered-retry-01'); expect(result.filtered).toBe(true);
    expect(result.view.posts[0]).toMatchObject({status:'pending',filtered:true});expect(result.view.posts[0]).not.toHaveProperty('filter_reason');
    expect((await post(data,student,'filtered-retry-01')).filtered).toBe(true);
    expect((await read(other)).posts).toHaveLength(0);expect((await read()).posts[0].filter_reason).toBe('word_filter');
    expect(await db.all("SELECT action FROM audit_events WHERE target_id=$1 AND action='post.filtered'",[result.post_id])).toHaveLength(1);
    const approved=await call(`posts/${result.post_id}/moderation`,'POST',{version:1,status:'published'});expect(approved.posts[0].filter_reason).toBeNull();
    const peer=(await read(other)).posts[0];expect(peer.status).toBe('published');expect(peer).not.toHaveProperty('filter_reason');expect(peer).not.toHaveProperty('filtered');
  });
  it('rechecks edits and clears the reason on bulk teacher approval',async()=>{
    const {post_id}=await post(); const edited=await call(`posts/${post_id}`,'PATCH',{version:1,body:'병!신'},student);
    expect(edited.filtered).toBe(true);expect((await read(other)).posts).toHaveLength(0);
    await settings({moderation:true});const view=await settings({moderation:false,publish_pending:true});
    expect(view.posts[0]).toMatchObject({status:'published',filter_reason:null});
  });
  it('rejects inappropriate comments with the specified error and lets ordinary comments through',async()=>{
    const {post_id}=await post();const response=await request(`posts/${post_id}/comments`,'POST',{body:'ㅈ ㄹ'},student,400);
    expect((await response.json()).error).toMatchObject({code:'INAPPROPRIATE',message:'부적절한 표현이 있어 댓글을 올릴 수 없습니다.'});
    await call(`posts/${post_id}/comments`,'POST',{body:'시발점에 대해 설명해주세요.'},student);
    expect((await read()).posts[0].comments).toHaveLength(1);
  });
  it('supports disabling the filter, bypasses managers, and never filters drafts',async()=>{
    const teacherPost=await post({title:'씨발'},teacher);expect(teacherPost.view.posts[0].status).toBe('published');
    await call(`posts/${teacherPost.post_id}/comments`,'POST',{body:'병신'},teacher);
    await settings({word_filter:false});const allowed=await post({body:'fuck'});expect(allowed.filtered).toBe(false);expect(allowed.view.posts.find(p=>p.id===allowed.post_id)?.status).toBe('published');
    await call(`posts/${allowed.post_id}/comments`,'POST',{body:'fuck'},student);
    await settings({word_filter:true});const draftId=crypto.randomUUID();
    const draft=await call<{body:string}>(`boards/${boardId}/drafts/${draftId}`,'PUT',{version:0,body:'씨발',section_id:sectionId},student);expect(draft.body).toBe('씨발');
    expect((await read()).posts).toHaveLength(2);
  });
});
