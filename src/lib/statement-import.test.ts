import { describe, expect, it } from 'vitest';
import { centsOf, closingDate, guessChargesPositive, isoDate, linesFromItems, readPdfLines, readStatement, signed } from './statement-import';

const AMEX = [
  'Date,Description,Card Member,Account #,Amount',
  '11/03/2026,COSTCO WHOLESALE,ALEX SMITH,-41002,120.50',
  '11/03/2026,STARBUCKS,ALEX SMITH,-41002,5.25',
  '11/03/2026,STARBUCKS,ALEX SMITH,-41002,5.25',
  '11/05/2026,AUTOPAY PAYMENT - THANK YOU,ALEX SMITH,-41002,-500.00',
  '11/06/2026,"AMAZON, RETURN",ALEX SMITH,-41002,-19.99',
  'bad,row,,,x',
].join('\n');

describe('reading a statement', () => {
  it('reads dates and amounts in the usual shapes', () => {
    expect(isoDate('11/3/26')).toBe('2026-11-03');
    expect(isoDate('2026-11-03')).toBe('2026-11-03');
    expect(isoDate('20261103120000[-5:EST]')).toBe('2026-11-03');
    expect(isoDate('13/40/2026')).toBeNull();
    expect(centsOf('$1,234.56')).toBe(123456);
    expect(centsOf('(12.00)')).toBe(-1200);
    expect(centsOf('12.00 CR')).toBe(-1200);
    expect(centsOf('abc')).toBeNull();
  });

  it('reads an Amex CSV: purchases positive, identical rows kept apart', () => {
    const s = readStatement(AMEX);
    expect(s.format).toBe('csv');
    expect(s.unreadable).toBe(1);
    expect(s.chargesPositive).toBe(true);
    expect(s.rows.map((r) => signed(r, s.chargesPositive))).toEqual([-12050, -525, -525, 50000, 1999]);
    const keys = s.rows.map((r) => r.key);
    expect(new Set(keys).size).toBe(5);
    // Same file again gives the same keys.
    expect(readStatement(AMEX).rows.map((r) => r.key)).toEqual(keys);
  });

  it('reads separate debit and credit columns and skips lines above the table', () => {
    const s = readStatement(['Account: Amazon Store Card', '', 'Transaction Date,Posting Date,Description,Debit,Credit', '10/01/2026,10/02/2026,AMAZON.COM,25.00,', '10/09/2026,10/09/2026,PAYMENT,,25.00'].join('\n'));
    expect(s.chargesPositive).toBe(false);
    expect(s.rows.map((r) => [r.date, r.rawCents])).toEqual([
      ['2026-10-01', -2500],
      ['2026-10-09', 2500],
    ]);
  });

  it('guesses from the majority when there are no payments', () => {
    expect(guessChargesPositive([{ description: 'A', rawCents: 100 }, { description: 'B', rawCents: 200 }])).toBe(true);
    expect(guessChargesPositive([{ description: 'A', rawCents: -100 }, { description: 'B', rawCents: -200 }])).toBe(false);
  });

  it('reads QFX with ids and the balance', () => {
    const qfx = `OFXHEADER:100
DATA:OFXSGML
<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261101<TRNAMT>-42.10<FITID>A1<NAME>AMAZON MKTPL
</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261110<TRNAMT>100.00<FITID>A2<NAME>PAYMENT
</STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>-310.55<DTASOF>20261115</LEDGERBAL></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;
    const s = readStatement(qfx);
    expect(s.format).toBe('ofx');
    expect(s.rows.map((r) => [r.key, r.date, r.rawCents, r.description])).toEqual([
      ['fit:A1', '2026-11-01', -4210, 'AMAZON MKTPL'],
      ['fit:A2', '2026-11-10', 10000, 'PAYMENT'],
    ]);
    expect(s.balanceCents).toBe(-31055);
    expect(s.balanceDate).toBe('2026-11-15');
  });

  it('explains files it cannot read', () => {
    expect(() => readStatement('hello,world\n1,2')).toThrow(/no Date column/);
    expect(() => readStatement('Date,Description,Memo\n11/01/2026,x,y')).toThrow(/no Amount column/);
  });

  it('puts PDF text pieces back into lines, top to bottom', () => {
    expect(
      linesFromItems([
        { str: '$5.25', x: 500, y: 700.5 },
        { str: '11/04', x: 40, y: 700 },
        { str: 'STARBUCKS', x: 120, y: 701 },
        { str: 'Header', x: 40, y: 760 },
        { str: ' ', x: 0, y: 10 },
      ]),
    ).toEqual(['Header', '11/04 STARBUCKS $5.25']);
  });

  it('reads Synchrony-style PDF lines: post date, no year, year rollover, CR credits', () => {
    const s = readPdfLines(
      [
        'Statement Closing Date 01/05/2027',
        'New Balance $73.10',
        'Transaction Detail',
        '12/20 12/21 P9299 AMAZON.COM*AB12 $48.10',
        '01/02 01/02 F2340 AMAZON RETURN 10.00 CR',
        '01/03 01/03 PAYMENT - THANK YOU -$25.00',
        'Total Fees Charged This Period $0.00',
      ],
      '2027-01-10',
    );
    expect(s.rows.map((r) => [r.date, r.description, r.rawCents])).toEqual([
      ['2026-12-20', 'P9299 AMAZON.COM*AB12', 4810],
      ['2027-01-02', 'F2340 AMAZON RETURN', -1000],
      ['2027-01-03', 'PAYMENT - THANK YOU', -2500],
    ]);
    expect(s.balanceCents).toBe(-7310);
    expect(s.balanceDate).toBe('2027-01-05');
  });

  it('finds the closing date from a billing period, or falls back to today', () => {
    expect(closingDate(['Billing Period: 10/06/26 to 11/03/26'], '2026-11-20')).toBe('2026-11-03');
    expect(closingDate(['nothing here'], '2026-11-20')).toBe('2026-11-20');
  });
});
