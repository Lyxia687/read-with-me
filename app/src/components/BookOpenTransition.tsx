import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { StoredBookSummary } from '../types/rwm';

export interface BookOpenTransitionRequest {
  mode: 'open-spine' | 'open-cover' | 'close-cover';
  book: StoredBookSummary;
  leanDeg?: number;
  coverGradient: string;
  isLightCover: boolean;
  excerptPreview?: string;
  progressPercent: number;
}

export interface BookOpenTransitionProps {
  request: BookOpenTransitionRequest | null;
  reducedMotion?: boolean;
  onTriggerFoley?: () => void;
  onComplete: () => void;
}

type StageName = 'straighten' | 'pull' | 'rotate' | 'open' | 'closing';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const BookOpenTransition: React.FC<BookOpenTransitionProps> = ({
  request,
  reducedMotion = false,
  onTriggerFoley,
  onComplete,
}) => {
  const [stage, setStage] = useState<StageName>('pull');
  const completedRef = useRef(false);
  const timersRef = useRef<number[]>([]);
  const onCompleteRef = useRef(onComplete);
  const onFoleyRef = useRef(onTriggerFoley);

  useEffect(() => {
    onCompleteRef.current = onComplete;
    onFoleyRef.current = onTriggerFoley;
  }, [onComplete, onTriggerFoley]);

  const clearAllTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  const finishOnce = useCallback(() => {
    if (completedRef.current) return;
    completedRef.current = true;
    clearAllTimers();
    onCompleteRef.current();
  }, [clearAllTimers]);

  useEffect(() => {
    if (!request) return;
    completedRef.current = false;
    clearAllTimers();

    if (reducedMotion || prefersReducedMotion()) {
      const id = window.setTimeout(finishOnce, 0);
      timersRef.current.push(id);
      return clearAllTimers;
    }

    const schedule = (ms: number, fn: () => void) => {
      const id = window.setTimeout(fn, ms);
      timersRef.current.push(id);
    };

    if (request.mode === 'close-cover') {
      setStage('closing');
      schedule(400, finishOnce);
    } else if (request.mode === 'open-cover') {
      setStage('rotate');
      onFoleyRef.current?.();
      schedule(260, () => setStage('open'));
      schedule(740, finishOnce);
    } else {
      const hasLean = Boolean(request.leanDeg && Math.abs(request.leanDeg) > 0.5);
      if (hasLean) {
        setStage('straighten');
        schedule(220, () => {
          setStage('pull');
          onFoleyRef.current?.();
        });
        schedule(580, () => setStage('rotate'));
        schedule(1000, () => setStage('open'));
        schedule(1480, finishOnce);
      } else {
        setStage('pull');
        onFoleyRef.current?.();
        schedule(360, () => setStage('rotate'));
        schedule(780, () => setStage('open'));
        schedule(1260, finishOnce);
      }
    }

    return clearAllTimers;
  }, [request, reducedMotion, clearAllTimers, finishOnce]);

  useEffect(() => {
    if (!request) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      finishOnce();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [request, finishOnce]);

  if (!request) return null;

  const [mainTitle] = request.book.manifest.title.split(/[：:]/);
  const leanDeg = request.leanDeg ?? 0;

  return (
    <div
      className={`rwm-asmr-overlay is-stage-${stage}`}
      data-stage={stage}
      data-mode={request.mode}
      role="presentation"
      onClick={finishOnce}
      style={{ ['--asmr-initial-lean' as string]: `${leanDeg}deg` }}
    >
      <div className="rwm-asmr-stage">
        <div className="rwm-asmr-inside-page">
          <div className="rwm-asmr-page-body">
            <h4 className="rwm-asmr-page-title">{mainTitle}</h4>
            <p className="rwm-asmr-page-excerpt">
              {request.excerptPreview || '纸页轻启，伴你慢读。'}
            </p>
          </div>
          <div className="rwm-asmr-page-foot">
            <span>伴读正文</span>
            <span>{request.progressPercent}%</span>
          </div>
        </div>

        <div
          className={`rwm-asmr-front-cover ${
            request.book.coverDataUrl
              ? 'has-image'
              : request.isLightCover
                ? 'is-light-cloth'
                : ''
          }`}
          style={
            request.book.coverDataUrl
              ? undefined
              : { background: request.coverGradient }
          }
        >
          {request.book.coverDataUrl ? (
            <img
              src={request.book.coverDataUrl}
              alt={request.book.manifest.title}
              className="rwm-asmr-cover-img"
            />
          ) : (
            <>
              <span className="rwm-asmr-cover-rule" aria-hidden="true" />
              <div className="rwm-asmr-cover-title">{mainTitle}</div>
              {request.book.manifest.author && (
                <div className="rwm-asmr-cover-author">
                  {request.book.manifest.author}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default BookOpenTransition;
