# Rollout placeholders

Rollout no longer reads `/.da/rollout-placeholders.json`. It copies `{{key}}` tokens and upstream links unchanged. Replacing tokens and rewriting locale links now happens at preview time in the da-msm worker (da-sites/da-msm, README section "Locales: placeholders and links").

- All rollout entry points (localization project rollout, legacy project rollout, and the `nx` and `nx2` rollout plugins) copy the upstream content as it is.
- Sync points (smart-overwrite baselines and "Set sync point") hash the upstream content with its tokens, not the filled-in text.

## Pages filled in by earlier rollouts

Earlier rollouts replaced tokens with locale values. Those pages are not reverted. On the next rollout:

- **Merge** shows the token as an upstream change to review.
- **Overwrite** replaces the filled-in text with the token.
- **Smart overwrite** with a sync point set before this change: the sync point was hashed from the filled-in text, so the token counts as an upstream change and replaces the text.
- **Set sync point** on a filled-in page: the sync point hashes the token, so the filled-in text counts as a local edit and is kept from then on. If the page should use the token, run an overwrite before setting the sync point.

## Migrating a site

Sites that used `/.da/rollout-placeholders.json` must be migrated to the da-msm worker. Until they are, previews of newly rolled-out pages show raw `{{key}}` tokens.

1. Move each locale tab's `key` and `value` rows from `/.da/rollout-placeholders.json` to that locale's placeholder sheet (by default `{locale}/placeholders.json`).
2. Add a row for each locale to the `msm-locales` sheet in the org config, with the columns `site | locale | placeholders | links-from`.
