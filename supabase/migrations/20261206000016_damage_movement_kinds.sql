-- Stock ledger kinds for damage (own file: a new enum value can only be
-- used after the transaction that adds it has committed).
--   damage           good stock → damaged (an approved damage report)
--   damage_repaired  damaged → good stock again
-- A write-off changes only the damaged count, so it has no ledger row; it
-- is recorded in damage_resolutions and the activity log.
alter type public.movement_kind add value if not exists 'damage';
alter type public.movement_kind add value if not exists 'damage_repaired';
