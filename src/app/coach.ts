// The link with Rep Coach (Ivan's gym app). Both apps keep their data on the
// phone and iPhone gives every Home Screen app its own storage, so they swap
// short texts by copy and paste:
//   Rep Coach -> here: the day's calorie and protein target
//   here -> Rep Coach: the week's meals with their calories and protein
// Rep Coach also reads meals.json (all recipes, written by vite.config.ts).

import { type MainSlot, type PlanResult, SLOT_ORDER } from '../planner/types';
import { DEFAULT_PROTEIN, MEAL_SHARE, mealSize, wholeServings } from '../planner/evaluate';
import { dietAllows, toIngredientUnit } from '../lib/nutrition';
import { INGREDIENTS, RECIPE_BY_ID } from './catalog';
import { mealPortions } from './pantry';
import type { Amount, OwnSlot, SavedPlan, Settings, Trainee } from './state';

export const TRAINEE_KCAL = { min: 1600, max: 4200 };
export const TRAINEE_PROTEIN = { min: 60, max: 240 };
/** Switched on by hand: Rep Coach's own numbers, so pasting them later changes nothing. */
export const DEFAULT_TRAINEE: Trainee = { kcal: 2800, protein: 120, own: { breakfast: 850, lunch: 750, snack: 400, dinner: 800 } };

/** The JSON part of a pasted text, whatever is written around it. */
function jsonIn(text: string): unknown {
  const from = text.indexOf('{');
  const to = text.lastIndexOf('}');
  if (from < 0 || to < from) return null;
  try {
    return JSON.parse(text.slice(from, to + 1));
  } catch {
    return null;
  }
}

/** Reads the targets copied in Rep Coach; null when the text is something else. */
export function parseTargets(text: string): Trainee | null {
  const t = jsonIn(text) as { app?: string; kind?: string; kcal?: unknown; protein?: unknown; own?: unknown } | null;
  if (!t || t.app !== 'rep-coach' || t.kind !== 'targets') return null;
  if (typeof t.kcal !== 'number' || typeof t.protein !== 'number') return null;
  if (t.kcal < TRAINEE_KCAL.min || t.kcal > TRAINEE_KCAL.max || t.protein < TRAINEE_PROTEIN.min || t.protein > TRAINEE_PROTEIN.max) return null;
  const own: Partial<Record<MainSlot, number>> = {};
  if (t.own && typeof t.own === 'object') {
    for (const slot of SLOT_ORDER) {
      const kcal = (t.own as Record<string, unknown>)[slot];
      if (typeof kcal === 'number' && kcal > 0 && kcal <= 2000) own[slot] = Math.round(kcal);
    }
  }
  return { kcal: Math.round(t.kcal), protein: Math.round(t.protein), ...(Object.keys(own).length ? { own } : {}) };
}

/**
 * What the planner aims for per adult. One adult may eat for training: the
 * pot is then cooked for the average, and that person takes a bigger share
 * (`plate`, 1 = an equal share).
 */
export function targetsPerAdult(s: Pick<Settings, 'adults' | 'energyTarget' | 'trainee' | 'meals'>): { energy: number; protein: number; plate: number } {
  if (!s.trainee) return { energy: s.energyTarget, protein: DEFAULT_PROTEIN, plate: 1 };
  // The planner counts in whole days and takes each meal's share. Meals this
  // person has outside the plan have known calories, so take exactly those off.
  const { own } = s.trainee;
  let kcal = s.trainee.kcal;
  if (own) {
    const share = s.meals.reduce((a, m) => a + MEAL_SHARE[m], 0);
    const rest = kcal - SLOT_ORDER.reduce((a, m) => a + (s.meals.includes(m) ? 0 : (own[m] ?? 0)), 0);
    if (share > 0) kcal = Math.min(kcal * 1.3, Math.max(kcal * 0.7, rest / share));
  }
  const energy = (kcal + (s.adults - 1) * s.energyTarget) / s.adults;
  const plate = kcal / energy;
  return { energy, protein: Math.max(DEFAULT_PROTEIN, s.trainee.protein / plate), plate };
}

// ---------------------------------------------------------------- the shake and the snack

/** The shake of Rep Coach. Whey is left out: food shops rarely list it. */
const WHEY_SHAKE = 'whey-shake';
const WHEY_SHAKE_FOOD: { id: string; quantity: number; unit: 'ml' | 'g' | 'piece' | 'tbsp'; optional?: boolean }[] = [
  { id: 'milk', quantity: 500, unit: 'ml' },
  { id: 'oats', quantity: 50, unit: 'g' },
  { id: 'banana', quantity: 1, unit: 'piece' },
  { id: 'peanut-butter', quantity: 1, unit: 'tbsp' },
];

/** What can be bought for the meals outside the plan; the first one is the usual one. */
export const OWN_FOOD: Record<OwnSlot, { id: string; label: string }[]> = {
  breakfast: [
    { id: WHEY_SHAKE, label: 'Shake with whey powder' },
    { id: 'oat-banana-training-shake', label: 'Shake with skyr, no powder' },
  ],
  snack: ['skyr-berries-muesli', 'skyr-apple-hazelnuts', 'svjezi-sir-s-paprikom', 'cottage-cheese-tomato-toast', 'egg-ham-sandwich', 'tuna-corn-sandwich', 'sardine-toast-lemon', 'chicken-skyr-wrap', 'cocoa-banana-milkshake'].map((id) => ({
    id,
    label: RECIPE_BY_ID.get(id)?.title ?? id,
  })),
};

function foodFor(id: string): Amount[] {
  const r = id === WHEY_SHAKE ? { ingredients: WHEY_SHAKE_FOOD, servings: 1 } : RECIPE_BY_ID.get(id);
  if (!r) return [];
  return r.ingredients.flatMap((ri) => {
    const ing = INGREDIENTS[ri.id];
    return !ing || ri.optional ? [] : [{ ingredient: ri.id, amount: toIngredientUnit(ing, ri.quantity, ri.unit) / r.servings }];
  });
}

type OwnSettings = Pick<Settings, 'trainee' | 'meals' | 'diet' | 'dislikes'>;

/** The options that fit the diet and leave out what nobody wants. */
export function ownOptions(s: OwnSettings, slot: OwnSlot): { id: string; label: string }[] {
  return OWN_FOOD[slot].filter(({ id }) => {
    const food = foodFor(id);
    return food.length > 0 && food.every((f) => !s.dislikes.includes(f.ingredient) && dietAllows(s.diet, INGREDIENTS[f.ingredient]?.diet ?? 'meat'));
  });
}

/** What is bought for a breakfast or snack outside the plan, or null for nothing. */
export function ownChoice(s: OwnSettings, slot: OwnSlot): { id: string; label: string } | null {
  if (!s.trainee || s.meals.includes(slot) || s.trainee.shop?.[slot] === null) return null;
  const options = ownOptions(s, slot);
  return options.find((o) => o.id === s.trainee?.shop?.[slot]) ?? options[0] ?? null;
}

/** Food for the shake and the snack, for this many days. */
export function ownFood(s: OwnSettings, days: number): Amount[] {
  const sum = new Map<string, number>();
  for (const slot of ['breakfast', 'snack'] as const) {
    const choice = ownChoice(s, slot);
    for (const f of choice ? foodFor(choice.id) : []) sum.set(f.ingredient, (sum.get(f.ingredient) ?? 0) + f.amount * days);
  }
  return [...sum].map(([ingredient, amount]) => ({ ingredient, amount }));
}

export interface CoachMeal {
  date: string;
  slot: 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'dessert';
  id: string;
  title: string;
  kcal: number;
  protein: number;
}

/** Rounding down to whole servings can make the pot up to a tenth smaller than planned. */
function cookedShare(plan: SavedPlan, i: number, s: Settings): number {
  const m = plan.meals[i];
  const planned = mealPortions(plan, m?.source === 'leftover' && m.from != null ? m.from : i, s);
  return planned > 0 ? Math.min(1, wholeServings(planned) / planned) : 1;
}

const PARTS: [number, string][] = [
  [1 / 10, 'a tenth'],
  [1 / 8, 'an eighth'],
  [1 / 6, 'a sixth'],
  [1 / 5, 'a fifth'],
  [1 / 4, 'a quarter'],
  [1 / 3, 'a third'],
  [2 / 5, 'two fifths'],
  [1 / 2, 'half'],
  [3 / 5, 'three fifths'],
  [2 / 3, 'two thirds'],
  [3 / 4, 'three quarters'],
  [4 / 5, 'four fifths'],
  [9 / 10, 'nine tenths'],
];

/** "about three quarters", or null when it is all of it. */
export function partText(share: number): string | null {
  if (share > 0.95) return null;
  return `about ${PARTS.reduce((a, b) => (Math.abs(b[0] - share) < Math.abs(a[0] - share) ? b : a))[1]}`;
}

/** How much of what is cooked goes on the plate of the person who trains, so the numbers in Rep Coach are true. */
export function plateNote(plan: SavedPlan, i: number, s: Settings): string | null {
  const m = plan.meals[i];
  const r = m && RECIPE_BY_ID.get(m.recipeId);
  if (!s.trainee || !m || !r) return null;
  const { energy, plate } = targetsPerAdult(s);
  const cook = m.source === 'leftover' && m.from != null ? m.from : i;
  const pot = wholeServings(mealPortions(plan, cook, s));
  const mine = mealSize(plan.meals, i, (id) => RECIPE_BY_ID.get(id), energy) * plate * cookedShare(plan, i, s);
  const kcal = Math.round((mine * r.facts.perServing.kcal) / 10) * 10;
  const who = s.adults > 1 || s.children > 0 ? 'The plate of the one who trains' : 'Your plate';
  const part = partText(mine / pot);
  if (!part) return `${who}: all of it, about ${kcal} kcal.`;
  const later = plan.meals.some((x) => x.source === 'leftover' && x.from === cook);
  const rest = s.adults === 1 && s.children === 0 && !later && cook === i ? ' Keep the rest for another time.' : '';
  return `${who}: ${part} of what you cook${cook === i ? '' : ' the first time'}, about ${kcal} kcal.${rest}`;
}

/** The week for the person who trains. A starter soup and a side salad count with their meal. */
export function coachMeals(plan: SavedPlan, result: PlanResult, s: Settings): CoachMeal[] {
  const { plate } = targetsPerAdult(s);
  const out: CoachMeal[] = [];
  const extras: { date: string; slot: CoachMeal['slot']; title: string; kcal: number; protein: number }[] = [];
  result.views.forEach((v, i) => {
    const part = plate * cookedShare(plan, i, s);
    const kcal = v.kcal * part;
    const protein = v.protein * part;
    if (v.slot === 'starter' || v.slot === 'side') {
      extras.push({ date: v.date, slot: plan.meals[i]?.with ?? 'lunch', title: v.title, kcal, protein });
      return;
    }
    out.push({ date: v.date, slot: v.slot, id: v.recipeId, title: v.title, kcal, protein });
  });
  for (const e of extras) {
    const main = out.find((m) => m.date === e.date && m.slot === e.slot);
    if (!main) continue;
    main.kcal += e.kcal;
    main.protein += e.protein;
    main.title += ` + ${e.title}`;
  }
  return out.map((m) => ({ ...m, kcal: Math.round(m.kcal), protein: Math.round(m.protein) }));
}

export function weekText(plan: SavedPlan, result: PlanResult, s: Settings): string {
  const week = { app: 'pantry-planner', kind: 'week', v: 1, start: plan.startDate, meals: coachMeals(plan, result, s) };
  return `My Pantry Planner week. Open Rep Coach, go to Meals from Pantry Planner and tap Paste my week.\n${JSON.stringify(week)}`;
}
