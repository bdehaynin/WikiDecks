import { describe, expect, it } from 'vitest';
import { stripeErrorSummary } from './stripe-error-summary';
describe('safe Stripe error diagnostics', () => {
  it('retains the diagnostic fields and account boundary without raw SDK data', () => {
    const result = stripeErrorSummary({
      name: 'Error',
      type: 'StripeInvalidRequestError',
      code: 'resource_missing',
      param: 'price',
      statusCode: 404,
      requestId: 'req_fixture',
      request_log_url:
        'https://dashboard.stripe.com/acct_fixture/test/workbench/logs?object=req_fixture',
      message: 'private customer details',
      headers: { authorization: 'secret' },
      payment_intent: { client_secret: 'secret' },
      raw: { email: 'private@example.invalid' },
    });
    expect(result).toEqual({
      name: 'Error',
      type: 'StripeInvalidRequestError',
      code: 'resource_missing',
      param: 'price',
      statusCode: 404,
      requestId: 'req_fixture',
      accountId: 'acct_fixture',
    });
  });
  it('redacts credential-shaped values even in the whitelisted fields and refuses arbitrary URLs', () => {
    expect(
      stripeErrorSummary({
        code: 'sk_test_notarealkey',
        requestId: 'whsec_notarealsecret',
        request_log_url: 'https://attacker.example/acct_fixture/workbench/logs',
      }),
    ).toEqual({ code: '[redacted]', requestId: '[redacted]' });
    expect(stripeErrorSummary(null)).toEqual({ name: 'UnknownError' });
  });
});
