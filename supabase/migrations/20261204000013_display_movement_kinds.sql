-- Ledger kinds for stock that goes to a display area and comes back.
-- On its own: a new enum value can only be used after this commits.
alter type public.movement_kind add value if not exists 'to_display';
alter type public.movement_kind add value if not exists 'from_display';
