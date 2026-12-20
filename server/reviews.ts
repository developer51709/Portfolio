/**
 * Visitor reviews, stored on the VM's persistent disk beside the settings.
 *
 * Each review keeps the Discord identity that wrote it, but only approved
 * reviews are public: a new one waits in the owner's console until it is
 * approved or denied. The public shape leaves out the Discord user id and the
 * moderation fields, so the page shows a name, a handle and a picture only.
 * Stored profiles are refreshed from Discord with the bot token so a changed
 * name, handle or picture appears without the reviewer signing in again.
 */
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fetchDiscordProfileById, hasDiscordBotToken } from './auth.ts';
import { HttpError } from './http/response.ts';
import { JsonStore } from './store.ts';

export const MIN_BODY = 10;
export const MAX_BODY = 1000;

export type ReviewStatus = 'pending' | 'approved' | 'denied';
export type ReviewDecision = 'approved' | 'denied';

export interface ReviewAuthor {
  id: string;
  /** The Discord handle, without the `@`. */
  username: string;
  /** The name Discord shows, which may differ from the handle. */
  displayName: string;
  avatar: string | null;
}

export interface Review {
  id: string;
  userId: string;
  displayName: string;
  username: string;
  avatar: string | null;
  body: string;
  status: ReviewStatus;
  createdAt: string;
  reviewedAt: string | null;
}

/** What the public reviews page may see. */
export interface PublicReview {
  id: string;
  displayName: string;
  username: string;
  avatar: string | null;
  body: string;
  createdAt: string;
}

interface ReviewData {
  reviews: Review[];
}

const stores = new Map<string, JsonStore<ReviewData>>();
/** How often stored author profiles are re-read from Discord. */
const PROFILE_REFRESH_MS = 15 * 60_000;
const profileRefreshes = new Map<string, number>();
const profileRefreshTasks = new Map<string, Promise<void>>();

function storeFor(dataDir: string): JsonStore<ReviewData> {
  let store = stores.get(dataDir);
  if (!store) {
    store = new JsonStore<ReviewData>(path.join(dataDir, 'reviews.json'), {
      reviews: [],
    });
    stores.set(dataDir, store);
  }
  return store;
}

export const publicReview = (review: Review): PublicReview => ({
  id: review.id,
  displayName: review.displayName,
  username: review.username,
  avatar: review.avatar,
  body: review.body,
  createdAt: review.createdAt,
});

const hasSameAuthor = (
  review: Pick<Review, 'displayName' | 'username' | 'avatar'>,
  author: ReviewAuthor,
): boolean =>
  review.displayName === author.displayName &&
  review.username === author.username &&
  review.avatar === author.avatar;

/** Apply a reviewer's current Discord profile to every review they wrote. */
export async function syncReviewAuthor(
  dataDir: string,
  author: ReviewAuthor,
): Promise<void> {
  const current = await storeFor(dataDir).read();
  if (
    !current.reviews.some(
      (review) => review.userId === author.id && !hasSameAuthor(review, author),
    )
  ) {
    return;
  }
  await storeFor(dataDir).update((data) => ({
    reviews: data.reviews.map((review) =>
      review.userId === author.id
        ? {
            ...review,
            displayName: author.displayName,
            username: author.username,
            avatar: author.avatar,
          }
        : review,
    ),
  }));
}

/**
 * Look up current Discord profiles for everyone with a stored review, at most
 * once per refresh window. Failures leave the stored profiles untouched.
 */
async function refreshReviewAuthors(dataDir: string): Promise<void> {
  if (!hasDiscordBotToken()) return;
  const now = Date.now();
  if (now - (profileRefreshes.get(dataDir) ?? 0) < PROFILE_REFRESH_MS) return;

  const running = profileRefreshTasks.get(dataDir);
  if (running) return running;

  profileRefreshes.set(dataDir, now);
  const task = (async () => {
    try {
      const data = await storeFor(dataDir).read();
      const userIds = [...new Set(data.reviews.map((review) => review.userId))];
      const results = await Promise.all(
        userIds.map(
          async (userId) =>
            [userId, await fetchDiscordProfileById(userId)] as const,
        ),
      );
      const profiles = new Map<string, ReviewAuthor>();
      for (const [userId, profile] of results) {
        if (profile) profiles.set(userId, profile);
      }
      if (profiles.size === 0) return;

      const current = await storeFor(dataDir).read();
      if (
        !current.reviews.some((review) => {
          const profile = profiles.get(review.userId);
          return profile && !hasSameAuthor(review, profile);
        })
      ) {
        return;
      }
      await storeFor(dataDir).update((latest) => ({
        reviews: latest.reviews.map((review) => {
          const profile = profiles.get(review.userId);
          return profile && !hasSameAuthor(review, profile)
            ? {
                ...review,
                displayName: profile.displayName,
                username: profile.username,
                avatar: profile.avatar,
              }
            : review;
        }),
      }));
    } catch (error) {
      console.error(
        'Could not refresh review profiles:',
        (error as Error).message,
      );
    } finally {
      profileRefreshTasks.delete(dataDir);
    }
  })();
  profileRefreshTasks.set(dataDir, task);
  return task;
}

/** Newest first: the page reads like a feed. */
export async function listApprovedReviews(
  dataDir: string,
): Promise<PublicReview[]> {
  await refreshReviewAuthors(dataDir);
  const data = await storeFor(dataDir).read();
  return data.reviews
    .filter((review) => review.status === 'approved')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(publicReview);
}

/** The console's list: waiting reviews first, then the decided ones. */
export async function listReviews(dataDir: string): Promise<Review[]> {
  await refreshReviewAuthors(dataDir);
  const data = await storeFor(dataDir).read();
  const order: Record<ReviewStatus, number> = {
    pending: 0,
    approved: 1,
    denied: 2,
  };
  return [...data.reviews].sort(
    (a, b) =>
      order[a.status] - order[b.status] ||
      b.createdAt.localeCompare(a.createdAt),
  );
}

/**
 * Store a review as pending. One waiting review per account is enough: a second
 * would only make the console longer, so the visitor is told to wait.
 */
export async function createReview(
  dataDir: string,
  author: ReviewAuthor,
  body: unknown,
): Promise<Review> {
  if (typeof body !== 'string') {
    throw new HttpError(400, 'Write a review first');
  }
  const value = body.trim();
  if (value.length < MIN_BODY) {
    throw new HttpError(400, `A review needs at least ${MIN_BODY} characters`);
  }
  if (value.length > MAX_BODY) {
    throw new HttpError(400, `A review is limited to ${MAX_BODY} characters`);
  }

  let created: Review | null = null;
  await storeFor(dataDir).update((current) => {
    if (
      current.reviews.some(
        (review) => review.userId === author.id && review.status === 'pending',
      )
    ) {
      throw new HttpError(
        409,
        'You already have a review waiting for approval',
      );
    }

    created = {
      id: `rvw_${randomBytes(6).toString('hex')}`,
      userId: author.id,
      displayName: author.displayName,
      username: author.username,
      avatar: author.avatar,
      body: value,
      status: 'pending',
      createdAt: new Date().toISOString(),
      reviewedAt: null,
    };
    return { reviews: [created, ...current.reviews] };
  });

  if (!created) throw new HttpError(500, 'The review could not be stored');
  return created;
}

/**
 * Take a review down: the owner removes it from the store, so it leaves the
 * public page and the console. Used to pull a published review later.
 */
export async function deleteReview(dataDir: string, id: string): Promise<void> {
  await storeFor(dataDir).update((current) => {
    if (!current.reviews.some((review) => review.id === id)) {
      throw new HttpError(404, 'Review not found');
    }
    return { reviews: current.reviews.filter((review) => review.id !== id) };
  });
}

/** Approve or deny a waiting review. Decided reviews are left alone. */
export async function decideReview(
  dataDir: string,
  id: string,
  decision: ReviewDecision,
): Promise<Review> {
  const data = await storeFor(dataDir).update((current) => {
    const index = current.reviews.findIndex((review) => review.id === id);
    const existing = current.reviews[index];
    if (index === -1 || !existing) {
      throw new HttpError(404, 'Review not found');
    }
    if (existing.status !== 'pending') {
      throw new HttpError(409, 'That review was already handled');
    }

    const reviews = [...current.reviews];
    reviews[index] = {
      ...existing,
      status: decision,
      reviewedAt: new Date().toISOString(),
    };
    return { reviews };
  });

  const updated = data.reviews.find((review) => review.id === id);
  if (!updated) throw new HttpError(500, 'The review could not be stored');
  return updated;
}
