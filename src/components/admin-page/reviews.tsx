import { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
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
import { Banner, Section, api, bouncy, message, spring } from './ui';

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
  <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden rounded-[14px] bg-primary/15">
    {review.avatar ? (
      <img src={review.avatar} alt="" className="h-full w-full object-cover" />
    ) : (
      <FaDiscord className="h-4 w-4 text-primary" />
    )}
  </span>
);

const PillButton = ({
  tone = 'tonal',
  disabled,
  onClick,
  children,
}: {
  tone?: 'filled' | 'tonal' | 'danger';
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) => (
  <motion.button
    type="button"
    onClick={onClick}
    disabled={disabled}
    whileTap={disabled ? undefined : { scale: 0.94, borderRadius: 14 }}
    whileHover={disabled ? undefined : { scale: 1.03 }}
    transition={bouncy}
    className={`inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-colors disabled:opacity-50 ${
      tone === 'filled'
        ? 'bg-primary text-primary-content'
        : tone === 'danger'
          ? 'bg-error/12 text-error ring-1 ring-error/25 hover:bg-error/18'
          : 'bg-base-content/8 text-base-content/75 hover:bg-base-content/12'
    }`}
  >
    {children}
  </motion.button>
);

const StatusChip = ({ status }: { status: AdminReview['status'] }) =>
  status === 'pending' ? null : (
    <span
      className={`flex-shrink-0 rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] ${
        status === 'approved'
          ? 'bg-success/12 text-success'
          : 'bg-error/12 text-error/80'
      }`}
    >
      {status}
    </span>
  );

const Empty = ({ children }: { children: React.ReactNode }) => (
  <div className="rounded-[22px] border border-dashed border-base-content/12 px-4 py-6 text-center text-xs leading-relaxed text-base-content/40">
    {children}
  </div>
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
  <motion.div
    layout
    initial={{ opacity: 0, y: 8 }}
    animate={{ opacity: 1, y: 0 }}
    transition={spring}
    className="rounded-[24px] bg-field p-4 ring-1 ring-base-content/6"
  >
    <div className="flex items-start gap-3">
      <Avatar review={review} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="truncate text-sm font-semibold text-base-content">
            {review.displayName}
          </span>
          <span className="text-xs text-base-content/45">
            @{review.username}
          </span>
        </div>
        <p className="mt-1 text-[11px] text-base-content/35">
          {when(review.createdAt)}
          {review.reviewedAt ? ` · reviewed ${when(review.reviewedAt)}` : ''}
        </p>
      </div>
      <StatusChip status={review.status} />
    </div>

    <p className="mt-3 whitespace-pre-line break-words text-sm leading-relaxed text-base-content/80">
      {review.body}
    </p>

    {review.status === 'pending' && onDecide && (
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        <PillButton
          tone="filled"
          onClick={() => onDecide(review, 'approved')}
          disabled={busy === review.id}
        >
          <FaCheck className="w-3 h-3" /> Approve
        </PillButton>
        <PillButton
          tone="danger"
          onClick={() => onDecide(review, 'denied')}
          disabled={busy === review.id}
        >
          <FaTimes className="w-3 h-3" /> Deny
        </PillButton>
        {busy === review.id && (
          <span className="text-[11px] text-base-content/40">Saving…</span>
        )}
      </div>
    )}

    {review.status === 'approved' && onTakeDown && (
      <div className="mt-3.5 flex items-center gap-2">
        <PillButton
          tone="danger"
          onClick={() => onTakeDown(review)}
          disabled={busy === review.id}
        >
          <FaTrash className="w-3 h-3" /> Take down
        </PillButton>
        {busy === review.id && (
          <span className="text-[11px] text-base-content/40">Removing…</span>
        )}
      </div>
    )}
  </motion.div>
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
      <Empty>{empty}</Empty>
    ) : (
      <div className="grid gap-2.5">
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
    <div className="grid gap-5">
      {error && <Banner tone="error">{error}</Banner>}

      <Section
        icon={<FaStar className="w-4 h-4" />}
        title={`Pending reviews (${pending.length})`}
        description="Approve to publish a review on /reviews, or deny to keep it off the site."
      >
        <div className="mb-3.5 flex justify-end">
          <PillButton onClick={() => void load()} disabled={loading}>
            <FaSyncAlt className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </PillButton>
        </div>
        {loading && reviews.length === 0 ? (
          <div className="h-24 w-full animate-pulse rounded-[24px] bg-field" />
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
