import { describe, expect, it } from 'vitest';
import { hasInappropriateWords } from '@server/common/word-filter';

describe('local word filter', () => {
  it.each(['씨발', '씨바', '돌아이', '또라이', '병신', '개새끼', '지랄', '니애미', '짱깨', '쪽바리', '한남충', 'FUCK', 'bullshit', 'bitch', 'faggot', 'nigger'])('flags inappropriate expression %s', word => {
    expect(hasInappropriateWords(`앞 문장 ${word} 뒤 문장`)).toBe(true);
  });
  it.each(['씨 발', '씨-발', '씨@발', '씨\u200b발', '씨씨씨발', '시이이발', '병-신', '병 신', '개 새 끼', 'ㅅㅂ', 'ㅅ ㅂ', 'ㅂ.ㅅ', 'ㅈㄹ', '씨-바', '씨씨바', '돌-아이', '돌아이야!', 'f.u.c.k', 'f u c k', 'ＦＵＣＫ', 'shiiiit'])('normalizes evasion %s', word => {
    expect(hasInappropriateWords(word)).toBe(true);
  });
  it.each(['시발점에서 시작합니다.', '열차의 시발역 안내', '수박씨발라먹기', '수박 씨 발라 먹기', '강낭콩 씨 발아 실험', '오늘의 수업은 즐거웠어요.', '우리 모둠의 발표를 들어 주세요.', 'class assignment and assistant', 'We classify the seashells.', '버섯 shiitake', ''])('allows ordinary text %s', text => {
    expect(hasInappropriateWords(text)).toBe(false);
  });
  it.each([
    '전기가 꺼져서 어두워졌다',
    '불이 꺼져 있다',
    '서랍을 뒤져 보았다',
    '가방을 뒤져서 찾았다',
    '5개년 계획',
    '경제개발 5개년',
    '돌아 이제 집에 가자',
    '조용히 해 닥쳐올 위험',
    '씨 바다',
    '개 년도',
    '실험을 마치자 전등이 꺼져 교실이 어두워졌다.',
    '자료를 뒤져 당시의 경제 정책을 조사했다.',
    '태풍이 닥쳐올 때를 대비해 대피 경로를 정했다.',
    '기후 변화로 닥쳐오는 위험을 조사했다.',
    '경제 개발 5개년 계획의 목표를 조사했다.',
    '민수 씨, 바다의 수온을 측정해 주세요.',
    '운동장을 돌아 이제 과학실로 이동하자.',
    '씨\t바다',
    '씨\u00a0바다',
    '돌아\n이제 집에 가자',
  ])('allows classroom sentences without joining unrelated words: %s', text => {
    expect(hasInappropriateWords(text)).toBe(false);
  });
  it('does not let a safe compound mask another inappropriate word', () => {
    expect(hasInappropriateWords('시발점 씨발')).toBe(true);
    expect(hasInappropriateWords('수박씨발라먹기 병신')).toBe(true);
  });
});
