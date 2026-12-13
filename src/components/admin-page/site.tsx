import { FormEvent } from 'react';
import { FaGithub } from 'react-icons/fa';
import type { AdminPageProps } from './types';
import { Field, SaveRow, Section } from './ui';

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
        icon={<FaGithub className="w-5 h-5" />}
        title="Site identity"
        description="Overrides gitprofile.config.ts at runtime. Empty fields keep the repository value."
      >
        <div className="grid gap-4">
          <Field
            label="GitHub username"
            value={form.username}
            placeholder={CONFIG.github.username}
            onChange={(username) => set({ username })}
          />
          <Field
            label="Discord user id (Lanyard)"
            value={form.userId}
            inputMode="numeric"
            placeholder={CONFIG.lanyard?.userId ?? ''}
            hint="Powers the presence card and the Lanyard keys on the Socials page."
            onChange={(userId) => set({ userId })}
          />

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
