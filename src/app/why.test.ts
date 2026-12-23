import { describe, expect, it } from 'vitest';
import type { Offer } from '../planner/types';
import { chainOfLabel } from '../ui/StoreIcon';
import { INGREDIENTS } from './catalog';
import { compareStores, makePlan } from './planning';
import type { PriceData } from './prices';
import { type AppData, emptyData } from './state';
import { listText, whyMeal, whyWeek } from './why';

const offers = (store: string, factor: number): Offer[] =>
  Object.values(INGREDIENTS).map((ing) => {
    const size = ing.packages[0] ?? (ing.unit === 'piece' ? 1 : 500);
    const unit = (ing.unit === 'piece' ? 0.4 : 4) * factor;
    const price = Math.max(0.3, Math.round(unit * (ing.unit === 'piece' ? size : size / 1000) * 100) / 100);
    return { ingredient: ing.id, name: ing.name, size, price, salePrice: null, unitPrice: unit, store };
  });
const prices = (o: Offer[]): PriceData => ({ offers: o, reference: [], deals: [], dates: {}, meta: null, stores: [] });

function household(): AppData {
  const d = emptyData();
  d.settings = {
    ...d.settings,
    budget: 140,
    soup: 'daily',
    stores: [
      { chain: 'lidl', storeId: '1', label: 'Lidl Osijek', address: 'A' },
      { chain: 'spar', storeId: '2', label: 'Spar Osijek', address: 'B' },
    ],
  };
  return d;
}

describe('why this week', () => {
  const d = household();
  const cheap = prices(offers('Lidl Osijek', 1));
  const { plan, result } = makePlan(d, cheap, 5);
  d.plan = plan;

  it('only claims what is in the week', () => {
    const reasons = whyWeek(d, result);
    const twice = result.meals.some((m) => m.source === 'leftover' && m.slot === 'lunch');
    expect(reasons.some((r) => r.icon === 'twice')).toBe(twice);
    expect(reasons.some((r) => r.icon === 'deal')).toBe(false); // nothing is on sale
    expect(reasons.some((r) => r.icon === 'home')).toBe(false); // the pantry is empty
    expect(reasons.some((r) => r.icon === 'pot')).toBe(true); // a pot of soup lasts days
    expect(reasons[reasons.length - 1].icon).toBe('check');
    for (const r of reasons) expect(r.text).not.toMatch(/undefined|—|\.\./);
  });
  it('gives a dish a reason only when it is cooked', () => {
    result.meals.forEach((m, i) => {
      if (m.source === 'leftover') expect(whyMeal(d, result, i)).toBeNull();
    });
  });
  it('writes lists plainly', () => {
    expect(listText(['a'])).toBe('a');
    expect(listText(['a', 'b', 'c'])).toBe('a, b and c');
    expect(listText(['a', 'b', 'c', 'd', 'e', 'f'])).toBe('a, b, c, d and 2 more');
  });
  it('compares one shop with the cheapest mix', () => {
    const dear = prices(offers('Spar Osijek', 1.3));
    const both = prices([...cheap.offers, ...dear.offers]);
    const [mix, lidl, spar] = compareStores(d, both, [cheap, dear]);
    expect(mix.mode).toBe('cheapest');
    expect(mix.cost).toBeLessThanOrEqual(lidl.cost + 0.01);
    expect(lidl.cost).toBeLessThan(spar.cost);
    expect(lidl.cost).toBeCloseTo(result.cost, 2);
  });
  it('finds the chain of a store label', () => {
    expect(chainOfLabel('Konzum Osijek')).toBe('konzum');
    expect(chainOfLabel('estimate')).toBeNull();
  });
});
