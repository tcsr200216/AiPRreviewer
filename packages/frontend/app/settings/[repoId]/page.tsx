"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type RepoSettings } from "@/lib/api";
import { ErrorPanel } from "@/components/ErrorPanel";

type Severity = RepoSettings["severityThreshold"];
type ModelTier = RepoSettings["modelTier"];

const SEVERITY_OPTIONS: Severity[] = ["low", "medium", "high", "critical"];
const TIER_OPTIONS: ModelTier[] = ["fast", "balanced", "thorough"];

export default function SettingsPage({
  params,
}: {
  params: { repoId: string };
}) {
  const [settings, setSettings] = useState<RepoSettings | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  useEffect(() => {
    api
      .getSettings(params.repoId)
      .then((r) => setSettings(r.settings))
      .catch(setError);
  }, [params.repoId]);

  async function patch<K extends keyof RepoSettings>(
    key: K,
    value: RepoSettings[K]
  ) {
    if (!settings) return;
    const next = { ...settings, [key]: value };
    setSettings(next);
    setSaving(true);
    try {
      const res = await api.updateSettings(params.repoId, {
        [key]: value,
      } as Partial<Omit<RepoSettings, "id" | "repoId">>);
      setSettings(res.settings);
      setSavedAt(Date.now());
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  if (error) return <ErrorPanel error={error} />;
  if (!settings) return <p className="text-sm text-neutral-500">Loading…</p>;

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <Link href="/" className="text-sm text-neutral-500 hover:text-neutral-300">
          ← Dashboard
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight mt-2">
          Repo settings
        </h1>
        <p className="text-sm text-neutral-400 mt-1">
          Configure review thresholds and model tier for this repo.
        </p>
      </div>

      <section className="border border-neutral-800 rounded-lg divide-y divide-neutral-900">
        <Field
          label="Severity threshold"
          hint="Findings below this severity are still recorded but demoted in the UI."
        >
          <select
            value={settings.severityThreshold}
            onChange={(e) =>
              patch("severityThreshold", e.target.value as Severity)
            }
            className="bg-neutral-950 border border-neutral-800 rounded px-2 py-1 text-sm"
          >
            {SEVERITY_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label="Model tier"
          hint="fast = Haiku only, balanced = Haiku + Sonnet, thorough = all Sonnet."
        >
          <select
            value={settings.modelTier}
            onChange={(e) => patch("modelTier", e.target.value as ModelTier)}
            className="bg-neutral-950 border border-neutral-800 rounded px-2 py-1 text-sm"
          >
            {TIER_OPTIONS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label="Auto-review new PRs"
          hint="If off, the webhook will still ingest PRs but skip the review pipeline."
        >
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={settings.autoReview}
              onChange={(e) => patch("autoReview", e.target.checked)}
              className="h-4 w-4 accent-sky-500"
            />
            {settings.autoReview ? "enabled" : "disabled"}
          </label>
        </Field>
      </section>

      <p className="text-xs text-neutral-500">
        {saving ? "Saving…" : savedAt ? "Saved." : "Changes save automatically."}
      </p>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="p-4 flex items-start justify-between gap-6">
      <div className="min-w-0">
        <p className="text-sm font-medium text-neutral-200">{label}</p>
        {hint ? <p className="text-xs text-neutral-500 mt-1">{hint}</p> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
