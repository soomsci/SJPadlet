import { gradeDeleteInput, gradeInput, reactionInput, type Post, type Principal } from '@contracts';
import { audit, emit, now, type Database } from '@db';
import { fail, input } from '@server/common/http';
import { boardAccess, canReadPost, canWritePost } from '@server/policy';

/** Shared lock/access/version/replay boundary for reactions and confidential teacher grades. */
export async function changePostInteraction(req: Request, db: Database, actor: Principal, original: Post, kind: 'reaction'|'grade') {
  const data: {version:number;value?:number;liked?:boolean} = kind === 'reaction' ? await input(req, reactionInput) : req.method === 'PUT' ? await input(req, gradeInput) : await input(req, gradeDeleteInput);
  const retry = req.headers.get('idempotency-key');
  if (retry && !/^[a-zA-Z0-9_-]{8,128}$/.test(retry)) fail(400, 'INVALID_INPUT', '올바른 재시도 키가 필요합니다.');
  const key = retry ? `${kind}:${original.id}:${retry}` : null;
  const fingerprint = JSON.stringify({ method: req.method, ...data });
  await db.transaction(async tx => {
    await tx.one('SELECT id FROM boards WHERE id=$1 FOR UPDATE', [original.board_id]);
    const access = await boardAccess(tx, actor, original.board_id);
    if (kind === 'grade' && !access.can_manage) fail(403, 'FORBIDDEN', '점수는 선생님만 입력할 수 있습니다.');
    const post = await tx.one<Post>('SELECT * FROM posts WHERE id=$1 FOR UPDATE', [original.id]);
    if (!post || !canReadPost(access, actor, post) || post.status === 'deleted') fail(404, 'NOT_FOUND', '글을 찾을 수 없습니다.');
    if (!access.can_write || !canWritePost(access, actor, post)) fail(403, 'FORBIDDEN', '이 글에는 반응 권한이 없습니다.');
    if (!access.board.allow_reactions) fail(403, 'FORBIDDEN', '반응이 꺼져 있습니다.');
    if (key) {
      const prior = await tx.one<{ result_id:string }>('SELECT result_id FROM idempotency WHERE principal_id=$1 AND key=$2', [actor.id, key]);
      if (prior) {
        if (prior.result_id !== fingerprint) fail(409, 'CONFLICT', '같은 재시도 키로 다른 반응을 보낼 수 없습니다.');
        return;
      }
    }
    if (post.version !== data.version) fail(409, 'CONFLICT', '다른 변경이 있습니다. 새로고침 후 다시 시도해주세요.');
    const mode = access.board.reaction_mode;
    if (kind === 'grade') {
      if (mode !== 'grade') fail(400, 'INVALID_INPUT', '점수 모드에서만 점수를 입력할 수 있습니다.');
      if (req.method === 'DELETE') await tx.run('DELETE FROM post_grades WHERE post_id=$1', [post.id]);
      else await tx.run('INSERT INTO post_grades(post_id,grader_id,value,updated_at) VALUES($1,$2,$3,$4) ON CONFLICT(post_id) DO UPDATE SET grader_id=EXCLUDED.grader_id,value=EXCLUDED.value,updated_at=EXCLUDED.updated_at', [post.id, actor.id, data.value, now()]);
    } else {
      if (mode === 'grade') fail(403, 'FORBIDDEN', '점수는 선생님이 점수 입력으로 저장합니다.');
      const liked = data.liked;
      if (liked !== undefined && mode !== 'like') fail(400, 'INVALID_INPUT', '현재 반응 방식에 맞는 값을 보내주세요.');
      const value = data.value ?? (mode === 'like' ? 1 : undefined);
      // Omitted star/vote value explicitly removes the current selection. Like toggles value 1.
      if (value !== undefined && !(mode === 'like' ? value === 1 : mode === 'vote' ? value === 1 || value === -1 : value >= 1 && value <= 5)) fail(400, 'INVALID_INPUT', '현재 반응 방식의 범위를 확인해주세요.');
      const current = await tx.one<{value:number}>('SELECT value FROM reactions WHERE post_id=$1 AND principal_id=$2', [post.id, actor.id]);
      const remove = liked === false || (liked === undefined && (value === undefined || (mode !== 'star' && current?.value === value)));
      if (remove) await tx.run('DELETE FROM reactions WHERE post_id=$1 AND principal_id=$2', [post.id, actor.id]);
      else await tx.run('INSERT INTO reactions(post_id,principal_id,value) VALUES($1,$2,$3) ON CONFLICT(post_id,principal_id) DO UPDATE SET value=EXCLUDED.value', [post.id, actor.id, value]);
    }
    // Every mutation is versioned. An idempotency key makes retries safe even after the version advances.
    await tx.run('UPDATE posts SET version=version+1 WHERE id=$1', [post.id]);
    await tx.run('UPDATE boards SET version=version+1,updated_at=$2 WHERE id=$1', [post.board_id, now()]);
    if (key) await tx.run('INSERT INTO idempotency(principal_id,key,result_id,created_at) VALUES($1,$2,$3,$4)', [actor.id, key, fingerprint, now()]);
    await emit(tx, post.board_id, kind);
    await audit(tx, actor.id, kind === 'grade' ? 'post.grade' : 'post.reaction', post.id, post.board_id);
  });
}
