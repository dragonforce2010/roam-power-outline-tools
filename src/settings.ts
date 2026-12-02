import { LANGUAGE_SETTINGS } from "./core/i18n";
import { def } from "./core/settings-store";

export const SPLIT_TARGETS = ["siblings", "children"] as const;
export const JOINERS = ["space", "newline"] as const;

export const SCHEMA = {
  ignoreMarkup: def.bool("olt-ignore-markup", true),
  splitTarget: def.choice("olt-split-target", "siblings", SPLIT_TARGETS),
  joiner: def.choice("olt-joiner", "space", JOINERS),
  language: def.choice("olt-language", "auto", LANGUAGE_SETTINGS),
};

export type Settings = typeof SCHEMA;
