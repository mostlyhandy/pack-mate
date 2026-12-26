import { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Timer } from 'lucide-react';
import { eligibleFor, packedFor, type Category, type PackingMode, type Trip, type TripItem } from '../shared/model';
import { api } from './api';
import { ErrorLine, formatTime, Modal, Progress, showError, useNow } from './ui';

type Step = { category: Category; items: TripItem[]; essential: boolean };

function stepsFor(categories: Category[], items: TripItem[], mode: PackingMode): Step[] {
  return categories.flatMap(category => {
    const queue = items.filter(item => item.category_id === category.id && eligibleFor(item, mode) && !packedFor(item, mode));
    const essential = queue.filter(item => item.is_essential).map(item => ({ category, items: [item], essential: true }));
    const regular = queue.filter(item => !item.is_essential);
    return [...essential, ...(regular.length ? [{ category, items: regular, essential: false }] : [])];
  });
}

export function PackingSession({ trip, items, categories, mode, finish }: {
  trip: Trip; items: TripItem[]; categories: Category[]; mode: PackingMode; finish: () => void;
}) {
  const [steps] = useState(() => stepsFor(categories, items, mode));
  const [started] = useState(() => Date.now());
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState<Record<number, 'packed' | 'skipped'>>({});
  const [streak, setStreak] = useState(0);
  const [best, setBest] = useState(0);
  const [points, setPoints] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [timeSaveFailed, setTimeSaveFailed] = useState(false);
  const [focus, setFocus] = useState(0);
  const lock = useRef(false);
  const audio = useRef<AudioContext | null>(null);
  const ended = useRef<number | null>(steps.length === 0 ? started : null);
  const session = useRef<HTMLDivElement>(null);
  const now = useNow(1000);
  const step = steps[index];
  const queued = step?.items.filter(item => !done[item.id]) ?? [];
  const activeItem = queued[Math.min(focus, queued.length - 1)];
  const packed = Object.values(done).filter(value => value === 'packed').length;
  const completed = Object.keys(done).length;
  const skipped = completed - packed;
  const total = steps.reduce((count, value) => count + value.items.length, 0);
  const elapsed = Math.max(0, Math.floor(((ended.current ?? +now) - started) / 1000));

  useEffect(() => { if (step && !step.essential) session.current?.focus(); }, [step]);

  function advance() {
    if (index + 1 >= steps.length) ended.current = Date.now();
    setFocus(0);
    setIndex(value => value + 1);
  }

  function play(cue: 'pack' | 'skip' | 'streak') {
    try {
      const context = audio.current ??= new AudioContext();
      if (context.state === 'suspended') void context.resume().catch(() => undefined);
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = cue === 'streak' ? 880 : cue === 'pack' ? 580 : 260;
      gain.gain.setValueAtTime(0.035, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.12);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.12);
    } catch {
      // Sound is optional on systems with no audio device.
    }
  }

  useEffect(() => () => { if (audio.current) void audio.current.close().catch(() => undefined); }, []);

  async function act(item: TripItem, pack: boolean) {
    if (lock.current || timeSaveFailed || done[item.id]) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      if (pack) {
        await api.setPacked(item.id, mode, true);
        play(streak === 4 || streak === 9 ? 'streak' : 'pack');
        const next = streak + 1;
        setStreak(next);
        setBest(Math.max(best, next));
        setPoints(points + 10 + (item.is_essential ? 15 : 0) + (next >= 5 ? 5 : 0) + (next >= 10 ? 10 : 0));
      } else {
        play('skip');
        setStreak(0);
      }
      setDone(current => ({ ...current, [item.id]: pack ? 'packed' : 'skipped' }));
      if (queued.length === 1) advance();
    } catch (error) {
      setError(showError(error));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function nextCategory() {
    if (lock.current || timeSaveFailed) return;
    if (queued.length) {
      setDone(current => ({ ...current, ...Object.fromEntries(queued.map(item => [item.id, 'skipped' as const])) }));
      setStreak(0);
    }
    advance();
  }

  async function close() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const finishedAt = ended.current ?? (ended.current = Date.now());
      const seconds = Math.floor((finishedAt - started) / 1000);
      if (seconds > 0) await api.trackPackingTime(trip.id, seconds);
      finish();
    } catch (error) {
      setError(showError(error));
      setTimeSaveFailed(true);
      lock.current = false;
      setBusy(false);
    }
  }

  return <Modal title={mode === 'return' ? 'Guided return packing' : 'Guided packing'} close={() => void close()}>
    <div className="form session" tabIndex={-1} ref={session} onKeyDown={event => {
      if (event.repeat || lock.current || timeSaveFailed) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (activeItem && ['ArrowDown', 'ArrowUp', 'j', 'k', 's', 'c', ' ', 'Enter'].includes(key)) {
        if ((key === ' ' || key === 'Enter') && event.target instanceof HTMLButtonElement) return;
        event.preventDefault();
        if (key === 'j' || key === 'ArrowDown') setFocus(Math.min(focus + 1, queued.length - 1));
        else if (key === 'k' || key === 'ArrowUp') setFocus(Math.max(0, focus - 1));
        else if (key === 's') void act(activeItem, false);
        else if (key === 'c' && step && !step.essential) nextCategory();
        else if (key === ' ' || key === 'Enter') void act(activeItem, true);
      }
    }}>
      <div className="session-stats"><Progress packed={completed} total={total} label="Reviewed" />
        <span className="mono"><Timer size={14} /> {formatTime(trip.packing_time_seconds + elapsed)}</span>
        <time className="mono" aria-label="Local time">{now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
        <span className="mono">{points} pts</span><span className="mono">Streak {streak}</span>
      </div>
      {(streak === 5 || streak === 10) && <p role="status" className="session-streak">{streak} items packed in a row</p>}
      {step ? <>
        <div className="session-title"><span className="muted">Step {index + 1} of {steps.length}</span>
          {step.essential && <span className="muted">{step.category.name} · Essential</span>}
          <h3>{step.essential ? activeItem?.name : step.category.name}</h3>
          {step.essential && activeItem && <p className="muted">Qty {activeItem.quantity}{activeItem.notes ? ` · ${activeItem.notes}` : ''}</p>}
        </div>
        {!step.essential && <div className="session-items">
          {queued.map(item => <div key={item.id} className={item.id === activeItem?.id ? 'active' : ''}>
            <span>{item.name} <small className="muted">×{item.quantity}</small></span>
            <button type="button" disabled={busy || timeSaveFailed} onClick={() => void act(item, false)} aria-label={`Skip ${item.name}`}>Skip</button>
            <button type="button" disabled={busy || timeSaveFailed} onClick={() => void act(item, true)} aria-label={`Pack ${item.name}`}><Check size={15} /> Pack</button>
          </div>)}
        </div>}
        <footer className="modal-actions">
          <button type="button" disabled={busy} onClick={() => void close()}>Exit session</button>
          {step.essential && activeItem ? <>
            <button type="button" disabled={busy || timeSaveFailed} onClick={() => void act(activeItem, false)}>Skip</button>
            <button key={activeItem.id} type="button" autoFocus className="primary" disabled={busy || timeSaveFailed} onClick={() => void act(activeItem, true)}><Check size={15} /> Pack item</button>
          </> : <button type="button" className="primary" disabled={busy || timeSaveFailed} onClick={nextCategory}>Next category <ChevronRight size={15} /></button>}
        </footer>
      </> : <div className="session-title"><h3>{total === 0 ? 'Everything is packed' : 'Session complete'}</h3>
        <p className="muted">{packed} packed · {skipped} skipped · Best streak {best}</p>
        <button type="button" autoFocus className="primary" disabled={busy} onClick={() => void close()}>Back to checklist</button>
      </div>}
      <ErrorLine error={error} />
      {timeSaveFailed && <button disabled={busy} onClick={finish}>Leave without saving time</button>}
    </div>
  </Modal>;
}
