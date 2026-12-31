// START: CLI usage text
export const cliUsage = `Usage: flare [options] ['{ flare ... }']

Runs one FLARE command, or every command inside a text, and prints the result.
Without an argument (or with -) the text is read from standard input.
RELAY_API_KEY must be set; RELAY_BASE_URL is optional.

  --var name=value       value of {$name} (repeatable, single command)
  --var-file name=path   the same, read from a file; - is standard input
  --json                 print the full report as JSON
  --estimate             print the most model calls, without asking anything
  --wait-all             do not go on without slow models
  --stream               show answers on standard error as they are written
  --timeout <seconds>    abort the run after this long
  --help                 show this text

Warnings go to standard error. Exit status: 0 answered, 1 failed, 2 invalid input.
`;
// END: CLI usage text
