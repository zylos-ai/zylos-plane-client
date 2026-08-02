# Changelog

## 0.1.0 - 2026-08-02

- Add the zero-dependency CommonJS `plane.js` JSON CLI.
- Cover Plane CE projects, work items, states, labels, comments, cycles, modules, and members.
- Add explicit probe commands for intake and selected work-item adjuncts.
- Enforce dedicated credential sources, safe config permissions, HTTPS, exact delete confirmation, no retries, and redacted structured errors.
- Preserve cursor/offset/array responses and official cycle/module membership contracts.
- Preserve full successful response strings while limiting only error/protocol text; keep the timeout active through response-body reads.
- Accept IPv6 loopback HTTP for local tests and expose help for the built-in version command.
- Add Node 18/20/22 CI, release checks, mock HTTP coverage, and naked-checkout smoke tests.
