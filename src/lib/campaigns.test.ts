import { describe, expect, it } from 'vitest';

import { activeCampaign, campaignPopupAllowedOn, campaignSeenKey } from './campaigns';

const local = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12);

describe('activeCampaign', () => {
  it('runs the holiday gift campaign from December 1 to January 6', () => {
    expect(activeCampaign(local(2026, 11, 30))).toBeNull();
    expect(activeCampaign(local(2026, 12, 1))?.campaign.id).toBe('holiday-pro-gift');
    expect(activeCampaign(local(2027, 1, 6))?.campaign.id).toBe('holiday-pro-gift');
    expect(activeCampaign(local(2027, 1, 7))).toBeNull();
    expect(activeCampaign(local(2027, 7, 1))).toBeNull();
  });

  it('treats early January as part of the run that began in December', () => {
    expect(activeCampaign(local(2026, 12, 24))?.instanceKey).toBe('holiday-pro-gift:2026');
    expect(activeCampaign(local(2027, 1, 3))?.instanceKey).toBe('holiday-pro-gift:2026');
    expect(activeCampaign(local(2027, 12, 2))?.instanceKey).toBe('holiday-pro-gift:2027');
  });

  it('handles windows that do not wrap the year', () => {
    const campaigns = [
      {
        id: 'summer',
        offer: 'pro_gift' as const,
        start: { month: 7, day: 1 },
        end: { month: 7, day: 14 },
        badge: '',
        title: '',
        body: '',
        cta: '',
        theme: 'holiday' as const,
      },
    ];
    expect(activeCampaign(local(2027, 7, 10), campaigns)?.instanceKey).toBe('summer:2027');
    expect(activeCampaign(local(2027, 7, 15), campaigns)).toBeNull();
  });
});

describe('campaign popup placement', () => {
  it('keeps out of pack openings, battles, sign-in and the PRO page', () => {
    expect(campaignPopupAllowedOn('/')).toBe(true);
    expect(campaignPopupAllowedOn('/collection')).toBe(true);
    expect(campaignPopupAllowedOn('/pack')).toBe(false);
    expect(campaignPopupAllowedOn('/battle/abc')).toBe(false);
    expect(campaignPopupAllowedOn('/login')).toBe(false);
    expect(campaignPopupAllowedOn('/pro')).toBe(false);
    expect(campaignPopupAllowedOn('/recap')).toBe(false);
    expect(campaignPopupAllowedOn('/packages')).toBe(true);
  });

  it('remembers each run separately', () => {
    expect(campaignSeenKey('holiday-pro-gift:2026')).toBe(
      'wikidecks:campaign-seen:holiday-pro-gift:2026',
    );
  });
});
