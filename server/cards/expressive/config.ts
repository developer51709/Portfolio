/**
 * Turn the saved README settings (plus preview query overrides) into the config
 * every block draws from.
 *
 * The admin page passes its unsaved values as query parameters, so the preview
 * comes from the same renderer as the README image.
 */
import type { ProfileCardSettings, SiteSettings } from '../../settings.ts';
import {
  BLOCKS,
  PROJECT_ICONS,
  type BlockId,
  type CardConfig,
  type ProjectChoice,
} from './render.ts';
import type { SchemeName, ShapeName } from './types.ts';

const USERNAME = 'developer51709';
const HEX = /^#[0-9a-fA-F]{6}$/;
const SCHEMES: readonly SchemeName[] = [
  'tonalSpot',
  'vibrant',
  'expressive',
  'fidelity',
  'monochrome',
];
const SHAPES: readonly ShapeName[] = [
  'cookie',
  'cookie12',
  'clover',
  'sunny',
  'flower',
  'pill',
  'soft',
  'gem',
];

export const DEFAULT_ABOUT = [
  'Full-stack developer',
  'Discord infrastructure',
  'Automation',
];
export const DEFAULT_STACK = ['TypeScript', 'React', 'Node.js', 'Python'];

function list(value: string | null, fallback: string[], max: number): string[] {
  if (!value) return fallback;
  return value
    .split('|')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, max);
}

/** One `p0=repo,icon,shape` query value for the admin preview. */
function projectChoice(value: string | null): ProjectChoice | null {
  if (value === null) return null;
  const [repo = '', icon = '', shape = ''] = value.split(',');
  return {
    repo: repo.trim().slice(0, 100),
    icon: PROJECT_ICONS.includes(icon.trim()) ? icon.trim() : '',
    shape: SHAPES.includes(shape.trim() as ShapeName)
      ? (shape.trim() as ShapeName)
      : '',
  };
}

function savedChoice(entry: ProjectChoice | undefined): ProjectChoice {
  if (!entry) return { repo: '', icon: '', shape: '' };
  return {
    repo: entry.repo,
    icon: PROJECT_ICONS.includes(entry.icon) ? entry.icon : '',
    shape: SHAPES.includes(entry.shape as ShapeName) ? entry.shape : '',
  };
}

export function resolveConfig(
  settings: SiteSettings,
  query: URLSearchParams,
): CardConfig {
  const saved: ProfileCardSettings = settings.profileCard;
  const seedValue = (query.get('seed') ?? saved.seed).trim();
  const schemeValue = (query.get('scheme') ?? saved.scheme).trim();
  const shapeValue = (query.get('shape') ?? saved.avatarShape).trim();
  const themeValue = (query.get('theme') ?? saved.theme).trim();
  const flag = (name: string, fallback: boolean): boolean => {
    const value = query.get(name);
    if (value === null) return fallback;
    return value !== '0' && value !== 'false';
  };
  const blocks = list(
    query.get('blocks'),
    [] as string[],
    BLOCKS.length,
  ).filter((id): id is BlockId => (BLOCKS as string[]).includes(id));
  const projects: ProjectChoice[] = [0, 1, 2, 3].map(
    (index) =>
      projectChoice(query.get(`p${index}`)) ??
      savedChoice(saved.projects[index]),
  );
  const chips = query.has('chip')
    ? query.getAll('chip')
    : saved.chips.length
      ? saved.chips
      : ['Earth', 'TypeScript · Python'];

  return {
    seed: HEX.test(seedValue) ? seedValue.toLowerCase() : '#ff5ca8',
    scheme: SCHEMES.includes(schemeValue as SchemeName)
      ? (schemeValue as SchemeName)
      : 'tonalSpot',
    avatarShape: SHAPES.includes(shapeValue as ShapeName)
      ? (shapeValue as ShapeName)
      : 'cookie12',
    greeting:
      (query.get('greeting') ?? saved.greeting).trim().slice(0, 40) ||
      "Hi, I'm",
    subtitle:
      (query.get('subtitle') ?? saved.subtitle).trim().slice(0, 140) ||
      'I build interfaces and small useful tools.',
    chips: chips
      .map((label) => label.trim().slice(0, 40))
      .filter(Boolean)
      .slice(0, 3),
    about: list(
      query.get('about'),
      saved.about.length ? saved.about : DEFAULT_ABOUT,
      5,
    ),
    stack: list(
      query.get('stack'),
      saved.stack.length ? saved.stack : DEFAULT_STACK,
      10,
    ),
    blocks: blocks.length
      ? blocks
      : saved.blocks.length
        ? saved.blocks
        : [...BLOCKS],
    projects,
    motion: flag('motion', saved.motion),
    showStats: flag('stats', saved.showStats),
    theme: themeValue === 'light' ? 'light' : 'dark',
    username:
      query.get('username')?.trim() ||
      settings.github.username.trim() ||
      USERNAME,
  };
}

export function isBlock(value: string): value is BlockId {
  return (BLOCKS as string[]).includes(value);
}
