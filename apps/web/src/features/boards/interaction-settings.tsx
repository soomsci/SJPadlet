import type { Board } from '@contracts';

export function InteractionSettings({form, onChange}: {form:Board;onChange:(board:Board)=>void}) {
  return <>
    <label className="field">반응 방식<select className="select" value={form.reaction_mode} onChange={event => onChange({...form, reaction_mode:event.target.value as Board['reaction_mode']})}>
      <option value="like">좋아요</option><option value="vote">찬성·반대 투표</option><option value="star">별점 (1–5)</option><option value="grade">교사 점수 (0–100)</option>
    </select><small>방식을 바꿔도 기존 반응은 보관됩니다. 점수는 선생님과 작성자만 볼 수 있어요.</small></label>
    <label className="boards-switch-row"><span><strong>부적절한 표현 거르기</strong><small>학생 글은 선생님 확인 후 공개하고, 댓글은 등록을 막아요.</small></span><input type="checkbox" role="switch" checked={form.word_filter} onChange={event => onChange({...form, word_filter:event.target.checked})}/></label>
  </>;
}
