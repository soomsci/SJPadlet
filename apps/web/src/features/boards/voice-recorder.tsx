'use client';
import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Trash2 } from 'lucide-react';
import { AUDIO_MAX_BYTES, AUDIO_MAX_SECONDS, type PostView } from '@contracts';
import { AudioAttachment } from './audio-attachment';
import './voice-recorder.css';

interface VoiceRecorderProps {
  disabled: boolean;
  full: boolean;
  attachment?: PostView['attachments'][number];
  onUpload: (file: File) => Promise<boolean>;
  onRemove: () => void;
  onPendingChange: (pending: boolean) => void;
}
type Phase = 'idle' | 'starting' | 'recording' | 'preview' | 'uploading';

export function VoiceRecorder({ disabled, full, attachment, onUpload, onRemove, onPendingChange }: VoiceRecorderProps) {
  const [phase, setPhase] = useState<Phase>('idle'), [remaining, setRemaining] = useState(AUDIO_MAX_SECONDS);
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null), [error, setError] = useState('');
  const recorder = useRef<MediaRecorder | null>(null), stream = useRef<MediaStream | null>(null), alive = useRef(true), starting = useRef(false);
  const attempt = useRef(0);
  const previewUrl = useRef(''), interval = useRef<ReturnType<typeof setInterval> | null>(null), deadline = useRef<ReturnType<typeof setTimeout> | null>(null);
  const supported = typeof MediaRecorder !== 'undefined';
  function release() {
    if (interval.current !== null) clearInterval(interval.current);
    if (deadline.current !== null) clearTimeout(deadline.current);
    interval.current = deadline.current = null;
    stream.current?.getTracks().forEach(track => track.stop()); stream.current = null;
  }
  function clearPreview() {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = ''; setPreview(null);
  }
  useEffect(() => { onPendingChange(phase !== 'idle'); }, [phase, onPendingChange]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // This is a request counter, not a DOM ref: invalidate the latest outstanding request.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      attempt.current++;
      if (recorder.current?.state !== 'inactive') recorder.current?.stop();
      release();
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    };
  }, []);
  function stop() { if (recorder.current?.state !== 'inactive') recorder.current?.stop(); }
  async function start() {
    if (disabled || starting.current || phase === 'recording' || (full && !attachment)) return;
    if (!navigator.mediaDevices?.getUserMedia) { setError('이 브라우저에서는 마이크를 사용할 수 없어요. HTTPS 페이지에서 지원 브라우저로 열어주세요.'); return; }
    const mime = ['audio/webm;codecs=opus', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
    if (!mime) { setError('이 브라우저에서는 지원하는 음성 형식으로 녹음할 수 없어요.'); return; }
    starting.current = true; setPhase('starting'); setError('');
    const currentAttempt = ++attempt.current;
    try {
      const input = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      if (!alive.current || currentAttempt !== attempt.current) { input.getTracks().forEach(track => track.stop()); return; }
      stream.current = input;
      const current = new MediaRecorder(input, { mimeType: mime, audioBitsPerSecond: 24000 });
      recorder.current = current;
      const chunks: Blob[] = []; let bytes = 0, failed = '';
      current.ondataavailable = event => {
        if (!event.data.size || !alive.current) return;
        bytes += event.data.size;
        if (bytes > AUDIO_MAX_BYTES) { failed = '녹음이 1MB를 초과했어요. 더 짧게 다시 녹음해주세요.'; stop(); }
        else chunks.push(event.data);
      };
      current.onerror = () => {
        failed = '음성을 녹음하지 못했어요. 마이크를 확인하고 다시 시도해주세요.';
        stop(); release();
        if (alive.current) { setError(failed); setPhase('idle'); }
      };
      current.onstop = () => {
        release();
        if (!alive.current) return;
        if (failed || !bytes) { setError(failed || '녹음된 음성이 없어요. 다시 녹음해주세요.'); setPhase('idle'); return; }
        const type = (current.mimeType || mime).split(';')[0];
        const file = new File(chunks, `음성 녹음.${type === 'audio/mp4' ? 'm4a' : 'webm'}`, { type });
        clearPreview(); previewUrl.current = URL.createObjectURL(file);
        setPreview({ file, url: previewUrl.current }); setPhase('preview');
      };
      current.start(1000);
      clearPreview(); setRemaining(AUDIO_MAX_SECONDS); setPhase('recording');
      const ends = Date.now() + AUDIO_MAX_SECONDS * 1000;
      interval.current = setInterval(() => setRemaining(Math.max(0, Math.ceil((ends - Date.now()) / 1000))), 250);
      deadline.current = setTimeout(stop, AUDIO_MAX_SECONDS * 1000);
    } catch (error) {
      if (currentAttempt !== attempt.current) return;
      release();
      if (alive.current) {
        setError(error && typeof error === 'object' && 'name' in error && error.name === 'NotAllowedError' ? '마이크 권한이 거부되었어요. 브라우저 설정에서 마이크를 허용한 뒤 다시 시도해주세요.' : '마이크를 사용할 수 없어요. 연결과 브라우저 설정을 확인해주세요.');
        setPhase(preview ? 'preview' : 'idle');
      }
    } finally { if (currentAttempt === attempt.current) starting.current = false; }
  }
  async function attach() {
    if (!preview || disabled || phase !== 'preview') return;
    setPhase('uploading'); setError('');
    try {
      if (await onUpload(preview.file)) { if (alive.current) { clearPreview(); setPhase('idle'); } }
      else if (alive.current) setPhase('preview');
    } catch { if (alive.current) { setError('음성을 첨부하지 못했어요. 다시 시도해주세요.'); setPhase('preview'); } }
  }
  return <div className="voice-recorder" role="group" aria-label="음성 녹음 첨부">
    {!supported ? <p className="muted">이 브라우저는 음성 녹음을 지원하지 않아요.</p> : <>
      {phase === 'recording' ? <div className="voice-actions"><span role="timer" aria-label="녹음 남은 시간">남은 시간 {remaining}초</span><button type="button" className="button secondary" onClick={stop}><Square size={16} />녹음 정지</button></div> : <button type="button" className="button secondary" disabled={disabled || (full && !attachment) || phase === 'starting' || phase === 'uploading'} onClick={() => void start()}><Mic size={16} />{phase === 'starting' ? '마이크 연결 중…' : preview || attachment ? '다시 녹음' : '음성 녹음'}</button>}
      <small>최대 90초 · 1MB · 글당 음성 1개 (첨부 5개에 포함)</small>
      {phase === 'starting' && <button type="button" className="button ghost" onClick={() => { attempt.current++; starting.current = false; setPhase(preview ? 'preview' : 'idle'); }}>마이크 연결 취소</button>}
    </>}
    {preview && phase !== 'recording' && <div className="voice-preview">
      <audio controls preload="none" src={preview.url} aria-label="녹음 미리 듣기" />
      <div className="voice-actions"><button type="button" className="button primary" disabled={disabled || phase !== 'preview'} onClick={() => void attach()}>{phase === 'uploading' ? '음성 업로드 중…' : '음성 첨부'}</button><button type="button" className="button ghost" disabled={disabled || phase !== 'preview'} onClick={() => { clearPreview(); setPhase('idle'); setError(''); }}><Trash2 size={16} />녹음 삭제</button></div>
      <small>미리 들은 뒤 음성을 첨부하거나 삭제하면 글을 저장할 수 있어요.</small>
    </div>}
    {attachment && !preview && phase === 'idle' && <div className="voice-preview"><AudioAttachment file={attachment} /><button type="button" className="button ghost" disabled={disabled} onClick={onRemove}><Trash2 size={16} />음성 첨부 취소</button></div>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
