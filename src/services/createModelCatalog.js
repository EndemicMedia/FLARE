// START: createModelCatalog function
/**
 * The relay's model lists through one client, which caches them for five
 * minutes. Requests arriving while a list is being fetched share that fetch.
 */
export function createModelCatalog(client) {
  const pending = new Map();
  const shared = (name, load) => {
    if (!pending.has(name)) {
      // No caller's signal: one caller leaving must not fail the others.
      pending.set(name, load().finally(() => pending.delete(name)));
    }
    return pending.get(name);
  };

  return {
    models: () => shared('models', () => client.listModels()),
    mediaModels: () => shared('media', () => client.listMediaModels())
  };
}
// END: createModelCatalog function
