/**
 * The install manifest for whichever school the visitor reached. Each school
 * is its own origin (a subdomain), so each installs as its own app with its
 * own name, colour and icon.
 */

export const PLATFORM_APP_NAME = 'Sulva LMS';
const DEFAULT_COLOR = '#690dab';

/** Only a plain hex colour reaches a manifest or an icon. */
export function safeColor(value: string | null | undefined, fallback = DEFAULT_COLOR) {
  return value && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim()) ? value.trim() : fallback;
}

/** Home screens cut names off around 12 characters. */
export function shortName(name: string) {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (clean.length <= 12) return clean;
  const acronym = clean
    .split(' ')
    .filter((word) => /^[A-Za-z]/.test(word) && !/^(of|and|the|for|&)$/i.test(word))
    .map((word) => word[0]!.toUpperCase())
    .join('');
  return acronym.length >= 2 && acronym.length <= 8 ? acronym : `${clean.slice(0, 11).trimEnd()}…`;
}

/** One or two letters for the generated icon. */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter((word) => /^[A-Za-z0-9]/.test(word) && !/^(of|and|the|for)$/i.test(word));
  if (words.length === 0) return 'S';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

export const ICON_SIZES = [192, 512] as const;

export function buildManifest(input: { name?: string | null; color?: string | null }) {
  const name = input.name?.trim() || PLATFORM_APP_NAME;
  const color = safeColor(input.color);
  return {
    id: '/',
    name,
    short_name: shortName(name),
    description: `${name} classes, lessons, assignments and results.`,
    start_url: '/launch',
    scope: '/',
    display: 'standalone' as const,
    orientation: 'portrait' as const,
    background_color: '#ffffff',
    theme_color: color,
    categories: ['education'],
    icons: [
      ...ICON_SIZES.map((size) => ({ src: `/pwa-icon/${size}`, sizes: `${size}x${size}`, type: 'image/png', purpose: 'any' })),
      { src: '/pwa-icon/512?maskable=1', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'To-do', url: '/student/todo' },
      { name: 'Saved lessons', url: '/student/saved' },
    ],
  };
}
