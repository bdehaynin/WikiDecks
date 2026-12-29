import { describe, expect, it } from 'vitest';
import { readArticleLinks } from './article-links';

const STREAMER = `{{Short description|French streamer}}
{{Infobox social media personality
| birth_place = [[Enghien-les-Bains]], [[France]]
| twitch_game = ''[[Ace Attorney]]''
}}
'''Antoine Daniel''' is a French [[video game]] streamer on [[Twitch (service)|Twitch]].<ref>{{cite web |title=Daniel on Twitch |website=[[Le Point]]}}</ref>

== Shows ==
Special episodes covered [[India]] and [[Japan]]. He joined the [[ZEvent]], and later the ZEvent again.
He criticised [[Emmanuel Macron]].<ref>{{cite web |title=Daniel insulte Emmanuel Macron |website=RTL}}</ref> Macron had praised the event.

== See also ==
* [[Joueur du Grenier]]

== References ==
[[Paris]]
{{Time Persons of the Year}}
[[Category:Streamers]]`;

const read = (text: string, subject = 'Antoine Daniel (streamer)') =>
  new Map(readArticleLinks(text, subject).map((link) => [link.title, link]));

describe('readArticleLinks', () => {
  const links = read(STREAMER);

  it('reads the text only: no boxes at the foot, sources or categories', () => {
    expect([...links.keys()].sort()).toEqual([
      'Emmanuel Macron',
      'Enghien-les-Bains',
      'France',
      'India',
      'Japan',
      'Joueur du Grenier',
      'Twitch (service)',
      'Video game',
      'ZEvent',
    ]);
  });

  it('notes the opening, basic facts and what editors list as related', () => {
    expect(links.get('Twitch (service)')).toMatchObject({ lead: true, common: false });
    expect(links.get('Video game')).toMatchObject({ lead: true, common: true });
    expect(links.get('France')).toMatchObject({ fact: true, lead: false });
    expect(links.get('Joueur du Grenier')).toMatchObject({ seeAlso: true });
  });

  it('counts mentions in the text and in the titles of its sources', () => {
    expect(links.get('India')!.mentions).toBe(1);
    expect(links.get('ZEvent')!.mentions).toBe(2);
    expect(links.get('Emmanuel Macron')!.mentions).toBe(2);
    expect(links.get('Twitch (service)')!.mentions).toBe(2);
  });

  it('does not count a common word as a name, nor the subject itself', () => {
    const time = read('In [[Time (magazine)|Time]]. The first time, the last time.', 'X');
    expect(time.get('Time (magazine)')!.mentions).toBe(1);
    const cricket = read('He made a [[Century (cricket)|century]]. A century ago, a century.', 'X');
    expect(cricket.get('Century (cricket)')!.mentions).toBe(1);
    const slur = read('A banana. [[Banana (slur)|Another sense]]. Banana, banana.', 'Banana');
    expect(slur.get('Banana (slur)')!.mentions).toBe(1);
  });

  it('counts each mention for less in a long article', () => {
    const text = 'About [[Nepal]]. Nepal, Nepal, Nepal.';
    const long = `${text}${' word'.repeat(21_600)}`;
    expect(read(text).get('Nepal')!.mentions).toBe(4);
    expect(read(long).get('Nepal')!.mentions).toBeCloseTo(4 / 3, 1);
  });

  it('copes with empty and broken text', () => {
    expect(readArticleLinks('', 'X')).toEqual([]);
    expect(read('{{Infobox person | birth_place = [[Rome]] and [[Milan]]').size).toBeGreaterThan(0);
  });
});
