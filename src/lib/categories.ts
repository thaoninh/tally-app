import type { CategoryRow } from '@/server/data';

/** Investment properties: the headings under Business investment. */
export const propertiesOf = (all: CategoryRow[]) =>
  all.filter((c) => c.kind === 'group' && c.area === 'rental').sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

export const childrenOf = (all: CategoryRow[], parentId: number) =>
  all.filter((c) => c.parentId === parentId).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

/** "Property 1 · Repairs & maintenance" for a type under a property, otherwise just the name. */
export function categoryLabel(category: CategoryRow, byId: Map<number, CategoryRow>): string {
  const parent = category.parentId ? byId.get(category.parentId) : undefined;
  return parent ? `${parent.name} · ${category.name}` : category.name;
}

/** Top-level categories you file transactions under (not properties, not types inside them). */
export const isTopLevelChoice = (c: CategoryRow) => c.parentId === null && c.kind !== 'group';

/** The only valid form of the `?category=` transaction filter. */
export function parseCategoryFilter(value: string | undefined): number | undefined {
  if (!value || !/^[1-9]\d*$/.test(value)) return undefined;
  return Number(value);
}

/** Options for a category filter: ordinary categories, then each property's types. */
export function categoryFilterOptions(all: CategoryRow[]) {
  const byId = new Map(all.map((c) => [c.id, c]));
  const label = (c: CategoryRow) => `${c.emoji} ${categoryLabel(c, byId)}`;
  return {
    top: all.filter(isTopLevelChoice).sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id).map((c) => ({ id: c.id, label: label(c) })),
    groups: propertiesOf(all).map((p) => ({
      id: p.id,
      name: p.name,
      options: childrenOf(all, p.id).map((c) => ({ id: c.id, label: label(c) })),
    })),
  };
}
export type CategoryFilterOptions = ReturnType<typeof categoryFilterOptions>;

/** Whether `id` is one of the choices in `options`. */
export const isCategoryFilterOption = (options: CategoryFilterOptions, id: number) =>
  options.top.some((c) => c.id === id) || options.groups.some((g) => g.options.some((c) => c.id === id));
