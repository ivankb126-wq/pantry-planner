import { beforeEach, describe, expect, it, vi } from 'vitest';
import { INGREDIENTS, RECIPE_BY_ID } from './catalog';
import { DEFAULT_TRAINEE, OWN_FOOD, ownChoice, ownFood, ownOptions } from './coach';
import { useOwnFood } from './actions';
import { planInput } from './planning';
import { DEFAULT_APP_SETTINGS, type SavedPlan, type Settings, emptyData, getData, settingsKey, update } from './state';

vi.mock('./db', () => ({ dbGet: async () => undefined, dbSet: async () => undefined }));

const s: Settings = { ...DEFAULT_APP_SETTINGS, adults: 1, meals: ['lunch', 'dinner'], trainee: DEFAULT_TRAINEE };
const amount = (list: { ingredient: string; amount: number }[], id: string) => list.find((x) => x.ingredient === id)?.amount;

describe('the shake and snack outside the plan', () => {
  it('buys a week of both', () => {
    const food = ownFood(s, 7);
    expect(amount(food, 'milk')).toBe(3500);
    expect(amount(food, 'banana')).toBe(7 * (INGREDIENTS.banana?.unit === 'piece' ? 1 : (INGREDIENTS.banana?.pieceG ?? 0)));
    expect(amount(food, 'banana')).toBeGreaterThanOrEqual(7);
    expect(amount(food, 'skyr')).toBe(1750);
    expect(planInput({ ...emptyData(), settings: s }, { offers: [], reference: [] } as never, 1, '2026-12-21', []).ownFood).toHaveLength(food.length);
  });

  it('buys nothing for meals in the plan, without training, or when switched off', () => {
    expect(ownFood({ ...s, trainee: null }, 7)).toEqual([]);
    expect(ownFood({ ...s, meals: ['breakfast', 'lunch', 'dinner', 'snack'] }, 7)).toEqual([]);
    expect(ownFood({ ...s, trainee: { ...DEFAULT_TRAINEE, shop: { breakfast: null, snack: null } } }, 7)).toEqual([]);
    expect(amount(ownFood({ ...s, meals: ['breakfast', 'lunch', 'dinner'] }, 7), 'milk')).toBeUndefined();
  });

  it('respects the diet and dislikes', () => {
    expect(ownOptions({ ...s, diet: 'vegetarian' }, 'snack').some((o) => o.id.includes('tuna') || o.id.includes('chicken'))).toBe(false);
    expect(ownChoice({ ...s, dislikes: ['skyr'] }, 'snack')?.id).toBe('svjezi-sir-s-paprikom');
    expect(ownFood({ ...s, diet: 'vegan' }, 7)).toEqual([]);
  });

  it('every choice is a real recipe with real protein, made of known food', () => {
    for (const { id } of [...OWN_FOOD.breakfast.slice(1), ...OWN_FOOD.snack]) {
      const r = RECIPE_BY_ID.get(id);
      expect(r, id).toBeDefined();
      expect(r?.facts.perServing.protein, id).toBeGreaterThanOrEqual(20);
      expect(r?.ingredients.every((i) => INGREDIENTS[i.id]), id).toBe(true);
    }
  });

  it('a new choice makes a new plan key', () => {
    expect(settingsKey({ ...s, trainee: { ...DEFAULT_TRAINEE, shop: { snack: null } } })).not.toBe(settingsKey(s));
  });
});

describe('the pantry follows the shake and snack', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T10:00:00Z'));
  });

  const start = (ownDays: number | undefined) =>
    update(() => ({
      ...emptyData(),
      settings: s,
      plan: { startDate: '2026-12-21', seed: 1, meals: [], cooked: [], avoid: {}, settingsKey: '', createdAt: '', pantryAtStart: [], ...(ownDays == null ? {} : { ownDays }) } as SavedPlan,
      pantry: [{ id: 'm', ingredient: 'milk', amount: 3500, full: 3500, storage: 'fridge', addedOn: '2026-12-21' }],
    }));

  it('takes out each passed day once', () => {
    start(0);
    useOwnFood();
    useOwnFood();
    expect(getData().pantry[0]?.amount).toBe(2500);
    vi.setSystemTime(new Date('2027-01-15T10:00:00Z'));
    useOwnFood();
    expect(getData().pantry).toEqual([]);
    expect(getData().plan?.ownDays).toBe(7);
  });

  it('leaves the pantry alone for a plan made before this existed', () => {
    start(undefined);
    useOwnFood();
    expect(getData().pantry[0]?.amount).toBe(3500);
    expect(getData().plan?.ownDays).toBe(2);
  });
});
