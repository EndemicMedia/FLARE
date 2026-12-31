/**
 * Coded, positioned grammar errors. Branch on `code`, not on the message.
 */
export type FlareParseErrorCode =
  | 'empty_input'
  | 'syntax'
  | 'unterminated_string'
  | 'missing_prompt'
  | 'empty_prompt'
  | 'nested_command'
  | 'invalid_name'
  | 'invalid_escalation'
  | 'unknown_parameter'
  | 'duplicate_parameter'
  | 'missing_value'
  | 'unexpected_value'
  | 'no_model'
  | 'invalid_model'
  | 'unknown_operation'
  | 'invalid_temperature'
  | 'temperature_out_of_range'
  | 'invalid_max_tokens'
  | 'empty_system';

export class FlareParseError extends Error {
  code: FlareParseErrorCode;
  /** Offsets into the source, end exclusive; both 0 for errors in a spec object. */
  start: number;
  end: number;
  /** 1-based. */
  line: number;
  column: number;

  constructor(code: FlareParseErrorCode, message: string, source = '', start = 0, end = start) {
    super(message);
    this.name = 'FlareParseError';
    this.code = code;
    this.start = start;
    this.end = end;
    const before = source.slice(0, start).split('\n');
    this.line = before.length;
    this.column = before[before.length - 1].length + 1;
  }
}
