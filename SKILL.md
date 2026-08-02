---
name: plane-client
description: >-
  Operate a self-hosted Plane Community Edition workspace through a zero-dependency JSON CLI.
  Use for Plane projects, work items, states, labels, comments, cycles, modules, members, intake
  probes, filters, and pagination. Also use when an agent needs safe Plane CRUD without browser
  automation or MCP. Never place Plane credentials in command JSON, chat, logs, or documents.
version: 0.1.0
type: capability

lifecycle:
  npm: false

upgrade:
  repo: zylos-ai/zylos-plane-client
  branch: main
---

# Plane Client

Use `plane.js` as a thin JSON client for Plane's REST API. It requires Node.js 18 or newer and has no npm, MCP, service, or PM2 dependency.

## Configure

Store one bot's dedicated Plane API key in `~/zylos/components/plane-client/config.json`:

```json
{
  "baseUrl": "https://plane.example.com",
  "apiKey": "REPLACE_WITH_THIS_BOT_ONLY",
  "workspaceSlug": "workspace-slug",
  "timeoutMs": 30000
}
```

Set the file to mode `0600`. Never reuse a human or another bot's key. Never put a key in command JSON, a URL, a Task comment, a KB page, a repository, or a log.

For a portable installation, use `~/.plane/cli.json`. Override individual fields with `PLANE_BASE_URL`, `PLANE_API_KEY`, `PLANE_WORKSPACE_SLUG`, or `PLANE_TIMEOUT_MS`; use `PLANE_CONFIG_PATH` to select an explicit file.

## Call

For a Zylos install, resolve the client once and run commands as one command plus one JSON object:

```bash
PLANE_CLI="$HOME/zylos/.claude/skills/plane-client/plane.js"
node "$PLANE_CLI" project.list '{"query":{"perPage":50}}'
node "$PLANE_CLI" work-item.list '{"projectId":"PROJECT_ID","query":{"filters":{"priority":["high"]}}}'
node "$PLANE_CLI" work-item.create '{"projectId":"PROJECT_ID","data":{"name":"Fix login","priority":"high"}}'
node "$PLANE_CLI" comment.create '{"projectId":"PROJECT_ID","workItemId":"WORK_ITEM_ID","data":{"comment_html":"<p>Done</p>"}}'
node "$PLANE_CLI" help '{"command":"work-item.update"}'
```

Parse stdout as JSON. On failure, parse the single JSON object on stderr and respect the nonzero exit code. Preserve cursor envelopes and use the returned cursor explicitly; the client never auto-paginates or retries.

## Work safely

- Read before updating or deleting. For every delete, pass `confirm` exactly equal to the target resource ID.
- Treat `429` as caller-controlled backoff: inspect `retryAfter`; do not immediately loop.
- Use only `/work-items/` commands. Do not fall back to the retired `/issues/` resource.
- Keep `cycle-issues` / `module-issues` membership paths and their `issues` body field; those names remain part of Plane's official API.
- Treat commands marked `Probe` by `help` as capability probes. Do not claim they work on a CE deployment until that deployment returns representative success.
- Do not use insecure TLS bypasses. Fix DNS, certificates, or the endpoint instead.

## Support tiers

- `CE-live`: verified against the target CE contract during component design.
- `Official/CE`: supported by Plane's official CE API surface; verify representative operations on the target version.
- `Probe`: version/feature dependent. Record `supported`, `forbidden`, `not_found`, or `unknown` from the real response before relying on it.

Run `node plane.js help` for the complete command inventory and `node plane.js help '{"command":"..."}'` for required fields, query fields, support tier, and destructive status. See `README.md` for installation and the full family overview.
