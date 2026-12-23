// Swap a meal: a few dishes that fit, each with how it changes the week's
// shopping, so the choice is yours and there are no surprises at the till.

import { useEffect, useState } from 'preact/hooks';
import { swap } from '../app/actions';
import { RECIPE_BY_ID } from '../app/catalog';
import { photoFor, usePhotos } from '../app/photos';
import { planDate, swapChoices } from '../app/planning';
import type { PriceData } from '../app/prices';
import { useApp } from '../app/state';
import { formatEur } from '../lib/format';
import { IconHeart } from '../ui/icons';
import { Sheet } from '../ui/kit';
import { SLOT_LABEL, dayLong, minutes } from '../ui/words';

const PAGE = 6;

/** "+2,82 €", "−0,90 €" or "Same price". */
export function changeText(change: number): string {
  if (Math.abs(change) < 0.05) return 'Same price';
  return `${change > 0 ? '+' : '−'}${formatEur(Math.abs(change))}`;
}

export function DishThumb({ id, size = 52 }: { id: string; size?: number }) {
  const photo = photoFor(id)?.src;
  return (
    <span class="dish-thumb" aria-hidden="true" style={{ width: `${size}px`, height: `${size}px` }}>
      {photo ? <img src={photo} alt="" loading="lazy" decoding="async" /> : <span>{RECIPE_BY_ID.get(id)?.illustration}</span>}
    </span>
  );
}

export function SwapMealSheet({ index, data, onSwapped, onClose }: { index: number; data: PriceData; onSwapped: (recipeId: string, change: number) => void; onClose: () => void }) {
  const d = useApp();
  usePhotos();
  const [choices, setChoices] = useState<ReturnType<typeof swapChoices> | null>(null);
  const [shown, setShown] = useState(PAGE);
  const meal = d.plan!.meals[index];
  const title = RECIPE_BY_ID.get(meal.recipeId)?.title.replace(/\s*\(.*\)$/, '') ?? 'this meal';

  useEffect(() => {
    // Let the sheet open before trying every dish.
    const t = setTimeout(() => setChoices(swapChoices(d, data, index)), 30);
    return () => clearTimeout(t);
  }, []);

  return (
    <Sheet title={`Swap ${title}`} sub={`${dayLong(planDate(d.plan!, meal.day))}, ${SLOT_LABEL[meal.slot].toLowerCase()}. The price is how the week's total changes.`} onClose={onClose}>
      {!choices ? (
        <p class="hint" aria-busy="true">
          Looking for dishes that fit...
        </p>
      ) : !choices.length ? (
        <p class="hint">No other dish fits this meal with your settings.</p>
      ) : (
        <ul class="swap-list">
          {choices.slice(0, shown).map((c) => {
            const r = RECIPE_BY_ID.get(c.recipeId)!;
            return (
              <li key={c.recipeId}>
                <button
                  class="swap-row dish"
                  onClick={() => {
                    swap(data, index, c.recipeId);
                    onSwapped(c.recipeId, c.change);
                  }}
                >
                  <DishThumb id={c.recipeId} />
                  <span class="grow">
                    <strong>{r.title}</strong>
                    <small>
                      {minutes(r.facts.totalMinutes)}
                      {d.favourites.includes(r.id) && (
                        <>
                          {' '}
                          · <IconHeart size={13} filled /> favourite
                        </>
                      )}
                    </small>
                  </span>
                  <span class={`swap-change${c.change < -0.05 ? ' less' : ''}`}>{changeText(c.change)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {choices && choices.length > shown && (
        <button class="btn-ghost wide" onClick={() => setShown(shown + PAGE)}>
          More ideas
        </button>
      )}
    </Sheet>
  );
}
