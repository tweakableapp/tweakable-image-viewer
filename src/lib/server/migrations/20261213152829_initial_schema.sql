-- SPDX-License-Identifier: LicenseRef-Tweakable
-- Copyright (c) Tweakable - https://tweakable.app/license

-- Small app state as key -> text value: the UI layout (JSON) and the language. Kept here rather
-- than in localStorage, which is keyed by origin and the app gets a fresh loopback port at each
-- launch.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
