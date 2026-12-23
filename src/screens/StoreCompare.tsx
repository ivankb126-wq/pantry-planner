// On the shopping list: the same week bought in one shop, or each thing where
// it is cheapest, with both totals. Tapping one changes the list.

import { useEffect, useState } from 'preact/hooks';
import { type ShopChoice, compareStores } from '../app/planning';
import { type PriceData, loadPriceData } from '../app/prices';
import { settingsKey, update, useApp } from '../app/state';
import { formatEur } from '../lib/format';
import { StoreIcon } from '../ui/StoreIcon';

function useChoices(): ShopChoice[] | null {
  const d = useApp();
  const stores = d.settings.stores;
  const key = stores.map((s) => `${s.chain}:${s.storeId}`).join(',');
  const [data, setData] = useState<{ key: string; all: PriceData; each: PriceData[] } | null>(null);
  useEffect(() => {
    if (stores.length < 2) return;
    let live = true;
    Promise.all([loadPriceData(stores), ...stores.map((s) => loadPriceData([s]))])
      .then(([all, ...each]) => live && setData({ key, all, each }))
      .catch(() => undefined); // offline: the list still works, just without the comparison
    return () => {
      live = false;
    };
  }, [key]);
  const [choices, setChoices] = useState<ShopChoice[] | null>(null);
  useEffect(() => {
    if (data?.key !== key) return setChoices(null);
    setChoices(compareStores(d, data.all, data.each));
  }, [data, key, d.plan?.meals, d.settings.adults, d.settings.children]);
  return choices;
}

function choose(c: ShopChoice): void {
  update((x) => {
    // The meals stay; only where they are bought changes, so no "your settings
    // changed, make a new plan" for this.
    const same = x.plan?.settingsKey === settingsKey(x.settings);
    x.settings = { ...x.settings, storeMode: c.mode, ...(c.mode === 'one' ? { activeStore: c.store } : {}) };
    if (x.plan && same) x.plan = { ...x.plan, settingsKey: settingsKey(x.settings) };
  });
}

export function StoreCompare() {
  const d = useApp();
  const s = d.settings;
  const choices = useChoices();
  if (s.stores.length < 2)
    return (
      <p class="fineprint compare-hint">
        Shop in more than one place? <a href="#/settings/stores">Add a second store</a> to see what it would save.
      </p>
    );
  if (!choices) return null;
  const best = Math.min(...choices.map((c) => c.cost));
  return (
    <section class="card compare" aria-label="Where to shop">
      <h2>Where to shop</h2>
      <p class="sub">The same dishes in each. A new plan made for another shop picks what is cheap there, so it can cost less than shown.</p>
      <div role="radiogroup" aria-label="Where to shop">
        {choices.map((c) => {
          const on = c.mode === s.storeMode && (c.mode === 'cheapest' || c.store === s.activeStore);
          const st = s.stores[c.store];
          const more = c.cost - best;
          return (
            <button key={`${c.mode}${c.store}`} role="radio" aria-checked={on} class={`compare-row${on ? ' on' : ''}`} onClick={() => !on && choose(c)}>
              <span class="radio" />
              {c.mode === 'one' ? (
                <StoreIcon chain={st.chain} size={26} />
              ) : (
                <span class="icon-stack">
                  {s.stores.map((x) => (
                    <StoreIcon key={x.storeId} chain={x.chain} size={20} />
                  ))}
                </span>
              )}
              <span class="grow">
                <strong>{c.mode === 'one' ? `All at ${st.label}` : 'Cheapest of each'}</strong>
                <small>
                  {c.mode === 'one' ? st.address : 'The list is split by store'}
                  {c.estimated > 0 && ` · ${c.estimated} not listed there`}
                </small>
              </span>
              <span class="compare-cost">
                <strong>{formatEur(c.cost)}</strong>
                <small class={more < 0.05 ? 'less' : ''}>{more < 0.05 ? 'Cheapest' : `+${formatEur(more)}`}</small>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
