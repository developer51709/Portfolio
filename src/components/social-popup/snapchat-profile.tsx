import { useState } from 'react';
import { FaSnapchatGhost } from 'react-icons/fa';
import { SocialProfile } from '../../interfaces/social-profile';

interface SnapchatProfileProps {
  /** Username as the config stores it, with or without a leading @. */
  handle: string;
  href: string;
  /** Public Profile metadata when the Marketing API answered, else null. */
  profile: SocialProfile | null;
}

/**
 * Kept as plain as the other social popups: the popup header already carries
 * the platform and handle, so this only adds the snapcode (the reason to open
 * Snapchat) and the one action. Public Profile API details layer in when the
 * server has them, and anything else stays out of the way.
 */
const SnapchatProfile = ({ handle, href, profile }: SnapchatProfileProps) => {
  const username = handle.replace(/^@/, '');
  const [snapcodeBroken, setSnapcodeBroken] = useState(false);
  const subscribers = profile?.stats?.[0]?.value;
  const hasSubscribers = typeof subscribers === 'number' && subscribers > 0;

  return (
    <div className="mt-4">
      {!snapcodeBroken && (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          aria-label={`Scan the snapcode or open @${username} in Snapchat`}
          className="mx-auto block w-[112px] transition-transform duration-200 ease-out hover:scale-[1.02]"
        >
          <img
            src={`/snapchat/${username.toLowerCase()}.jpg`}
            alt={`Snapchat snapcode for @${username}`}
            width={810}
            height={1212}
            className="w-full rounded-[12px] shadow-sm ring-1 ring-base-content/10"
            onError={() => setSnapcodeBroken(true)}
          />
        </a>
      )}

      <div className="mt-3 text-center">
        <div className="text-sm font-semibold text-base-content">
          @{username}
        </div>
        {(profile?.displayName || hasSubscribers) && (
          <div className="mt-0.5 text-xs text-base-content/45">
            {profile?.displayName}
            {profile?.displayName && hasSubscribers ? ' · ' : ''}
            {hasSubscribers
              ? `${subscribers.toLocaleString()} subscribers`
              : ''}
          </div>
        )}
      </div>

      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="btn btn-primary mt-3 w-full"
      >
        <FaSnapchatGhost className="h-4 w-4" aria-hidden="true" />
        Add on Snapchat
      </a>
    </div>
  );
};

export default SnapchatProfile;
