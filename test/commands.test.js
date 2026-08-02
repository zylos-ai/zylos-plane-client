'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { COMMANDS, CliError, buildRequest, help, validateArgs } = require('../plane.js');

const config = { workspaceSlug: 'team space' };

function payload(fn) {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof CliError);
    return error.payload;
  }
  assert.fail('expected CliError');
}

test('registry exposes the approved command families and support tiers', () => {
  assert.ok(Object.keys(COMMANDS).length >= 45);
  for (const name of [
    'project.list', 'work-item.list', 'state.create', 'label.list', 'comment.create',
    'cycle.work-item-add', 'module.work-item-remove', 'member.workspace-list',
    'intake.list', 'attachment.list', 'activity.list', 'link.create',
  ]) assert.ok(COMMANDS[name], name);
  assert.equal(COMMANDS['work-item.list'].tier, 'CE-live');
  assert.equal(COMMANDS['intake.list'].tier, 'Probe');
});

test('every registry command produces a method and current API path from valid input', () => {
  const ids = {
    projectId: 'p', workItemId: 'w', stateId: 's', labelId: 'l', commentId: 'c',
    cycleId: 'cy', moduleId: 'm', identifier: 'ABC-1', confirm: '',
    workItemIds: ['w'],
  };
  for (const [name, spec] of Object.entries(COMMANDS)) {
    const args = {};
    for (const field of spec.required || []) {
      if (field === 'data') {
        args.data = Object.fromEntries((spec.dataRequired || []).map(key => [key, key === 'identifier' ? 'ABC' : 'value']));
        if (spec.dataAnyOf) args.data[spec.dataAnyOf[0]] = '<p>value</p>';
        if (spec.nestedRequired) {
          for (const [parent, fields] of Object.entries(spec.nestedRequired)) {
            args.data[parent] = Object.fromEntries(fields.map(key => [key, 'value']));
          }
        }
        if (spec.nonEmptyData && Object.keys(args.data).length === 0) args.data[spec.dataFields[0]] = 'value';
      } else if (field === 'query') {
        args.query = Object.fromEntries((spec.queryRequired || []).map(key => [key, 'value']));
      } else {
        args[field] = ids[field] ?? 'value';
      }
    }
    if (spec.destructiveTarget) args.confirm = args[spec.destructiveTarget];
    const request = buildRequest(name, args, config);
    assert.ok(['GET', 'POST', 'PATCH', 'DELETE'].includes(request.method), name);
    assert.match(request.path, /^\/api\/v1\/workspaces\//, name);
  }
});

test('all work item resource paths avoid the deprecated /issues/ resource', () => {
  const samples = {
    projectId: 'p', workItemId: 'w', stateId: 's', labelId: 'l', commentId: 'c',
    cycleId: 'cy', moduleId: 'm', identifier: 'ABC-1', data: { name: 'x' },
    workItemIds: ['w'], confirm: 'w', query: { search: 'x' },
  };
  for (const [name, spec] of Object.entries(COMMANDS)) {
    let path;
    try { path = spec.pathBuilder({ ...samples, workspaceSlug: 'ws' }); } catch { continue; }
    if (name.startsWith('work-item.') || name.startsWith('comment.') || name.startsWith('attachment.') || name.startsWith('activity.') || name.startsWith('link.')) {
      assert.doesNotMatch(path, /\/issues\//, name);
    }
  }
});

test('work-item list maps and serializes query fields without dropping filters', () => {
  const req = buildRequest('work-item.list', {
    projectId: 'project/a',
    query: {
      perPage: 2, orderBy: '-created_at', fields: ['id', 'name'],
      filters: { priority: ['high'], state: { group: 'started' } },
    },
  }, config);
  assert.equal(req.method, 'GET');
  assert.match(req.path, /^\/api\/v1\/workspaces\/team%20space\/projects\/project%2Fa\/work-items\//);
  const url = new URL(`https://example.test${req.path}`);
  assert.equal(url.searchParams.get('per_page'), '2');
  assert.equal(url.searchParams.get('order_by'), '-created_at');
  assert.equal(url.searchParams.get('fields'), 'id,name');
  assert.deepEqual(JSON.parse(url.searchParams.get('filters')), { priority: ['high'], state: { group: 'started' } });
});

test('cycle and module membership preserve official issue paths and body fields', () => {
  for (const family of ['cycle', 'module']) {
    const idField = `${family}Id`;
    const req = buildRequest(`${family}.work-item-add`, {
      projectId: 'p', [idField]: 'container', workItemIds: ['a', 'b'],
    }, config);
    assert.match(req.path, new RegExp(`/${family}-issues/$`));
    assert.deepEqual(req.body, { issues: ['a', 'b'] });
  }
});

test('destructive commands require exact target confirmation', () => {
  const bad = payload(() => validateArgs('work-item.delete', {
    projectId: 'p', workItemId: 'target', confirm: 'other',
  }));
  assert.equal(bad.error, 'usage_error');
  assert.match(bad.message, /exactly match/);
  assert.doesNotThrow(() => validateArgs('work-item.delete', {
    projectId: 'p', workItemId: 'target', confirm: 'target',
  }));
});

test('credential-looking command fields and unknown data fields are rejected', () => {
  assert.match(payload(() => validateArgs('project.list', { apiKey: 'do-not-accept' })).message, /unknown field/);
  assert.match(payload(() => validateArgs('work-item.create', {
    projectId: 'p', data: { name: 'x', api_key: 'do-not-accept' },
  })).message, /unknown data field/);
});

test('data requirements, enums, and partial update guards are enforced', () => {
  assert.match(payload(() => validateArgs('project.create', { data: { name: 'x' } })).message, /identifier/);
  assert.match(payload(() => validateArgs('work-item.update', { projectId: 'p', workItemId: 'w', data: {} })).message, /must not be empty/);
  assert.match(payload(() => validateArgs('work-item.create', { projectId: 'p', data: { name: 'x', priority: 'critical' } })).message, /priority/);
  assert.match(payload(() => validateArgs('comment.create', { projectId: 'p', workItemId: 'w', data: {} })).message, /at least one/);
});

test('help is generated from the registry and identifies destructive operations', () => {
  const one = help({ command: 'project.delete' });
  assert.equal(one.method, 'DELETE');
  assert.equal(one.destructive, true);
  assert.ok(help().commands.some(command => command.name === 'work-item.list'));
});

test('help describes the built-in version command', () => {
  assert.deepEqual(help({ command: 'version' }), {
    name: 'plane-client', version: require('../plane.js').VERSION, command: 'version', tier: 'Built-in',
    required: [], dataFields: [], queryFields: [], destructive: false,
  });
});
