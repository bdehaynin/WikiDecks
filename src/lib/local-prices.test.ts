import { describe, expect, it } from 'vitest';
import {
  chargeAmount,
  countryCurrency,
  isChargeableCurrency,
  localeCurrency,
  localPrice,
  parseExchangeRates,
} from './local-prices';

describe('local prices', () => {
  it('uses explicit regions without inventing a country from language alone', () => {
    expect(localeCurrency('en-CA')).toBe('CAD');
    expect(localeCurrency('en-AU')).toBe('AUD');
    expect(localeCurrency('en-GB')).toBe('GBP');
    expect(localeCurrency('fr-FR')).toBe('EUR');
    expect(localeCurrency('en')).toBe('USD');
    expect(localeCurrency('invalid_locale')).toBe('USD');
    expect(countryCurrency('ca')).toBe('CAD');
    expect(countryCurrency('ZZ')).toBeUndefined();
  });

  it('converts EUR reference rates into USD rates and shows exact amounts', () => {
    const data = parseExchangeRates(
      "<Cube time='2026-10-13'><Cube currency='USD' rate='1.2'/><Cube currency='CAD' rate='1.8'/><Cube currency='KRW' rate='1800'/></Cube>",
      Date.parse('2026-10-14'),
    );
    expect(data.rates).toEqual({ EUR: 1 / 1.2, USD: 1, CAD: 1.5, KRW: 1500 });
    expect(localPrice(799, 'CAD', data.rates)).toBe('CA$11.99 CAD');
    expect(localPrice(799, 'KRW', data.rates)).toBe('₩11,985');
    expect(localPrice(799, 'USD', data.rates)).toBe('$7.99 USD');
    expect(localPrice(799, 'EUR', data.rates, 'fr-FR')).toContain('6,66');
  });

  it('only appends the ISO code for currencies whose symbol is ambiguous', () => {
    const rates = { USD: 1, EUR: 0.9, GBP: 0.8, CAD: 1.4 };
    expect(localPrice(799, 'EUR', rates, 'en-US')).toBe('€7.19');
    expect(localPrice(799, 'GBP', rates, 'en-US')).toBe('£6.39');
    expect(localPrice(799, 'USD', rates, 'en-US')).toBe('$7.99 USD');
    expect(localPrice(799, 'CAD', rates, 'en-US')).toBe('CA$11.19 CAD');
  });

  it('charges exactly what it shows, in the currency minor unit', () => {
    const rates = { USD: 1, CAD: 1.4166, KRW: 1500, JPY: 150, IDR: 16000 };
    expect(chargeAmount(199, 'CAD', rates)).toEqual({ currency: 'CAD', minor: 282 });
    expect(localPrice(199, 'CAD', rates)).toBe('CA$2.82 CAD');
    expect(chargeAmount(199, 'KRW', rates)).toEqual({ currency: 'KRW', minor: 2985 });
    expect(chargeAmount(199, 'IDR', rates)).toEqual({ currency: 'USD', minor: 199 });
  });

  it('never offers or charges JPY', () => {
    const rates = { USD: 1, JPY: 150 };
    expect(countryCurrency('JP')).toBeUndefined();
    expect(localeCurrency('ja-JP')).toBe('USD');
    expect(isChargeableCurrency('JPY', rates)).toBe(false);
    expect(chargeAmount(199, 'JPY', rates)).toEqual({ currency: 'USD', minor: 199 });
    expect(localPrice(199, 'JPY', rates)).toBe('$1.99 USD');
  });

  it('falls back to USD for unavailable or invalid rates', () => {
    expect(localPrice(249, 'CAD', {})).toBe('$2.49 USD');
    expect(localPrice(249, 'CAD', { CAD: NaN })).toBe('$2.49 USD');
    expect(localPrice(249, 'CAD', { CAD: -1 })).toBe('$2.49 USD');
  });

  it('rejects stale, malformed, future or missing USD data', () => {
    const now = Date.parse('2026-10-14');
    for (const xml of [
      'broken',
      "<Cube time='2026-09-01'><Cube currency='USD' rate='1.2'/></Cube>",
      "<Cube time='2026-11-01'><Cube currency='USD' rate='1.2'/></Cube>",
      "<Cube time='2026-10-13'><Cube currency='USD' rate='0'/></Cube>",
    ]) {
      expect(() => parseExchangeRates(xml, now)).toThrow();
    }
  });
});
