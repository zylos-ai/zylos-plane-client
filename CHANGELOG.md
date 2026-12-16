# Changelog

## 0.2.0 - Unreleased

- Accept common field spellings that can only mean one field (`project_id`, `per_page`, query fields at the top level, `data.issues` for `*.work-item-add`, `project_identifier` + `sequence_id` for `work-item.by-identifier`). Canonical input is unchanged; nothing is renamed when the target already exists or the command does not accept it.
- `usage_error` for a known command now lists `required`, `queryFields` and `dataFields`, gives a valid `example`, and adds `didYouMean` / `hint` when there is a likely correction. Field lists come from the same definition as validation and `help`.
- Add a field-name quick reference to SKILL.md.

## 0.1.0 - 2026-08-02

- Add the zero-dependency CommonJS `plane.js` JSON CLI.
- Cover Plane CE projects, work items, states, labels, comments, cycles, modules, and members.
- Add explicit probe commands for intake and selected work-item adjuncts.
- Enforce dedicated credential sources, safe config permissions, HTTPS, exact delete confirmation, no retries, and redacted structured errors.
- Preserve cursor/offset/array responses and official cycle/module membership contracts.
- Preserve full successful response strings while limiting only error/protocol text; keep the timeout active through response-body reads.
- Accept IPv6 loopback HTTP for local tests and expose help for the built-in version command.
- Add Node 18/20/22 CI, release checks, mock HTTP coverage, and naked-checkout smoke tests.
