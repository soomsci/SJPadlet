import { expect, it } from 'vitest';
import { parseLinkPreview } from '../../apps/web/src/features/boards/link-embed';

it.each([
  'https://youtube.com/watch?v=Abc123_-xyz', 'https://www.youtube.com/watch?v=Abc123_-xyz',
  'http://youtu.be/Abc123_-xyz', 'https://youtube.com/shorts/Abc123_-xyz', 'https://youtube.com/embed/Abc123_-xyz',
])('embeds a validated YouTube ID: %s', link => {
  expect(parseLinkPreview(link)?.embed?.src).toBe('https://www.youtube-nocookie.com/embed/Abc123_-xyz');
});
it.each([['start=90', 90], ['t=90', 90], ['t=1m30s', 90], ['t=1h2m3s', 3723], ['start=0&t=10', 0], ['start=bad&t=20s', 20]])('preserves video time %s', (query, time) => {
  expect(parseLinkPreview(`https://youtu.be/Abc123_-xyz?${query}`)?.embed?.src).toBe(`https://www.youtube-nocookie.com/embed/Abc123_-xyz?start=${time}`);
});
it.each(['t=-1', 'start=1.5', 't=1minute', 'start=9007199254740992'])('ignores invalid time %s', query => {
  expect(parseLinkPreview(`https://youtu.be/Abc123_-xyz?${query}`)?.embed?.src).toBe('https://www.youtube-nocookie.com/embed/Abc123_-xyz');
});
it.each(['document', 'presentation', 'spreadsheets', 'drawings', 'forms'])('embeds Google %s using a canonical preview', kind => {
  expect(parseLinkPreview(`http://docs.google.com/${kind}/d/aB1_-23/edit?usp=sharing`)?.embed?.src).toBe(`https://docs.google.com/${kind}/d/aB1_-23/${kind === 'forms' ? 'viewform?embedded=true' : 'preview'}`);
});
it('embeds a Drive file', () => expect(parseLinkPreview('https://drive.google.com/file/d/aB1_-23/view?usp=sharing')?.embed?.src).toBe('https://drive.google.com/file/d/aB1_-23/preview'));
it('preserves the public Forms d/e path', () => expect(parseLinkPreview('https://docs.google.com/forms/d/e/published_ID/viewform')?.embed?.src).toBe('https://docs.google.com/forms/d/e/published_ID/viewform?embedded=true'));
it.each([
  'https://youtube.com.evil.com/watch?v=Abc123_-xyz', 'https://youtu.be.evil.com/Abc123_-xyz',
  'https://docs.google.com.evil.com/document/d/id/edit', 'https://drive.google.com.evil.com/file/d/id/view',
  'https://evilyoutube.com/watch?v=Abc123_-xyz', 'https://youtube.com/watch?v=short',
  'https://youtu.be/Abc123_-xyz1', 'https://youtu.be/Abc123_!xyz', 'https://youtube.com/embed/Abc123_-xyz/extra',
  'https://docs.google.com/document/d/a%20b/edit', 'https://docs.google.com/document/d//edit',
  'https://docs.google.com/forms/d/e/a%20b/viewform',
  'https://drive.google.com/file/d/a.b/view', 'https://youtube.com:444/watch?v=Abc123_-xyz',
  'https://user:password@youtube.com/watch?v=Abc123_-xyz', 'https://example.org/resource',
])('keeps unrecognized or invalid embed URLs as ordinary links: %s', link => {
  const parsed = parseLinkPreview(link);
  expect(parsed?.embed).toBeUndefined(); expect(parsed?.href).toBe(new URL(link).href);
});
it.each(['not a URL', '/relative', 'javascript:alert(1)', 'data:text/html,hello', 'ftp://youtube.com/watch?v=Abc123_-xyz'])('rejects unsafe/non-http URLs: %s', link => expect(parseLinkPreview(link)).toBeNull());
