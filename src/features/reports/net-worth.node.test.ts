import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { type AccountKind, emptyCardSettings } from '../../lib/account-kind.ts';
import type { LendingKind } from '../../lib/lending.ts';
import type { NetWorthAccount, NetWorthInput, WorthGroup } from './net-worth.ts';
import { monthIndex as month, utcDay as day } from '../../test/days.ts';

// Resolve the `@/lib/` path alias that the app bundler provides.
const hooks = registerHooks({
  resolve: (specifier, context, next) =>
    specifier.startsWith('@/lib/')
      ? {
          url: new URL(`../../lib/${specifier.slice(6)}.ts`, import.meta.url).href,
          shortCircuit: true,
        }
      : next(specifier, context),
});
const { compositionBar, netWorth, worthGroups, worthWaterfall } = await import('./net-worth.ts');
const { waterfallAmount } = await import('./report-text.ts');
hooks.deregister();

// Friday 13 November 2026.
const today = day(2026, 11, 13);
const cash = {
  id: 1,
  name: 'Cash',
  currencyCode: 'BDT',
  openingBalanceMinor: 1000,
  archived: false,
  kind: 'LIQUID',
} satisfies NetWorthAccount;
const card = {
  id: 2,
  name: 'Card',
  currencyCode: 'BDT',
  openingBalanceMinor: 0,
  archived: false,
  kind: 'CREDIT_CARD',
  card: emptyCardSettings,
} satisfies NetWorthAccount;
const wise = {
  id: 3,
  name: 'Wise',
  currencyCode: 'USD',
  openingBalanceMinor: 10,
  archived: false,
  kind: 'LIQUID',
} satisfies NetWorthAccount;
const rate = { base: 'USD', quote: 'BDT', rate: 100 };
const changes = [
  { accountId: 1, month: month(2026, 9), changeMinor: 500 },
  { accountId: 1, month: month(2026, 11), changeMinor: -200 },
  { accountId: 2, month: month(2026, 10), changeMinor: -300 },
  { accountId: 3, month: month(2026, 10), changeMinor: 5 },
];
const lend = (kind: LendingKind, amountMinor: number, date: number, currencyCode = 'BDT') => ({
  personId: 1,
  kind,
  amountMinor,
  date,
  currencyCode,
});

test('net worth is one line at the Display Rate, with one point for each month end', () => {
  const result = netWorth(
    { accounts: [cash, card, wise], changes, lending: [], rate, mainCurrency: 'BDT', today },
    3,
  );
  assert.deepEqual(
    result.points.map((point) => point.day),
    [day(2026, 8, 31), day(2026, 9, 30), day(2026, 10, 31), today],
  );
  assert.equal(result.series.length, 1);
  const [series] = result.series;
  assert.equal(series.currencyCode, 'BDT');
  assert.deepEqual(series.accounts, [2000, 2500, 2700, 2500]);
  assert.equal(series.totalMinor, 2500);
  assert.deepEqual(
    result.accounts.map((a) => [a.name, a.balanceMinor, a.mainMinor]),
    [
      ['Cash', 1300, 1300],
      ['Card', -300, -300],
      ['Wise', 15, 1500],
    ],
  );
});

test('without a usable Display Rate, each Currency has its own line', () => {
  const result = netWorth(
    { accounts: [cash, card, wise], changes, lending: [], rate: null, mainCurrency: 'BDT', today },
    1,
  );
  assert.deepEqual(
    result.series.map((s) => [s.currencyCode, s.accounts]),
    [
      ['BDT', [1200, 1000]],
      ['USD', [15, 15]],
    ],
  );
  assert.equal(result.accounts[2].mainMinor, null);
});

test('lending adds what people owe you and takes away what you owe, as of each point', () => {
  const lending = [
    lend('LEND', 400, day(2026, 10, 3)),
    lend('RECEIVE_REPAYMENT', 100, day(2026, 11, 2)),
    lend('BORROW', 50, day(2026, 9, 9)),
    lend('LEND', 7, day(2026, 11, 20)),
  ];
  const result = netWorth(
    { accounts: [cash], changes, lending, rate, mainCurrency: 'BDT', today },
    2,
  );
  const [series] = result.series;
  assert.deepEqual(series.accounts, [1500, 1500, 1300]);
  assert.deepEqual(series.withLending, [1450, 1850, 1550]);
  assert.deepEqual(series.lending, { oweYouMinor: 300, youOweMinor: 50 });
});

test('all history starts at the first month with activity', () => {
  const result = netWorth(
    { accounts: [cash], changes, lending: [], rate, mainCurrency: 'BDT', today },
    'all',
  );
  assert.equal(result.points[0].day, day(2026, 9, 30));
  assert.equal(result.points.length, 3);
  const empty = netWorth(
    { accounts: [cash], changes: [], lending: [], rate, mainCurrency: 'BDT', today },
    'all',
  );
  assert.deepEqual(
    empty.points.map((point) => point.day),
    [today],
  );
});

test('Net worth includes the Investment while the Liquid line includes the Credit Card', () => {
  const fund: NetWorthAccount = { ...wise, kind: 'INVESTMENT' };
  const {
    series: [series],
  } = netWorth(
    { accounts: [cash, card, fund], changes, lending: [], rate, mainCurrency: 'BDT', today },
    1,
  );
  assert.deepEqual(series.accounts, [2700, 2500]);
  assert.deepEqual(series.liquidNet, [1200, 1000]);
  assert.deepEqual(series.composition, { LIQUID: 1300, INVESTMENT: 1500, CREDIT_CARD: -300 });
});

test('the composition retains proportions when converted balances round to zero', () => {
  const accounts: NetWorthAccount[] = [
    { ...cash, openingBalanceMinor: 40 },
    { ...cash, id: 4, openingBalanceMinor: 40, kind: 'INVESTMENT' },
  ];
  const {
    series: [series],
  } = netWorth(
    {
      accounts,
      changes: [],
      lending: [],
      rate: { ...rate, rate: 120 },
      mainCurrency: 'USD',
      today,
    },
    1,
  );
  assert.equal(series.totalMinor, 1);
  assert.equal(series.composition.LIQUID, 1 / 3);
  assert.equal(series.composition.INVESTMENT, 1 / 3);
});

const breakdownOf = (accounts: NetWorthAccount[], input: Partial<NetWorthInput> = {}) =>
  worthGroups(
    netWorth({ accounts, changes: [], lending: [], rate, mainCurrency: 'BDT', today, ...input }, 1),
  );
const names = (groups: WorthGroup[]) =>
  groups.map((group) => [group.kind, group.accounts.map((a) => a.name)]);

test('the breakdown puts Liquid, then Credit cards, then Investments, with the largest Account first', () => {
  const account = (
    id: number,
    name: string,
    openingBalanceMinor: number,
    kind: AccountKind = { kind: 'LIQUID' },
  ): NetWorthAccount => ({
    id,
    name,
    currencyCode: 'BDT',
    openingBalanceMinor,
    archived: false,
    ...kind,
  });
  const groups = breakdownOf([
    // With one combined total, the total of a group in another Currency is in the main Currency.
    { ...wise, id: 1, name: 'Fund', openingBalanceMinor: 9, kind: 'INVESTMENT' },
    account(2, 'Small', 100),
    account(3, 'Visa', -50, { kind: 'CREDIT_CARD', card: emptyCardSettings }),
    account(4, 'Empty', 0),
    { ...wise, name: 'Wise' },
    account(6, 'Big overdraft', -700),
    account(7, 'Amex', -50, { kind: 'CREDIT_CARD', card: emptyCardSettings }),
    { ...wise, id: 8, name: 'Tiny USD', openingBalanceMinor: 1 },
  ]);
  assert.deepEqual(names(groups), [
    ['LIQUID', ['Wise', 'Big overdraft', 'Small', 'Tiny USD', 'Empty']],
    ['CREDIT_CARD', ['Amex', 'Visa']],
    ['INVESTMENT', ['Fund']],
  ]);
  assert.deepEqual(
    groups.map((group) => group.totals),
    [
      [{ currencyCode: 'BDT', amountMinor: 500 }],
      [{ currencyCode: 'BDT', amountMinor: -100 }],
      [{ currencyCode: 'BDT', amountMinor: 900 }],
    ],
  );
  assert.deepEqual(
    groups.map((group) => group.share),
    [500 / 1300, -100 / 1300, 900 / 1300],
  );
});

test('the breakdown hides an empty archived Account and puts other archived Accounts last', () => {
  const groups = breakdownOf([
    { ...cash, id: 1, name: 'Old empty', openingBalanceMinor: 0, archived: true },
    { ...cash, id: 2, name: 'Old with money', openingBalanceMinor: 5000, archived: true },
    { ...cash, id: 3, name: 'Cash', openingBalanceMinor: 10 },
    {
      ...cash,
      id: 4,
      name: 'Old card',
      openingBalanceMinor: 0,
      archived: true,
      kind: 'CREDIT_CARD',
      card: emptyCardSettings,
    },
  ]);
  assert.deepEqual(names(groups), [['LIQUID', ['Cash', 'Old with money']]]);
});

test('without a Display Rate, the breakdown sorts by Currency with zero balances last, and gives a total for each Currency', () => {
  const groups = breakdownOf(
    [
      { ...wise, id: 5, name: 'Small USD', openingBalanceMinor: 1 },
      wise,
      cash,
      { ...cash, id: 6, name: 'Coins', openingBalanceMinor: 5 },
      { ...cash, id: 7, name: 'Empty', openingBalanceMinor: 0 },
      { ...cash, id: 8, name: 'Overdraft', openingBalanceMinor: -2000 },
      card,
    ],
    { rate: null },
  );
  assert.deepEqual(names(groups), [
    ['LIQUID', ['Overdraft', 'Cash', 'Coins', 'Wise', 'Small USD', 'Empty']],
    ['CREDIT_CARD', ['Card']],
  ]);
  assert.deepEqual(groups[0].totals, [
    { currencyCode: 'BDT', amountMinor: -995 },
    { currencyCode: 'USD', amountMinor: 11 },
  ]);
  assert.deepEqual(groups[1].totals, [{ currencyCode: 'BDT', amountMinor: 0 }]);
  assert.deepEqual(
    groups.map((group) => group.share),
    [null, null],
  );
});

test('the breakdown has no share when net worth is zero or less', () => {
  assert.equal(breakdownOf([{ ...cash, openingBalanceMinor: -10 }])[0].share, null);
  const zero = breakdownOf([
    { ...cash, openingBalanceMinor: 10 },
    { ...card, openingBalanceMinor: -10 },
  ]);
  assert.deepEqual(
    zero.map((group) => group.share),
    [null, null],
  );
});

test('the composition bar shows the amount owed on Credit Cards as a part of the Liquid amount', () => {
  assert.deepEqual(compositionBar({ LIQUID: 1000, CREDIT_CARD: -300, INVESTMENT: 500 }), {
    LIQUID: 700,
    CREDIT_CARD: 300,
    INVESTMENT: 500,
  });
  assert.deepEqual(compositionBar({ LIQUID: 1000, CREDIT_CARD: 200, INVESTMENT: -5 }), {
    LIQUID: 1000,
    CREDIT_CARD: 0,
    INVESTMENT: 0,
  });
  assert.deepEqual(compositionBar({ LIQUID: 100, CREDIT_CARD: -300, INVESTMENT: 0 }), {
    LIQUID: 0,
    CREDIT_CARD: 300,
    INVESTMENT: 0,
  });
});

test('the waterfall of a month goes from the start through saving and the market to the end', () => {
  assert.deepEqual(
    worthWaterfall({
      startMinor: 100_000,
      endMinor: 171_000,
      savedMinor: 57_600,
      marketMinor: 13_400,
    }),
    [
      { kind: 'start', atMinor: 100_000 },
      { kind: 'saved', fromMinor: 100_000, toMinor: 157_600 },
      { kind: 'market', fromMinor: 157_600, toMinor: 171_000 },
      { kind: 'end', atMinor: 171_000 },
    ],
  );
});

test('the waterfall puts the rest of the change in Other', () => {
  // Lending and Transactions that reports leave out moved the total by −4,800.
  assert.deepEqual(
    worthWaterfall({ startMinor: 100_000, endMinor: 136_000, savedMinor: 40_800, marketMinor: 0 }),
    [
      { kind: 'start', atMinor: 100_000 },
      { kind: 'saved', fromMinor: 100_000, toMinor: 140_800 },
      { kind: 'market', fromMinor: 140_800, toMinor: 140_800 },
      { kind: 'other', fromMinor: 140_800, toMinor: 136_000 },
      { kind: 'end', atMinor: 136_000 },
    ],
  );
});

for (const [roundingMinor, endMinor, other] of [
  [1, 140_800, undefined],
  [1, 140_801, undefined],
  [1, 140_802, { kind: 'other', fromMinor: 140_800, toMinor: 140_802 }],
  [1, 140_798, { kind: 'other', fromMinor: 140_800, toMinor: 140_798 }],
  [2, 140_801, undefined],
  [2, 140_802, undefined],
  [2, 140_803, { kind: 'other', fromMinor: 140_800, toMinor: 140_803 }],
  [2, 140_797, { kind: 'other', fromMinor: 140_800, toMinor: 140_797 }],
] as const) {
  test(`with a rounding limit of ${roundingMinor}, an end of ${endMinor} after 140800 ${other ? 'shows' : 'has no'} Other`, () => {
    const steps = worthWaterfall({
      startMinor: 100_000,
      endMinor,
      savedMinor: 40_800,
      marketMinor: 0,
      roundingMinor,
    });
    assert.deepEqual(
      steps.find((step) => step.kind === 'other'),
      other,
    );
  });
}

for (const [name, amounts, expected] of [
  ['whole thousands', [1_391_000, 57_600, 13_400], ['1391k', '+58k', '+13k', '1462k']],
  [
    'one decimal for a part under 10k',
    [1_343_000, 40_800, 12_000, -4_800],
    ['1343k', '+41k', '+12k', '−4.8k', '1391k'],
  ],
  [
    'one decimal at the start and the end when the change is under 10k, and whole amounts under 1k',
    [1_302_332, 640, -210],
    ['1302.3k', '+640', '−210', '1302.8k'],
  ],
  ['no decimal of zero', [1_347_500, 26_900, -31_400], ['1347.5k', '+27k', '−31k', '1343k']],
  ['whole thousands for a change of 10k', [100_400, 10_000, 0], ['100k', '+10k', '0', '110k']],
  ['whole thousands for a fall of 10k', [110_400, -10_000, 0], ['110k', '−10k', '0', '100k']],
  [
    'one decimal just under 10k only',
    [100_400, 9_600, 10_400, -10_400],
    ['100.4k', '+9.6k', '+10k', '−10k', '110k'],
  ],
  ['a minus sign below zero', [-226_287, -4_134, 0], ['−226.3k', '−4.1k', '0', '−230.4k']],
  ['no sign for an amount that rounds to zero', [0, 0.33, -0.01], ['0', '0', '0', '0']],
  ['1k for an amount that rounds up to it', [0, 999.6, 0], ['0', '+1k', '0', '1k']],
] as const) {
  test(`the short amounts of a waterfall have ${name}`, () => {
    const [start, saved, market, other = 0] = amounts.map((amount) => Math.round(amount * 100));
    const steps = worthWaterfall({
      startMinor: start,
      endMinor: start + saved + market + other,
      savedMinor: saved,
      marketMinor: market,
    });
    const change = saved + market + other;
    assert.deepEqual(
      steps.map((step) => waterfallAmount(step, change)),
      expected,
    );
  });
}
