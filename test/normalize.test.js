'use strict';

// Field-spelling normalization and usage-error details.
// Each case runs through main() with a mocked fetch, so on a client without
// normalization the call fails with usage_error instead of reaching Plane.
const test = require('node:test');
const assert = require('node:assert/strict');
const plane = require('../plane.js');

const { main, validateArgs, COMMANDS } = plane;

function env() {
  return {
    PLANE_BASE_URL: 'https://plane.example.test/',
    PLANE_API_KEY: 'plane_fake_normalize_key_123456789',
    PLANE_WORKSPACE_SLUG: 'workspace',
  };
}

async function run(command, input) {
  let stdout = '';
  let stderr = '';
  const requests = [];
  const code = await main([command, JSON.stringify(input)], {
    stdout: { write: value => { stdout += value; } },
    stderr: { write: value => { stderr += value; } },
  }, {
    env: env(),
    home: '/unused',
    fetch: async (url, init) => {
      requests.push({ url: new URL(url), method: init.method, body: init.body ? JSON.parse(init.body) : undefined });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  });
  return { code, stdout, stderr: stderr ? JSON.parse(stderr) : null, request: requests[0], requests };
}

async function sends(command, input, check) {
  const result = await run(command, input);
  assert.equal(result.code, 0, `expected success, got ${JSON.stringify(result.stderr)}`);
  assert.equal(result.requests.length, 1);
  check(result.request);
}

async function rejects(command, input, messagePattern) {
  const result = await run(command, input);
  assert.equal(result.code, 1);
  assert.equal(result.requests.length, 0);
  assert.equal(result.stderr.error, 'usage_error');
  if (messagePattern) assert.match(result.stderr.message, messagePattern);
  return result.stderr;
}

// --- spellings that are rewritten -------------------------------------------

test('snake_case path ids become camelCase (cycle.list project_id, state.list project_id)', async () => {
  await sends('cycle.list', { project_id: 'p1' }, req => {
    assert.equal(req.url.pathname, '/api/v1/workspaces/workspace/projects/p1/cycles/');
  });
  await sends('state.list', { project_id: 'p1' }, req => {
    assert.equal(req.url.pathname, '/api/v1/workspaces/workspace/projects/p1/states/');
  });
  await sends('comment.get', { project_id: 'p1', work_item_id: 'w1', comment_id: 'c1' }, req => {
    assert.equal(req.url.pathname, '/api/v1/workspaces/workspace/projects/p1/work-items/w1/comments/c1/');
  });
});

test('snake_case query names inside query become canonical (per_page, page_size, order_by)', async () => {
  await sends('work-item.list', { projectId: 'p1', query: { per_page: 10, order_by: '-created_at' } }, req => {
    assert.equal(req.url.searchParams.get('per_page'), '10');
    assert.equal(req.url.searchParams.get('order_by'), '-created_at');
  });
  await sends('cycle.list', { projectId: 'p1', query: { page_size: 5 } }, req => {
    assert.equal(req.url.searchParams.get('per_page'), '5');
  });
});

test('query fields given at the top level move into query', async () => {
  await sends('cycle.list', { project_id: 'p1', per_page: 100 }, req => {
    assert.equal(req.url.pathname, '/api/v1/workspaces/workspace/projects/p1/cycles/');
    assert.equal(req.url.searchParams.get('per_page'), '100');
  });
  await sends('work-item.list', { projectId: 'p1', perPage: 20, cursor: '20:1:0' }, req => {
    assert.equal(req.url.searchParams.get('per_page'), '20');
    assert.equal(req.url.searchParams.get('cursor'), '20:1:0');
  });
});

test('work-item.search accepts projectId and search at the top level', async () => {
  await sends('work-item.search', { projectId: 'p1', query: { search: 'login' } }, req => {
    assert.equal(req.url.pathname, '/api/v1/workspaces/workspace/work-items/search/');
    assert.equal(req.url.searchParams.get('project_id'), 'p1');
    assert.equal(req.url.searchParams.get('search'), 'login');
  });
  await sends('work-item.search', { project_id: 'p1', search: 'login' }, req => {
    assert.equal(req.url.searchParams.get('project_id'), 'p1');
    assert.equal(req.url.searchParams.get('search'), 'login');
  });
});

test('*.work-item-add accepts data.issues, a data array, or one workItemId', async () => {
  for (const input of [
    { projectId: 'p1', cycleId: 'c1', data: { issues: ['a', 'b'] } },
    { projectId: 'p1', cycleId: 'c1', data: ['a', 'b'] },
  ]) {
    await sends('cycle.work-item-add', input, req => {
      assert.equal(req.method, 'POST');
      assert.deepEqual(req.body, { issues: ['a', 'b'] });
    });
  }
  await sends('module.work-item-add', { project_id: 'p1', module_id: 'm1', workItemId: 'a' }, req => {
    assert.equal(req.url.pathname, '/api/v1/workspaces/workspace/projects/p1/modules/m1/module-issues/');
    assert.deepEqual(req.body, { issues: ['a'] });
  });
});

test('work-item.by-identifier accepts project_identifier + sequence_id', async () => {
  await sends('work-item.by-identifier', { project_identifier: 'PROJ', sequence_id: 123 }, req => {
    assert.equal(req.url.pathname, '/api/v1/workspaces/workspace/work-items/PROJ-123/');
  });
  await sends('work-item.by-identifier', { projectIdentifier: 'PROJ', sequenceId: '45' }, req => {
    assert.equal(req.url.pathname, '/api/v1/workspaces/workspace/work-items/PROJ-45/');
  });
});

// --- input that must not be rewritten -----------------------------------------

test('canonical input passes through unchanged', () => {
  for (const [command, input] of Object.entries(plane.EXAMPLES)) {
    assert.deepEqual(plane.normalizeArgs(command, input), input, command);
  }
  const update = { projectId: 'p', workItemId: 'w', data: { name: 'n' } };
  assert.deepEqual(plane.normalizeArgs('work-item.update', update), update);
});

test('cycle.work-item-remove keeps its singular workItemId', async () => {
  const input = { projectId: 'p1', cycleId: 'c1', workItemId: 'w1', confirm: 'w1' };
  assert.deepEqual(plane.normalizeArgs('cycle.work-item-remove', input), input);
  await sends('cycle.work-item-remove', input, req => {
    assert.equal(req.method, 'DELETE');
    assert.equal(req.url.pathname, '/api/v1/workspaces/workspace/projects/p1/cycles/c1/cycle-issues/w1/');
  });
});

test('no rename when the canonical field is already present', async () => {
  await rejects('cycle.list', { projectId: 'p1', project_id: 'p2' }, /unknown field for cycle.list: project_id/);
  await rejects('work-item.list', { projectId: 'p1', query: { perPage: 10, per_page: 20 } }, /unknown query field for work-item.list: per_page/);
  await rejects('work-item.search', { projectId: 'p1', query: { search: 'x', projectId: 'p2' } }, /unknown field for work-item.search: projectId/);
  await rejects('cycle.work-item-add', { projectId: 'p1', cycleId: 'c1', workItemIds: ['a'], data: { issues: ['b'] } }, /unknown field/);
});

test('no rename when the command does not accept the target field', async () => {
  // project.list has no projectId anywhere.
  await rejects('project.list', { project_id: 'p1' }, /unknown field for project.list: project_id/);
  // work-item.get only accepts fields/expand in query.
  await rejects('work-item.get', { projectId: 'p1', workItemId: 'w1', per_page: 10 }, /unknown field for work-item.get: per_page/);
  // workItemIds only exists on *.work-item-add.
  await rejects('work-item.get', { projectId: 'p1', work_item_ids: ['w1'] }, /unknown field for work-item.get: work_item_ids/);
  // data with other keys is not guessed into workItemIds.
  await rejects('cycle.work-item-add', { projectId: 'p1', cycleId: 'c1', data: { issues: ['a'], note: 'x' } }, /unknown field/);
  // an identifier that is not KEY + number is not assembled.
  await rejects('work-item.by-identifier', { project_identifier: 'PROJ', sequence_id: 'abc' }, /unknown field/);
});

test('a non-object query is not touched', async () => {
  await rejects('work-item.list', { projectId: 'p1', query: 'per_page=10', perPage: 10 });
});

// --- usage-error details ------------------------------------------------------

test('usage_error lists accepted fields from the same definition as validation and help', async () => {
  const err = await rejects('work-item.search', { query: { search: 'x', per_pag: 5 } }, /unknown query field/);
  const helpOut = plane.help({ command: 'work-item.search' });
  assert.deepEqual(err.required, helpOut.required);
  assert.deepEqual(err.queryFields, helpOut.queryFields);
  assert.deepEqual(err.dataFields, helpOut.dataFields);
  assert.deepEqual(err.queryFields, Object.keys(COMMANDS['work-item.search'].query));
  assert.equal(err.didYouMean, 'perPage');
  assert.match(err.example, /^node "\$PLANE_CLI" work-item\.search '/);
});

test('usage_error suggests the closest field and explains project keys', async () => {
  const typo = await rejects('work-item.update', { projectId: 'p', workItemId: 'w', data: { asignees: ['m'] } }, /unknown data field/);
  assert.equal(typo.didYouMean, 'assignees');
  const key = await rejects('work-item.list', { projectIdentifier: 'PROJ' }, /unknown field/);
  assert.match(key.hint, /work-item\.by-identifier/);
  const far = await rejects('cycle.list', { projectId: 'p', zzzzzz: 1 }, /unknown field/);
  assert.equal(far.didYouMean, undefined);
});

test('usage_error details never echo input values', async () => {
  const secret = 'value_that_must_not_be_echoed_987';
  const err = await rejects('cycle.list', { projectId: 'p', bogus_field: secret });
  assert.doesNotMatch(JSON.stringify(err), new RegExp(secret));
});

test('every EXAMPLES entry passes validation for its command', () => {
  for (const [command, input] of Object.entries(plane.EXAMPLES)) {
    assert.ok(COMMANDS[command], `unknown command in EXAMPLES: ${command}`);
    assert.doesNotThrow(() => validateArgs(command, input), command);
  }
});

test('the example in every usage_error passes validation, for every command', () => {
  const commands = Object.keys(COMMANDS);
  assert.ok(commands.length > 40);
  for (const command of commands) {
    const error = new plane.CliError('usage_error', 'missing required field: x');
    plane.addUsageDetails(command, error);
    const match = /^node "\$PLANE_CLI" (\S+) '(.*)'$/.exec(error.payload.example);
    assert.ok(match, `${command}: unexpected example format ${error.payload.example}`);
    assert.equal(match[1], command);
    assert.doesNotThrow(() => validateArgs(command, JSON.parse(match[2])), command);
  }
});

test('generated examples are valid for every command, not only the hand-written ones', () => {
  for (const [command, spec] of Object.entries(COMMANDS)) {
    assert.doesNotThrow(() => validateArgs(command, plane.generatedExample(spec)), command);
  }
  const del = plane.generatedExample(COMMANDS['comment.delete']);
  assert.equal(del.confirm, del.commentId);
  assert.deepEqual(plane.generatedExample(COMMANDS['module.work-item-add']).workItemIds, ['WORK_ITEM_UUID']);
  assert.ok(Object.keys(plane.generatedExample(COMMANDS['project.update']).data).length > 0);
});
