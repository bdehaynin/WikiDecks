/**
 * lib/article-leads.ts
 * ---------------------------------------------------------------------------
 * Article texts for large card faces. Each card used to ask for its own when it
 * came on screen: up to 60 requests for one page of a list, each with its own
 * call to Wikipedia. The first card on screen now also brings the texts of the
 * next ones in the list, 20 at a time, so those are there before they show.
 */

/** The most texts Wikipedia gives in one answer. */
export const LEADS_PER_READ = 20;
/** `|` can't be in a Wikipedia title. */
export const TITLE_SEPARATOR = '|';
/** How long the first card waits for others that show at the same moment. */
const WAIT_MS = 20;
const KEPT = 1_000;

type Leads = Record<string, string>;

interface Batch {
  titles: string[];
  answer: Promise<Leads>;
}

/** `send` answers with the texts it has; a title left out is asked again when a card needs it. */
export function createLeadReader(send: (titles: string[]) => Promise<Leads>) {
  /** Large cards on the page in their order, with how many show the same article. */
  const listed = new Map<string, number>();
  const texts = new Map<string, Promise<string>>();
  let open: Batch | null = null;

  function keep(title: string, answer: Promise<Leads>): Promise<string> {
    const text = answer.then((leads) => {
      const lead = leads[title];
      if (lead === undefined) throw new Error('No text for this article.');
      return lead;
    });
    texts.set(title, text);
    text.catch(() => {
      if (texts.get(title) === text) texts.delete(title);
    });
    return text;
  }

  /** Fills the batch with the cards that follow in the list. */
  function addNext(titles: string[]): string[] {
    const order = [...listed.keys()];
    const from = Math.max(...titles.map((title) => order.indexOf(title))) + 1;
    const next = order.slice(from).filter((title) => !texts.has(title));
    return next.slice(0, LEADS_PER_READ - titles.length);
  }

  function startBatch(): Batch {
    const titles: string[] = [];
    const answer = new Promise<void>((resolve) => setTimeout(resolve, WAIT_MS)).then(() => {
      if (open === batch) open = null;
      const next = addNext(titles);
      const leads = send([...titles, ...next]);
      for (const title of next) void keep(title, leads);
      return leads;
    });
    const batch = { titles, answer };
    return batch;
  }

  return {
    /** Announces a card before it is on screen. Returns how to take it back. */
    list(title: string): () => void {
      listed.set(title, (listed.get(title) ?? 0) + 1);
      return () => {
        const left = (listed.get(title) ?? 1) - 1;
        if (left > 0) listed.set(title, left);
        else listed.delete(title);
      };
    },
    read(title: string): Promise<string> {
      const known = texts.get(title);
      if (known) return known;
      if (texts.size >= KEPT) texts.clear();
      if (!open || open.titles.length >= LEADS_PER_READ) open = startBatch();
      open.titles.push(title);
      return keep(title, open.answer);
    },
  };
}
