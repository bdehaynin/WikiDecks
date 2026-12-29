/**
 * lib/legal.ts
 * ---------------------------------------------------------------------------
 * Seller identity and versions for the legal pages (/legal/*).
 *
 * Every seller field is `null` until the site owner supplies it. Nothing
 * here may be guessed: the pages show "To be completed" for a null field,
 * and real-money checkout refuses to start in Production while any
 * required field is missing (see `legalDetailsComplete`).
 *
 * The texts on /legal/* are a DRAFT written for the owner to review. They
 * are not legal advice.
 */

export interface SellerDetails {
  /** Legal name of the person or company that sells. */
  legalName: string | null;
  /** "individual" (sole proprietor) or "company". */
  entityType: 'individual' | 'company' | null;
  /** Postal address shown on the legal notice. */
  address: string | null;
  /** Province or country whose law and courts apply, e.g. "British Columbia, Canada". */
  country: string | null;
  /** Business registration, e.g. a BC Registries business number. */
  registration: string | null;
  /**
   * Sales tax registration (GST/HST and PST numbers), or a statement such as
   * "Not registered for GST/HST (small supplier)".
   */
  vat: string | null;
  /** Public contact address for support, refunds and privacy requests. */
  contactEmail: string | null;
  /**
   * Person designated to answer for the handling of personal information
   * (privacy officer). BC's Personal Information Protection Act requires a
   * business to designate one.
   */
  privacyOfficer: string | null;
  /** Optional consumer mediation or dispute-resolution service (name and website). */
  consumerMediator: string | null;
}

export const SELLER: SellerDetails = {
  // Trade name chosen by the owner (15 Dec 2026).
  legalName: 'WikiDecks',
  entityType: null,
  address: null,
  // Province given by the owner (15 Dec 2026).
  country: 'British Columbia, Canada',
  registration: null,
  vat: null,
  contactEmail: 'wikidecks.support@gmail.com',
  privacyOfficer: null,
  consumerMediator: null,
};

/** Fields that must be filled before real-money sales open. */
const REQUIRED_FIELDS: Array<keyof SellerDetails> = [
  'legalName',
  'entityType',
  'address',
  'country',
  'registration',
  'vat',
  'contactEmail',
  'privacyOfficer',
];

export function missingSellerFields(details: SellerDetails = SELLER): Array<keyof SellerDetails> {
  return REQUIRED_FIELDS.filter((field) => !details[field]);
}

export function legalDetailsComplete(details: SellerDetails = SELLER): boolean {
  return missingSellerFields(details).length === 0;
}

/**
 * Website host (vercel.json in this repository). Address as published in
 * Vercel's privacy notice, read 15 Dec 2026.
 */
export const HOST = {
  name: 'Vercel Inc.',
  address: '440 N Barranca Avenue #4133, Covina, CA 91723, United States',
  site: 'https://vercel.com',
} as const;

/**
 * Bump when the Terms of Sale change in substance: players then accept the
 * new version before their next real-money checkout.
 */
export const SALES_TERMS_VERSION = '2026-12-30-offers';

/** Said wherever the site credits Wikipedia, so nobody takes WikiDecks for one of its projects. */
export const NOT_AFFILIATED =
  'WikiDecks is an independent game. It is not affiliated with or endorsed by Wikipedia or the Wikimedia Foundation.';

/** Date shown as "last updated" on the legal pages. */
export const LEGAL_LAST_UPDATED = '30 December 2026';

/** Placeholder rendered for a field the owner has not supplied yet. */
export const TO_BE_COMPLETED = '[To be completed]';

export function sellerField(value: string | null): string {
  return value ?? TO_BE_COMPLETED;
}
