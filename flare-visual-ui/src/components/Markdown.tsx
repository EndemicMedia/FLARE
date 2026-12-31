import { memo, useMemo } from 'react';
import { renderMarkdown } from '../utils/markdown';

export const Markdown = memo(function Markdown({ source, className = '' }: { source: string; className?: string }) {
  const html = useMemo(() => renderMarkdown(source), [source]);
  return <div className={`markdown ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
});
