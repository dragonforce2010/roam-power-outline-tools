import React from "react";
import { LANGUAGE_SETTINGS } from "../core/i18n";
import type { SettingsStore } from "../core/settings-store";
import { JOINERS, SPLIT_TARGETS, type Settings } from "../settings";
import type { Strings } from "../strings";
import { ErrorBoundary } from "./error-boundary";
import { SettingsPanel } from "./settings-panel";

export function SettingsTab({ store, t }: { store: SettingsStore<Settings>; t: () => Strings }) {
  return (
    <ErrorBoundary name="Outline Tools settings">
      <SettingsPanel
        store={store}
        prefix="olt"
        intro={t().settingsIntro}
        fields={() => {
          const s = t();
          return [
            { kind: "switch", name: "ignoreMarkup", label: s.ignoreMarkup },
            { kind: "select", name: "splitTarget", label: s.splitTarget, options: SPLIT_TARGETS.map((v) => ({ value: v, label: s[v] })) },
            { kind: "select", name: "joiner", label: s.joiner, options: JOINERS.map((v) => ({ value: v, label: s[v] })) },
            { kind: "select", name: "language", label: s.language, options: LANGUAGE_SETTINGS.map((v) => ({ value: v, label: v === "auto" ? s.langAuto : v === "en" ? "English" : "简体中文" })) },
          ];
        }}
      />
    </ErrorBoundary>
  );
}
