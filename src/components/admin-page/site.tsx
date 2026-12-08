import { FormEvent } from 'react';
import { FaGithub } from 'react-icons/fa';
import type { AdminPageProps } from './types';
import { Section, SaveRow, inputClass, labelClass } from './ui';

const SitePage = ({ form, set, save, saving, savedAt }: AdminPageProps) => {
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save({
      github: { username: form.username },
      lanyard: { userId: form.userId },
    });
  };

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <Section
        icon={<FaGithub className="w-4 h-4" />}
        title="Site identity"
        description="Overrides gitprofile.config.ts at runtime. Empty fields keep the repository value."
      >
        <div className="grid gap-4">
          <label className="block">
            <span className={labelClass}>GitHub username</span>
            <input
              className={inputClass}
              value={form.username}
              placeholder={CONFIG.github.username}
              onChange={(event) => set({ username: event.target.value })}
            />
          </label>

          <label className="block">
            <span className={labelClass}>Discord user id (Lanyard)</span>
            <input
              className={inputClass}
              value={form.userId}
              placeholder={CONFIG.lanyard?.userId ?? ''}
              inputMode="numeric"
              onChange={(event) => set({ userId: event.target.value })}
            />
            <span className="block text-[11px] text-base-content/30 mt-1">
              Powers the presence card and the Lanyard keys on the Socials page.
            </span>
          </label>

          <SaveRow
            saving={saving}
            savedAt={savedAt}
            label="Save site identity"
          />
        </div>
      </Section>
    </form>
  );
};

export default SitePage;
