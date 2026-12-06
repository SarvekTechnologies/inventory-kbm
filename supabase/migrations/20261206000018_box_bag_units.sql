-- Product units: Box and Bag, next to Piece.
-- New enum values must be committed before they are used, so this file only adds them.
-- ('sqft' stays in the enum for old records; it is no longer offered for entry.)
alter type public.stock_unit add value if not exists 'box';
alter type public.stock_unit add value if not exists 'bag';
