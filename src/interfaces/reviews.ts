/**
 * Contracts for visitor reviews (`/reviews` and the console's reviews page).
 *
 * The public list only carries what the page shows; the owner's console also
 * sees the status and the moderation timestamps.
 */

export type ReviewStatus = 'pending' | 'approved' | 'denied';

export interface ReviewAuthor {
  id: string;
  /** The Discord handle, without the `@`. */
  username: string;
  /** The name Discord shows. */
  displayName: string;
  avatar: string | null;
}

export interface PublicReview {
  id: string;
  displayName: string;
  username: string;
  avatar: string | null;
  body: string;
  createdAt: string;
}

export interface AdminReview extends PublicReview {
  userId: string;
  status: ReviewStatus;
  reviewedAt: string | null;
}

export interface ReviewSession {
  authenticated: boolean;
  user: ReviewAuthor | null;
  /** False when the server has no Discord application configured. */
  configured: boolean;
}

export interface ReviewList {
  reviews: PublicReview[];
}

export interface AdminReviewList {
  reviews: AdminReview[];
}
