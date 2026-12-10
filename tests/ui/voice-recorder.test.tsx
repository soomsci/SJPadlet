// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PostDraft } from '@contracts';
import { api } from '@ui';
import { DraftCompose } from '@features/boards/draft-compose';
import { VoiceRecorder } from '@features/boards/voice-recorder';
import { BoardWorkspace } from '@features/boards';
import { Presentation } from '@features/boards/presentation';
import { boardFixture } from './board-fixture';

vi.mock('@ui', async original => ({ ...await original<typeof import('@ui')>(), api: vi.fn() }));
vi.mock('@features/uploads', () => ({ compressClassroomImage: vi.fn(async (file: File) => file) }));
const mockedApi = vi.mocked(api);
class Recorder {
  static isTypeSupported = vi.fn((type: string) => type === 'audio/webm;codecs=opus');
  static instances: Recorder[] = [];
  state = 'inactive'; mimeType: string;
  ondataavailable?: (event: { data: Blob }) => void;
  onstop?: () => void;
  onerror?: () => void;
  constructor(_stream: MediaStream, public options: MediaRecorderOptions) { this.mimeType = options.mimeType!; Recorder.instances.push(this); }
  start = vi.fn(() => { this.state = 'recording'; });
  stop = vi.fn(() => {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: this.mimeType }) });
    this.onstop?.();
  });
}
const stopTrack = vi.fn(), getUserMedia = vi.fn(), createURL = vi.fn(), revokeURL = vi.fn();
const audio = { id: 'synthetic-audio', name: '음성 녹음.webm', mime: 'audio/webm', bytes: 64, status: 'ready' as const };
function compose(props = {}) { return render(<DraftCompose view={boardFixture} onClose={vi.fn()} onSaved={vi.fn()} onMinimize={vi.fn()} {...props} />); }
async function startRecording() {
  // The button is present while the compose dialog is still loading its upload policy.
  await waitFor(() => expect(screen.getByRole('button', { name: '음성 녹음' })).toHaveProperty('disabled', false));
  fireEvent.click(screen.getByRole('button', { name: '음성 녹음' }));
}
async function record() {
  await startRecording();
  await screen.findByRole('button', { name: '녹음 정지' });
}
beforeEach(() => {
  Recorder.instances = []; Recorder.isTypeSupported.mockReset().mockImplementation(type => type === 'audio/webm;codecs=opus');
  stopTrack.mockReset(); getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
  createURL.mockReset().mockReturnValue('blob:synthetic-audio'); revokeURL.mockReset();
  vi.stubGlobal('MediaRecorder', Recorder); vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia } }));
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: createURL, revokeObjectURL: revokeURL }));
  mockedApi.mockReset().mockImplementation(async (path, init) => {
    if (path === '/api/upload-policy') return { images_only: false, images_and_audio_only: true, max_bytes: 1048576 };
    if (path.endsWith('/attachments')) { const file = (init!.body as FormData).get('file') as File; return { ...audio, mime: file.type, name: file.name }; }
    if (path.endsWith('/posts')) return { view: boardFixture };
    if (init?.method === 'PUT') return { ...JSON.parse(init.body as string), id: 'draft', version: 1, updated_at: '2026-12-10T00:00:00Z' };
    return [];
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('voice compose', () => {
  it('records at 24 kbps, previews, uploads an audio File via the existing pipeline, and publishes its ID', async () => {
    const onSaved = vi.fn(); compose({ onSaved }); await record();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true, video: false });
    expect(Recorder.instances[0].options).toEqual({ mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 24000 });
    expect(screen.getByRole('timer').textContent).toContain('90초');
    expect(screen.getByRole('button', { name: '생각 올리기' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: '녹음 정지' }));
    const preview = screen.getByLabelText('녹음 미리 듣기'); expect(preview.tagName).toBe('AUDIO'); expect(preview.getAttribute('src')).toBe('blob:synthetic-audio');
    expect(stopTrack).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '음성 첨부' }));
    await screen.findByRole('button', { name: '음성 첨부 취소' });
    const upload = mockedApi.mock.calls.find(([path]) => path.endsWith('/attachments'))!;
    const file = (upload[1]!.body as FormData).get('file') as File;
    expect(file.type).toBe('audio/webm'); expect(file.name).toMatch(/\.webm$/); expect(revokeURL).toHaveBeenCalledWith('blob:synthetic-audio');
    // The attachment appears before the recorder's effect clears the parent's pending state.
    await waitFor(() => expect(screen.getByRole('button', { name: '생각 올리기' })).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByRole('button', { name: '생각 올리기' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    const post = mockedApi.mock.calls.find(([path]) => path.endsWith('/posts'))!;
    expect(JSON.parse(post[1]!.body as string).attachment_ids).toEqual([audio.id]);
    expect(post[1]!.headers).toHaveProperty('Idempotency-Key');
  });
  it('waits for final data after stop() returns and for the upload before publishing', async () => {
    const original = mockedApi.getMockImplementation()!;
    let resolveUpload!: (value: typeof audio) => void;
    mockedApi.mockImplementation((path, init) => path.endsWith('/attachments') ? new Promise(resolve => { resolveUpload = resolve; }) : original(path, init));
    const onSaved = vi.fn(); compose({ onSaved }); await record();
    const recorder = Recorder.instances[0];
    // Browsers set state synchronously, then deliver dataavailable followed by stop asynchronously.
    recorder.stop.mockImplementationOnce(() => { recorder.state = 'inactive'; });
    fireEvent.click(screen.getByRole('button', { name: '녹음 정지' }));
    expect(screen.queryByLabelText('녹음 미리 듣기')).toBeNull();
    expect(screen.getByRole('button', { name: '생각 올리기' })).toHaveProperty('disabled', true);
    expect(mockedApi.mock.calls.some(([path]) => path.endsWith('/attachments'))).toBe(false);
    const chunk = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: recorder.mimeType });
    await act(async () => { recorder.ondataavailable?.({ data: chunk }); recorder.onstop?.(); });
    expect(await screen.findByLabelText('녹음 미리 듣기')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '음성 첨부' }));
    expect(screen.getByRole('button', { name: '음성 업로드 중…' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: '생각 올리기' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: '생각 올리기' }));
    expect(mockedApi.mock.calls.some(([path]) => path.endsWith('/posts'))).toBe(false);
    const upload = mockedApi.mock.calls.find(([path]) => path.endsWith('/attachments'))!;
    expect((upload[1]!.body as FormData).get('file')).toMatchObject({ size: chunk.size, type: 'audio/webm' });
    await act(async () => resolveUpload(audio));
    await waitFor(() => expect(screen.getByRole('button', { name: '생각 올리기' })).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByRole('button', { name: '생각 올리기' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    const posts = mockedApi.mock.calls.filter(([path]) => path.endsWith('/posts'));
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0][1]!.body as string).attachment_ids).toEqual([audio.id]);
  });
  it('falls back to audio/mp4 for Safari and uploads an m4a file', async () => {
    Recorder.isTypeSupported.mockImplementation(type => type === 'audio/mp4'); compose(); await record();
    fireEvent.click(screen.getByRole('button', { name: '녹음 정지' })); fireEvent.click(screen.getByRole('button', { name: '음성 첨부' }));
    await screen.findByRole('button', { name: '음성 첨부 취소' });
    const file = (mockedApi.mock.calls.find(([path]) => path.endsWith('/attachments'))![1]!.body as FormData).get('file') as File;
    expect(file.type).toBe('audio/mp4'); expect(file.name).toMatch(/\.m4a$/);
  });
  it('counts down and automatically stops at 90 seconds', async () => {
    vi.useFakeTimers(); compose(); await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: '음성 녹음' })); await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(89000); });
    expect(screen.getByRole('timer').textContent).toContain('1초');
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.queryByRole('timer')).toBeNull(); expect(screen.getByLabelText('녹음 미리 듣기')).toBeTruthy(); expect(stopTrack).toHaveBeenCalledOnce();
  });
  it('keeps autosaving text while a recording is in progress', async () => {
    vi.useFakeTimers(); compose(); await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: '음성 녹음' })); await act(async () => {});
    fireEvent.change(screen.getByRole('textbox', { name: '내용' }), { target: { value: '녹음 중 입력한 합성 초안' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
    const saved = mockedApi.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(JSON.parse(saved[1]!.body as string).body).toBe('녹음 중 입력한 합성 초안');
    expect(screen.getByRole('button', { name: '녹음 정지' })).toBeTruthy();
  });
  it('can cancel a pending permission prompt and stops the stream if permission arrives later', async () => {
    let resolve!: (value: unknown) => void; getUserMedia.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    compose(); await startRecording();
    fireEvent.click(await screen.findByRole('button', { name: '마이크 연결 취소' }));
    expect(screen.getByRole('button', { name: '저장하고 닫기' })).toHaveProperty('disabled', false);
    await act(async () => resolve({ getTracks: () => [{ stop: stopTrack }] }));
    expect(stopTrack).toHaveBeenCalledOnce(); expect(Recorder.instances).toHaveLength(0);
    await record(); expect(Recorder.instances).toHaveLength(1);
  });
  it('re-records and removes the local preview without uploading, and releases URLs', async () => {
    compose(); await record(); fireEvent.click(screen.getByRole('button', { name: '녹음 정지' }));
    fireEvent.click(screen.getByRole('button', { name: '다시 녹음' })); await screen.findByRole('button', { name: '녹음 정지' });
    expect(revokeURL).toHaveBeenCalledWith('blob:synthetic-audio');
    fireEvent.click(screen.getByRole('button', { name: '녹음 정지' })); fireEvent.click(screen.getByRole('button', { name: '녹음 삭제' }));
    expect(screen.queryByLabelText('녹음 미리 듣기')).toBeNull(); expect(mockedApi.mock.calls.some(([path]) => path.endsWith('/attachments'))).toBe(false);
  });
  it('preserves a preview after upload failure for retry', async () => {
    compose(); await record(); fireEvent.click(screen.getByRole('button', { name: '녹음 정지' }));
    const original = mockedApi.getMockImplementation()!; let fails = true;
    mockedApi.mockImplementation(async (path, init) => { if (path.endsWith('/attachments') && fails) { fails = false; throw new Error('합성 업로드 실패'); } return original(path, init); });
    fireEvent.click(screen.getByRole('button', { name: '음성 첨부' })); await screen.findByText('합성 업로드 실패');
    expect(screen.getByLabelText('녹음 미리 듣기')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '음성 첨부' })); await screen.findByRole('button', { name: '음성 첨부 취소' });
  });
  it('rejects a recording over 1MB and releases the microphone', async () => {
    compose(); await record();
    act(() => Recorder.instances[0].ondataavailable?.({ data: new Blob([new Uint8Array(1024 ** 2 + 1)]) }));
    expect(screen.getByRole('alert').textContent).toContain('1MB'); expect(screen.queryByLabelText('녹음 미리 듣기')).toBeNull(); expect(stopTrack).toHaveBeenCalled();
  });
  it('hides the recording button when MediaRecorder is unavailable', async () => {
    vi.stubGlobal('MediaRecorder', undefined); compose(); await screen.findByText('이 브라우저는 음성 녹음을 지원하지 않아요.');
    expect(screen.queryByRole('button', { name: '음성 녹음' })).toBeNull(); expect(getUserMedia).not.toHaveBeenCalled();
  });
  it('explains denied microphone permission in Korean', async () => {
    getUserMedia.mockRejectedValue(new DOMException('denied', 'NotAllowedError')); compose();
    await startRecording();
    expect((await screen.findByRole('alert')).textContent).toContain('마이크 권한이 거부'); expect(screen.queryByRole('button', { name: '녹음 정지' })).toBeNull();
  });
  it('stops the recorder on unmount and closes a stream that resolves after unmount', async () => {
    const first = compose(); await record(); first.unmount(); expect(stopTrack).toHaveBeenCalled();
    let resolve!: (value: unknown) => void; getUserMedia.mockImplementation(() => new Promise(done => { resolve = done; }));
    const second = compose(); await startRecording();
    await screen.findByRole('button', { name: '마이크 연결 중…' }); second.unmount();
    const lateStop = vi.fn(); await act(async () => resolve({ getTracks: () => [{ stop: lateStop }] })); expect(lateStop).toHaveBeenCalledOnce();
  });
  it('disables recording at five attachments but allows replacing the one existing audio', () => {
    const props = { disabled: false, full: true, onUpload: vi.fn(), onRemove: vi.fn(), onPendingChange: vi.fn() };
    const ui = render(<VoiceRecorder {...props} />); expect(screen.getByRole('button', { name: '음성 녹음' })).toHaveProperty('disabled', true);
    ui.rerender(<VoiceRecorder {...props} attachment={audio} />); expect(screen.getByRole('button', { name: '다시 녹음' })).toHaveProperty('disabled', false);
  });
  it('restores audio metadata from a draft and removes the attachment ID', async () => {
    const draft: PostDraft = { id: 'synthetic-draft', board_id: boardFixture.board.id, principal_id: 'teacher', title: '', body: '', link: '', color: '#ffffff', edit_post_id: null, edit_post_version: null, section_id: null, attachment_ids: [audio.id], attachments: [audio], version: 1, created_at: '', updated_at: '' };
    const original = mockedApi.getMockImplementation()!;
    mockedApi.mockImplementation(async (path, init) => path.endsWith('/synthetic-draft') && !init ? draft : original(path, init));
    const onMinimize = vi.fn(); compose({ draftId: draft.id, onMinimize });
    expect((await screen.findByLabelText(`${audio.name} 재생`)).tagName).toBe('AUDIO');
    fireEvent.click(screen.getByRole('button', { name: '음성 첨부 취소' })); fireEvent.click(screen.getByRole('button', { name: '최소화' }));
    await waitFor(() => expect(onMinimize).toHaveBeenCalledOnce()); expect(onMinimize.mock.calls[0][0].attachment_ids).toEqual([]);
  });
});

describe('audio display', () => {
  it.each([undefined, 'post-0'])('renders permission-checked audio in board/detail view (%s)', async postId => {
    const view = { ...boardFixture, posts: [{ ...boardFixture.posts[0], attachments: [audio] }] };
    mockedApi.mockImplementation(async path => path.endsWith('/drafts') ? [] : view);
    vi.stubGlobal('EventSource', class { addEventListener() {} close() {} });
    render(<BoardWorkspace boardId={view.board.id} postId={postId} />);
    const player = await screen.findByLabelText(`${audio.name} 재생`);
    expect(player.tagName).toBe('AUDIO'); expect(player.getAttribute('preload')).toBe('none'); expect(player.getAttribute('src')).toBe(`/api/attachments/${audio.id}/content`);
  });
  it('renders audio in presentation and leaves audio seeking keys to the native control', () => {
    const view = { ...boardFixture, posts: [{ ...boardFixture.posts[0], attachments: [audio] }, boardFixture.posts[1]] };
    render(<Presentation view={view} onClose={vi.fn()} />); const player = screen.getByLabelText(`${audio.name} 재생`);
    expect(player.getAttribute('preload')).toBe('none'); fireEvent.keyDown(player, { key: 'ArrowRight' }); expect(screen.getByRole('status').textContent).toBe('1 / 2');
  });
});
