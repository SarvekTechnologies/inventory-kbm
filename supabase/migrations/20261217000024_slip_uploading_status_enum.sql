-- Add 'uploading' state to slip_status enum for pre-transfer slip records.
-- Must be committed in its own migration before functions reference the new enum value.
alter type public.slip_status add value if not exists 'uploading';
