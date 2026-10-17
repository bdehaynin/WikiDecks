import 'server-only';

import { chargeAmount } from '@/lib/local-prices';
import { getExchangeRates } from './exchange-rates';

export class PriceChangedError extends Error {
  constructor() {
    super('Prices were just updated. Refresh the page and try again.');
  }
}

/**
 * The currency and exact amount a one-time purchase is charged in. The client
 * sends the currency and the minor-unit amount it displayed; if the server's
 * own conversion differs (rates rolled over, rates unavailable) the checkout
 * is refused rather than charging something other than the shown price.
 */
export async function resolveCharge(
  usdCents: number,
  requested: unknown,
  expectedMinor: unknown,
): Promise<{ currency: string; minor: number }> {
  const currency = typeof requested === 'string' ? requested.toUpperCase() : 'USD';
  let charge = { currency: 'USD', minor: usdCents };
  if (/^[A-Z]{3}$/.test(currency) && currency !== 'USD') {
    const rates = (await getExchangeRates())?.rates;
    if (rates) charge = chargeAmount(usdCents, currency, rates);
  }
  if (
    (typeof expectedMinor === 'number' && expectedMinor !== charge.minor) ||
    (currency !== 'USD' && charge.currency !== currency)
  ) {
    throw new PriceChangedError();
  }
  return charge;
}
