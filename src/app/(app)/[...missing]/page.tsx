import { notFound } from 'next/navigation';

/**
 * Any address no page matches. Sending it through the app's layout (instead of Next's bare 404)
 * means "Page not found" keeps the menus and a way Home.
 */
export default function MissingPage() {
  notFound();
}
