/** Local classroom moderation hints; never persist or return the matched word itself. */
const words = [
  '씨발','시발','씨바','씨빨','시빨','씨팔','시팔','씹새','씹팔','씨방새','씨발놈','씨발년',
  '씨이발','시이발','병신','빙신','븅신','병씬','병싄','개새끼','개세끼','개색끼','개색기',
  '개새기','개쌔끼','개쎄끼','개자식','개년','개놈','씹년','씹놈','쌍년','쌍놈','썅년','썅놈',
  '미친놈','미친년','미친새끼','돌아이','또라이','지랄','지럴','좆','좃같','좃나','존나','졸라',
  '엿먹어','엿먹으','닥쳐','꺼져','뒤져','뒤질래','죽어버려','자살해','니애미','느금마','느그애미',
  '니애비','니미럴','애미없','애비없','호로새끼','후레자식','창녀','걸레년','한남충','한녀충',
  '틀딱','맘충','짱깨','쪽바리','깜둥이','홍어새끼','ㅅㅂ','ㅆㅂ','ㅂㅅ','ㅈㄹ','ㅈㄴ','ㄲㅈ','ㄷㅊ',
  'fuck','fuk','fck','motherfucker','shit','bullshit','bitch','bastard','asshole','arsehole',
  'dickhead','cockhead','cocksucker','dumbass','jackass','slut','whore','nigger','nigga','faggot','retard',
];
const safeCompounds = ['시발점','시발역','시발차','시발지','수박씨발라먹기','수박씨발라먹','씨발아','씨발달','씨발육','shitake','shiitake'];
const compact = (text: string) => text.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[\p{P}\p{S}\p{Z}\p{C}\s]/gu, '');
const collapse = (text: string) => text.replace(/([\p{L}\p{N}])\1+/gu, '$1');
const blocked = [...new Set(words.map(word => collapse(compact(word))))];
const allowed = safeCompounds.map(word => compact(word));
export function hasInappropriateWords(text: string): boolean {
  let normalized = compact(text);
  // Remove only known compounds before matching. A sentinel prevents joining their neighbours.
  for (const safe of allowed) normalized = normalized.replaceAll(safe, '\0');
  normalized = collapse(normalized);
  return blocked.some(word => normalized.includes(word));
}
