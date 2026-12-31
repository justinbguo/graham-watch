import { rescoreInChunks } from './browse-rescore.mjs';

export async function recomputeListingUsdPrices({ listPage, updateChunk, pageSize = 1000 }) {
  const ids = [];
  for (let offset = 0; ; offset += pageSize) {
    const batch = await listPage(offset, pageSize);
    ids.push(...batch);
    if (batch.length < pageSize) break;
  }
  return rescoreInChunks({ ids, updateChunk });
}
