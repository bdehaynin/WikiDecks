import { describe, expect, it } from 'vitest';
import { wikimediaAuthHeaders } from '@/lib/wikimedia-auth';

describe('wikimediaAuthHeaders', () => {
  it('sends the access token as a bearer token', () => {
    expect(wikimediaAuthHeaders({ WIKIMEDIA_ACCESS_TOKEN: ' abc.def ' })).toEqual({
      Authorization: 'Bearer abc.def',
    });
  });

  it('stays anonymous without a token', () => {
    expect(wikimediaAuthHeaders({})).toEqual({});
    expect(wikimediaAuthHeaders({ WIKIMEDIA_ACCESS_TOKEN: '  ' })).toEqual({});
  });
});
