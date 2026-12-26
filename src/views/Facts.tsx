// A card's fact line (Home's 等你决定, the inspector's run cards, a pair's lane lines): the core's
// facts in at most FACT_LINES lines, each whole on its line (AU-9). A fact too long for the card is
// cut inside its words with its mark kept at the end (a failed check keeps its ✗), and the facts
// that do not fit are counted as 「+N」 in the last place, never dropped unsaid (W6). How many fit is
// read from the drawn widths (layout.ts factsShown), again whenever the card changes width.
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { FACT_GAP, FACT_LINES, FACT_SLACK, factsShown } from '../layout';
import { factText, type Fact } from '../runinfo';

export function FactLine({ facts, className = '' }: { facts: readonly Fact[]; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(facts.length);
  const key = facts.map(factText).join('\n');
  useLayoutEffect(() => {
    const el = box.current;
    const r = ruler.current;
    if (!el || !r) return;
    const measure = () => {
      // The ruler holds every fact at its natural width, then a 「+N」 for each count it could show.
      const items = [...r.children] as HTMLElement[];
      const width = (x: HTMLElement) => x.getBoundingClientRect().width;
      const widths = items.slice(0, facts.length).map(width);
      const chips = items.slice(facts.length).map(width);
      setShown(factsShown(widths, el.clientWidth - FACT_SLACK, FACT_GAP, FACT_LINES, (n) => chips[n - 1]));
    };
    measure();
    void document.fonts.ready.then(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const n = Math.min(shown, facts.length);
  const rest = facts.slice(n).map(factText).join(' · ');
  const one = (f: Fact, i: number) => (
    <span key={i} className="fct">
      <span className="fct-t">{f.text}</span>
      {f.mark && <span className={`fct-m ${f.mark === '✗' ? 'bad' : 'ok'}`}>{f.mark}</span>}
    </span>
  );
  return (
    <div ref={box} className={`facts ${className}`} style={{ '--fact-gap': `${FACT_GAP}px`, '--fact-lines': FACT_LINES } as CSSProperties}>
      {facts.slice(0, n).map(one)}
      {n < facts.length && <span className="fct-more" title={rest}>{`+${facts.length - n}`}<span className="sr-only">{`：${rest}`}</span></span>}
      <span ref={ruler} className="facts-ruler" aria-hidden="true">
        {facts.map(one)}
        {facts.map((_, i) => <span key={`m${i}`} className="fct-more">{`+${i + 1}`}</span>)}
      </span>
    </div>
  );
}
