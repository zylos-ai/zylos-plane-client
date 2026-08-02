# zylos-plane-client

A zero-dependency, agent-friendly JSON CLI for self-hosted Plane Community Edition. It uses Plane's REST API directly with `X-API-Key`; it does not add MCP, a service, a database, npm dependencies, or interactive prompts.

## Install

With Zylos:

```bash
zylos add plane-client
zylos upgrade plane-client
```

From a checkout or another runtime, keep `plane.js` and `SKILL.md` together in a skill directory. Node.js 18 or newer is the only runtime requirement.

```bash
node plane.js version
node plane.js help
```

## Configure

The first existing file wins:

1. `PLANE_CONFIG_PATH`
2. `~/zylos/components/plane-client/config.json`
3. `~/.plane/cli.json`

```json
{
  "baseUrl": "https://plane.example.com",
  "apiKey": "REPLACE_WITH_A_DEDICATED_BOT_KEY",
  "workspaceSlug": "workspace-slug",
  "timeoutMs": 30000
}
```

On POSIX systems, a file containing `apiKey` must be mode `0600` or stricter. Environment variables override file fields individually:

- `PLANE_BASE_URL`
- `PLANE_API_KEY`
- `PLANE_WORKSPACE_SLUG`
- `PLANE_TIMEOUT_MS`

`baseUrl` must normally use HTTPS and must not include `/api/v1`. HTTP is accepted only on loopback for local tests. There is no insecure TLS mode.

## JSON contract

```bash
node plane.js <command> '<json-object>'
```

- Success writes one JSON value to stdout and exits `0`.
- Failure writes one JSON error object to stderr and exits `1`.
- `204` becomes `{"ok":true,"status":204}`.
- Cursor envelopes, offset envelopes, and bare arrays are returned unchanged.
- Requests are never retried or auto-paginated.
- API keys are accepted only from config/environment, never command JSON or URL query.

List query fields map from camelCase to Plane's wire form: `perPage→per_page`, `orderBy→order_by`; `filters` is serialized once as JSON. Other common fields are `cursor`, `limit`, `offset`, `fields`, `expand`, and `pql`.

## Commands

Use `node plane.js help` as the generated source of truth. Families in v0.1:

| Family | Commands |
|---|---|
| Project | `project.list/get/create/update/delete` |
| Work item | `work-item.list/get/create/update/delete/by-identifier/search` |
| State | `state.list/get/create/update/delete` |
| Label | `label.list/get/create/update/delete` |
| Comment | `comment.list/get/create/update/delete` |
| Cycle | `cycle.list/get/create/update/delete`, `cycle.work-item-list/add/remove` |
| Module | `module.list/get/create/update/delete`, `module.work-item-list/add/remove` |
| Member | `member.workspace-list`, `member.project-list` |
| Feature probes | `intake.list/create`, `attachment.list`, `activity.list`, `link.list/create` |

Examples:

```bash
node plane.js project.list '{"query":{"perPage":50}}'
node plane.js work-item.get '{"projectId":"PROJECT_ID","workItemId":"WORK_ITEM_ID","query":{"expand":["state","assignees"]}}'
node plane.js work-item.create '{"projectId":"PROJECT_ID","data":{"name":"Fix login","priority":"high"}}'
node plane.js cycle.work-item-add '{"projectId":"PROJECT_ID","cycleId":"CYCLE_ID","workItemIds":["WORK_ITEM_ID"]}'
node plane.js work-item.delete '{"projectId":"PROJECT_ID","workItemId":"WORK_ITEM_ID","confirm":"WORK_ITEM_ID"}'
```

Delete commands require `confirm` to exactly match the resource being deleted. The client uses only Plane's current `/work-items/` resource. Plane's official cycle/module membership endpoints retain the historical `cycle-issues` / `module-issues` names and `issues` request field.

## Errors

Error kinds are `usage_error`, `config_error`, `network_error`, `protocol_error`, and `http_error`. HTTP errors include status, method, path, response details, request ID when available, and `Retry-After` when returned. Headers, config contents, environment contents, and API keys are never emitted.

## Development

There is intentionally no `package.json` or install step.

```bash
node --check plane.js
node --test test/*.test.js
node plane.js version
```

Release tags must match the version in both `plane.js` and `SKILL.md`.
