import { describe, expect, it } from 'vitest';
import type { MealView, PlanResult } from '../planner/types';
import { mealSize } from '../planner/evaluate';
import { coachMeals, parseTargets, targetsPerAdult, weekText } from './coach';
import { DEFAULT_APP_SETTINGS, type SavedPlan, migrate, emptyData, settingsKey } from './state';

const s = { ...DEFAULT_APP_SETTINGS, adults: 1 };
const trainee = { kcal: 2800, protein: 120 };

describe('targets from Rep Coach', () => {
  it('reads the copied text, with words around it', () => {
    expect(parseTargets('My targets.\n{"app":"rep-coach","kind":"targets","v":1,"kcal":3000,"protein":120}\n')).toEqual({ kcal: 3000, protein: 120 });
  });
  it('refuses anything else', () => {
    for (const t of ['', 'hello', '{', '{"app":"pantry-planner","kind":"week"}', '{"app":"rep-coach","kind":"targets","kcal":90000,"protein":120}', '{"app":"rep-coach","kind":"targets","kcal":"2800","protein":120}'])
      expect(parseTargets(t)).toBeNull();
  });
  it('plans as before when nobody trains', () => {
    expect(targetsPerAdult(s)).toEqual({ energy: 2200, protein: 60, plate: 1 });
    expect(settingsKey(s)).not.toContain('trainee');
    expect(migrate({ ...emptyData(), settings: { ...s, trainee: undefined as never } }).settings.trainee ?? null).toBeNull();
  });
  it('leaves room for a shake that is not in the plan', () => {
    const own = { breakfast: 850, lunch: 750, snack: 400, dinner: 800 };
    const t = parseTargets(JSON.stringify({ app: 'rep-coach', kind: 'targets', v: 1, kcal: 2800, protein: 120, own: { ...own, brunch: 5 } }))!;
    expect(t.own).toEqual(own);
    // Lunch, dinner and dessert planned (70% of a day): 2800 - 850 - 400 = 1550 kcal for them.
    expect(targetsPerAdult({ ...s, meals: ['lunch', 'dinner', 'dessert'], trainee: t }).energy * 0.7).toBeCloseTo(1550);
    expect(targetsPerAdult({ ...s, meals: ['breakfast', 'lunch', 'dinner', 'snack', 'dessert'], trainee: t }).energy).toBeCloseTo(2800);
  });
  it('one of two adults takes a bigger plate and still gets the full target', () => {
    expect(targetsPerAdult({ ...s, trainee })).toEqual({ energy: 2800, protein: 120, plate: 1 });
    const two = targetsPerAdult({ ...s, adults: 2, trainee });
    expect(two.energy).toBe(2500);
    expect(two.energy * two.plate).toBeCloseTo(2800);
    expect(two.protein * two.plate).toBeCloseTo(120);
  });
});

describe('portions for a higher target', () => {
  const recipeOf = () => ({ mealTypes: ['dinner'], facts: { perServing: { kcal: 600 } } });
  const meals = [{ day: 0, slot: 'dinner' as const, recipeId: 'x', source: 'cook' as const }];
  it('grow above 2200 kcal only', () => {
    expect(mealSize(meals, 0, recipeOf)).toBe(1);
    expect(mealSize(meals, 0, recipeOf, 1800)).toBe(1);
    expect(mealSize(meals, 0, recipeOf, 2200)).toBe(1);
    expect(mealSize(meals, 0, recipeOf, 2800)).toBe(1.5);
  });
});

describe('the week for Rep Coach', () => {
  const view = (slot: MealView['slot'], title: string, kcal: number, protein: number) => ({ date: '2026-12-28', slot, recipeId: title.toLowerCase(), title, kcal, protein }) as MealView;
  const plan = { startDate: '2026-12-28', meals: [{ slot: 'starter', with: 'dinner' }, { slot: 'dinner' }, { slot: 'breakfast' }] } as unknown as SavedPlan;
  const result = { views: [view('starter', 'Soup', 100, 5), view('dinner', 'Stew', 900, 50), view('breakfast', 'Oats', 500, 20)] } as PlanResult;
  it('adds a starter to its meal and uses the bigger plate', () => {
    expect(coachMeals(plan, result, { ...s, trainee })).toEqual([
      { date: '2026-12-28', slot: 'dinner', id: 'stew', title: 'Stew + Soup', kcal: 1000, protein: 55 },
      { date: '2026-12-28', slot: 'breakfast', id: 'oats', title: 'Oats', kcal: 500, protein: 20 },
    ]);
    expect(coachMeals(plan, result, { ...s, adults: 2, trainee })[1].kcal).toBe(560);
  });
  it('is text with one JSON object in it', () => {
    const t = weekText(plan, result, { ...s, trainee });
    expect(JSON.parse(t.slice(t.indexOf('{')))).toMatchObject({ app: 'pantry-planner', kind: 'week', v: 1, start: '2026-12-28' });
  });
});
