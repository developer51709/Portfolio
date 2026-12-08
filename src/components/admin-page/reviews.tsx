import { useCallback, useEffect, useState } from 'react';
import {
  FaCheck,
  FaDiscord,
  FaSyncAlt,
  FaStar,
  FaTimes,
  FaTrash,
} from 'react-icons/fa';
import type { AdminReview, AdminReviewList } from '../../interfaces/reviews';
import type { AdminPageProps } from './types';
import { Banner, Section, api, message } from './ui';

const when = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
};

const Avatar = ({ review }: { review: AdminReview }) => (
  <span className="w-9 h-9 flex-shrink-0 rounded-full overflow-hidden bg-base-content/10 flex items-center justify-center">
    {review.avatar ? (
      <img src={review.avatar} alt="" className="w-full h-full object-cover" />
    ) : (
      <FaDiscord className="w-4 h-4 text-base-content/40" />
    )}
  </span>
);

const ReviewItem = ({
  review,
  busy,
  onDecide,
  onTakeDown,
}: {
  review: AdminReview;
  busy: string | null;
  onDecide?: (review: AdminReview, status: 'approved' | 'denied') => void;
  onTakeDown?: (review: AdminReview) => void;
}) => (
  <div className="glass-surface rounded-xl p-4">
    <div className="flex items-start gap-3">
      <Avatar review={review} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-sm font-medium text-base-content truncate">
            {review.displayName}
          </span>
          <span className="text-xs text-base-content/45">
            @{review.username}
          </span>
        </div>
        <p className="text-[11px] text-base-content/35 mt-0.5">
          {when(review.createdAt)}
          {review.reviewedAt ? ` · reviewed ${when(review.reviewedAt)}` : ''}
        </p>
      </div>
      {review.status !== 'pending' && (
        <span
          className={`text-[10px] uppercase tracking-widest flex-shrink-0 ${
            review.status === 'approved' ? 'text-success' : 'text-error/70'
          }`}
        >
          {review.status}
        </span>
      )}
    </div>

    <p className="mt-3 text-sm leading-relaxed text-base-content/75 whitespace-pre-line break-words">
      {review.body}
    </p>

    {review.status === 'pending' && onDecide && (
      <div className="flex flex-wrap items-center gap-2 mt-3">
        <button
          type="button"
          onClick={() => onDecide(review, 'approved')}
          disabled={busy === review.id}
          className="btn btn-xs btn-primary gap-1.5 rounded-full"
        >
          <FaCheck className="w-3 h-3" /> Approve
        </button>
        <button
          type="button"
          onClick={() => onDecide(review, 'denied')}
          disabled={busy === review.id}
          className="btn btn-xs btn-ghost gap-1.5 rounded-full text-error/80"
        >
          <FaTimes className="w-3 h-3" /> Deny
        </button>
        {busy === review.id && (
          <span className="text-[11px] text-base-content/40">Saving…</span>
        )}
      </div>
    )}

    {review.status === 'approved' && onTakeDown && (
      <div className="flex items-center gap-2 mt-3">
        <button
          type="button"
          onClick={() => onTakeDown(review)}
          disabled={busy === review.id}
          className="btn btn-xs btn-ghost gap-1.5 rounded-full text-error/80"
        >
          <FaTrash className="w-3 h-3" /> Take down
        </button>
        {busy === review.id && (
          <span className="text-[11px] text-base-content/40">Removing…</span>
        )}
      </div>
    )}
  </div>
);

const ReviewsAdminPage = ({ onExpired }: AdminPageProps) => {
  const [reviews, setReviews] = useState<AdminReview[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api<AdminReviewList>('/api/admin/reviews');
      setReviews(data.reviews);
      setError(null);
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setLoading(false);
    }
  }, [onExpired]);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (review: AdminReview, status: 'approved' | 'denied') => {
    setBusy(review.id);
    setError(null);
    try {
      await api(`/api/admin/reviews/${encodeURIComponent(review.id)}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      await load();
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(null);
    }
  };

  const takeDown = async (review: AdminReview) => {
    if (
      !window.confirm(
        `Take down this review from ${review.displayName}? It stops showing on /reviews.`,
      )
    ) {
      return;
    }
    setBusy(review.id);
    setError(null);
    try {
      await api(`/api/admin/reviews/${encodeURIComponent(review.id)}`, {
        method: 'DELETE',
      });
      await load();
    } catch (err) {
      if (!onExpired(err)) setError(message(err));
    } finally {
      setBusy(null);
    }
  };

  const pending = reviews.filter((review) => review.status === 'pending');
  const approved = reviews.filter((review) => review.status === 'approved');
  const denied = reviews.filter((review) => review.status === 'denied');

  const list = (
    items: AdminReview[],
    empty: string,
    options: {
      decide?: (review: AdminReview, status: 'approved' | 'denied') => void;
      takeDown?: (review: AdminReview) => void;
    } = {},
  ) =>
    items.length === 0 ? (
      <p className="text-xs text-base-content/40">{empty}</p>
    ) : (
      <div className="space-y-2">
        {items.map((review) => (
          <ReviewItem
            key={review.id}
            review={review}
            busy={busy}
            onDecide={options.decide}
            onTakeDown={options.takeDown}
          />
        ))}
      </div>
    );

  return (
    <div className="space-y-6">
      {error && <Banner tone="error">{error}</Banner>}

      <Section
        icon={<FaStar className="w-4 h-4" />}
        title={`Pending reviews (${pending.length})`}
        description="Approve to publish a review on /reviews, or deny to keep it off the site."
      >
        <div className="flex justify-end mb-3">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="btn btn-xs btn-ghost gap-2 rounded-full"
          >
            <FaSyncAlt className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
        {loading && reviews.length === 0 ? (
          <div className="animate-pulse rounded-xl bg-base-content/10 h-24 w-full" />
        ) : (
          list(
            pending,
            'Nothing waiting. New reviews show up here until you decide.',
            { decide },
          )
        )}
      </Section>

      <Section
        icon={<FaCheck className="w-4 h-4" />}
        title={`Published reviews (${approved.length})`}
        description="These are live on the public reviews page. Take one down to remove it for good."
      >
        {list(approved, 'No reviews are published yet.', { takeDown })}
      </Section>

      <Section
        icon={<FaTimes className="w-4 h-4" />}
        title={`Denied reviews (${denied.length})`}
        description="Kept for reference. They are never shown on the site."
      >
        {list(denied, 'No reviews have been denied.')}
      </Section>
    </div>
  );
};

export default ReviewsAdminPage;
