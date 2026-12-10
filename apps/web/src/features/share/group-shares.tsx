'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, QrCode } from 'lucide-react';
import type { BoardView, Section, ShareResult } from '@contracts';
import { api, Notice } from '@ui';
import { Dialog } from '@features/boards/dialog';
import { renderShareQr } from './qr';
import './group-shares.css';

type Card = { section: Section; share: ShareResult; qr?: string };

export function GroupSpaceLabel({ view }: { view: BoardView }) {
  if (!view.group_only || view.can_manage) return null;
  return <p className="group-space-label"><QrCode size={16} />{view.sections.map(section => section.title).join(' · ')} 모둠 전용 공간</p>;
}

export function GroupShareAction({ view }: { view: BoardView }) {
  const [open, setOpen] = useState(false);
  return <><button disabled={!view.sections.length} onClick={() => setOpen(true)}><QrCode size={16} />모둠별 QR 한 번에 만들기</button>
    {open && <GroupSharesDialog boardId={view.board.id} title={view.board.title} sections={view.sections} onClose={() => setOpen(false)} />}</>;
}

export function GroupSharesDialog({ boardId, title, sections, onClose }: { boardId: string; title: string; sections: Section[]; onClose: () => void }) {
  // Keep the chosen sections stable while real-time board updates arrive.
  const [targets] = useState(() => sections.filter(section => !section.deleted_at));
  const [cards, setCards] = useState<Card[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const running = useRef(false);
  useEffect(() => {
    document.body.classList.add('group-qr-open');
    return () => document.body.classList.remove('group-qr-open');
  }, []);
  async function create() {
    if (running.current) return;
    running.current = true; setBusy(true); setError('');
    try {
      for (const section of targets) {
        let card = cards.find(item => item.section.id === section.id);
        if (card?.qr) continue;
        if (!card) {
          const share = await api<ShareResult>('/api/shares', { method: 'POST', body: JSON.stringify({ board_id: boardId, target_type: 'group', target_id: section.id, scope: 'write', expires_hours: 24 }) });
          card = { section, share };
          // Keep issued links even if QR rendering fails; retry must not issue them again.
          setCards(current => [...current, card!]);
        }
        const qr = await renderShareQr(card.share.url);
        setCards(current => current.map(item => item.section.id === section.id ? { ...item, qr } : item));
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'QR을 만들지 못했습니다. 다시 시도해주세요.'); }
    finally { running.current = false; setBusy(false); }
  }
  const ready = cards.filter(card => card.qr).length, complete = ready === targets.length && ready > 0;
  return createPortal(<div className="group-qr-root"><Dialog title="모둠별 QR 한 번에 만들기" onClose={() => { if (!running.current) onClose(); }} wide>
    <div className="group-qr-controls">
      <p>각 모둠의 글만 보고 작성하는 초대를 만듭니다. 초대는 24시간 후 만료됩니다.</p>
      <p>이미 게시판 전체 초대로 참여한 학생은 전체를 볼 수 있어요. 범위를 바꾸려면 기존 초대를 회수해주세요.</p>
      {!targets.length && <p>먼저 섹션을 만들어주세요.</p>}
      {error && <Notice>{error} 이미 만든 초대는 아래에 남아 있습니다.</Notice>}
      <div className="toolbar">
        {!complete && <button className="button primary" disabled={busy || !targets.length} onClick={() => void create()}><QrCode size={18} />{busy ? '만드는 중…' : cards.length ? '남은 QR 다시 만들기' : '모둠 QR 만들기'}</button>}
        <button className="button secondary" disabled={!complete || busy} onClick={() => window.print()}><Printer size={18} />QR 카드 인쇄</button>
      </div>
      <p role="status">{ready} / {targets.length}개 준비됨</p>
      <p>닫기 전에 인쇄하거나 링크를 저장해주세요. 회수는 각 섹션의 ‘모둠 전용 QR’에서 할 수 있어요.</p>
    </div>
    <h3 className="group-qr-board-title">{title}</h3>
    <div className="group-qr-grid">{cards.map(({ section, share, qr }) => <article className="group-qr-card" key={section.id} aria-label={`${section.title} 모둠 QR 카드`}>
      <h3>{section.title}</h3><p>모둠 전용</p>
      {qr ? <img src={qr} alt={`${section.title} 참여 QR 코드`} width={240} height={240} /> : <p>QR 준비 중</p>}
      <p>참여 코드</p><strong>{share.code.slice(0, 5)} {share.code.slice(5)}</strong>
      <p>{new URL(share.url).host}/join</p>
      <small>{new Date(share.expires_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}까지</small>
      <a className="group-qr-link" href={share.url}>{share.url}</a>
    </article>)}</div>
  </Dialog></div>, document.body);
}
