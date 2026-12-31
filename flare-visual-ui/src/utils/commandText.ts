/** The command text for people: coloured by kind, and read out in plain words. */
import { findFlareCommands, modelOperations, parseFlare, type FlareAst } from '@flare/core';

export type TokenKind = 'brace' | 'keyword' | 'model' | 'setting' | 'operation' | 'prompt';

export interface Token {
  text: string;
  kind?: TokenKind;
}

function parse(command: string): FlareAst | null {
  try {
    return parseFlare(command);
  } catch {
    return null;
  }
}

const paramKind = (key: string): TokenKind =>
  key === 'model' ? 'model' : ['temp', 'temperature', 'max', 'system', 'strict', 'exact', 'let', 'first', 'check'].includes(key) ? 'setting' : 'operation';

/** The words of one valid command, at offsets into it. */
function commandMarks(command: string, ast: FlareAst): [start: number, end: number, kind: TokenKind][] {
  const marks: [number, number, TokenKind][] = [[ast.start, ast.start + 1, 'brace']];
  const keyword = command.indexOf('flare', ast.start);
  marks.push([keyword, keyword + 'flare'.length, 'keyword']);
  for (const param of ast.params) marks.push([param.start, param.end, paramKind(param.key)]);
  // The backticks belong to the prompt.
  marks.push([ast.promptSpan.start - 1, ast.promptSpan.end + 1, 'prompt']);
  marks.push([ast.end - 1, ast.end, 'brace']);
  return marks.sort((a, b) => a[0] - b[0]);
}

/** Cut a text into coloured and plain pieces; joined, they are the text again. */
export function highlightCommand(text: string): Token[] {
  const tokens: Token[] = [];
  let done = 0;
  const push = (start: number, end: number, kind: TokenKind) => {
    if (start < done) return;
    if (start > done) tokens.push({ text: text.slice(done, start) });
    tokens.push({ text: text.slice(start, end), kind });
    done = end;
  };
  for (const match of findFlareCommands(text)) {
    const ast = parse(match.text);
    if (!ast) continue;
    for (const [start, end, kind] of commandMarks(match.text, ast)) push(match.start + start, match.start + end, kind);
  }
  if (done < text.length) tokens.push({ text: text.slice(done) });
  return tokens;
}

const STEPS: Record<string, string> = {
  vote: 'a judge picks the best one',
  sum: 'one model summarizes them',
  diff: 'one model describes how they differ',
  exp: 'one model expands the first',
  comb: 'they are joined together',
  filter: 'short and repeated ones are dropped',
  majority: 'the answer most of them gave is taken',
};

/** "Asks 2 models, then a judge picks the best one." */
function readOne(ast: FlareAst): string {
  const asked = ast.model.length;
  const ask = asked === 1 ? `Asks ${ast.model[0]}` : `Asks ${asked} models at once`;
  // With one answer, a step that compares answers has nothing to do.
  const steps = ast.operations
    .filter((o) => asked > 1 || (modelOperations.has(o.name) && o.name === 'exp'))
    .map((o) => (asked === 1 ? 'one model expands the answer' : STEPS[o.name]));
  const then =
    steps.length === 0
      ? `${ask} and shows ${asked === 1 ? 'the answer' : 'every answer'}.`
      : `${ask}, then ${steps.join(', then ')}.`;
  if (!ast.first) return then;
  const unless = ast.check ? `${ast.check} accepts the answer of ${ast.first[0]}` : `${ast.first.join(' and ')} agree`;
  return `Stops if ${unless}. Otherwise it ${then[0].toLowerCase()}${then.slice(1)}`;
}

/** What running the text would do, in words; null when it holds no valid command. */
export function describeCommands(text: string): string | null {
  const found = findFlareCommands(text).map((match) => parse(match.text));
  const valid = found.filter((ast): ast is FlareAst => ast !== null);
  if (valid.length === 0 || valid.length !== found.length) return null;
  if (valid.length === 1) return readOne(valid[0]);
  return `${valid.length} commands, one for each end of the graph.`;
}
