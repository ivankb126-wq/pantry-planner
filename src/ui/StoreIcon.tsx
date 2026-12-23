// A small coloured badge per chain, so a store is spotted at a glance. Our own
// letters in the chain's colours, not the shops' logos.

import type { ChainId } from '../lib/data';

const BADGE: Record<ChainId, { text: string; bg: string; fg: string }> = {
  lidl: { text: 'L', bg: '#0050aa', fg: '#ffe500' },
  kaufland: { text: 'Ka', bg: '#ffffff', fg: '#d6000f' },
  konzum: { text: 'Ko', bg: '#d6000f', fg: '#ffffff' },
  spar: { text: 'S', bg: '#00703c', fg: '#ffffff' },
  plodine: { text: 'P', bg: '#b3001b', fg: '#ffd84d' },
};

/** The chain of a store label such as "Konzum Osijek" ('estimate' has none). */
export function chainOfLabel(label: string): ChainId | null {
  const first = label.trim().split(/\s+/)[0]?.toLowerCase();
  return first && first in BADGE ? (first as ChainId) : null;
}

export function StoreIcon({ chain, label, size = 24 }: { chain?: ChainId; label?: string; size?: number }) {
  const id = chain ?? (label ? chainOfLabel(label) : null);
  if (!id) return null;
  const b = BADGE[id];
  return (
    <span class="store-icon" aria-hidden="true" style={{ width: `${size}px`, height: `${size}px`, background: b.bg, color: b.fg, fontSize: `${Math.round(size * (b.text.length > 1 ? 0.46 : 0.58))}px` }}>
      {b.text}
    </span>
  );
}
