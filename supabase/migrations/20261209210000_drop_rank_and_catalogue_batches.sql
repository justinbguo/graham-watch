drop function public.rank_buy_feed(jsonb, integer, text, jsonb);
drop function public.rank_open_cursor(text, jsonb);
drop function public.rank_unpack_cursor(text);
drop function public.rank_pack_cursor(integer, integer, timestamptz, uuid, text);
drop function public.rank_taste_hash(jsonb);
drop function public.rank_weights(jsonb);
drop function public.rank_bump(jsonb, text, text, integer);
drop function public.rank_followed(uuid);
drop function public.buyer_taste();
drop function public.net_taste_actions(text[]);

drop function public.latest_catalogue_batch();
drop function public.seal_catalogue_batch(uuid);
drop function public.shop_mix(jsonb);

drop table public.catalogue_batch_listings;
drop table public.catalogue_batches;
