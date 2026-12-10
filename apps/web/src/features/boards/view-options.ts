import { useState } from 'react';
import type { PostView } from '@contracts';

export const sortOptions = { manual: '직접 정렬', newest: '최신순', oldest: '오래된순', likes: '좋아요순' };
export const statusOptions = { all: '전체', pending: '승인 대기', hidden: '숨김', rejected: '반려' };
export type SortOption = keyof typeof sortOptions;
export type StatusOption = keyof typeof statusOptions;

export function useBoardOption<T extends string>(boardId: string, name: string, options: Record<T, string>, fallback: T) {
  const key = `moa:board:${boardId}:${name}`;
  const [value, setValue] = useState<T>(() => {
    try { const saved = window.sessionStorage.getItem(key); if (saved && Object.hasOwn(options, saved)) return saved as T; } catch { /* Storage can be blocked on shared devices. */ }
    return fallback;
  });
  return [value, (next: T) => { setValue(next); try { window.sessionStorage.setItem(key, next); } catch { /* Keep the in-memory preference. */ } }] as const;
}

export function sortPosts(posts: PostView[], sort: SortOption): PostView[] {
  if (sort === 'manual') return posts;
  return [...posts].sort((a, b) => sort === 'likes' ? b.likes - a.likes : (Date.parse(a.created_at) - Date.parse(b.created_at)) * (sort === 'newest' ? -1 : 1));
}
