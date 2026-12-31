import { describe, it, expect } from 'vitest';
import { highlightCommand, describeCommands } from '../../utils/commandText';

const command = '{ flare model:auto,glm-5.3 temp:0.2 system:`Be {brief}.` strict vote:auto `Which sort?` }';
const kinds = (text: string) => highlightCommand(text).filter((t) => t.kind).map((t) => [t.kind, t.text]);
const whole = (text: string) => highlightCommand(text).map((t) => t.text).join('');

describe('highlightCommand', () => {
  it('colours each word by its kind and loses no text', () => {
    expect(whole(command)).toBe(command);
    expect(kinds(command)).toEqual([
      ['brace', '{'],
      ['keyword', 'flare'],
      ['model', 'model:auto,glm-5.3'],
      ['setting', 'temp:0.2'],
      ['setting', 'system:`Be {brief}.`'],
      ['setting', 'strict'],
      ['operation', 'vote:auto'],
      ['prompt', '`Which sort?`'],
      ['brace', '}'],
    ]);
  });

  it('keeps text that is not a command as it is', () => {
    for (const text of ['', 'A lighthouse', '{ flare nonsense', '{ flare temp:9 `x` }']) {
      expect(whole(text)).toBe(text);
      expect(kinds(text)).toEqual([]);
    }
  });

  it('colours every command of a longer text', () => {
    const two = '{ flare `a` }\n\n{ flare sum `b` }';
    expect(whole(two)).toBe(two);
    expect(kinds(two).filter(([kind]) => kind === 'keyword')).toHaveLength(2);
  });
});

describe('describeCommands', () => {
  it('reads a command in plain words', () => {
    expect(describeCommands(command)).toBe('Asks 2 models at once, then a judge picks the best one.');
    expect(describeCommands('{ flare `a` }')).toBe('Asks auto and shows the answer.');
    expect(describeCommands('{ flare model:a,b comb `q` }')).toBe(
      'Asks 2 models at once, then they are joined together.'
    );
    expect(describeCommands('{ flare model:a,b `q` }')).toBe('Asks 2 models at once and shows every answer.');
  });

  it('does not promise a step that a single answer skips', () => {
    expect(describeCommands('{ flare vote `q` }')).toBe('Asks auto and shows the answer.');
    expect(describeCommands('{ flare exp `q` }')).toBe('Asks auto, then one model expands the answer.');
  });

  it('counts several commands and says nothing about an invalid one', () => {
    expect(describeCommands('{ flare `a` } { flare `b` }')).toBe('2 commands, one for each end of the graph.');
    expect(describeCommands('{ flare nonsense')).toBeNull();
    expect(describeCommands('')).toBeNull();
  });
});
