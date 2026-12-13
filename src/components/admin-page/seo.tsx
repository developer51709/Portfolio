import { FormEvent } from 'react';
import { FaSearch } from 'react-icons/fa';
import type { AdminPageProps } from './types';
import { Field, SaveRow, Section } from './ui';

const SeoPage = ({ form, set, save, saving, savedAt }: AdminPageProps) => {
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void save({ seo: { title: form.title, description: form.description } });
  };

  return (
    <form onSubmit={onSubmit}>
      <Section
        icon={<FaSearch className="w-5 h-5" />}
        title="Search and social metadata"
        description="Overrides gitprofile.config.ts at runtime. An empty field keeps the repository value."
      >
        <div className="grid gap-4">
          <Field
            label="Title"
            value={form.title}
            maxLength={120}
            counter
            placeholder={CONFIG.seo?.title ?? ''}
            onChange={(title) => set({ title })}
          />
          <Field
            label="Description"
            value={form.description}
            maxLength={300}
            counter
            placeholder={CONFIG.seo?.description ?? ''}
            onChange={(description) => set({ description })}
          />

          <p className="rounded-[20px] bg-field/60 px-4 py-3 text-xs leading-relaxed text-base-content/45">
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
