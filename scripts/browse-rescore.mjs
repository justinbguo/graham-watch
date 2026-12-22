export const BROWSE_RESCORE_CHUNK = 40;

export function isStatementTimeout(error) {
  const message = typeof error === 'string' ? error : error?.message ?? '';
  return /canceling statement due to statement timeout/i.test(String(message));
}

export async function rescoreInChunks({ ids, updateChunk, chunkSize = BROWSE_RESCORE_CHUNK }) {
  let updated = 0;
  const queue = [];
  for (let index = 0; index < ids.length; index += chunkSize) {
    queue.push(ids.slice(index, index + chunkSize));
  }
  while (queue.length > 0) {
    const chunk = queue.shift();
    try {
      await updateChunk(chunk);
      updated += chunk.length;
    } catch (error) {
      if (!isStatementTimeout(error) || chunk.length === 1) throw error;
      const mid = Math.ceil(chunk.length / 2);
      queue.unshift(chunk.slice(mid));
      queue.unshift(chunk.slice(0, mid));
    }
  }
  return updated;
}
