import { AlertTriangle, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { attentionBanner } from '@/lib/attention';

/**
 * "<bank> needs attention": on Home and at the top of Accounts. Opens that connection's own row
 * (with its Reconnect button), highlighted, instead of the top of Accounts (QA 2026-12-18 B6).
 */
export function AttentionBanner({ connections, className = 'mb-4' }: { connections: { id: number; institutionName: string; status: string }[]; className?: string }) {
  const banner = attentionBanner(connections);
  if (!banner) return null;
  return (
    <Link href={banner.href} className={`${className} flex min-h-11 items-center gap-3 rounded-2xl bg-warn-soft p-4 text-sm text-warn`} data-testid="attention-banner">
      <AlertTriangle className="size-5 shrink-0" aria-hidden />
      <span className="flex-1">{banner.text}</span>
      <ArrowRight className="size-4 shrink-0" aria-hidden />
    </Link>
  );
}
