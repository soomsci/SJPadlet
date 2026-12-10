import { describe, expect, it } from 'vitest';
import { hasInappropriateWords } from '@server/common/word-filter';

describe('local word filter', () => {
  it.each(['씨발', '병신', '개새끼', '지랄', '니애미', '짱깨', '쪽바리', '한남충', 'FUCK', 'bullshit', 'bitch', 'faggot', 'nigger'])('flags inappropriate expression %s', word => {
    expect(hasInappropriateWords(`앞 문장 ${word} 뒤 문장`)).toBe(true);
  });
  it.each(['씨 발', '씨@발', '씨\u200b발', '씨씨씨발', '시이이발', '병-신', 'ㅅ ㅂ', 'ㅂ.ㅅ', 'ㅈㄹ', 'f.u.c.k', 'f u c k', 'ＦＵＣＫ', 'shiiiit'])('normalizes evasion %s', word => {
    expect(hasInappropriateWords(word)).toBe(true);
  });
  it.each(['시발점에서 시작합니다.', '열차의 시발역 안내', '수박씨발라먹기', '수박 씨 발라 먹기', '강낭콩 씨 발아 실험', '오늘의 수업은 즐거웠어요.', '우리 모둠의 발표를 들어 주세요.', 'class assignment and assistant', 'We classify the seashells.', '버섯 shiitake', ''])('allows ordinary text %s', text => {
    expect(hasInappropriateWords(text)).toBe(false);
  });
  it('does not let a safe compound mask another inappropriate word', () => {
    expect(hasInappropriateWords('시발점 씨발')).toBe(true);
    expect(hasInappropriateWords('수박씨발라먹기 병신')).toBe(true);
  });
});
