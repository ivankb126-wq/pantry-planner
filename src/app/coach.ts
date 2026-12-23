// The link with Rep Coach (Ivan's gym app). Both apps keep their data on the
// phone and iPhone gives every Home Screen app its own storage, so they swap
// short texts by copy and paste:
//   Rep Coach -> here: the day's calorie and protein target
//   here -> Rep Coach: the week's meals with their calories and protein
// Rep Coach also reads meals.json (all recipes, written by vite.config.ts).

import { type MainSlot, type PlanResult, SLOT_ORDER } from '../planner/types';
import { DEFAULT_PROTEIN, MEAL_SHARE } from '../planner/evaluate';
import type { SavedPlan, Settings, Trainee } from './state';

export const TRAINEE_KCAL = { min: 1600, max: 4200 };
export const TRAINEE_PROTEIN = { min: 60, max: 240 };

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

export interface CoachMeal {
  date: string;
  slot: 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'dessert';
  id: string;
  title: string;
  kcal: number;
  protein: number;
}

/** The week for the person who trains. A starter soup and a side salad count with their meal. */
export function coachMeals(plan: SavedPlan, result: PlanResult, s: Settings): CoachMeal[] {
  const { plate } = targetsPerAdult(s);
  const out: CoachMeal[] = [];
  const extras: { date: string; slot: CoachMeal['slot']; title: string; kcal: number; protein: number }[] = [];
  result.views.forEach((v, i) => {
    const kcal = v.kcal * plate;
    const protein = v.protein * plate;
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
