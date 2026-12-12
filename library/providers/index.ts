import type { LibraryImportProvider } from "@library/types";

import { malProvider } from "./mal/parse";

const LIBRARY_PROVIDERS: Record<string, LibraryImportProvider> = {
  mal: malProvider,
};

/**
 * returns the library import provider for a namespace
 *
 * @param id - provider namespace, e.g. mal
 * @returns the provider
 * @throws when no provider registers the id
 */
export function getImportProvider(id: string): LibraryImportProvider {
  const provider = LIBRARY_PROVIDERS[id];

  if (!provider) {
    throw new Error(`unknown library import provider: ${id}`);
  }

  return provider;
}
