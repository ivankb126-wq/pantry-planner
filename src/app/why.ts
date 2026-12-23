// "Why this week looks like this": the planner's choices in plain words, read
// from the finished plan (so it only claims what is really in the week).

import { monthOf, seasonalIngredients } from '../lib/seasons';
import { mealSize } from '../planner/evaluate';
import { targetsPerAdult } from './coach';
import type { PlanResult } from '../planner/types';
import { INGREDIENTS, RECIPE_BY_ID, ingName } from './catalog';
import type { AppData } from './state';

export type ReasonIcon = 'twice' | 'pot' | 'clock' | 'home' | 'deal' | 'season' | 'packs' | 'plate' | 'check' | 'heart';

export interface Reason {
  icon: ReasonIcon;
  title: string;
  text: string;
}

const short = (t: string) => t.replace(/\s*\(.*\)$/, '');
const food = (id: string) => ingName(id).replace(/\s*\(.*\)$/, '').toLowerCase();
const isMain = (slot: string) => slot === 'lunch' || slot === 'dinner';
const isWeekend = (iso: string) => [0, 6].includes(new Date(`${iso}T00:00:00Z`).getUTCDay());

export function listText(xs: string[], max = 4): string {
  const u = [...new Set(xs)];
  const head = u.slice(0, max);
  const more = u.length - head.length;
  if (more > 0) return `${head.join(', ')} and ${more} more`;
  return head.length <= 1 ? (head[0] ?? '') : `${head.slice(0, -1).join(', ')} and ${head[head.length - 1]}`;
}

function timeText(min: number): string {
  if (min < 60) return `${min} min`;
  return min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`;
}

/** Foods in a recipe that this week's shopping list buys at a real deal. */
function dealsIn(result: PlanResult): Set<string> {
  return new Set(result.shopping.filter((l) => l.deal === 'real').map((l) => l.ingredient));
}

export function whyWeek(d: AppData, result: PlanResult): Reason[] {
  const plan = d.plan;
  if (!plan) return [];
  const out: Reason[] = [];
  const s = d.settings;
  const views = result.views;
  const cooked = views.map((v, i) => ({ v, i, m: result.meals[i] })).filter(({ m }) => m.source === 'cook');
  const name = (i: number) => short(views[i].title);

  if (plan.favourites) out.push({ icon: 'heart', title: 'A week of favourites', text: 'Built from the dishes you liked, topped up with similar ones.' });

  // Dinners that are also a later lunch
  const twice = cooked.filter(({ m, i }) => isMain(m.slot) && result.meals.some((x) => x.source === 'leftover' && x.from === i && isMain(x.slot)));
  if (twice.length)
    out.push({
      icon: 'twice',
      title: 'Cook once, eat twice',
      text: `${listText(twice.map(({ i }) => name(i)))} ${twice.length === 1 ? 'is' : 'are'} cooked bigger and eaten again, so you cook less.`,
    });

  // Pots, bowls and trays that last
  const batches = cooked
    .filter(({ m }) => !isMain(m.slot))
    .map(({ i }) => ({ i, days: new Set([views[i].day, ...result.meals.filter((x) => x.source === 'leftover' && x.from === i).map((x) => x.day)]).size }))
    .filter((b) => b.days > 1);
  if (batches.length) out.push({ icon: 'pot', title: 'Made once, lasts for days', text: `${listText(batches.map((b) => `${name(b.i)} (${b.days} days)`))}.` });

  // Slow dishes at the weekend
  const mains = cooked.filter(({ m }) => isMain(m.slot));
  const slow = mains.filter(({ v }) => isWeekend(v.date) && v.minutes > s.weekdayMaxMinutes);
  const weekdayMax = Math.max(0, ...mains.filter(({ v }) => !isWeekend(v.date)).map(({ v }) => v.minutes));
  if (slow.length)
    out.push({
      icon: 'clock',
      title: 'Slow dishes at the weekend',
      text: `${listText(slow.map(({ v, i }) => `${name(i)} (${timeText(v.minutes)})`))}.${weekdayMax ? ` On weekdays no main dish takes longer than ${timeText(weekdayMax)}.` : ''}`,
    });

  // Pantry first
  const home = result.fromPantry.filter((p) => !INGREDIENTS[p.ingredient]?.staple).map((p) => food(p.ingredient));
  if (home.length) out.push({ icon: 'home', title: 'Uses what you have', text: `From your pantry: ${listText(home)}.` });

  // Real deals and season
  const deals = result.shopping.filter((l) => l.deal === 'real').sort((a, b) => b.saving - a.saving);
  if (deals.length) out.push({ icon: 'deal', title: 'Real deals this week', text: `Cheaper than at any time in the last 30 days: ${listText(deals.map((l) => food(l.ingredient)))}.` });
  const count = new Map<string, number>();
  for (const { v } of cooked) {
    const r = RECIPE_BY_ID.get(v.recipeId);
    if (r) for (const id of seasonalIngredients(r, INGREDIENTS, monthOf(v.date))) count.set(id, (count.get(id) ?? 0) + 1);
  }
  const season = [...count].sort((a, b) => b[1] - a[1]).map(([id]) => food(id));
  if (season.length) out.push({ icon: 'season', title: 'In season now', text: `${listText(season)}.`.replace(/^./, (c) => c.toUpperCase()) });

  // Whole packs shared between dishes
  const uses = new Map<string, Set<string>>();
  for (const { v } of cooked) for (const ri of RECIPE_BY_ID.get(v.recipeId)?.ingredients ?? []) if (!ri.optional) uses.set(ri.id, (uses.get(ri.id) ?? new Set()).add(v.recipeId));
  const bought = new Set(result.shopping.map((l) => l.ingredient));
  const shared = [...uses]
    .filter(([id, set]) => {
      const ing = INGREDIENTS[id];
      return set.size >= 3 && bought.has(id) && ing && !ing.staple && ing.category !== 'spices' && !['onion', 'garlic', 'parsley'].includes(id);
    })
    .sort((a, b) => b[1].size - a[1].size);
  if (shared.length) out.push({ icon: 'packs', title: 'Packs that get used up', text: `The same food goes into several dishes: ${listText(shared.map(([id, set]) => `${food(id)} (${set.size})`))}.` });

  const bigger = mains.filter(({ i }) => mealSize(result.meals, i, (id) => RECIPE_BY_ID.get(id), targetsPerAdult(d.settings).energy) > 1.02).length;
  if (d.settings.trainee) out.push({ icon: 'plate', title: 'Food for training', text: `Meals with more protein${bigger ? `, and a bigger portion of ${bigger === 1 ? 'one dish' : `${bigger} dishes`}` : ''}.` });
  else if (bigger) out.push({ icon: 'plate', title: 'Nobody leaves hungry', text: `${bigger === 1 ? 'One lighter dish gets' : `${bigger} lighter dishes get`} a bigger portion.` });

  const low = result.checks.filter((c) => !c.ok).map((c) => c.label.toLowerCase());
  out.push({
    icon: 'check',
    title: `${result.checks.length - low.length} of ${result.checks.length} nutrition checks`,
    text: low.length ? `Not on target this week: ${listText(low)}. The details are in the nutrition check on this page.` : 'Everything is on target.',
  });
  return out;
}

/** One short reason for a single dish, for its recipe page. */
export function whyMeal(d: AppData, result: PlanResult, i: number): string | null {
  const v = result.views[i];
  const m = result.meals[i];
  const r = v && RECIPE_BY_ID.get(v.recipeId);
  if (!v || !r || m.source !== 'cook') return null;
  const out: string[] = [];
  const own = r.ingredients.filter((x) => !x.optional).map((x) => x.id);
  if (isMain(m.slot) && isWeekend(v.date) && v.minutes > d.settings.weekdayMaxMinutes) out.push(`it takes ${timeText(v.minutes)}, so it waited for the weekend`);
  const deals = own.filter((id) => dealsIn(result).has(id));
  if (deals.length) out.push(`${listText(deals.map(food), 2)} ${deals.length > 1 ? 'are real deals' : 'is a real deal'} now`);
  const home = result.fromPantry.map((p) => p.ingredient).filter((id) => own.includes(id) && !INGREDIENTS[id]?.staple);
  if (home.length) out.push(`it uses the ${listText(home.map(food), 2)} you have at home`);
  const season = seasonalIngredients(r, INGREDIENTS, monthOf(v.date));
  if (season.length && out.length < 2) out.push(`${listText(season.map(food), 2)} ${season.length > 1 ? 'are' : 'is'} in season`);
  if (d.favourites.includes(r.id) && out.length < 2) out.push('it is one of your favourites');
  if (!out.length) return null;
  const text = out.slice(0, 2).join(', and ');
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}
