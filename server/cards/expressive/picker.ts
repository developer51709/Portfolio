/**
 * The admin icon picker's catalogue: a short common row first, then brands
 * sorted by what they do, then the plain symbols. One picker for every card.
 */
import { BRANDS } from './icons.ts';
import { PICKER_ICONS } from './render.ts';

export interface PickerGroup {
  title: string;
  icons: string[];
}

/** The icons most cards use, shown before any group. */
export const PICKER_COMMON: string[] = [
  'language',
  'link',
  'mail',
  'code',
  'person',
  'work',
  'star',
  'group',
  'folder_zip',
  'camera',
  'trophy',
  'location_on',
  'brand:github',
  'brand:discord',
  'brand:linkedin',
  'brand:react',
  'brand:typescript',
  'brand:python',
];

const CATEGORIES: Array<{ title: string; slugs: string[] }> = [
  {
    title: 'Languages',
    slugs: [
      'typescript',
      'javascript',
      'python',
      'rust',
      'go',
      'kotlin',
      'swift',
      'openjdk',
      'ruby',
      'php',
      'cplusplus',
      'dotnet',
      'html5',
      'css',
      'dart',
      'lua',
      'zig',
      'scala',
      'elixir',
    ],
  },
  {
    title: 'Frameworks',
    slugs: [
      'react',
      'nextdotjs',
      'vuedotjs',
      'svelte',
      'angular',
      'astro',
      'nuxt',
      'solid',
      'nodedotjs',
      'express',
      'django',
      'flask',
      'fastapi',
      'jquery',
      'bootstrap',
      'tailwindcss',
      'sass',
      'laravel',
      'springboot',
      'rubyonrails',
    ],
  },
  {
    title: 'Tools',
    slugs: [
      'git',
      'github',
      'githubactions',
      'docker',
      'kubernetes',
      'vite',
      'webpack',
      'npm',
      'pnpm',
      'bun',
      'deno',
      'eslint',
      'vitest',
      'jest',
      'cypress',
      'playwright',
      'storybook',
      'visualstudiocode',
      'terraform',
      'ansible',
      'nginx',
      'linux',
      'gnubash',
    ],
  },
  {
    title: 'Data & cloud',
    slugs: [
      'postgresql',
      'mysql',
      'sqlite',
      'mongodb',
      'redis',
      'supabase',
      'firebase',
      'prisma',
      'graphql',
      'amazonaws',
      'microsoftazure',
      'googlecloud',
      'cloudflare',
      'vercel',
      'netlify',
      'grafana',
    ],
  },
  {
    title: 'Design & more',
    slugs: [
      'figma',
      'notion',
      'openai',
      'threedotjs',
      'unity',
      'wordpress',
      'android',
      'flutter',
    ],
  },
  {
    title: 'Social',
    slugs: [
      'discord',
      'x',
      'telegram',
      'youtube',
      'instagram',
      'reddit',
      'twitch',
      'spotify',
      'bluesky',
      'threads',
      'medium',
      'devdotto',
      'stackoverflow',
      'tiktok',
      'linkedin',
      'facebook',
      'patreon',
      'tumblr',
      'soundcloud',
      'dribbble',
      'behance',
    ],
  },
];

/** Symbol names that read better with a friendlier label. */
const SYMBOL_LABELS: Record<string, string> = {
  folder_zip: 'Zip folder',
  deployed_code: 'Package',
  local_fire_department: 'Fire',
  arrow_outward: 'Arrow',
};

export function pickerLabel(id: string): string {
  if (id.startsWith('brand:')) {
    return BRANDS[id.slice(6)]?.title ?? id.slice(6);
  }
  return (
    SYMBOL_LABELS[id] ??
    id.replace(/_/g, ' ').replace(/^./, (letter) => letter.toUpperCase())
  );
}

const brandId = (slug: string): string => `brand:${slug}`;

function buildGroups(): PickerGroup[] {
  const used = new Set<string>();
  const groups: PickerGroup[] = [];
  for (const category of CATEGORIES) {
    const slugs = category.slugs.filter(
      (slug) => slug in BRANDS && !used.has(slug),
    );
    slugs.forEach((slug) => used.add(slug));
    if (slugs.length) {
      groups.push({ title: category.title, icons: slugs.map(brandId) });
    }
  }

  // Anything new in the brand table still belongs in the picker.
  const rest = Object.keys(BRANDS)
    .filter((slug) => !used.has(slug))
    .sort((a, b) =>
      pickerLabel(brandId(a)).localeCompare(pickerLabel(brandId(b))),
    );
  if (rest.length)
    groups.push({ title: 'More brands', icons: rest.map(brandId) });

  const symbols = PICKER_ICONS.filter((id) => !id.startsWith('brand:'));
  if (symbols.length) groups.push({ title: 'Symbols', icons: symbols });
  return groups;
}

export const PICKER_GROUPS: PickerGroup[] = buildGroups();
