import { PageLoading } from '@/components/Loading';

/**
 * Shown the moment you tap a menu item or open a detail page, until that page is ready, so the tap
 * never looks like it did nothing. The menus stay in place around it.
 */
export default function Loading() {
  return <PageLoading />;
}
