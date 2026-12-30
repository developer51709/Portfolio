/** Contracts shared by the mail page, the admin Email page and the server. */
export type EmailDirection = 'inbound' | 'outbound';
export type EmailFolder = 'inbox' | 'sent' | 'all' | 'trash';

export interface EmailMailbox {
  id: string;
  local: string;
  address: string;
  name: string;
  color: string;
  createdAt: string;
}

export type EmailAccessRole = 'partner' | 'moderator' | 'trusted';

export interface EmailAccessEntry {
  id: string;
  discordId: string;
  label: string;
  role: EmailAccessRole;
  /** One mailbox address this person may use; empty means every mailbox. */
  mailbox?: string;
  createdAt: string;
}

export interface EmailUser {
  id: string;
  username: string;
  avatar: string | null;
  role: 'owner' | 'whitelisted';
  label: string;
}

export interface EmailSessionResponse {
  authenticated: boolean;
  user: EmailUser | null;
  configured: {
    discord: boolean;
    resend: boolean;
    webhook: boolean;
  };
  domain: string;
  emailOrigin: string | null;
  mailboxes: EmailMailbox[];
}

export interface EmailAttachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  disposition: string | null;
  contentId: string | null;
}

export interface EmailSummary {
  id: string;
  direction: EmailDirection;
  mailbox: string;
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  preview: string;
  createdAt: string;
  read: boolean;
  lastEvent: string | null;
  messageId: string | null;
  /** Message ids from In-Reply-To and References, normalised. */
  references: string[];
  attachments: EmailAttachment[];
}

export interface EmailDetail extends EmailSummary {
  html: string | null;
  text: string | null;
  headers: Record<string, string>;
}

export interface EmailListResponse {
  messages: EmailSummary[];
  warning?: string;
}

export interface AdminEmailState {
  mailboxes: EmailMailbox[];
  access: EmailAccessEntry[];
  domain: string;
  configured: {
    resend: boolean;
    webhook: boolean;
  };
  webhookUrl: string;
  mailUrl: string;
}
