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
  /** "individual" (sole trader) or "company". */
  entityType: 'individual' | 'company' | null;
  /** Postal address shown on the legal notice. */
  address: string | null;
  /** Country whose law and courts apply, e.g. "France". */
  country: string | null;
  /** Business registration, e.g. "SIRET 123 456 789 00012". */
  registration: string | null;
  /** VAT number, or a statement such as "VAT not applicable, art. 293 B CGI". */
  vat: string | null;
  /** Public contact address for support, refunds and privacy requests. */
  contactEmail: string | null;
  /** Person responsible for the publication (legal notice). */
  publicationDirector: string | null;
  /**
   * Consumer mediation service (name and website). Required for sellers in
   * France (Code de la consommation, art. L612-1); optional elsewhere.
   */
  consumerMediator: string | null;
}

export const SELLER: SellerDetails = {
  // Trade name chosen by the owner (15 Dec 2026).
  legalName: 'WikiDecks',
  entityType: null,
  address: null,
  country: null,
  registration: null,
  vat: null,
  contactEmail: 'wikidecks.support@gmail.com',
  publicationDirector: null,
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
export const SALES_TERMS_VERSION = '2026-12-15';

/** Date shown as "last updated" on the legal pages. */
export const LEGAL_LAST_UPDATED = '15 December 2026';

/** Placeholder rendered for a field the owner has not supplied yet. */
export const TO_BE_COMPLETED = '[To be completed]';

export function sellerField(value: string | null): string {
  return value ?? TO_BE_COMPLETED;
}
