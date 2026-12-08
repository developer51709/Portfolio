import { FormEvent } from 'react';
import { FaSearch } from 'react-icons/fa';
import type { AdminPageProps } from './types';
import { Section, SaveRow, inputClass, labelClass } from './ui';

const SeoPage = ({ form, set, save, saving, savedAt }: AdminPageProps) => {
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save({ seo: { title: form.title, description: form.description } });
  };

  return (
    <form onSubmit={onSubmit}>
      <Section
        icon={<FaSearch className="w-4 h-4" />}
        title="Search and social metadata"
        description="Overrides gitprofile.config.ts at runtime. An empty field keeps the repository value."
      >
        <div className="grid gap-4">
          <label className="block">
            <span className={labelClass}>Title</span>
            <input
              className={inputClass}
              value={form.title}
              maxLength={120}
              placeholder={CONFIG.seo?.title ?? ''}
              onChange={(event) => set({ title: event.target.value })}
            />
            <span className="block text-[11px] text-base-content/30 mt-1 text-right">
              {form.title.length}/120
            </span>
          </label>

          <label className="block">
            <span className={labelClass}>Description</span>
            <input
              className={inputClass}
              value={form.description}
              maxLength={300}
              placeholder={CONFIG.seo?.description ?? ''}
              onChange={(event) => set({ description: event.target.value })}
            />
            <span className="block text-[11px] text-base-content/30 mt-1 text-right">
              {form.description.length}/300
            </span>
          </label>

          <p className="text-xs text-base-content/45">
            Browser page titles update as soon as the site loads these settings;
            crawler metadata and link previews still come from the build, so the
            repository config is the fallback for anything left blank.
          </p>

          <SaveRow saving={saving} savedAt={savedAt} label="Save SEO data" />
        </div>
      </Section>
    </form>
  );
};

export default SeoPage;
