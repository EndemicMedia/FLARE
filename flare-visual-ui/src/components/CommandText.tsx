import { Fragment } from 'react';
import { highlightCommand } from '../utils/commandText';

/** FLARE text in the colours of the node kinds. */
export function CommandText({ text }: { text: string }) {
  return highlightCommand(text).map((token, i) =>
    token.kind ? (
      <span key={i} className={`tok-${token.kind}`}>
        {token.text}
      </span>
    ) : (
      <Fragment key={i}>{token.text}</Fragment>
    )
  );
}
