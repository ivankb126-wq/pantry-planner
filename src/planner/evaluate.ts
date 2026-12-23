// Scores a plan. Lower is better. The score is in euros plus penalties, so
// a 1 EUR saving and a 1 point nutrition improvement weigh about the same.

import { dealVerdict, isGoodSale, saleSaving } from '../lib/deals';
import { monthOf, seasonalIngredients } from '../lib/seasons';
import { applySubs } from '../lib/substitutes';
import { prepBonus } from './prep';
import { type IngredientInfo, type ServingFacts, dietAllows, toIngredientUnit, zeroNutrition } from '../lib/nutrition';
import { type Purchase, cheapestPurchase, indexOffers } from './pricing';
import type { Check, Meal, MealView, Offer, PlanInput, PlanResult, PlannerRecipe, ShoppingLine, Slot } from './types';

/** Share of a day's food each meal stands for (targets shrink when fewer meals are planned). */
export const MEAL_SHARE: Record<Slot, number> = { breakfast: 0.25, lunch: 0.33, dinner: 0.32, snack: 0.05, dessert: 0.05, starter: 0, side: 0 };
export const CHILD_PORTION = 0.6;
/**
 * Nobody should leave the table hungry: a light main (a 450 kcal stew) is
 * cooked bigger, so each adult gets at least this much, up to 1.4 portions.
 * A bit left over is better than not enough.
 */
export const MAIN_MIN_KCAL = 600;
const MAIN_MAX_SCALE = 1.4;
/**
 * The minimums here fit the usual 2200 kcal a day. Someone who trains to gain
 * weight eats more than that: above 2200 each meal grows by half of the extra
 * (at 2800: 900 kcal mains and a 680 kcal breakfast), up to about double a
 * light dish. At 2200 or less nothing changes.
 */
const USUAL_ENERGY = 2200;
const GROWTH = 0.5;
export const DEFAULT_PROTEIN = 60;
/**
 * The same for breakfast: one oat bar (157 kcal) is not a breakfast. A dish
 * that is also a snack (bars, muffins, scones) is eaten in pieces, so two or
 * three each is normal; a bowl or plate grows by half at most.
 */
export const BREAKFAST_MIN_KCAL = 380;
const BREAKFAST_MAX_SCALE = 1.5;
const BREAKFAST_PIECES_MAX_SCALE = 2.5;
/** A soup that is also a main dish, served as a starter: half a bowl. */
export const STARTER_OF_MAIN = 0.5;
/** Cooking a pot of soup is work: a new pot has to save at least this much. */
const SOUP_POT_EFFORT = 3;
/** A weekday lunch from last night's dinner saves an evening of cooking. */
const WEEKDAY_LEFTOVER_BONUS = 2.5;
/** Store name used for typical (estimated) prices. */
export const ESTIMATE = 'estimate';

const PERISHABLE = new Set(['meat', 'fish', 'fruit-veg', 'dairy', 'eggs', 'bakery']);
const VARIETY_PROTEINS = new Set(['chicken', 'turkey', 'beef', 'pork', 'lamb', 'veal', 'fish', 'seafood', 'mixed-meat']);

export interface Context {
  input: PlanInput;
  portions: number;
  recipes: Map<string, PlannerRecipe>;
  /** Ingredient amounts for one portion of each recipe (optional ones left out). */
  perPortion: Map<string, { id: string; amount: number }[]>;
  offers: Map<string, Offer[]>;
  pantry: Map<string, number>;
  useSoon: Set<string>;
  dates: string[];
  weekday: boolean[];
  share: number; // total meal share planned per day
  history: Set<string>;
  historyCuisines: Set<string>;
  /** This plan's "Croatian classic of the week", if that setting is on. */
  classic: string | null;
  extras: ReturnType<typeof extrasPlan>;
  liked: Set<string>;
  hidden: Set<string>;
  purchaseCache: Map<string, Purchase>;
}

/** Servings to cook: always whole, and rounded up, never down. */
export function wholeServings(portions: number): number {
  return Math.max(1, Math.ceil(portions - 0.1));
}

export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/**
 * How big one person's portion of a planned meal is, as a share of the
 * recipe's serving: half a bowl when a main-dish soup is the starter, and a
 * bigger portion of a light main dish or breakfast (see MAIN_MIN_KCAL). Soup and salad
 * come on top of the main, never instead of part of it.
 */
export function mealSize(
  meals: Meal[],
  i: number,
  recipeOf: (id: string) => { mealTypes: string[]; facts: { perServing: { kcal: number } } } | undefined,
  energyTarget = USUAL_ENERGY,
): number {
  const extra = Math.max(0, energyTarget - USUAL_ENERGY);
  const growMax = extra / 1000;
  const m = meals[i];
  const r = recipeOf(m.recipeId);
  let grow = extra * GROWTH;
  if (grow > 0 && (m.slot === 'lunch' || m.slot === 'dinner')) {
    // A snack, dessert, soup or salad that day already brings part of the extra.
    let small = 0;
    for (const o of meals) {
      if (o.day !== m.day || (o.slot !== 'snack' && o.slot !== 'dessert' && o.slot !== 'starter' && o.slot !== 'side')) continue;
      const other = recipeOf(o.recipeId);
      const half = (o.slot === 'starter' || o.slot === 'side') && other?.mealTypes.some((t) => t === 'lunch' || t === 'dinner');
      small += (other?.facts.perServing.kcal ?? 0) * (half ? STARTER_OF_MAIN : 1);
    }
    grow = Math.max(0, grow - small / 2);
  }
  if (m.slot === 'starter' || m.slot === 'side') {
    return r && r.mealTypes.some((t) => t === 'lunch' || t === 'dinner') ? STARTER_OF_MAIN : 1;
  }
  if ((m.slot === 'lunch' || m.slot === 'dinner') && r) {
    const kcal = r.facts.perServing.kcal;
    return kcal > 0 ? Math.min(MAIN_MAX_SCALE + growMax, Math.max(1, Math.round(((MAIN_MIN_KCAL + grow) / kcal) * 20) / 20)) : 1;
  }
  if (m.slot === 'breakfast' && r) {
    const kcal = r.facts.perServing.kcal;
    const max = r.mealTypes.includes('snack') ? BREAKFAST_PIECES_MAX_SCALE : BREAKFAST_MAX_SCALE;
    return kcal > 0 ? Math.min(max + growMax, Math.max(1, Math.round(((BREAKFAST_MIN_KCAL + grow) / kcal) * 20) / 20)) : 1;
  }
  return 1;
}

/** Which days have a starter soup, and which meals get a side salad. */
export function extrasPlan(input: Pick<PlanInput, 'meals' | 'settings'>, weekday: boolean[]): {
  soupWith: 'lunch' | 'dinner' | null;
  soupDays: boolean[];
  saladWith: ('lunch' | 'dinner')[];
} {
  const main = input.meals.includes('lunch') ? 'lunch' : input.meals.includes('dinner') ? 'dinner' : null;
  const soup = input.settings.soup ?? 'off';
  const salad = input.settings.salad ?? 'off';
  return {
    soupWith: soup === 'off' ? null : main,
    soupDays: weekday.map((wd) => main != null && (soup === 'daily' || (soup === 'weekend' && !wd))),
    saladWith:
      salad === 'off' || !main
        ? []
        : salad === 'both'
          ? (['lunch', 'dinner'] as const).filter((s) => input.meals.includes(s))
          : [main],
  };
}

function isWeekday(iso: string): boolean {
  const [y, m, d] = iso.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd >= 1 && wd <= 5;
}

/**
 * One Croatian main to aim for this week. Dishes not cooked before come
 * first, so the classics take turns; the seed picks among them, so
 * "Regenerate" offers another one.
 */
function pickClassic(input: PlanInput, offers: Map<string, Offer[]>, hidden: Set<string>, history: Set<string>): string | null {
  const dislikes = new Set(input.dislikes);
  const ok = input.recipes.filter(
    (r) =>
      r.cuisine.startsWith('croatian') &&
      (r.mealTypes.includes('lunch') || r.mealTypes.includes('dinner')) &&
      !hidden.has(r.id) &&
      dietAllows(input.diet, r.facts.diet) &&
      r.ingredients.every((ri) => ri.optional || (!dislikes.has(ri.id) && (offers.has(ri.id) || input.ingredients[ri.id]?.category === 'spices'))),
  );
  const recent = new Set(input.recent ?? []);
  const fresh = ok.filter((r) => !history.has(r.id));
  const rested = ok.filter((r) => !recent.has(r.id));
  const list = (fresh.length ? fresh : rested.length ? rested : ok).map((r) => r.id).sort();
  if (!list.length) return null;
  // Mix the seed well, so nearby seeds pick different dishes.
  let x = input.seed ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return list[(x >>> 0) % list.length];
}

/** Skyr, tuna or eggs rather than a muffin: at least 18 g of protein, and not mostly pastry. */
export function isProteinSnack(r: PlannerRecipe): boolean {
  const f = r.facts.perServing;
  return f.protein >= 18 && f.protein * 4 >= 0.22 * f.kcal;
}

export function buildContext(input: PlanInput): Context {
  const portions = Math.max(1, input.adults + CHILD_PORTION * input.children);
  const recipes = new Map(input.recipes.map((r) => [r.id, r]));
  const perPortion = new Map<string, { id: string; amount: number }[]>();
  for (const r of input.recipes) {
    const list: { id: string; amount: number }[] = [];
    for (const ri of r.ingredients) {
      const ing = input.ingredients[ri.id];
      if (!ing || ri.optional) continue;
      list.push({ id: ri.id, amount: toIngredientUnit(ing, ri.quantity, ri.unit) / r.servings });
    }
    perPortion.set(r.id, list);
  }
  const today = input.startDate;
  const pantry = new Map<string, number>();
  const useSoon = new Set<string>();
  for (const p of input.pantry) {
    pantry.set(p.ingredient, (pantry.get(p.ingredient) ?? 0) + p.amount);
    if (p.expiresOn && p.expiresOn <= addDays(today, 3)) useSoon.add(p.ingredient);
  }
  const dates = Array.from({ length: input.days }, (_, i) => addDays(input.startDate, i));
  // Store prices first; typical prices only fill the gaps.
  const offers = indexOffers(input.offers);
  const estimates = indexOffers((input.referenceOffers ?? []).map((o) => ({ ...o, store: ESTIMATE })));
  for (const [id, list] of estimates) if (!offers.has(id)) offers.set(id, list);
  const hidden = new Set(
    input.ratings.filter((r) => !r.up && (!r.until || r.until >= today)).map((r) => r.recipeId),
  );
  const history = new Set(input.history);
  const weekday = dates.map(isWeekday);
  return {
    extras: extrasPlan(input, weekday),
    classic: input.settings.weekendClassic ? pickClassic(input, offers, hidden, history) : null,
    input,
    portions,
    recipes,
    perPortion,
    offers,
    pantry,
    useSoon,
    dates,
    weekday,
    share: input.meals.reduce((s, m) => s + MEAL_SHARE[m], 0),
    history,
    historyCuisines: new Set(input.history.map((id) => recipes.get(id)?.cuisine).filter((c): c is string => !!c)),
    liked: new Set(input.ratings.filter((r) => r.up).map((r) => r.recipeId)),
    hidden,
    purchaseCache: new Map(),
  };
}

/** One portion's ingredients for a planned meal, with its swaps. */
function mealPortion(ctx: Context, m: Meal): { id: string; amount: number }[] {
  return applySubs(ctx.perPortion.get(m.recipeId) ?? [], m.subs);
}

function purchase(ctx: Context, ing: IngredientInfo, need: number): Purchase {
  const key = `${ing.id}:${Math.round(need * 10)}`;
  let p = ctx.purchaseCache.get(key);
  if (!p) {
    p = cheapestPurchase(need, ctx.offers.get(ing.id) ?? [], ing.unit);
    ctx.purchaseCache.set(key, p);
  }
  return p;
}

/** Portions each cooking meal makes, and the meals that eat from it. */
function cookingPlan(ctx: Context, meals: Meal[], sizes: number[]): { cookedFor: number[]; eaters: number[][] } {
  const eaters = meals.map((m, i) => (m.source === 'cook' ? [i] : []));
  meals.forEach((m, i) => {
    if (m.source === 'leftover' && m.from != null && eaters[m.from]) eaters[m.from].push(i);
  });
  const cookedFor = meals.map((m, i) => {
    if (m.source !== 'cook') return 0;
    const need = ctx.portions * eaters[i].reduce((s, k) => s + sizes[k], 0);
    const r = ctx.recipes.get(m.recipeId)!;
    // Snacks and desserts are made as a whole batch (a tray of muffins, a cake).
    return m.slot === 'snack' || m.slot === 'dessert' ? Math.max(r.servings, need) : wholeServings(need);
  });
  return { cookedFor, eaters };
}

export function evaluate(ctx: Context, meals: Meal[]): PlanResult {
  const { input } = ctx;
  const sizes = meals.map((_, i) => mealSize(meals, i, (id) => ctx.recipes.get(id), input.settings.energyTarget));
  const { cookedFor, eaters } = cookingPlan(ctx, meals, sizes);

  // ---------------------------------------------------------------- ingredients and cost
  const need = new Map<string, number>();
  const usedBy = new Map<string, Set<number>>();
  meals.forEach((m, i) => {
    if (m.source !== 'cook') return;
    for (const { id, amount } of mealPortion(ctx, m)) {
      need.set(id, (need.get(id) ?? 0) + amount * cookedFor[i]);
      if (!usedBy.has(id)) usedBy.set(id, new Set());
      usedBy.get(id)!.add(i);
    }
  });

  for (const { id, amount } of input.ownFood ?? []) if (input.ingredients[id]) need.set(id, (need.get(id) ?? 0) + amount);

  const shopping: ShoppingLine[] = [];
  const fromPantry: { ingredient: string; amount: number }[] = [];
  const leftovers: { ingredient: string; amount: number }[] = [];
  const unitCost = new Map<string, number>();
  const missingPrices: string[] = [];
  const estimatedPrices: string[] = [];
  const onSale = new Set<string>();
  const stores = new Set<string>();
  let cost = 0;
  let waste = 0;
  for (const [id, total] of need) {
    const ing = input.ingredients[id];
    const have = Math.min(total, ctx.pantry.get(id) ?? 0);
    if (have > 0) fromPantry.push({ ingredient: id, amount: round1(have) });
    const net = total - have;
    if (net <= 1e-6) continue;
    const p = purchase(ctx, ing, net);
    if (!p.lines.length) {
      missingPrices.push(id);
      continue;
    }
    cost += p.cost;
    unitCost.set(id, p.cost / p.bought);
    const estimated = p.lines.some((l) => l.offer.store === ESTIMATE);
    if (estimated) estimatedPrices.push(id);
    for (const l of p.lines) {
      if (l.offer.store !== ESTIMATE) stores.add(l.offer.store);
      // A fake sale (dearer than the lowest price of the last 30 days) earns no sale bonus.
      const sale = isGoodSale(l.offer);
      if (sale) onSale.add(id);
      shopping.push({
        ingredient: id,
        store: l.offer.store,
        product: l.offer.name,
        brand: l.offer.brand ?? null,
        size: l.offer.size,
        loose: !!l.offer.loose,
        packs: l.count,
        amount: round1(l.amount),
        cost: l.cost,
        onSale: sale,
        deal: dealVerdict(l.offer),
        saving: saleSaving(l.offer, l.cost),
        estimated: l.offer.store === ESTIMATE,
      });
    }
    const left = p.bought - net;
    if (left > 0.01 * Math.max(1, p.bought)) {
      leftovers.push({ ingredient: id, amount: round1(left) });
      if (PERISHABLE.has(ing.category) || (ing.shelfLifeDays ?? 99) <= 7) waste += left * (p.cost / p.bought);
    }
  }
  cost = round2(cost);

  // ---------------------------------------------------------------- per meal views
  const recipeCost = meals.map((m, i) => {
    if (m.source !== 'cook') return 0;
    let c = 0;
    for (const { id, amount } of mealPortion(ctx, m)) {
      const total = need.get(id) ?? 0;
      const paidShare = total > 0 ? Math.max(0, total - (ctx.pantry.get(id) ?? 0)) / total : 0;
      c += amount * cookedFor[i] * paidShare * (unitCost.get(id) ?? 0);
    }
    return c;
  });
  const views: MealView[] = meals.map((m, i) => {
    const r = ctx.recipes.get(m.recipeId)!;
    const cookIdx = m.source === 'cook' ? i : (m.from ?? i);
    const share = recipeCost[cookIdx] / Math.max(1, eaters[cookIdx]?.length ?? 1);
    return {
      day: m.day,
      date: ctx.dates[m.day],
      slot: m.slot,
      recipeId: m.recipeId,
      title: r.title,
      illustration: r.illustration,
      minutes: m.source === 'leftover' ? 5 : r.facts.totalMinutes,
      kcal: Math.round(r.facts.perServing.kcal * sizes[i]),
      protein: Math.round(r.facts.perServing.protein * sizes[i]),
      cost: round2(share),
      leftover: m.source === 'leftover',
      portions: round1(ctx.portions),
      newDish: m.source === 'cook' && !ctx.history.has(m.recipeId),
    };
  });

  // ---------------------------------------------------------------- nutrition per person per day
  const days = input.days;
  const sum: ServingFacts = { ...zeroNutrition(), addedSugar: 0, vegPortions: 0 };
  meals.forEach((m, i) => {
    const f = ctx.recipes.get(m.recipeId)!.facts.perServing;
    for (const k of Object.keys(sum) as (keyof ServingFacts)[]) sum[k] += f[k] * sizes[i];
  });
  const perPersonDay = Object.fromEntries(
    Object.entries(sum).map(([k, v]) => [k, round1(v / days)]),
  ) as unknown as ServingFacts;

  const mains = meals.filter((m) => m.slot === 'lunch' || m.slot === 'dinner');
  const fishMeals = mains.filter((m) => ctx.recipes.get(m.recipeId)!.facts.fish).length;
  const redMeals = mains.filter((m) => {
    const f = ctx.recipes.get(m.recipeId)!.facts;
    return f.redMeat || f.processedMeat;
  }).length;
  const plantMains = mains.filter((m) => {
    const f = ctx.recipes.get(m.recipeId)!.facts;
    return f.legumeMain || f.diet === 'vegan' || f.diet === 'vegetarian';
  }).length;

  const s = ctx.share;
  const T = input.settings.energyTarget * s;
  const proteinTarget = input.settings.proteinTarget ?? DEFAULT_PROTEIN;
  const P = proteinTarget * s;
  // Eating for training works with a small surplus, so there too much counts sooner.
  const roomOver = proteinTarget > DEFAULT_PROTEIN ? 0.05 : 0.15;
  const weeks = days / 7;
  const hasMains = mains.length > 0;
  const checks: Check[] = [
    check('energy', 'Energy', perPersonDay.kcal, `${Math.round(T * 0.95)} to ${Math.round(T * (1 + roomOver))} kcal`, perPersonDay.kcal >= 0.95 * T && perPersonDay.kcal <= (1 + roomOver) * T),
    check('protein', 'Protein', perPersonDay.protein, `at least ${Math.round(P)} g`, Math.round(perPersonDay.protein) >= Math.round(P)),
    check('fibre', 'Fibre', perPersonDay.fibre, `at least ${Math.round(25 * s)} g`, Math.round(perPersonDay.fibre) >= Math.round(25 * s)),
    check('veg', 'Vegetables and fruit', perPersonDay.vegPortions, `at least ${round1(3 * s)} portions`, perPersonDay.vegPortions >= 3 * s),
    check('sugar', 'Added sugar', perPersonDay.addedSugar, `at most ${Math.round(30 * s)} g`, perPersonDay.addedSugar <= 30 * s),
    check('salt', 'Salt', perPersonDay.salt, `at most ${round1(6 * s)} g`, perPersonDay.salt <= 6 * s),
  ];
  if (hasMains) {
    checks.push(
      check('fish', 'Fish or seafood', fishMeals, `at least ${Math.ceil(weeks)} a week`, fishMeals >= Math.ceil(weeks)),
      check('red-meat', 'Red or processed meat', redMeals, `at most ${Math.round(3 * weeks)} a week`, redMeals <= Math.round(3 * weeks)),
      check('plant', 'Bean or vegetarian mains', plantMains, `at least ${Math.ceil(2 * weeks)} a week`, plantMains >= Math.ceil(2 * weeks)),
    );
  }

  // ---------------------------------------------------------------- penalties and bonuses
  const b: Record<string, number> = { cost };
  const over = cost - input.budget;
  b.budget = over > 0 ? 25 + 40 * over : 0;
  // Too little food is worse than a little too much: the plan aims for the
  // full target (a few percent under at most) and may go 15 percent over
  // (5 percent when somebody eats for training).
  const eUnder = (T - perPersonDay.kcal) / Math.max(1, T);
  const eOver = (perPersonDay.kcal - T) / Math.max(1, T);
  // Each percent under the target costs about 0.8 EUR, and 3 EUR more per
  // percent below 95 percent; going over that room costs 2.5 EUR a percent.
  b.energy =
    (eUnder > 0 ? eUnder * 80 + Math.max(0, eUnder - 0.05) * 300 : 0) + (eOver > roomOver ? (eOver - roomOver) * 250 : 0);
  // A protein goal somebody chose (for training) counts about as much as energy.
  b.protein = shortfall(perPersonDay.protein, P) * (proteinTarget > DEFAULT_PROTEIN ? 120 : 25);
  // For training, a snack with real protein (skyr, tuna, eggs) beats a muffin.
  if (proteinTarget > DEFAULT_PROTEIN) {
    b.snack = -4.5 * meals.filter((m) => m.slot === 'snack' && isProteinSnack(ctx.recipes.get(m.recipeId)!)).length;
  }
  b.fibre = shortfall(perPersonDay.fibre, 25 * s) * 15;
  b.veg = shortfall(perPersonDay.vegPortions, 3 * s) * 20;
  b.sugar = excess(perPersonDay.addedSugar, 30 * s) * 10;
  b.salt = excess(perPersonDay.salt, 6 * s) * 30;
  if (hasMains) {
    b.fish = Math.max(0, Math.ceil(weeks) - fishMeals) * 8;
    b.redMeat = Math.max(0, redMeals - Math.round(3 * weeks)) * 5;
    b.plant = Math.max(0, Math.ceil(2 * weeks) - plantMains) * 5;
  }

  // Variety
  let variety = 0;
  const cookedMains = new Map<string, number>();
  const cookedOther = new Map<string, number>();
  const proteinByDay: Set<string>[] = Array.from({ length: days }, () => new Set());
  const cuisineCount = new Map<string, number>();
  meals.forEach((m) => {
    if (m.source !== 'cook') return;
    const r = ctx.recipes.get(m.recipeId)!;
    if (m.slot === 'lunch' || m.slot === 'dinner') {
      cookedMains.set(m.recipeId, (cookedMains.get(m.recipeId) ?? 0) + 1);
      if (VARIETY_PROTEINS.has(r.mainProtein)) proteinByDay[m.day].add(r.mainProtein);
      cuisineCount.set(r.cuisine, (cuisineCount.get(r.cuisine) ?? 0) + 1);
    } else {
      cookedOther.set(`${m.slot}:${m.recipeId}`, (cookedOther.get(`${m.slot}:${m.recipeId}`) ?? 0) + 1);
    }
  });
  for (const n of cookedMains.values()) variety += Math.max(0, n - 1) * 40;
  for (const [key, n] of cookedOther) variety += Math.max(0, n - (key.startsWith('breakfast') ? 2 : 1)) * 4;
  for (let d = 1; d < days; d++) {
    for (const p of proteinByDay[d]) if (proteinByDay[d - 1].has(p)) variety += 6;
  }
  const mainCount = [...cookedMains.values()].reduce((a, n) => a + n, 0);
  for (const n of cuisineCount.values()) variety += Math.max(0, n - Math.max(2, Math.ceil(mainCount / 3))) * 2;
  // Not three pasta (or three curry) dinners in one week.
  const familyCount = new Map<string, number>();
  meals.forEach((m) => {
    if (m.source !== 'cook' || (m.slot !== 'lunch' && m.slot !== 'dinner')) return;
    const f = ctx.recipes.get(m.recipeId)!.family;
    if (f) familyCount.set(f, (familyCount.get(f) ?? 0) + 1);
  });
  for (const n of familyCount.values()) variety += Math.max(0, n - Math.max(2, Math.ceil(mainCount / 4))) * 3;
  // Not pasta for lunch and another pasta for dinner on the same day.
  for (let d = 0; d < days; d++) {
    const both = meals.filter((m) => m.day === d && (m.slot === 'lunch' || m.slot === 'dinner'));
    if (both.length !== 2 || both[0].recipeId === both[1].recipeId) continue;
    const fams = both.map((m) => ctx.recipes.get(m.recipeId)!.family);
    if (fams[0] && fams[0] === fams[1]) variety += 8;
  }
  // Soup to start and soup again for dinner is too much soup; and a soup
  // served as a starter should not also be a main dish this week.
  const mainIds = new Set(meals.filter((m) => m.slot === 'lunch' || m.slot === 'dinner').map((m) => m.recipeId));
  const pots = new Set<string>();
  meals.forEach((m) => {
    if (m.slot !== 'starter') return;
    if (m.source === 'cook' && mainIds.has(m.recipeId)) variety += 10;
    // The same soup cooked twice in a week: one bigger pot is better.
    if (m.source === 'cook' && pots.has(m.recipeId)) variety += 6;
    if (m.source === 'cook') pots.add(m.recipeId);
    if (meals.some((x) => x.day === m.day && (x.slot === 'lunch' || x.slot === 'dinner') && ctx.recipes.get(x.recipeId)!.family === 'soup')) variety += 6;
  });
  b.variety = variety;

  // A pot of soup feeds several days, but each pot is work, and the same
  // soup more than four days running gets dull.
  let soupPots = 0;
  meals.forEach((m, i) => {
    if (m.slot !== 'starter' || m.source !== 'cook') return;
    soupPots++;
    b.soupLong = (b.soupLong ?? 0) + Math.max(0, eaters[i].length - 4) * 2.5;
  });
  b.effort = soupPots * SOUP_POT_EFFORT;

  // Ingredient reuse: an opened pack of fresh food shared by two or three
  // meals (a 500 g chicken pack over two dinners). Meat, fish and dairy
  // count most; other fresh food a little. Waste is penalised separately.
  let reuse = 0;
  for (const [id, set] of usedBy) {
    const ing = input.ingredients[id];
    if (set.size < 2 || !(PERISHABLE.has(ing.category) || (ing.shelfLifeDays ?? 99) <= 7)) continue;
    const weight = ing.category === 'meat' || ing.category === 'fish' ? 1.5 : ing.category === 'dairy' ? 0.5 : 0.2;
    reuse += Math.min(set.size - 1, 2) * weight;
  }
  b.reuse = -reuse;
  b.waste = waste * 0.6;

  // Weekends are the only time for long dishes (sarma, pašticada, lasagne),
  // which would otherwise lose to quick dishes that fit any day. Croatian
  // dishes get a small extra nudge: they are what this app is for.
  let weekend = 0;
  let classic = false;
  meals.forEach((m) => {
    if (m.source !== 'cook' || (m.slot !== 'lunch' && m.slot !== 'dinner')) return;
    const r = ctx.recipes.get(m.recipeId)!;
    if (!ctx.weekday[m.day] && r.facts.totalMinutes > input.settings.weekdayMaxMinutes) weekend += 3;
    if (r.cuisine.startsWith('croatian')) weekend += 1;
    if (m.recipeId === ctx.classic) classic = true;
  });
  // "A Croatian classic every week": worth spending a little more on, as long
  // as the plan stays within the budget (the budget penalty is far stronger).
  if (classic) weekend += 20;
  b.weekend = -weekend;

  // The plan starts today, so there was no evening before its first day to
  // soak beans or make overnight oats: no "start the day before" dish then.
  b.ahead = meals.filter((m) => m.source === 'cook' && m.day === 0 && ctx.recipes.get(m.recipeId)!.ahead).length * 60;

  // Ratings, sales, new dishes, pantry
  let liked = 0;
  let sale = 0;
  // A week of favourites: the dishes you liked come first; where there are not
  // enough of them, dishes of the same kind (and cuisine) fill in.
  const favWeek = !!input.settings.favourites;
  const likedKinds = new Set<string>();
  const likedCuisines = new Set<string>();
  if (favWeek)
    for (const id of ctx.liked) {
      const r = ctx.recipes.get(id);
      if (r && (r.mealTypes.includes('lunch') || r.mealTypes.includes('dinner'))) {
        likedKinds.add(r.family);
        likedCuisines.add(r.cuisine);
      }
    }
  let season = 0;
  let newMains = 0;
  let rareNew = false;
  meals.forEach((m, i) => {
    if (m.source !== 'cook') return;
    const main = m.slot === 'lunch' || m.slot === 'dinner';
    if (ctx.liked.has(m.recipeId)) liked += favWeek ? (main ? 25 : 6) : 2.5;
    else if (favWeek && main) {
      const r = ctx.recipes.get(m.recipeId)!;
      if (likedKinds.has(r.family)) liked += likedCuisines.has(r.cuisine) ? 5 : 2;
    }
    // Main ingredients = the two that cost the most in this meal
    const top = mealPortion(ctx, m)
      .map(({ id, amount }) => ({ id, value: amount * cookedFor[i] * (unitCost.get(id) ?? 0) }))
      .sort((a, b2) => b2.value - a.value)
      .slice(0, 2);
    if (top.some((x) => onSale.has(x.id))) sale += 0.8;
    // Croatian seasonal produce: cheaper and tastier, so a small nudge.
    if (seasonalIngredients(ctx.recipes.get(m.recipeId)!, input.ingredients, monthOf(ctx.dates[m.day])).length) season += 0.6;
    if ((m.slot === 'lunch' || m.slot === 'dinner') && !ctx.history.has(m.recipeId)) {
      newMains++;
      if (!ctx.historyCuisines.has(ctx.recipes.get(m.recipeId)!.cuisine)) rareNew = true;
    }
  });
  // Give dishes from the last two weeks a rest, so cheap favourites take turns.
  const recent = new Set(input.recent ?? []);
  // (Not in a week of favourites: you asked for them.)
  b.recent = meals.filter((m) => m.source === 'cook' && recent.has(m.recipeId) && !(favWeek && ctx.liked.has(m.recipeId))).length * 4;
  b.liked = -liked;
  // "Cook once, eat twice": yesterday's dinner for a weekday lunch is one
  // less meal to cook. Cooked meals earn small bonuses (sale, season) that
  // leftovers cannot, so leftovers get a nudge of their own.
  b.cookTwice = input.settings.cookOnceEatTwice
    ? -meals.filter((m) => m.slot === 'lunch' && m.source === 'leftover' && ctx.weekday[m.day]).length * WEEKDAY_LEFTOVER_BONUS
    : 0;
  b.sale = -sale;
  b.season = -season;
  b.prep = input.settings.mealPrep ? -prepBonus(meals, input.startDate, days, (id) => ctx.recipes.get(id), !!input.settings.mealPrepBig) : 0;
  b.newDish = input.settings.newDishEachWeek && !input.settings.favourites && hasMains ? (newMains === 0 ? 6 : rareNew ? -1.5 : 0) : 0;
  b.useSoon = [...ctx.useSoon].filter((id) => !need.has(id)).length * 2;
  b.stores = Math.max(0, stores.size - 1) * 1.5;
  // Prefer what the chosen store actually lists (spices barely matter).
  b.estimated = estimatedPrices.filter((id) => input.ingredients[id].category !== 'spices').length * 0.7;

  const score = round2(Object.values(b).reduce((a, v) => a + v, 0));
  const warnings: string[] = [];
  if (over > 0) warnings.push(`This plan is ${round2(over).toFixed(2)} EUR over budget.`);

  return {
    meals,
    views,
    shopping: shopping.sort((a, x) => a.store.localeCompare(x.store) || a.ingredient.localeCompare(x.ingredient)),
    fromPantry,
    leftovers,
    cost,
    budget: input.budget,
    moneyLeft: round2(input.budget - cost),
    perPersonDay,
    checks,
    score,
    breakdown: Object.fromEntries(Object.entries(b).map(([k, v]) => [k, round2(v)])),
    missingPrices,
    estimatedPrices,
    warnings,
  };
}

function check(id: string, label: string, value: number, target: string, ok: boolean): Check {
  return { id, label, value: round1(value), target, ok };
}

function shortfall(v: number, target: number): number {
  return target > 0 && v < target ? (target - v) / target : 0;
}

function excess(v: number, limit: number): number {
  return limit > 0 && v > limit ? (v - limit) / limit : 0;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
