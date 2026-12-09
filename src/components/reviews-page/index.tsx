import { FormEvent, useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatDistanceToNow } from 'date-fns';
import {
  FaCheck,
  FaDiscord,
  FaQuoteLeft,
  FaStar,
  FaSyncAlt,
  FaTimes,
} from 'react-icons/fa';
import {
  PublicReview,
  ReviewList,
  ReviewSession,
} from '../../interfaces/reviews';
import { usePopupMorph } from '../../hooks/usePopupMorph';

const MIN_BODY = 10;
const MAX_BODY = 1000;

const UNAVAILABLE = 'Couldn’t load reviews right now. Please try again.';
const SESSION_UNAVAILABLE =
  'Couldn’t check your Discord sign-in. Please try again.';

class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'RequestError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = (await response.json().catch(() => null)) as {
    error?: string;
  } | null;
  if (!response.ok) {
    throw new RequestError(
      response.status,
      body?.error ?? `Request failed (${response.status})`,
    );
  }
  return body as T;
}

const ago = (iso: string): string => {
  const at = Date.parse(iso);
  return Number.isFinite(at)
    ? formatDistanceToNow(at, { addSuffix: true })
    : '';
};

const noticeFor = (reason: string): string => {
  switch (reason) {
    case 'unavailable':
      return 'Review sign-in is not set up yet. Check back soon.';
    case 'expired':
      return 'That sign-in link expired. Please try again.';
    case 'denied':
      return 'Discord sign-in was cancelled.';
    default:
      return 'Discord sign-in did not finish. Please try again.';
  }
};

const Avatar = ({ src }: { src: string | null }) => (
  <div className="w-10 h-10 flex-shrink-0 rounded-full overflow-hidden bg-base-content/10 flex items-center justify-center">
    {src ? (
      <img src={src} alt="" className="w-full h-full object-cover" />
    ) : (
      <FaDiscord className="w-4 h-4 text-base-content/40" />
    )}
  </div>
);

const ReviewCard = ({ review }: { review: PublicReview }) => (
  <article className="card card-body shadow-xl p-5">
    <FaQuoteLeft className="text-primary/40 w-4 h-4" />
    <p className="mt-3 text-sm leading-relaxed text-base-content/80 whitespace-pre-line break-words">
      {review.body}
    </p>
    <div className="mt-4 flex items-center gap-3 border-t border-base-content/10 pt-4">
      <Avatar src={review.avatar} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-base-content truncate">
          {review.displayName}
        </p>
        <p className="text-xs text-base-content/50 truncate">
          @{review.username}
        </p>
      </div>
      <span className="text-[11px] text-base-content/35 flex-shrink-0">
        {ago(review.createdAt)}
      </span>
    </div>
  </article>
);

const ReviewDialog = ({
  session,
  sessionError,
  onRetrySession,
  onClose,
}: {
  session: ReviewSession | null;
  sessionError: string | null;
  onRetrySession: () => void;
  onClose: () => void;
}) => {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // Opens out of the "Leave a review" button and shrinks back into it, the
  // same morph the sponsor popup uses for its floating button.
  const { cardRef, visible, settled, requestClose } = usePopupMorph({
    origin: () => document.querySelector<HTMLElement>('[data-review-trigger]'),
    closingOpacity: 0.65,
    onClose,
  });

  const trimmed = body.trim();
  const ready = trimmed.length >= MIN_BODY;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await request('/api/reviews', {
        method: 'POST',
        body: JSON.stringify({ review: trimmed }),
      });
      setDone(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Your review could not be sent. Try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  // Portalled to `<body>`: the page's animated wrapper is a stacking context, so
  // a dialog nested inside it would sit under the floating Sponsor button and
  // would anchor to the wrapper instead of the viewport.
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-6">
      <div
        className={`absolute inset-0 bg-base-300/45 backdrop-blur-md transition-opacity duration-300 ease-out ${
          visible ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={requestClose}
        aria-hidden="true"
      />

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="review-dialog-title"
        tabIndex={-1}
        className={`card sponsor-glass relative z-10 w-full sm:max-w-lg max-h-[92vh] sm:max-h-[88vh] rounded-t-3xl sm:rounded-[var(--radius-box)] outline-none ${
          settled ? 'overflow-y-auto' : 'overflow-hidden'
        }`}
      >
        <div
          className={`relative p-6 sm:p-8 transition-all duration-300 ease-out ${
            visible
              ? 'opacity-100 translate-y-0 delay-150'
              : 'opacity-0 translate-y-3'
          }`}
        >
          <button
            type="button"
            onClick={requestClose}
            aria-label="Close review popup"
            className="btn btn-ghost btn-sm absolute top-4 right-4 w-8 h-8 p-0 rounded-full text-base-content/50"
          >
            <FaTimes className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-start gap-4 pr-8">
            <div className="flex items-center justify-center w-12 h-12 flex-shrink-0 rounded-2xl bg-primary/10 ring-1 ring-primary/30">
              <FaStar className="text-lg text-primary" />
            </div>
            <div>
              <h2
                id="review-dialog-title"
                className="text-xl font-bold leading-tight text-base-content"
              >
                Leave a review
              </h2>
              <p className="mt-1 text-sm leading-relaxed text-base-content/60">
                Reviews are checked before they appear on this page.
              </p>
            </div>
          </div>

          <div className="mt-6">
            {sessionError ? (
              <div
                role="alert"
                className="rounded-2xl border border-error/40 bg-error/10 p-4"
              >
                <p className="text-sm leading-relaxed text-error">
                  {sessionError}
                </p>
                <button
                  type="button"
                  onClick={onRetrySession}
                  className="btn btn-sm btn-outline rounded-full mt-3 gap-2"
                >
                  <FaSyncAlt className="w-3 h-3" /> Try again
                </button>
              </div>
            ) : !session ? (
              <div className="animate-pulse rounded-xl bg-base-content/10 h-24 w-full" />
            ) : done ? (
              <div className="rounded-2xl border border-success/40 bg-success/10 p-5 text-center">
                <FaCheck className="mx-auto text-success w-5 h-5" />
                <p className="mt-2 text-sm font-medium text-base-content">
                  Thanks for the review!
                </p>
                <p className="mt-1 text-xs leading-relaxed text-base-content/60">
                  It is waiting for approval. It will show here once it is
                  approved.
                </p>
                <button
                  type="button"
                  onClick={requestClose}
                  className="btn btn-sm btn-outline rounded-full mt-4"
                >
                  Close
                </button>
              </div>
            ) : !session.configured ? (
              <p className="text-sm leading-relaxed text-base-content/60">
                Discord sign-in is not set up yet, so reviews cannot be sent
                right now. Check back soon.
              </p>
            ) : !session.authenticated ? (
              <div>
                <p className="text-sm leading-relaxed text-base-content/60">
                  Sign in with Discord so your name and picture can appear with
                  your review. The site only reads your public profile.
                </p>
                <a
                  href="/api/reviews/login"
                  className="btn btn-primary w-full mt-5 h-11 rounded-full gap-2"
                >
                  <FaDiscord className="w-4 h-4" /> Sign in with Discord
                </a>
              </div>
            ) : (
              <form onSubmit={submit}>
                <div className="flex items-center gap-3 rounded-2xl border border-base-content/10 bg-base-300/30 p-3">
                  <Avatar src={session.user?.avatar ?? null} />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-base-content truncate">
                      {session.user?.displayName}
                    </p>
                    <p className="text-xs text-base-content/50 truncate">
                      @{session.user?.username}
                    </p>
                  </div>
                </div>

                <label className="block mt-4">
                  <span className="block text-[11px] font-medium uppercase tracking-widest text-base-content/40 mb-1.5">
                    Your review
                  </span>
                  <textarea
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                    maxLength={MAX_BODY}
                    rows={5}
                    placeholder="What did you think of the work?"
                    className="w-full rounded-xl bg-base-content/5 border border-base-content/10 px-3 py-2 text-sm text-base-content placeholder:text-base-content/30 focus:outline-none focus:border-primary/60 resize-y min-h-28"
                  />
                </label>

                <div className="flex items-center justify-between mt-1.5">
                  <span className="text-[11px] text-base-content/35">
                    At least {MIN_BODY} characters
                  </span>
                  <span className="text-[11px] text-base-content/35 tabular-nums">
                    {trimmed.length}/{MAX_BODY}
                  </span>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="mt-4 rounded-xl border border-error/40 bg-error/10 px-4 py-3 text-sm text-error"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy || !ready}
                  className="btn btn-primary w-full mt-5 h-11 rounded-full gap-2"
                >
                  {busy ? (
                    <span className="loading loading-spinner loading-sm" />
                  ) : (
                    <FaStar className="w-4 h-4" />
                  )}
                  {busy ? 'Sending…' : 'Send review'}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};

const ReviewsPage = () => {
  const [reviews, setReviews] = useState<PublicReview[]>([]);
  const [session, setSession] = useState<ReviewSession | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [sessionToken, setSessionToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const list = await request<ReviewList>('/api/reviews');
        if (cancelled) return;
        setReviews(list.reviews);
        setError(null);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof RequestError ? err.message : UNAVAILABLE);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  // The Discord session is read on its own: when it fails the list still
  // shows, and the popup offers a retry instead of an endless skeleton.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const current = await request<ReviewSession>('/api/reviews/session');
        if (cancelled) return;
        setSession(current);
        setSessionError(null);
      } catch (err) {
        if (cancelled) return;
        setSession(null);
        setSessionError(
          err instanceof RequestError ? err.message : SESSION_UNAVAILABLE,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionToken]);

  // The Discord callback returns to `/reviews?review=…`; open the popup again
  // and explain a failed sign-in in plain words.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('review');
    if (!result) return;
    if (result === '1') setOpen(true);
    else setNotice(noticeFor(result));
    params.delete('review');
    const query = params.toString();
    window.history.replaceState(
      {},
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}`,
    );
  }, []);

  const close = useCallback(() => setOpen(false), []);

  const retrySession = useCallback(() => {
    setSession(null);
    setSessionError(null);
    setSessionToken((token) => token + 1);
  }, []);

  return (
    <div className="max-w-5xl mx-auto">
      <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-base-content/40 mb-2">
            Community
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-base-content flex items-center gap-3">
            <FaStar className="text-primary" />
            Reviews
          </h1>
          <p className="text-sm text-base-content/50 mt-2">
            What people say about working with me. Sign in with Discord to add
            yours.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          data-review-trigger
          className="btn btn-primary glass-btn rounded-full gap-2 self-start sm:self-auto"
        >
          <FaQuoteLeft className="w-3.5 h-3.5" /> Leave a review
        </button>
      </header>

      {notice && (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-base-content/10 bg-base-content/5 px-4 py-3 text-sm text-base-content/70">
          <span className="flex-1">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss message"
            className="btn btn-ghost btn-xs rounded-full"
          >
            <FaTimes className="w-3 h-3" />
          </button>
        </div>
      )}

      {loading && reviews.length === 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="card card-body shadow-xl p-5">
              <div className="animate-pulse rounded-lg bg-base-content/10 h-20 w-full" />
            </div>
          ))}
        </div>
      )}

      {error && !loading && (
        <div className="card card-body shadow-xl p-6">
          <p className="text-sm text-error">{error}</p>
          <button
            type="button"
            onClick={() => setReloadToken((token) => token + 1)}
            className="btn btn-sm btn-outline rounded-full mt-4 self-start"
          >
            Try again
          </button>
        </div>
      )}

      {!loading && !error && reviews.length === 0 && (
        <div className="card card-body shadow-xl p-6 sm:p-8 text-center">
          <FaStar className="mx-auto text-primary/40 w-6 h-6" />
          <p className="mt-3 text-sm font-medium text-base-content">
            No reviews yet
          </p>
          <p className="mt-1 text-sm text-base-content/50">
            Be the first to leave one.
          </p>
        </div>
      )}

      {reviews.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {reviews.map((review) => (
            <ReviewCard key={review.id} review={review} />
          ))}
        </div>
      )}

      {open && (
        <ReviewDialog
          session={session}
          sessionError={sessionError}
          onRetrySession={retrySession}
          onClose={close}
        />
      )}
    </div>
  );
};

export default ReviewsPage;
