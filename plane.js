#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const VERSION = '0.2.2';
const USER_AGENT = `zylos-plane-client/${VERSION}`;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 300_000;
const ERROR_TEXT_LIMIT = 2_000;

class CliError extends Error {
  constructor(error, message, extra = {}) {
    super(message);
    this.name = 'CliError';
    this.payload = { error, message, ...extra };
  }
}

const seg = value => encodeURIComponent(String(value));
const root = a => `/api/v1/workspaces/${seg(a.workspaceSlug)}`;
const projectRoot = a => `${root(a)}/projects/${seg(a.projectId)}`;
const workItemRoot = a => `${projectRoot(a)}/work-items/${seg(a.workItemId)}`;

const COMMON_QUERY = {
  cursor: 'cursor',
  perPage: 'per_page',
  orderBy: 'order_by',
  limit: 'limit',
  offset: 'offset',
  fields: 'fields',
  expand: 'expand',
  pql: 'pql',
  filters: 'filters',
};

const PROJECT_DATA = [
  'name', 'identifier', 'description', 'description_html', 'lead',
  'default_assignee', 'project_lead', 'default_assignee_id', 'icon', 'emoji',
  'cover_image', 'module_view', 'cycle_view', 'issue_views', 'page_view', 'inbox_view',
];
const WORK_ITEM_DATA = [
  'name', 'description_html', 'description_json', 'state', 'assignees', 'priority',
  'labels', 'parent', 'estimate_point', 'type', 'module', 'start_date',
  'target_date', 'sort_order',
];
const STATE_DATA = ['name', 'color', 'group', 'description', 'sequence'];
const LABEL_DATA = ['name', 'color', 'description', 'parent'];
const COMMENT_DATA = ['comment_html', 'comment_json', 'access'];
const CYCLE_DATA = ['name', 'description', 'start_date', 'end_date', 'owned_by', 'timezone'];
const MODULE_DATA = [
  'name', 'description', 'description_text', 'description_html', 'start_date',
  'target_date', 'status', 'lead', 'members',
];

function endpoint(method, pathBuilder, options = {}) {
  return { method, pathBuilder, tier: 'Official/CE', ...options };
}

function crudFamily({ name, collection, item, idField, dataFields, createRequired, tier = 'Official/CE' }) {
  return {
    [`${name}.list`]: endpoint('GET', collection, { required: ['projectId'], query: COMMON_QUERY, tier }),
    [`${name}.get`]: endpoint('GET', item, { required: ['projectId', idField], tier }),
    [`${name}.create`]: endpoint('POST', collection, {
      required: ['projectId', 'data'], dataFields, dataRequired: createRequired, tier,
    }),
    [`${name}.update`]: endpoint('PATCH', item, {
      required: ['projectId', idField, 'data'], dataFields, nonEmptyData: true, tier,
    }),
    [`${name}.delete`]: endpoint('DELETE', item, {
      required: ['projectId', idField, 'confirm'], destructiveTarget: idField, tier,
    }),
  };
}

const COMMANDS = {
  'project.list': endpoint('GET', a => `${root(a)}/projects/`, {
    required: [], query: { ...COMMON_QUERY, search: 'search' }, tier: 'CE-live',
  }),
  'project.get': endpoint('GET', a => `${projectRoot(a)}/`, { required: ['projectId'] }),
  'project.create': endpoint('POST', a => `${root(a)}/projects/`, {
    required: ['data'], dataFields: PROJECT_DATA, dataRequired: ['name', 'identifier'],
  }),
  'project.update': endpoint('PATCH', a => `${projectRoot(a)}/`, {
    required: ['projectId', 'data'], dataFields: PROJECT_DATA, nonEmptyData: true,
    // A caller may use a top-level identifier to specify the project. Moving it would change the project key.
    explicitDataFields: ['identifier'],
  }),
  'project.delete': endpoint('DELETE', a => `${projectRoot(a)}/`, {
    required: ['projectId', 'confirm'], destructiveTarget: 'projectId',
  }),

  'member.workspace-list': endpoint('GET', a => `${root(a)}/members/`, {
    required: [], query: COMMON_QUERY, tier: 'Probe',
  }),
  'member.project-list': endpoint('GET', a => `${projectRoot(a)}/project-members/`, {
    required: ['projectId'], query: COMMON_QUERY, tier: 'Probe',
  }),

  'work-item.list': endpoint('GET', a => `${projectRoot(a)}/work-items/`, {
    required: ['projectId'], query: { ...COMMON_QUERY, search: 'search' }, tier: 'CE-live',
  }),
  'work-item.get': endpoint('GET', a => `${workItemRoot(a)}/`, {
    required: ['projectId', 'workItemId'], query: { fields: 'fields', expand: 'expand' },
  }),
  'work-item.create': endpoint('POST', a => `${projectRoot(a)}/work-items/`, {
    required: ['projectId', 'data'], dataFields: WORK_ITEM_DATA, dataRequired: ['name'],
  }),
  'work-item.update': endpoint('PATCH', a => `${workItemRoot(a)}/`, {
    required: ['projectId', 'workItemId', 'data'], dataFields: WORK_ITEM_DATA, nonEmptyData: true,
  }),
  'work-item.delete': endpoint('DELETE', a => `${workItemRoot(a)}/`, {
    required: ['projectId', 'workItemId', 'confirm'], destructiveTarget: 'workItemId',
  }),
  'work-item.by-identifier': endpoint('GET', a => `${root(a)}/work-items/${seg(a.identifier)}/`, {
    required: ['identifier'], tier: 'Probe',
  }),
  'work-item.search': endpoint('GET', a => `${root(a)}/work-items/search/`, {
    required: ['query'], query: { search: 'search', projectId: 'project_id', ...COMMON_QUERY },
    queryRequired: ['search'], tier: 'Probe',
  }),

  ...crudFamily({
    name: 'state', idField: 'stateId', dataFields: STATE_DATA,
    createRequired: ['name', 'color'],
    collection: a => `${projectRoot(a)}/states/`,
    item: a => `${projectRoot(a)}/states/${seg(a.stateId)}/`,
  }),
  ...crudFamily({
    name: 'label', idField: 'labelId', dataFields: LABEL_DATA,
    createRequired: ['name'], tier: 'Probe',
    collection: a => `${projectRoot(a)}/labels/`,
    item: a => `${projectRoot(a)}/labels/${seg(a.labelId)}/`,
  }),

  'comment.list': endpoint('GET', a => `${workItemRoot(a)}/comments/`, {
    required: ['projectId', 'workItemId'], query: COMMON_QUERY,
  }),
  'comment.get': endpoint('GET', a => `${workItemRoot(a)}/comments/${seg(a.commentId)}/`, {
    required: ['projectId', 'workItemId', 'commentId'],
  }),
  'comment.create': endpoint('POST', a => `${workItemRoot(a)}/comments/`, {
    required: ['projectId', 'workItemId', 'data'], dataFields: COMMENT_DATA,
    dataAnyOf: ['comment_html', 'comment_json'],
  }),
  'comment.update': endpoint('PATCH', a => `${workItemRoot(a)}/comments/${seg(a.commentId)}/`, {
    required: ['projectId', 'workItemId', 'commentId', 'data'],
    dataFields: COMMENT_DATA, nonEmptyData: true,
  }),
  'comment.delete': endpoint('DELETE', a => `${workItemRoot(a)}/comments/${seg(a.commentId)}/`, {
    required: ['projectId', 'workItemId', 'commentId', 'confirm'], destructiveTarget: 'commentId',
  }),

  ...crudFamily({
    name: 'cycle', idField: 'cycleId', dataFields: CYCLE_DATA,
    createRequired: ['name'],
    collection: a => `${projectRoot(a)}/cycles/`,
    item: a => `${projectRoot(a)}/cycles/${seg(a.cycleId)}/`,
  }),
  'cycle.work-item-list': endpoint('GET', a => `${projectRoot(a)}/cycles/${seg(a.cycleId)}/cycle-issues/`, {
    required: ['projectId', 'cycleId'], query: COMMON_QUERY, tier: 'Probe',
  }),
  'cycle.work-item-add': endpoint('POST', a => `${projectRoot(a)}/cycles/${seg(a.cycleId)}/cycle-issues/`, {
    required: ['projectId', 'cycleId', 'workItemIds'], bodyBuilder: a => ({ issues: a.workItemIds }), tier: 'Probe',
  }),
  'cycle.work-item-remove': endpoint('DELETE', a => `${projectRoot(a)}/cycles/${seg(a.cycleId)}/cycle-issues/${seg(a.workItemId)}/`, {
    required: ['projectId', 'cycleId', 'workItemId', 'confirm'], destructiveTarget: 'workItemId', tier: 'Probe',
  }),

  ...crudFamily({
    name: 'module', idField: 'moduleId', dataFields: MODULE_DATA,
    createRequired: ['name'],
    collection: a => `${projectRoot(a)}/modules/`,
    item: a => `${projectRoot(a)}/modules/${seg(a.moduleId)}/`,
  }),
  'module.work-item-list': endpoint('GET', a => `${projectRoot(a)}/modules/${seg(a.moduleId)}/module-issues/`, {
    required: ['projectId', 'moduleId'], query: COMMON_QUERY, tier: 'Probe',
  }),
  'module.work-item-add': endpoint('POST', a => `${projectRoot(a)}/modules/${seg(a.moduleId)}/module-issues/`, {
    required: ['projectId', 'moduleId', 'workItemIds'], bodyBuilder: a => ({ issues: a.workItemIds }), tier: 'Probe',
  }),
  'module.work-item-remove': endpoint('DELETE', a => `${projectRoot(a)}/modules/${seg(a.moduleId)}/module-issues/${seg(a.workItemId)}/`, {
    required: ['projectId', 'moduleId', 'workItemId', 'confirm'], destructiveTarget: 'workItemId', tier: 'Probe',
  }),

  'intake.list': endpoint('GET', a => `${projectRoot(a)}/intake-issues/`, {
    required: ['projectId'], query: COMMON_QUERY, tier: 'Probe',
  }),
  'intake.create': endpoint('POST', a => `${projectRoot(a)}/intake-issues/`, {
    required: ['projectId', 'data'], dataFields: ['issue'], nestedRequired: { issue: ['name'] }, tier: 'Probe',
  }),
  'attachment.list': endpoint('GET', a => `${workItemRoot(a)}/attachments/`, {
    required: ['projectId', 'workItemId'], query: COMMON_QUERY, tier: 'Probe',
  }),
  'activity.list': endpoint('GET', a => `${workItemRoot(a)}/activities/`, {
    required: ['projectId', 'workItemId'], query: COMMON_QUERY, tier: 'Probe',
  }),
  'link.list': endpoint('GET', a => `${workItemRoot(a)}/links/`, {
    required: ['projectId', 'workItemId'], query: COMMON_QUERY, tier: 'Probe',
  }),
  'link.create': endpoint('POST', a => `${workItemRoot(a)}/links/`, {
    required: ['projectId', 'workItemId', 'data'], dataFields: ['title', 'url'], dataRequired: ['url'], tier: 'Probe',
  }),
};

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function usage(message, details) {
  throw new CliError('usage_error', message, details === undefined ? {} : { details });
}

// Single source of the field names each command accepts. validateArgs, help and
// usage-error details all read it, so they cannot drift apart.
function commandFields(spec) {
  return {
    top: [...(spec.required || []), ...(spec.query ? ['query'] : []), ...(spec.dataFields ? ['data'] : [])],
    required: spec.required || [],
    query: spec.query ? Object.keys(spec.query) : [],
    data: spec.dataFields || [],
  };
}

function requireString(args, field) {
  if (typeof args[field] !== 'string' || args[field].trim() === '') usage(`${field} must be a non-empty string`);
}

function rejectWorkItemKey(value, field) {
  if (typeof value === 'string' && /^[A-Za-z0-9]+-\d+$/.test(value)) {
    usage(`${field} must be a project UUID`);
  }
}

function validateArgs(command, args) {
  const spec = COMMANDS[command];
  if (!spec) usage(`unknown command: ${command}`, { commands: Object.keys(COMMANDS).sort() });
  if (!isPlainObject(args)) usage('command input must be a JSON object');
  if (command === 'work-item.search' && 'query' in args && !isPlainObject(args.query)) {
    usage('query must be an object, e.g. {"search":"..."}');
  }

  const allowed = new Set(commandFields(spec).top);
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) usage(`unknown field for ${command}: ${key}`);
  }
  for (const field of spec.required || []) {
    if (!(field in args)) usage(`missing required field: ${field}`);
  }
  for (const field of spec.required || []) {
    if (field.endsWith('Id') || field === 'identifier' || field === 'confirm') requireString(args, field);
  }
  rejectWorkItemKey(args.projectId, 'projectId');
  if ('workItemIds' in args) {
    if (!Array.isArray(args.workItemIds) || args.workItemIds.length === 0 || args.workItemIds.some(v => typeof v !== 'string' || !v.trim())) {
      usage('workItemIds must be a non-empty array of non-empty strings');
    }
  }
  if (spec.destructiveTarget && args.confirm !== args[spec.destructiveTarget]) {
    usage(`confirm must exactly match ${spec.destructiveTarget}`);
  }
  if ('data' in args) validateData(command, spec, args.data);
  if ('query' in args) validateQuery(command, spec, args.query);
  return spec;
}

function validateData(command, spec, data) {
  if (!isPlainObject(data)) usage('data must be a JSON object');
  for (const key of Object.keys(data)) {
    if (!spec.dataFields.includes(key)) usage(`unknown data field for ${command}: ${key}`);
  }
  if (spec.nonEmptyData && Object.keys(data).length === 0) usage('data must not be empty');
  for (const key of spec.dataRequired || []) {
    if (!(key in data) || data[key] === '' || data[key] === null) usage(`missing required data field: ${key}`);
  }
  if (spec.dataAnyOf && !spec.dataAnyOf.some(key => key in data)) {
    usage(`data must contain at least one of: ${spec.dataAnyOf.join(', ')}`);
  }
  for (const [parent, fields] of Object.entries(spec.nestedRequired || {})) {
    if (!isPlainObject(data[parent])) usage(`data.${parent} must be a JSON object`);
    for (const field of fields) {
      if (!(field in data[parent]) || data[parent][field] === '') usage(`missing required data field: ${parent}.${field}`);
    }
  }
  if ('priority' in data && !['none', 'urgent', 'high', 'medium', 'low'].includes(data.priority)) {
    usage('data.priority must be one of none, urgent, high, medium, low');
  }
  if ('group' in data && !['backlog', 'unstarted', 'started', 'completed', 'cancelled', 'triage'].includes(data.group)) {
    usage('data.group has an unsupported state group');
  }
}

function validateQuery(command, spec, query) {
  if (!isPlainObject(query)) usage('query must be a JSON object');
  for (const key of Object.keys(query)) {
    if (!Object.prototype.hasOwnProperty.call(spec.query, key)) usage(`unknown query field for ${command}: ${key}`);
  }
  for (const key of spec.queryRequired || []) {
    if (!(key in query) || query[key] === '') usage(`missing required query field: ${key}`);
  }
  rejectWorkItemKey(query.projectId, 'query.projectId');
  if ('filters' in query && !isPlainObject(query.filters)) usage('query.filters must be a JSON object');
}

function buildQuery(spec, query = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    const wireKey = spec.query[key];
    if (key === 'filters') {
      params.set(wireKey, JSON.stringify(value));
    } else if (Array.isArray(value)) {
      params.set(wireKey, value.join(','));
    } else if (typeof value === 'object') {
      usage(`query.${key} must be a scalar or array`);
    } else {
      params.set(wireKey, String(value));
    }
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

function buildRequest(command, args, config) {
  const spec = validateArgs(command, args);
  const context = { ...args, workspaceSlug: config.workspaceSlug };
  const apiPath = `${spec.pathBuilder(context)}${spec.query ? buildQuery(spec, args.query) : ''}`;
  const body = spec.bodyBuilder ? spec.bodyBuilder(args) : args.data;
  return { method: spec.method, path: apiPath, body, tier: spec.tier };
}

function configCandidates(env, home) {
  if (env.PLANE_CONFIG_PATH) return [{ file: path.resolve(env.PLANE_CONFIG_PATH), required: true }];
  return [
    { file: path.join(home, 'zylos/components/plane-client/config.json'), required: false },
    { file: path.join(home, '.plane/cli.json'), required: false },
  ];
}

function readConfigFile(env = process.env, home = os.homedir(), fsImpl = fs) {
  for (const candidate of configCandidates(env, home)) {
    let raw;
    try {
      raw = fsImpl.readFileSync(candidate.file, 'utf8');
    } catch (error) {
      if (error && error.code === 'ENOENT' && !candidate.required) continue;
      throw new CliError('config_error', candidate.required && error.code === 'ENOENT'
        ? 'PLANE_CONFIG_PATH does not exist'
        : 'unable to read Plane config');
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new CliError('config_error', 'Plane config is not valid JSON');
    }
    if (!isPlainObject(parsed)) throw new CliError('config_error', 'Plane config must be a JSON object');
    if (parsed.apiKey && process.platform !== 'win32') {
      let mode;
      try {
        mode = fsImpl.statSync(candidate.file).mode;
      } catch {
        throw new CliError('config_error', 'unable to inspect Plane config permissions');
      }
      if ((mode & 0o077) !== 0) {
        throw new CliError('config_error', 'Plane config containing apiKey must have mode 0600 or stricter');
      }
    }
    return parsed;
  }
  return {};
}

function resolveConfig(env = process.env, home = os.homedir(), fsImpl = fs) {
  const file = readConfigFile(env, home, fsImpl);
  const config = {
    baseUrl: env.PLANE_BASE_URL ?? file.baseUrl,
    apiKey: env.PLANE_API_KEY ?? file.apiKey,
    workspaceSlug: env.PLANE_WORKSPACE_SLUG ?? file.workspaceSlug,
    timeoutMs: env.PLANE_TIMEOUT_MS ?? file.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };
  if (!config.baseUrl || !config.apiKey || !config.workspaceSlug) {
    throw new CliError('config_error', 'baseUrl, apiKey, and workspaceSlug are required');
  }
  if (typeof config.apiKey !== 'string' || !config.apiKey) throw new CliError('config_error', 'apiKey must be a non-empty string');
  if (typeof config.workspaceSlug !== 'string' || !config.workspaceSlug.trim()) {
    throw new CliError('config_error', 'workspaceSlug must be a non-empty string');
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(config.baseUrl);
  } catch {
    throw new CliError('config_error', 'baseUrl must be a valid absolute URL');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsedUrl.hostname);
  if (parsedUrl.protocol !== 'https:' && !(parsedUrl.protocol === 'http:' && loopback)) {
    throw new CliError('config_error', 'baseUrl must use HTTPS; HTTP is allowed only for loopback tests');
  }
  if (/\/api\/v1(?:\/|$)/.test(parsedUrl.pathname)) {
    throw new CliError('config_error', 'baseUrl must not include /api/v1');
  }
  if (parsedUrl.search || parsedUrl.hash) throw new CliError('config_error', 'baseUrl must not include query or fragment');
  const timeoutMs = Number(config.timeoutMs);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new CliError('config_error', `timeoutMs must be an integer from 1 to ${MAX_TIMEOUT_MS}`);
  }
  return {
    baseUrl: parsedUrl.toString().replace(/\/+$/, ''),
    apiKey: config.apiKey,
    workspaceSlug: config.workspaceSlug.trim(),
    timeoutMs,
  };
}

function redactText(value, secrets = [], maxLength = ERROR_TEXT_LIMIT) {
  let text = String(value ?? '');
  for (const secret of secrets.filter(Boolean)) text = text.split(secret).join('[REDACTED]');
  text = text.replace(/(x-api-key\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]');
  return maxLength === null ? text : text.slice(0, maxLength);
}

function requestId(headers) {
  return headers.get('x-request-id') || headers.get('x-plane-request-id') || null;
}

async function executeRequest(request, config, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') throw new CliError('network_error', 'global fetch is unavailable; Node.js 18 or newer is required');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs);
  const url = `${config.baseUrl}${request.path}`;
  let response;
  try {
    response = await fetchImpl(url, {
      method: request.method,
      headers: {
        'X-API-Key': config.apiKey,
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
        ...(request.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    const timedOut = controller.signal.aborted || error?.name === 'AbortError';
    throw new CliError('network_error', timedOut ? 'request timed out' : redactText(error?.message || 'request failed', [config.apiKey]), {
      method: request.method,
      path: request.path,
      details: timedOut ? { timeoutMs: config.timeoutMs } : {},
    });
  }

  if (response.status === 204) {
    clearTimeout(timer);
    return { ok: true, status: 204 };
  }

  let text;
  try {
    text = await response.text();
  } catch (error) {
    const timedOut = controller.signal.aborted || error?.name === 'AbortError';
    throw new CliError('network_error', timedOut ? 'request timed out' : redactText(error?.message || 'response body failed', [config.apiKey]), {
      method: request.method,
      path: request.path,
      details: timedOut ? { timeoutMs: config.timeoutMs } : {},
    });
  } finally {
    clearTimeout(timer);
  }
  let data;
  try {
    data = text === '' ? null : JSON.parse(text);
  } catch {
    const safeText = redactText(text, [config.apiKey]);
    if (!response.ok) {
      throw new CliError('http_error', 'request failed', {
        status: response.status, method: request.method, path: request.path,
        details: { text: safeText }, requestId: requestId(response.headers),
        retryAfter: response.headers.get('retry-after'),
      });
    }
    throw new CliError('protocol_error', 'server returned a non-JSON response', {
      status: response.status, method: request.method, path: request.path,
      details: { text: safeText }, requestId: requestId(response.headers),
    });
  }
  if (!response.ok) {
    throw new CliError('http_error', 'request failed', {
      status: response.status, method: request.method, path: request.path,
      details: sanitizeValue(data, [config.apiKey]), requestId: requestId(response.headers),
      retryAfter: response.headers.get('retry-after'),
    });
  }
  return sanitizeValue(data, [config.apiKey], null);
}

function sanitizeValue(value, secrets, maxLength = ERROR_TEXT_LIMIT) {
  if (typeof value === 'string') return redactText(value, secrets, maxLength);
  if (Array.isArray(value)) return value.map(item => sanitizeValue(item, secrets, maxLength));
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitizeValue(item, secrets, maxLength)]));
  }
  return value;
}

// --- Input normalization ---------------------------------------------------
// Agents often guess field spellings (project_id, per_page, a top-level perPage,
// data:{issues:[...]} on *.work-item-add). Spellings that can only mean one field
// are rewritten to the canonical name before validation. A rewrite happens only
// when the target is accepted by this command and is not already present;
// canonical input is returned unchanged. Anything else still fails validation.
const FIELD_ALIASES = {
  project_id: 'projectId',
  work_item_id: 'workItemId', issue_id: 'workItemId', issueId: 'workItemId',
  work_item_ids: 'workItemIds', issue_ids: 'workItemIds', issueIds: 'workItemIds',
  cycle_id: 'cycleId', module_id: 'moduleId', state_id: 'stateId', label_id: 'labelId', comment_id: 'commentId',
  per_page: 'perPage', page_size: 'perPage', pageSize: 'perPage', order_by: 'orderBy',
};
const ID_PARTS = {
  project: ['project_identifier', 'projectIdentifier'],
  sequence: ['sequence_id', 'sequenceId'],
};

function canonicalName(key) {
  return Object.prototype.hasOwnProperty.call(FIELD_ALIASES, key) ? FIELD_ALIASES[key] : key;
}

function normalizeArgs(command, args) {
  const spec = COMMANDS[command];
  if (!spec || !isPlainObject(args)) return args;
  const fields = commandFields(spec);
  const top = new Set(fields.top);
  const queryFields = new Set(fields.query);
  const out = { ...args };
  let query = isPlainObject(args.query) ? { ...args.query } : undefined;

  for (const key of Object.keys(args)) {
    if (top.has(key)) continue;
    const target = canonicalName(key);
    if (target !== key && top.has(target) && !(target in out)) {
      out[target] = out[key];
      delete out[key];
    } else if (queryFields.has(target) && (query !== undefined || !('query' in args))) {
      query = query || {};
      if (!(target in query)) {
        query[target] = out[key];
        delete out[key];
      }
    }
  }

  if (query !== undefined) {
    for (const key of Object.keys(query)) {
      if (queryFields.has(key)) continue;
      const target = canonicalName(key);
      if (target !== key && queryFields.has(target) && !(target in query)) {
        query[target] = query[key];
        delete query[key];
      }
    }
    out.query = query;
  }

  if (command === 'cycle.work-item-add' && 'issues' in out) {
    if ('workItemIds' in out) usage('duplicate work-item lists: issues and workItemIds');
    if (isPlainObject(out.data) && 'issues' in out.data) {
      usage('duplicate work-item lists: issues and data.issues');
    }
    out.workItemIds = out.issues;
    delete out.issues;
  }

  // *.work-item-add takes a top-level workItemIds array.
  if (top.has('workItemIds') && !('workItemIds' in out)) {
    const data = out.data;
    const list = Array.isArray(data) ? data
      : isPlainObject(data) && Object.keys(data).length === 1 ? (data.issues || data.workItemIds) : undefined;
    if (Array.isArray(list)) {
      out.workItemIds = list;
      delete out.data;
    } else if (typeof out.workItemId === 'string' && !top.has('workItemId')) {
      out.workItemIds = [out.workItemId];
      delete out.workItemId;
    }
  }

  // work-item.by-identifier takes "PROJ-123"; accept the two halves.
  if (top.has('identifier') && !('identifier' in out)) {
    const projectKey = ID_PARTS.project.find(k => k in out);
    const sequenceKey = ID_PARTS.sequence.find(k => k in out);
    const project = out[projectKey];
    const sequence = out[sequenceKey];
    if ((Number.isInteger(sequence) && sequence < 0) || (typeof sequence === 'string' && /^-\d+$/.test(sequence))) {
      usage(`${sequenceKey} must be a non-negative integer`);
    }
    if (typeof project === 'string' && /^[A-Za-z0-9]+$/.test(project)
      && (Number.isInteger(sequence) || (typeof sequence === 'string' && /^\d+$/.test(sequence)))) {
      out.identifier = `${project}-${sequence}`;
      delete out[projectKey];
      delete out[sequenceKey];
    }
  }
  const movableFields = fields.data.filter(key => Object.hasOwn(out, key)
    && !top.has(key)
    && !queryFields.has(key)
    && !spec.explicitDataFields?.includes(key));
  if (movableFields.length === 0) return out;
  if (Object.hasOwn(out, 'data') && !isPlainObject(out.data)) usage('data must be a JSON object');

  const data = { ...out.data };
  for (const key of movableFields) {
    if (Object.hasOwn(data, key)) usage(`duplicate field: ${key} and data.${key}`);
    data[key] = out[key];
    delete out[key];
  }
  out.data = data;
  return out;
}

// --- Usage-error details ---------------------------------------------------
// Each example must pass validateArgs (covered by tests).
const EXAMPLES = {
  'project.list': { query: { perPage: 50 } },
  'work-item.list': { projectId: 'PROJECT_UUID', query: { perPage: 100, cursor: 'CURSOR', filters: { priority: ['high'] } } },
  'work-item.get': { projectId: 'PROJECT_UUID', workItemId: 'WORK_ITEM_UUID' },
  'work-item.by-identifier': { identifier: 'PROJ-123' },
  'work-item.search': { query: { search: 'keyword', projectId: 'PROJECT_UUID', perPage: 20 } },
  'work-item.create': { projectId: 'PROJECT_UUID', data: { name: 'Title', priority: 'high' } },
  'work-item.update': { projectId: 'PROJECT_UUID', workItemId: 'WORK_ITEM_UUID', data: { state: 'STATE_UUID' } },
  'state.list': { projectId: 'PROJECT_UUID' },
  'cycle.list': { projectId: 'PROJECT_UUID', query: { perPage: 100 } },
  'cycle.work-item-list': { projectId: 'PROJECT_UUID', cycleId: 'CYCLE_UUID', query: { perPage: 100 } },
  'cycle.work-item-add': { projectId: 'PROJECT_UUID', cycleId: 'CYCLE_UUID', workItemIds: ['WORK_ITEM_UUID'] },
  'cycle.work-item-remove': { projectId: 'PROJECT_UUID', cycleId: 'CYCLE_UUID', workItemId: 'WORK_ITEM_UUID', confirm: 'WORK_ITEM_UUID' },
  'comment.create': { projectId: 'PROJECT_UUID', workItemId: 'WORK_ITEM_UUID', data: { comment_html: '<p>text</p>' } },
  'activity.list': { projectId: 'PROJECT_UUID', workItemId: 'WORK_ITEM_UUID' },
  'link.create': { projectId: 'PROJECT_UUID', workItemId: 'WORK_ITEM_UUID', data: { title: 'Link', url: 'https://example.com' } },
};

const SAMPLE_VALUES = {
  name: 'Name', identifier: 'PROJ', color: '#3B82F6', url: 'https://example.com',
  comment_html: '<p>text</p>', search: 'keyword',
};

function sampleValue(field) {
  return Object.prototype.hasOwnProperty.call(SAMPLE_VALUES, field) ? SAMPLE_VALUES[field] : 'VALUE';
}

function idPlaceholder(field) {
  return `${field.replace(/Id$/, '').replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}_UUID`;
}

// Builds a minimal valid input from the command definition, so commands
// without a hand-written EXAMPLES entry still get an example that passes
// validateArgs (covered by tests for every command).
function generatedExample(spec) {
  const example = {};
  for (const field of spec.required || []) {
    if (field === 'workItemIds') example[field] = ['WORK_ITEM_UUID'];
    else if (field === 'identifier') example[field] = 'PROJ-123';
    else if (field === 'confirm') example[field] = example[spec.destructiveTarget];
    else if (field === 'query') example[field] = Object.fromEntries((spec.queryRequired || []).map(key => [key, sampleValue(key)]));
    else if (field === 'data') {
      const data = {};
      for (const key of spec.dataRequired || []) data[key] = sampleValue(key);
      if (spec.dataAnyOf && !spec.dataAnyOf.some(key => key in data)) data[spec.dataAnyOf[0]] = sampleValue(spec.dataAnyOf[0]);
      for (const [parent, fields] of Object.entries(spec.nestedRequired || {})) {
        data[parent] = Object.fromEntries(fields.map(key => [key, sampleValue(key)]));
      }
      if (spec.nonEmptyData && Object.keys(data).length === 0) data[spec.dataFields[0]] = sampleValue(spec.dataFields[0]);
      example[field] = data;
    } else example[field] = idPlaceholder(field);
  }
  return example;
}

function exampleFor(command, spec) {
  return EXAMPLES[command] || generatedExample(spec);
}

function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const next = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = row[j];
      row[j] = next;
    }
  }
  return row[b.length];
}

function closestField(name, candidates) {
  const norm = value => String(value).toLowerCase().replace(/[_\-\s]/g, '');
  const target = norm(name);
  let best = null;
  let bestScore = 3;
  for (const candidate of candidates) {
    const score = editDistance(target, norm(candidate));
    if (score < bestScore) { best = candidate; bestScore = score; }
  }
  return best;
}

// Adds the accepted fields, a valid example and a likely correction to a
// usage_error for a known command. Project and identifier errors can include
// guidance about project UUIDs and work-item keys.
// Only field names are added, never input values.
function addUsageDetails(command, error) {
  const spec = COMMANDS[command];
  if (!spec || !(error instanceof CliError) || error.payload.error !== 'usage_error') return error;
  const fields = commandFields(spec);
  const extra = {
    required: fields.required,
    queryFields: fields.query,
    dataFields: fields.data,
    example: `node "$PLANE_CLI" ${command} '${JSON.stringify(exampleFor(command, spec))}'`,
  };
  const match = /^unknown (query |data )?field for [^:]+: (.+)$/.exec(error.payload.message || '');
  if (match) {
    const pool = match[1] === 'query ' ? fields.query : match[1] === 'data ' ? fields.data : fields.top;
    const guess = closestField(match[2], pool);
    if (guess) extra.didYouMean = guess;
  }
  const about = `${error.payload.message || ''}`;
  if (/project|identifier/i.test(match ? match[2] : about) && (fields.top.includes('projectId') || fields.query.includes('projectId'))) {
    extra.hint = 'Use the project UUID for projectId. If you have a work-item key such as PROJ-123, use work-item.by-identifier {"identifier":"PROJ-123"}.';
  }
  Object.assign(error.payload, extra);
  return error;
}

function help(input = {}) {
  if (!isPlainObject(input)) usage('help input must be a JSON object');
  for (const key of Object.keys(input)) if (key !== 'command') usage(`unknown help field: ${key}`);
  if (input.command !== undefined) {
    if (input.command === 'version') {
      return {
        name: 'plane-client', version: VERSION, command: input.command, tier: 'Built-in',
        required: [], dataFields: [], queryFields: [], destructive: false,
      };
    }
    if (!COMMANDS[input.command]) usage(`unknown command: ${input.command}`);
    const spec = COMMANDS[input.command];
    return {
      name: 'plane-client', version: VERSION, command: input.command, method: spec.method,
      tier: spec.tier, required: commandFields(spec).required,
      dataFields: commandFields(spec).data, queryFields: commandFields(spec).query,
      destructive: Boolean(spec.destructiveTarget),
    };
  }
  return {
    name: 'plane-client', version: VERSION,
    usage: "node plane.js <command> '<json>'",
    commands: Object.entries(COMMANDS).sort(([a], [b]) => a.localeCompare(b)).map(([name, spec]) => ({
      name, method: spec.method, tier: spec.tier, destructive: Boolean(spec.destructiveTarget),
    })),
  };
}

function parseInput(raw) {
  if (raw === undefined) return {};
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    usage('command input must be valid JSON');
  }
  if (!isPlainObject(value)) usage('command input must be a JSON object');
  return value;
}

function output(value, stream = process.stdout) {
  stream.write(`${JSON.stringify(value)}\n`);
}

async function main(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }, deps = {}) {
  try {
    const command = argv[0] || 'help';
    if (argv.length > 2) usage('expected one command and at most one JSON object');
    const input = parseInput(argv[1]);
    if (command === 'version') {
      if (Object.keys(input).length) usage('version does not accept fields');
      output({ name: 'plane-client', version: VERSION, node: '>=18' }, io.stdout);
      return 0;
    }
    if (command === 'help') {
      output(help(input), io.stdout);
      return 0;
    }
    let args;
    try {
      args = normalizeArgs(command, input);
      validateArgs(command, args);
    } catch (error) {
      throw addUsageDetails(command, error);
    }
    const config = resolveConfig(deps.env || process.env, deps.home || os.homedir(), deps.fs || fs);
    if (JSON.stringify(input).includes(config.apiKey)) {
      throw new CliError('usage_error', 'Plane credentials must not appear in command JSON');
    }
    const request = buildRequest(command, args, config);
    const result = await executeRequest(request, config, deps.fetch || globalThis.fetch);
    output(result, io.stdout);
    return 0;
  } catch (error) {
    const payload = error instanceof CliError ? error.payload : { error: 'internal_error', message: 'unexpected client failure' };
    output(payload, io.stderr);
    return 1;
  }
}

if (require.main === module) {
  main().then(code => { process.exitCode = code; });
}

module.exports = {
  VERSION,
  COMMANDS,
  EXAMPLES,
  CliError,
  addUsageDetails,
  commandFields,
  generatedExample,
  buildQuery,
  buildRequest,
  executeRequest,
  help,
  main,
  normalizeArgs,
  parseInput,
  readConfigFile,
  redactText,
  resolveConfig,
  validateArgs,
};
