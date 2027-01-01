import { memo, useEffect, useMemo, useState } from 'react';
import { renderMarkdown } from '../utils/markdown';

type Typeset = (html: string) => string;
let loaded: Typeset | null = null;

export const Markdown = memo(function Markdown({ source, className = '' }: { source: string; className?: string }) {
  const [typeset, setTypeset] = useState(() => loaded);
  const plain = useMemo(() => renderMarkdown(source), [source]);
  const hasMath = plain.includes('<span data-math=');

  useEffect(() => {
    if (!hasMath || typeset) return;
    let live = true;
    import('../utils/math')
      .then((math) => {
        loaded = math.typeset;
        if (live) setTypeset(() => math.typeset);
      })
      // Offline or a newer deploy: the TeX stays as written.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [hasMath, typeset]);

  const html = useMemo(() => (hasMath && typeset ? typeset(plain) : plain), [plain, hasMath, typeset]);
  return <div className={`markdown ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
});
