/**
 * A short flight of coins from a Claim button to the WikiCoin balance, so a
 * player sees where the reward went. Purely decorative: it never runs for
 * players who ask for reduced motion, and it quietly does nothing where the
 * Web Animations API is missing (older browsers, jsdom).
 */

/** Marks the element coins fly from. */
export const CLAIM_ORIGIN_ATTR = 'data-claim-origin';
/** Marks the WikiCoin balance that coins fly to. */
export const COIN_BALANCE_ATTR = 'data-coin-balance';

const COIN_COUNT = 6;
const FLIGHT_MS = 650;
const STAGGER_MS = 60;

/**
 * Where a claim starts. Read it before the claim request, because the
 * button leaves the page once the reward is collected.
 */
export function claimOrigin(id: string): DOMRect | null {
  if (typeof document === 'undefined') return null;
  for (const element of document.querySelectorAll<HTMLElement>(`[${CLAIM_ORIGIN_ATTR}]`)) {
    if (element.getAttribute(CLAIM_ORIGIN_ATTR) !== id) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return rect;
  }
  return null;
}

/** The balance the player can see right now (the shell renders one per layout). */
function visibleBalance(): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(`[${COIN_BALANCE_ATTR}]`)) {
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return element;
  }
  return null;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function flyCoins(origin: DOMRect | null): void {
  if (!origin || typeof window === 'undefined' || prefersReducedMotion()) return;
  const target = visibleBalance();
  if (!target || typeof target.animate !== 'function') return;

  const end = target.getBoundingClientRect();
  const fromX = origin.left + origin.width / 2;
  const fromY = origin.top + origin.height / 2;
  const toX = end.left + end.width / 2;
  const toY = end.top + end.height / 2;
  const lift = Math.min(120, Math.max(40, Math.abs(fromY - toY) / 3));

  for (let index = 0; index < COIN_COUNT; index += 1) {
    const coin = document.createElement('span');
    coin.setAttribute('aria-hidden', 'true');
    Object.assign(coin.style, {
      position: 'fixed',
      left: `${fromX - 8}px`,
      top: `${fromY - 8}px`,
      width: '16px',
      height: '16px',
      borderRadius: '9999px',
      background: 'radial-gradient(circle at 35% 30%, #fde68a, #f59e0b 60%, #b45309)',
      boxShadow: '0 0 0 1px rgba(180, 83, 9, 0.5), 0 2px 6px rgba(0, 0, 0, 0.25)',
      pointerEvents: 'none',
      zIndex: '60',
    });
    document.body.appendChild(coin);

    const spread = (index - (COIN_COUNT - 1) / 2) * 14;
    const dx = toX - fromX;
    const dy = toY - fromY;
    const flight = coin.animate(
      [
        { transform: 'translate(0, 0) scale(0.6)', opacity: 0 },
        {
          transform: `translate(${dx * 0.4 + spread}px, ${dy * 0.4 - lift}px) scale(1.05)`,
          opacity: 1,
          offset: 0.4,
        },
        { transform: `translate(${dx}px, ${dy}px) scale(0.5)`, opacity: 0.9 },
      ],
      {
        duration: FLIGHT_MS,
        delay: index * STAGGER_MS,
        easing: 'cubic-bezier(0.45, 0, 0.55, 1)',
        fill: 'both',
      },
    );
    flight.onfinish = () => coin.remove();
    flight.oncancel = () => coin.remove();
  }

  target.animate(
    [{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }],
    { duration: 280, delay: FLIGHT_MS + (COIN_COUNT - 1) * STAGGER_MS - 120, easing: 'ease-out' },
  );
}
