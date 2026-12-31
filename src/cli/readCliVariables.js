// START: readCliVariables function
/**
 * The `--var name=value` and `--var-file name=path` options as one object.
 */
export async function readCliVariables(values = [], files = [], readFile) {
  const split = (option, entry) => {
    const at = entry.indexOf('=');
    if (at < 1) throw new Error(`${option} takes name=value, not "${entry}"`);
    return [entry.slice(0, at), entry.slice(at + 1)];
  };
  const entries = values.map((entry) => split('--var', entry));
  for (const entry of files) {
    const [name, path] = split('--var-file', entry);
    entries.push([name, await readFile(path)]);
  }
  return Object.fromEntries(entries);
}
// END: readCliVariables function
