import type { Area } from '@/db/schema';

export type TileKey = 'job' | 'rental' | 'benefits' | 'business' | 'business-income' | 'personal' | 'other-income' | 'fixed' | 'recurring';

/** What each Cash flow number adds up. Net tiles are income minus costs. */
export const TILES: Record<
  TileKey,
  {
    title: string;
    /** The area a tile covers. Fixed and recurring tiles span every area, so they have none. */
    area: Area | null;
    net: boolean;
    kind?: 'income' | 'expense';
    flag?: 'fixed' | 'recurring';
  }
> = {
  job: { title: 'Job income', area: 'job', net: false, kind: 'income' },
  rental: { title: 'Business investment, net', area: 'rental', net: true },
  benefits: { title: 'Card benefits', area: 'card_benefit', net: false, kind: 'income' },
  business: { title: 'Business expenses', area: 'business', net: false, kind: 'expense' },
  'business-income': { title: 'Business income', area: 'business', net: false, kind: 'income' },
  personal: { title: 'Personal spending', area: 'personal', net: false, kind: 'expense' },
  'other-income': { title: 'Other income', area: 'personal', net: false, kind: 'income' },
  fixed: { title: 'Fixed costs', area: null, net: false, kind: 'expense', flag: 'fixed' },
  recurring: { title: 'Recurring expenses', area: null, net: false, kind: 'expense', flag: 'recurring' },
};

export const isTileKey = (value: string | undefined): value is TileKey =>
  Boolean(value && Object.hasOwn(TILES, value));
