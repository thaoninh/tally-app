'use client';

import { offline } from '@/lib/friendly-error';
import { Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  addCategory,
  editCategory,
  removeCategory,
  addProperty,
  savePhoneNumber,
} from '@/app/actions';
import { AREAS, type Area, type CategoryKind } from '@/db/schema';
import { AREA_LABELS } from '@/lib/format';
import { authClient } from '@/lib/auth-client';
import { categoryLabel } from '@/lib/categories';
import { formatPhone } from '@/lib/phone';
import type { CategoryRow } from '@/server/data';
import { useAction, useConfirm, useToast } from './Feedback';
import { buttonClass } from './ui';

const input = 'rounded-xl border border-line bg-surface-2 px-3 py-2 text-base outline-none focus:border-accent sm:text-sm';

export function CategoryEditor({
  category,
  deleteWarning,
  suffix,
}: {
  category: CategoryRow;
  deleteWarning?: string;
  suffix?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const confirm = useConfirm();
  const act = useAction();
  const toast = useToast();
  // Edits save when you leave the box (or pick an area) and say "Saved", like every Settings choice.
  const save = (patch: Parameters<typeof editCategory>[1]) =>
    start(async () => {
      await act(() => editCategory(category.id, patch), { success: `Saved ${patch.name?.trim() || category.name}` });
      // Refresh either way: on failure it puts the saved name back in the box.
      router.refresh();
    });
  const remove = async () => {
    const ok = await confirm({
      title: `Delete ${category.name}?`,
      body: deleteWarning ?? 'Its transactions go back to Review.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    start(async () => {
      const done = await act(() => removeCategory(category.id), { success: `${category.name} deleted` });
      if (done.ok) router.refresh();
    });
  };
  return (
    <li className="flex items-center gap-2 py-2">
      <input
        defaultValue={category.emoji}
        aria-label={`Icon for ${category.name}`}
        className={`${input} w-12 px-1 text-center`}
        onBlur={(e) => e.target.value !== category.emoji && save({ emoji: e.target.value })}
      />
      <input
        defaultValue={category.name}
        aria-label={`Name of ${category.name}`}
        className={`${input} min-w-0 flex-1`}
        onBlur={(e) => e.target.value.trim() !== category.name && save({ name: e.target.value })}
      />
      {category.kind !== 'transfer' && category.parentId === null && category.kind !== 'group' && (
        <select
          aria-label={`Area of ${category.name}`}
          value={category.area}
          disabled={pending}
          onChange={(e) => save({ area: e.target.value as Area })}
          className={`${input} w-28 sm:w-40`}
        >
          {AREAS.filter((a) => a !== 'rental').map((a) => (
            <option key={a} value={a}>{AREA_LABELS[a]}</option>
          ))}
        </select>
      )}
      {suffix && <span className="w-9 shrink-0 text-[11px] text-muted sm:w-12 sm:text-xs">{suffix}</span>}
      <button
        type="button"
        aria-label={`Delete ${category.name}`}
        title={`Delete ${category.name}`}
        disabled={pending}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-muted hover:bg-surface-2 hover:text-neg disabled:opacity-50"
        onClick={remove}
      >
        <Trash2 className="size-4" aria-hidden />
      </button>
    </li>
  );
}

export function AddCategoryForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState('');
  const [kind, setKind] = useState<Exclude<CategoryKind, 'group'>>('expense');
  const [area, setArea] = useState<Area>('personal');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const result = await addCategory({ name, emoji, kind, area }).catch(offline);
          if (!result.ok) return setError(result.error);
          toast.success(`Added ${name.trim()}`);
          setName('');
          setEmoji('');
          setError(null);
          router.refresh();
        });
      }}
    >
      <input value={emoji} onChange={(e) => setEmoji(e.target.value)} placeholder="🙂" aria-label="Icon" className={`${input} w-14 text-center`} />
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New category" aria-label="Category name" className={`${input} min-w-40 flex-1`} />
      <select value={kind} onChange={(e) => setKind(e.target.value as Exclude<CategoryKind, 'group'>)} aria-label="Type" className={input}>
        <option value="expense">Spending</option>
        <option value="income">Income</option>
        <option value="transfer">Not income or spending</option>
      </select>
      {kind !== 'transfer' && (
        <select value={area} onChange={(e) => setArea(e.target.value as Area)} aria-label="Area" className={input}>
          {AREAS.filter((a) => a !== 'rental').map((a) => (
            <option key={a} value={a}>{AREA_LABELS[a]}</option>
          ))}
        </select>
      )}
      <button className={buttonClass.primary} disabled={pending || !name.trim()}>Add</button>
      {error && <p className="w-full text-sm text-neg">{error}</p>}
    </form>
  );
}

// Settings → Rules lives in its own file (search, edit, confirmed delete: QA 2026-12-17 #16).
export { RuleList } from './RuleList';

export function SignOutButton() {
  return (
    <button
      type="button"
      className={buttonClass.secondary}
      onClick={async () => {
        await authClient.signOut();
        window.location.href = '/login';
      }}
    >
      Sign out
    </button>
  );
}

export function PhoneNumberForm({ saved }: { saved: string | null }) {
  const router = useRouter();
  const [value, setValue] = useState(saved ? formatPhone(saved) : '');
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  const save = (input: string) =>
    start(async () => {
      const result = await savePhoneNumber(input).catch(offline);
      if (!result.ok) return setNote({ text: result.error, error: true });
      setValue(result.data ? formatPhone(result.data) : '');
      setNote(null);
      toast.success(result.data ? 'Saved your phone number' : 'Removed your phone number');
      router.refresh();
    });
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        save(value);
      }}
    >
      <input
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="(555) 555-0123"
        aria-label="Phone number"
        className={`${input} w-48`}
      />
      <button className={buttonClass.primary} disabled={pending}>
        Save
      </button>
      {saved && (
        <button type="button" className={buttonClass.ghost} disabled={pending} onClick={() => save('')}>
          Remove
        </button>
      )}
      {note && (
        <p className={`w-full text-sm ${note.error ? 'text-neg' : 'text-accent'}`} role="status">
          {note.text}
        </p>
      )}
    </form>
  );
}

/** Business investment: properties, and the types under each. */
export function PropertySettings({ properties }: { properties: { property: CategoryRow; types: CategoryRow[] }[] }) {
  const router = useRouter();
  const [newProperty, setNewProperty] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  return (
    <div className="space-y-5">
      {properties.map(({ property, types }) => (
        <div key={property.id} className="rounded-xl border border-line p-3">
          <ul>
            <CategoryEditor category={property} deleteWarning={`${property.name} and all its types are deleted. Their transactions go back to Review.`} />
          </ul>
          <ul className="ml-1 divide-y divide-line border-l border-line pl-2 sm:ml-4 sm:pl-3">
            {types.map((t) => (
              <CategoryEditor key={t.id} category={t} suffix={t.kind === 'income' ? 'Income' : 'Cost'} />
            ))}
          </ul>
          <AddTypeForm parentId={property.id} propertyName={property.name} />
        </div>
      ))}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const result = await addProperty(newProperty).catch(offline);
            if (!result.ok) return setError(result.error);
            toast.success(`Added ${newProperty.trim()}`);
            setNewProperty('');
            setError(null);
            router.refresh();
          });
        }}
      >
        <input
          value={newProperty}
          onChange={(e) => setNewProperty(e.target.value)}
          placeholder="New property, e.g. 12 Oak St"
          aria-label="New property name"
          className={`${input} min-w-48 flex-1`}
        />
        <button className={buttonClass.primary} disabled={pending || !newProperty.trim()}>Add property</button>
        {error && <p className="w-full text-sm text-neg">{error}</p>}
      </form>
    </div>
  );
}

function AddTypeForm({ parentId, propertyName }: { parentId: number; propertyName: string }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'income' | 'expense'>('expense');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  return (
    <form
      className="mt-2 flex flex-wrap gap-2 sm:pl-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const result = await addCategory({ name, kind, area: 'rental', parentId }).catch(offline);
          if (!result.ok) return setError(result.error);
          toast.success(`Added ${name.trim()} to ${propertyName}`);
          setName('');
          setError(null);
          router.refresh();
        });
      }}
    >
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={`New type for ${propertyName}`}
        aria-label={`New type for ${propertyName}`}
        className={`${input} min-w-40 flex-1`}
      />
      <select value={kind} onChange={(e) => setKind(e.target.value as 'income' | 'expense')} aria-label="Income or cost" className={input}>
        <option value="expense">Cost</option>
        <option value="income">Income</option>
      </select>
      <button className={buttonClass.secondary} disabled={pending || !name.trim()}>Add type</button>
      {error && <p className="w-full text-sm text-neg">{error}</p>}
    </form>
  );
}
