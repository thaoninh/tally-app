import { describe, expect, it } from 'vitest';
import { listAccounts, listTransactions } from './data';
import { createFakePlaid, tx } from './fake-plaid';
import { updateAccount } from './mutations';
import { connectItem, syncAll } from './sync';
import { testDb } from './test-db';

const opts = { today: '2026-11-17', now: new Date('2026-11-17T12:00:00Z') };

describe('account nicknames', () => {
  it('shows the nickname everywhere, keeps the bank name, and survives a refresh', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    fake.add(tx({ transaction_id: 'n1', amount: 12, date: '2026-11-03', name: 'COFFEE SHOP' }));
    await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    const checking = (await listAccounts(db)).find((a) => a.type === 'checking')!;
    const bankName = checking.name;
    expect(checking.nickname).toBeNull();

    await updateAccount(db, checking.id, { nickname: '  Everyday spending  ' });
    const named = (await listAccounts(db)).find((a) => a.id === checking.id)!;
    expect(named).toMatchObject({ name: 'Everyday spending', nickname: 'Everyday spending', originalName: bankName });
    expect((await listTransactions(db))[0]?.accountName).toBe('Everyday spending');

    // Refreshing from the bank doesn't undo it.
    await syncAll(db, fake.port, opts);
    expect((await listAccounts(db)).find((a) => a.id === checking.id)?.name).toBe('Everyday spending');

    // An empty nickname brings the bank's name back.
    await updateAccount(db, checking.id, { nickname: '   ' });
    const cleared = (await listAccounts(db)).find((a) => a.id === checking.id)!;
    expect(cleared).toMatchObject({ name: bankName, nickname: null });
  });

  it('tells two accounts with the same bank name apart', async () => {
    const db = await testDb();
    const fake = createFakePlaid();
    await connectItem(db, fake.port, 'public-bank', 'banking', opts);
    await connectItem(db, fake.port, 'public-invest', 'investments', opts);
    const [first, second] = (await listAccounts(db)).filter((a) => a.type !== 'credit_card');
    await updateAccount(db, first!.id, { nickname: 'HSA' });
    await updateAccount(db, second!.id, { nickname: 'Individual' });
    const names = (await listAccounts(db)).map((a) => a.name);
    expect(names).toContain('HSA');
    expect(names).toContain('Individual');
  });
});
