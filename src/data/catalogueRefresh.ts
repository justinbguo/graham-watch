import { useQuery } from '@tanstack/react-query';

import { supabase } from '@/lib/supabase';

export async function fetchCatalogueRefreshedAt(): Promise<Date | null> {
  const { data, error } = await supabase.rpc('catalogue_refreshed_at');
  if (error) throw error;
  if (!data) return null;
  const at = new Date(data);
  return Number.isNaN(at.getTime()) ? null : at;
}

export function useCatalogueRefreshedAt() {
  return useQuery({
    queryKey: ['catalogue-refreshed-at'],
    queryFn: fetchCatalogueRefreshedAt,
  });
}
