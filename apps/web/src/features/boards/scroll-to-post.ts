export function scrollToPost(postId: string) {
  setTimeout(() => document.getElementById(`post-${postId}`)?.scrollIntoView({ block: 'center', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }), 0);
}
