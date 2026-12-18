import type { MetadataRoute } from 'next';

/**
 * Tally's icon artwork, shared by the browser tab icon, the home-screen icons and the
 * notification images, so every place shows the same white tally marks (four strokes and a
 * slash) on teal.
 */
export const BRAND_TEAL = '#0f766e';

/** Paths of the static icons in `public/icons/` (made by `pnpm icons`). */
export const ICONS = {
  /** Large colour picture beside a notification's text. */
  notification: { src: '/icons/notification-192.png', size: 192 },
  /** Small status-bar picture on Android. Only its shape counts: white on transparent. */
  badge: { src: '/icons/badge-96.png', size: 96 },
  /** Home-screen icons. */
  any192: { src: '/icons/icon-192.png', size: 192 },
  any512: { src: '/icons/icon-512.png', size: 512 },
  /** Full-bleed home-screen icon Android crops to a circle or squircle. */
  maskable512: { src: '/icons/maskable-512.png', size: 512 },
} as const;

export type IconKind = 'rounded' | 'square' | 'maskable' | 'badge';

/** How much of the tile the marks fill, relative to the 100-unit drawing below. */
const SCALE: Record<IconKind, number> = { rounded: 1, square: 1, maskable: 0.78, badge: 1.22 };

/**
 * The tally marks as SVG on a 100×100 grid. The slash is cut out of the strokes with a
 * gap so the five marks stay distinct, even as a one-colour badge.
 */
export function tallySvg(kind: IconKind, color: string | readonly string[] = BRAND_TEAL): string {
  const stops = typeof color === 'string' ? [color] : color;
  const gradient =
    stops.length > 1
      ? `<linearGradient id="tile" x1="0" y1="0" x2="1" y2="1">${stops
          .map((c, i) => `<stop offset="${(i / (stops.length - 1)).toFixed(3)}" stop-color="${c}"/>`)
          .join('')}</linearGradient>`
      : '';
  const fill = stops.length > 1 ? 'url(#tile)' : stops[0];
  const s = SCALE[kind];
  const strokes = [24, 38, 52, 66]
    .map((x) => `<rect x="${x}" y="24" width="8" height="52" rx="4" fill="white"/>`)
    .join('');
  const slash = 'x1="17" y1="68" x2="83" y2="34" stroke-linecap="round"';
  const tile =
    kind === 'badge' ? '' : `<rect width="100" height="100" rx="${kind === 'rounded' ? 22 : 0}" fill="${fill}"/>`;
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
    `<defs>${gradient}<mask id="gap" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">` +
    `<rect width="100" height="100" fill="white"/><line ${slash} stroke="black" stroke-width="17"/></mask></defs>` +
    tile +
    `<g transform="translate(50 50) scale(${s}) translate(-50 -50)">` +
    `<g mask="url(#gap)">${strokes}</g><line ${slash} stroke="white" stroke-width="8"/></g></svg>`
  );
}

/**
 * - `rounded`: teal tile with rounded corners (browser tab, notifications, home screen).
 * - `square`: teal tile to the edges (iOS rounds it itself).
 * - `maskable`: teal to the edges, marks kept inside the central 80% safe zone.
 * - `badge`: white marks on transparent, nothing else, for Android's alpha mask.
 */
export function appIconArt(kind: IconKind, size: number, look: IconLook = DEFAULT_LOOK) {
  // A person's color theme (when they turned on "app icon too") replaces the tile color.
  const stops = look.tile && look.tile.length > 0 ? look.tile : [iconColor(look.color)];
  const color = stops[0]!;
  const background = stops.length > 1 ? `linear-gradient(135deg, ${stops.join(', ')})` : color;
  if (look.style === 'image' && look.image && kind !== 'badge') {
    // The person's own picture, cropped to the tile (maskable keeps a margin of the tile color).
    const inset = kind === 'maskable' ? Math.round(size * 0.1) : 0;
    const radius = kind === 'rounded' ? Math.round(size * 0.22) : 0;
    return (
      <div style={{ display: 'flex', width: size, height: size, background, borderRadius: radius, overflow: 'hidden', padding: inset }}>
        <img src={look.image} width={size - inset * 2} height={size - inset * 2} style={{ objectFit: 'cover' }} alt="" />
      </div>
    );
  }
  if (look.style === 'letter') {
    const scale = SCALE[kind];
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: size,
          height: size,
          background: kind === 'badge' ? 'transparent' : background,
          borderRadius: kind === 'rounded' ? Math.round(size * 0.22) : 0,
          color: 'white',
          fontSize: Math.round(size * 0.62 * scale * (kind === 'maskable' ? 0.85 : 1)),
          fontWeight: 800,
          lineHeight: 1,
        }}
      >
        {look.letter}
      </div>
    );
  }
  const src = `data:image/svg+xml;base64,${Buffer.from(tallySvg(kind, stops)).toString('base64')}`;
  return <img src={src} width={size} height={size} alt="" />;
}

/** Tile colors an installer copy can pick for its icon (Settings → Name and icon). */
export const ICON_COLORS = [
  { key: 'teal', label: 'Teal', hex: BRAND_TEAL },
  { key: 'purple', label: 'Purple', hex: '#7c3aed' },
  { key: 'gold', label: 'Gold', hex: '#a16207' },
  { key: 'blue', label: 'Blue', hex: '#1d4ed8' },
  { key: 'rose', label: 'Rose', hex: '#be123c' },
  { key: 'slate', label: 'Slate', hex: '#334155' },
] as const;
export type IconColorKey = (typeof ICON_COLORS)[number]['key'];

/** A color picked on the spectrum slider is saved as its own #rrggbb instead of a key. */
const HEX = /^#[0-9a-f]{6}$/i;

/** A saved icon color: one of ICON_COLORS' keys, or a #rrggbb from the spectrum slider. */
export const isIconColor = (value: string): boolean => HEX.test(value) || ICON_COLORS.some((c) => c.key === value);

export const iconColor = (key: string): string =>
  HEX.test(key) ? key.toLowerCase() : (ICON_COLORS.find((c) => c.key === key)?.hex ?? BRAND_TEAL);

/**
 * Longest picture (a data: URL) Settings → Name and icon saves. The browser shrinks a picked photo to
 * fit (`iconPicture` in SelfHostSettings) before sending it.
 */
export const ICON_IMAGE_MAX = 700_000;

export const ICON_STYLES = ['marks', 'letter', 'image'] as const;
export type IconStyle = (typeof ICON_STYLES)[number];

/** How the icon looks: tally marks, the app's first letter, or the person's own picture. */
export type IconLook = {
  style: IconStyle;
  color: string;
  letter: string;
  image: string | null;
  /** Tile colors from the person's color theme, overriding `color` (one color or gradient stops). */
  tile?: readonly string[];
};

export const DEFAULT_LOOK: IconLook = { style: 'marks', color: 'teal', letter: 'T', image: null };

export const isDefaultLook = (look: IconLook): boolean => look.style === 'marks' && iconColor(look.color) === BRAND_TEAL;

/** The look from saved settings; anything unknown falls back to the original. */
export function iconLookFrom(env: Record<string, string | undefined>, name: string): IconLook {
  const style = (ICON_STYLES as readonly string[]).includes(env.ICON_STYLE ?? '') ? (env.ICON_STYLE as IconStyle) : 'marks';
  const image = env.ICON_IMAGE?.startsWith('data:image/') ? env.ICON_IMAGE : null;
  const letter = (name.match(/[\p{L}\p{N}]/u)?.[0] ?? 'T').toUpperCase();
  return { style: style === 'image' && !image ? 'marks' : style, color: env.ICON_COLOR || 'teal', letter, image };
}

/**
 * The web app manifest. With `themeIcons` (a person's color theme on the app icon) the icons come from
 * that theme's folder. The original icon is the static PNGs in public/icons; a custom name's or
 * look's icon (installer copies, bug #34) is drawn on request by /app-icons/<file>.
 */
export function buildManifest(name: string, look: IconLook = DEFAULT_LOOK, themeIcons?: string): MetadataRoute.Manifest {
  const base = themeIcons ?? '/app-icons/';
  const src = (icon: { src: string }) => (isDefaultLook(look) && !themeIcons ? icon.src : icon.src.replace('/icons/', base));
  const png = (icon: { src: string; size: number }) => ({ src: src(icon), sizes: `${icon.size}x${icon.size}`, type: 'image/png' });
  return {
    name,
    short_name: name,
    description: 'Household money: accounts, spending, income and investments.',
    start_url: '/',
    display: 'standalone',
    background_color: '#f4f5f7',
    theme_color: look.tile?.[0] ?? iconColor(look.color),
    icons: [
      { ...png(ICONS.any192), purpose: 'any' },
      { ...png(ICONS.any512), purpose: 'any' },
      { ...png(ICONS.maskable512), purpose: 'maskable' },
      { src: themeIcons ? `${themeIcons}apple-180.png` : '/apple-icon', sizes: '180x180', type: 'image/png' },
    ],
  };
}

/** How the browser tries to save a picked picture, best first: a 512 PNG, then ever smaller JPEGs. */
export const PICTURE_TRIES = [
  { size: 512, type: 'image/png' },
  { size: 512, type: 'image/jpeg', quality: 0.9 },
  { size: 512, type: 'image/jpeg', quality: 0.8 },
  { size: 512, type: 'image/jpeg', quality: 0.7 },
  { size: 384, type: 'image/jpeg', quality: 0.8 },
  { size: 256, type: 'image/jpeg', quality: 0.8 },
] as const;

export type PictureTry = (typeof PICTURE_TRIES)[number];

/** The first encoding (a data: URL) no longer than `max`, or null when even the smallest is too long. */
export function firstThatFits(encode: (t: PictureTry) => string, max = ICON_IMAGE_MAX): string | null {
  for (const t of PICTURE_TRIES) {
    const url = encode(t);
    if (url.length <= max) return url;
  }
  return null;
}
