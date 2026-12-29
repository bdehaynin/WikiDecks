/**
 * lib/article-links.ts
 *
 * Which articles an article is really about, read from its source text
 * (wikitext). Wikipedia's own link list cannot tell: it also holds the boxes
 * at the foot of the page, so every Time Person of the Year "links" to all
 * the others (Hitler to Bill Gates). In the source text a box is one
 * template name, so its links never show up here.
 */

export interface ArticleLink {
  /** Target title, with spaces, before redirects are followed. */
  title: string;
  /** Linked in the opening paragraphs. */
  lead: boolean;
  /** Linked from the infobox as a place, family, maker or cast. */
  fact: boolean;
  /** Listed by editors under "See also". */
  seeAlso: boolean;
  /** Only ever written as a common word ("genus"), never as a name. */
  common: boolean;
  /** Times the text or its sources name it, less in a long article, where anything recurs. */
  mentions: number;
  /** Position of the first link, to break ties by reading order. */
  order: number;
}

/** Characters of text up to which every mention counts in full (about 2,000 words). */
const SHORT_ARTICLE = 12_000;

/** Sections after the text that hold sources and outside links. */
const SOURCE_SECTIONS =
  /^(references|notes|citations|sources|bibliography|further reading|external links|footnotes|notes and references|references and notes|works cited)$/i;

/** Infobox fields that say something lasting about the subject. */
const FACT_FIELD =
  /^(birth_?place|nationality|citizenship|country|location|city|state|region|district|province|subdivision_name\d*|spouses?|partners?|parents?|children|relatives|mother|father|predecessor|successor|director|starring|writer|author|creator|developer|publisher|series|artist|album|genus|familia|ordo|owner|parent|founders?|capital|party|preceded_by|followed_by|prev_title|next_title)$/i;

const NAMESPACED =
  /^:?(file|image|category|wikipedia|wp|template|help|portal|draft|special|module|user|talk|[a-z]{2,3}|simple|wikt|wiktionary|commons|s|q|d|doi|hdl)\s*:/i;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Removes `{{...}}` blocks, nested ones too, handing each outermost one to `keep`. */
function replaceTemplates(text: string, keep: (body: string) => string): string {
  let out = '';
  let depth = 0;
  let start = 0;
  let last = 0;
  const marks = /\{\{|\}\}/g;
  for (let mark = marks.exec(text); mark; mark = marks.exec(text)) {
    if (mark[0] === '{{') {
      if (depth === 0) {
        out += text.slice(last, mark.index);
        start = mark.index + 2;
      }
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0) {
        out += keep(text.slice(start, mark.index));
        last = mark.index + 2;
      }
    }
  }
  // A block nobody closed keeps its text, or the rest of the article would go with it.
  return out + text.slice(last);
}

/** Splits a template's body on the pipes that belong to it, not to a link or an inner template. */
function templateFields(body: string): string[] {
  const fields: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < body.length; i += 1) {
    const two = body.slice(i, i + 2);
    if (two === '{{' || two === '[[') {
      depth += 1;
      i += 1;
    } else if (two === '}}' || two === ']]') {
      depth -= 1;
      i += 1;
    } else if (body[i] === '|' && depth === 0) {
      fields.push(body.slice(from, i));
      from = i + 1;
    }
  }
  fields.push(body.slice(from));
  return fields;
}

function linksIn(text: string): { title: string; anchor: string }[] {
  return [...text.matchAll(/\[\[([^[\]|]+)(?:\|([^[\]]*))?\]\]/g)].flatMap((match) => {
    const target = match[1]!.split('#')[0]!.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    if (!target || NAMESPACED.test(target) || /^\d{1,4}s?( BC)?$/.test(target)) return [];
    return [
      { title: capitalise(target), anchor: (match[2] ?? target).replace(/'{2,}/g, '').trim() },
    ];
  });
}

/** Every article the text links to, in reading order, with how much it matters there. */
export function readArticleLinks(wikitext: string, subject: string): ArticleLink[] {
  const sourceTitles: string[] = [];
  const facts: string[] = [];
  const readSource = (source: string) => {
    for (const title of source.matchAll(/\|\s*(?:title|chapter)\s*=\s*([^|}]*)/g))
      sourceTitles.push(title[1]!);
    return '';
  };
  let text = wikitext
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>/]*\/>/gi, '')
    .replace(/<ref[^>]*>([\s\S]*?)<\/ref>/gi, (_, source: string) => readSource(source));
  text = replaceTemplates(text, (body) => {
    const [name = '', ...fields] = templateFields(body);
    if (/^\s*(infobox|taxobox|speciesbox|automatic taxobox)/i.test(name)) {
      for (const field of fields) {
        const at = field.indexOf('=');
        if (at > 0 && FACT_FIELD.test(field.slice(0, at).trim())) facts.push(field.slice(at + 1));
      }
      return '';
    }
    // Text wrappers (lists, language marks, quotes) keep their words; the rest goes.
    return /^\s*(lang|flatlist|plainlist|hlist|ubl|nowrap|div col|columns|main|further|see also|see|blockquote|quote|flag|flagicon|sortname|death|circa|c\.)/i.test(
      name,
    )
      ? /^\s*(main|further|see also|see)\s*$/i.test(name)
        ? fields
            .filter((f) => !f.includes('='))
            .map((f) => `[[${f.split('#')[0]}]]`)
            .join(' ')
        : fields.join(' ')
      : '';
  });

  const parts = text.split(/^==([^=].*?)==\s*$/m);
  const lead = parts[0]!;
  const body: string[] = [];
  let seeAlso = '';
  for (let i = 1; i < parts.length; i += 2) {
    const heading = parts[i]!.trim();
    if (/^see also$/i.test(heading)) seeAlso += parts[i + 1];
    else if (!SOURCE_SECTIONS.test(heading)) body.push(parts[i + 1]!);
  }

  const found = new Map<string, ArticleLink & { names: Set<string>; linked: number }>();
  const add = (source: string, mark: Partial<ArticleLink>) => {
    for (const { title, anchor } of linksIn(source)) {
      let link = found.get(title);
      if (!link) {
        link = {
          title,
          lead: false,
          fact: false,
          seeAlso: false,
          common: true,
          mentions: 0,
          order: found.size,
          names: new Set(),
          linked: 0,
        };
        found.set(title, link);
      }
      Object.assign(link, mark);
      link.linked += 1;
      if (anchor !== anchor.toLowerCase()) link.common = false;
      // Written small ("fruit"), it is a common word; written large ("Time"), only that counts.
      const plain = title.replace(/ \([^)]*\)$/, '');
      // A title with a note, "Century (cricket)", has a word of many meanings: written small it is
      // not counted, or every "19th century" in the article on India would name it.
      if (anchor === anchor.toLowerCase() && plain === title) link.names.add(plain.toLowerCase());
      link.names.add(plain);
      // "Macron" names Emmanuel Macron; "German" does not name the German Empire.
      if (anchor.length > 3 && plain.endsWith(` ${anchor}`)) link.names.add(anchor);
    }
  };
  add(lead, { lead: true });
  add(facts.join('\n'), { fact: true });
  add(body.join('\n'), {});
  add(seeAlso, { seeAlso: true });

  const words = [lead, ...body, ...sourceTitles]
    .join('\n')
    .replace(/\[\[(?:[^[\]|]*\|)?([^[\]]*)\]\]/g, '$1');
  const own = subject.replace(/ \([^)]*\)$/, '').toLowerCase();
  // One pass over the words for every name at once: a long article links to a thousand titles.
  const owners = new Map<string, ArticleLink[]>();
  for (const link of found.values())
    for (const name of link.names) {
      // "Banana (slur)" is not named each time the article on bananas says banana.
      if (name.length > 2 && name.toLowerCase() !== own)
        owners.set(name, [...(owners.get(name) ?? []), link]);
    }
  const longest = [...owners.keys()].sort((a, b) => b.length - a.length).map(escape);
  if (longest.length) {
    const names = new RegExp(`(^|[^\\p{L}\\p{N}])(${longest.join('|')})(?![\\p{L}\\p{N}])`, 'gu');
    for (const hit of words.matchAll(names))
      for (const link of owners.get(hit[2]!) ?? []) link.mentions += 1;
  }
  const recurrence = Math.sqrt(Math.max(1, words.length / SHORT_ARTICLE));
  return [...found.values()].map(({ names: _names, linked, ...link }) => ({
    ...link,
    mentions: Math.max(1, Math.max(link.mentions, linked) / recurrence),
  }));
}
