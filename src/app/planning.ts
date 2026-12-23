// Glue between the saved app state and the planner engine.

import { zagrebToday } from '../lib/format';
import { toIngredientUnit } from '../lib/nutrition';
import { type MealSubs, swapRatio } from '../lib/substitutes';
import { CHILD_PORTION, addDays } from '../planner/evaluate';
import { generatePlan, scorePlan, swapMeal, swapOptions } from '../planner/planner';
import type { PantryItem, PlanInput, PlanResult, PlannerRecipe } from '../planner/types';
import { INGREDIENTS, RECIPES } from './catalog';
import { ownFood, targetsPerAdult } from './coach';
import type { PriceData } from './prices';
import { type AppData, type PantryEntry, type SavedPlan, type Settings, settingsKey } from './state';

export function livePantry(d: AppData): PantryItem[] {
  return d.pantry.map((p) => ({ ingredient: p.ingredient, amount: p.amount, expiresOn: p.expiresOn }));
}

/**
 * Dishes from the two weeks before a new plan: what was marked cooked, and
 * the meals of the plan it replaces (people do not always tap "Mark cooked").
 */
export function recentDishes(d: AppData, startDate: string): string[] {
  const from = addDays(startDate, -14);
  const ids = d.history.filter((h) => h.date >= from && h.date < startDate).map((h) => h.recipeId);
  if (d.plan && d.plan.startDate >= from && d.plan.startDate < startDate) {
    const days = Math.round((Date.parse(startDate) - Date.parse(d.plan.startDate)) / 86_400_000);
    for (const m of d.plan.meals) if (m.source === 'cook' && m.day < days) ids.push(m.recipeId);
  }
  return [...new Set(ids)];
}

export function planInput(
  d: AppData,
  prices: PriceData,
  seed: number,
  startDate: string,
  pantry: PantryItem[],
  recent: string[] = d.plan?.recent ?? [],
  favourites = !!d.plan?.favourites,
): PlanInput {
  const s = d.settings;
  const today = zagrebToday();
  const target = targetsPerAdult(s);
  return {
    recipes: RECIPES,
    ingredients: INGREDIENTS,
    offers: prices.offers,
    referenceOffers: prices.reference,
    adults: s.adults,
    children: s.children,
    budget: s.budget,
    days: 7,
    startDate,
    meals: s.meals,
    ownFood: ownFood(s, 7).map((f) => ({ id: f.ingredient, amount: f.amount })),
    diet: s.diet,
    dislikes: s.dislikes,
    pantry,
    ratings: [
      ...d.ratings.filter((r) => r.up || r.until == null || r.until > today),
      ...d.favourites.filter((id) => !d.ratings.some((r) => r.recipeId === id)).map((recipeId) => ({ recipeId, up: true })),
    ],
    history: [...new Set(d.history.map((h) => h.recipeId))],
    recent,
    settings: {
      cookOnceEatTwice: s.cookOnceEatTwice,
      newDishEachWeek: s.newDishEachWeek,
      weekendClassic: s.weekendClassic,
      mealPrep: s.mealPrep,
      mealPrepBig: s.mealPrepBig,
      soup: s.soup,
      salad: s.salad,
      energyTarget: target.energy,
      proteinTarget: target.protein,
      weekdayMaxMinutes: s.weekdayMaxMinutes,
      favourites,
    },
    seed,
  };
}

export function makePlan(d: AppData, prices: PriceData, seed = Math.floor(Math.random() * 1e9), favourites = false): { plan: SavedPlan; result: PlanResult } {
  const startDate = zagrebToday();
  const pantry = livePantry(d);
  // Regenerating on the same day keeps the rest list of the plan it replaces.
  const recent = d.plan && d.plan.startDate === startDate ? (d.plan.recent ?? []) : recentDishes(d, startDate);
  const result = generatePlan(planInput(d, prices, seed, startDate, pantry, recent, favourites));
  return {
    plan: {
      startDate,
      seed,
      meals: result.meals,
      cooked: [],
      avoid: {},
      settingsKey: settingsKey(d.settings),
      createdAt: new Date().toISOString(),
      pantryAtStart: pantry,
      recent,
      ownDays: 0,
      ...(favourites ? { favourites: true } : {}),
    },
    result,
  };
}

let memo: { key: string; prices: PriceData; result: PlanResult } | null = null;

/** Costs, shopping list and nutrition of the saved plan (re-scored with today's prices). */
export function planResult(d: AppData, prices: PriceData): PlanResult | null {
  if (!d.plan) return null;
  const key = JSON.stringify([d.plan.meals, d.plan.startDate, d.plan.pantryAtStart, settingsKey(d.settings), !!d.plan.favourites]);
  if (memo && memo.key === key && memo.prices === prices) return memo.result;
  const result = scorePlan(planInput(d, prices, d.plan.seed, d.plan.startDate, d.plan.pantryAtStart), d.plan.meals, true);
  memo = { key, prices, result };
  return result;
}

export function swapInPlan(d: AppData, prices: PriceData, index: number, recipeId?: string): SavedPlan {
  const plan = d.plan!;
  const tried = [...(plan.avoid[index] ?? []), plan.meals[index].recipeId];
  const res = swapMeal(planInput(d, prices, plan.seed, plan.startDate, plan.pantryAtStart), plan.meals, index, {
    recipeId,
    avoid: recipeId ? [] : tried,
    seed: plan.seed + tried.length,
  });
  return { ...plan, meals: res.meals, avoid: { ...plan.avoid, [index]: tried } };
}

/** Dishes to swap a meal for, and how each changes the cost of the week's shopping. */
export function swapChoices(d: AppData, prices: PriceData, index: number): { recipeId: string; change: number }[] {
  const plan = d.plan!;
  const now = planResult(d, prices)?.cost ?? 0;
  return swapOptions(planInput(d, prices, plan.seed, plan.startDate, plan.pantryAtStart), plan.meals, index).map((o) => ({
    recipeId: o.recipeId,
    change: Math.round((o.cost - now) * 100) / 100,
  }));
}

export interface ShopChoice {
  mode: 'one' | 'cheapest';
  store: number; // index in settings.stores ('one')
  cost: number;
  estimated: number; // items the store(s) do not list, counted at a typical price
}

/** This week's shopping bought in each store alone, and split over all of them. */
export function compareStores(d: AppData, all: PriceData, each: PriceData[]): ShopChoice[] {
  const plan = d.plan;
  if (!plan || each.length < 2) return [];
  const cost = (prices: PriceData) => {
    const r = scorePlan(planInput(d, prices, plan.seed, plan.startDate, plan.pantryAtStart), plan.meals, true);
    return { cost: r.cost, estimated: r.estimatedPrices.length };
  };
  return [
    { mode: 'cheapest', store: 0, ...cost(all) },
    ...each.map((prices, store) => ({ mode: 'one' as const, store, ...cost(prices) })),
  ];
}

/** Index of the plan's day for today (0..6), or outside that range. */
export function todayIndex(plan: SavedPlan): number {
  const [y1, m1, d1] = plan.startDate.split('-').map(Number);
  const [y2, m2, d2] = zagrebToday().split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

export function planDate(plan: SavedPlan, day: number): string {
  return addDays(plan.startDate, day);
}

/** Why the saved plan should be replaced, if it should. */
export function planProblem(d: AppData): 'none' | 'settings' | 'over' | null {
  if (!d.plan) return 'none';
  if (todayIndex(d.plan) >= 7) return 'over';
  if (d.plan.settingsKey !== settingsKey(d.settings)) return 'settings';
  return null;
}

/** People eating, as portions (children eat about 60 percent). */
export function portionsFor(s: Settings): number {
  return s.adults + s.children * CHILD_PORTION;
}

export interface ScaledIngredient {
  id: string;
  name: string;
  amount: number; // ingredient unit
  unit: 'g' | 'ml' | 'piece';
  display: string; // "300 g", "2 tbsp"
  optional: boolean;
  note?: string;
  /** "I don't have X": the recipe's own ingredient this row replaces. */
  insteadOf?: string;
  /** Left out ("I don't have X", nothing instead). */
  leftOut?: boolean;
}

const num = (n: number) => n.toLocaleString('en-GB', { maximumFractionDigits: n < 10 ? 1 : 0 });

/** Round to amounts people use in a kitchen. */
function friendly(n: number, unit: string): string {
  if (unit === 'g' || unit === 'ml') {
    const r = n >= 100 ? Math.round(n / 10) * 10 : n >= 20 ? Math.round(n / 5) * 5 : Math.round(n);
    if (r === 0 && n > 0) return 'a pinch';
    if (r >= 1000) return `${num(r / 1000)} ${unit === 'g' ? 'kg' : 'l'}`;
    return `${r} ${unit}`;
  }
  const q = Math.round(n * 4) / 4;
  // 1.25 carrots reads "1¼", not "1.3".
  const whole = Math.floor(q);
  const part = ({ 0.25: '¼', 0.5: '½', 0.75: '¾' } as Record<number, string>)[q - whole] ?? '';
  const txt = part ? `${whole || ''}${part}` : num(q);
  if (unit === 'piece') return txt;
  if (unit === 'pinch') return `${txt} ${q > 1 ? 'pinches' : 'pinch'}`;
  return `${txt} ${unit}`;
}

/** A recipe's ingredients scaled to the number of portions. */
export function scaledIngredients(r: PlannerRecipe, portions: number, subs?: MealSubs): ScaledIngredient[] {
  const f = portions / r.servings;
  return r.ingredients.map((ri) => {
    const ing = INGREDIENTS[ri.id];
    const qty = ri.quantity * f;
    let amount: number;
    try {
      amount = toIngredientUnit(ing, qty, ri.unit);
    } catch {
      amount = 0;
    }
    const to = subs?.[ri.id];
    if (to === '') {
      return { id: ri.id, name: ing?.name ?? ri.id, amount: 0, unit: ing?.unit ?? 'g', display: friendly(qty, ri.unit), optional: !!ri.optional, leftOut: true, insteadOf: ri.id };
    }
    if (to && INGREDIENTS[to]) {
      const sub = INGREDIENTS[to];
      const subAmount = amount * swapRatio(ri.id, to);
      return { id: to, name: sub.name, amount: subAmount, unit: sub.unit, display: friendly(subAmount, sub.unit), optional: !!ri.optional, insteadOf: ri.id };
    }
    return {
      id: ri.id,
      name: ing?.name ?? ri.id,
      amount,
      unit: ing?.unit ?? 'g',
      display: friendly(qty, ri.unit),
      optional: !!ri.optional,
      note: ri.note,
    };
  });
}

let idCounter = 0;
export function newId(): string {
  idCounter += 1;
  return `${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** A pantry entry for an ingredient, with a default shelf life. */
export function pantryEntry(ingredient: string, amount: number, today = zagrebToday()): PantryEntry {
  const ing = INGREDIENTS[ingredient];
  const life = ing?.shelfLifeDays;
  return {
    id: newId(),
    ingredient,
    amount,
    full: amount,
    storage: ing?.storage ?? 'shelves',
    addedOn: today,
    expiresOn: life ? addDays(today, life) : undefined,
  };
}

/** Add amounts to the pantry, merging with an item of the same ingredient. */
export function addToPantry(pantry: PantryEntry[], items: { ingredient: string; amount: number }[]): PantryEntry[] {
  const out = [...pantry];
  for (const it of items) {
    if (!(it.amount > 0)) continue;
    const i = out.findIndex((p) => p.ingredient === it.ingredient);
    if (i >= 0) {
      const p = out[i];
      out[i] = { ...p, amount: p.amount + it.amount, full: Math.max(p.full, p.amount + it.amount) };
    } else out.push(pantryEntry(it.ingredient, it.amount));
  }
  return out;
}
