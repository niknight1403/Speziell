-- Optional structured descriptions; preserve existing media and approved legacy
-- rows. Revisions bind review actions to the exact current content.
ALTER TABLE craft_cards
  ADD COLUMN materials text NOT NULL DEFAULT '' CHECK (char_length(materials) <= 200),
  ADD COLUMN technique text NOT NULL DEFAULT '' CHECK (char_length(technique) <= 240),
  ADD COLUMN applications text NOT NULL DEFAULT '' CHECK (char_length(applications) <= 320),
  ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0);
