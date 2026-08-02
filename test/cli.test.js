'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { CliError, VERSION, main, resolveConfig } = require('../plane.js');

const repo = path.resolve(__dirname, '..');
const cli = path.join(repo, 'plane.js');
const fakeKey = 'plane_fake_cli_key_123456789';

function capture() {
  let stdout = '';
  let stderr = '';
  return {
    io: {
      stdout: { write: value => { stdout += value; } },
      stderr: { write: value => { stderr += value; } },
    },
    values: () => ({ stdout, stderr }),
  };
}

function tempHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plane-client-'));
  return dir;
}

function env(overrides = {}) {
  return {
    PLANE_BASE_URL: 'https://plane.example.test/',
    PLANE_API_KEY: fakeKey,
    PLANE_WORKSPACE_SLUG: 'workspace',
    ...overrides,
  };
}

test('naked checkout version smoke succeeds without package.json', () => {
  assert.equal(fs.existsSync(path.join(repo, 'package.json')), false);
  const result = spawnSync(process.execPath, [cli, 'version'], { encoding: 'utf8', env: {} });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.stdout), { name: 'plane-client', version: VERSION, node: '>=18' });
});

test('help succeeds without configuration and emits JSON only', () => {
  const result = spawnSync(process.execPath, [cli, 'help', '{"command":"project.list"}'], { encoding: 'utf8', env: {} });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.equal(JSON.parse(result.stdout).command, 'project.list');

  const builtIn = spawnSync(process.execPath, [cli, 'help', '{"command":"version"}'], { encoding: 'utf8', env: {} });
  assert.equal(builtIn.status, 0);
  assert.equal(JSON.parse(builtIn.stdout).command, 'version');
});

test('malformed JSON and unknown commands fail on stderr without requiring config', () => {
  for (const args of [['project.list', '{bad'], ['missing.command', '{}']]) {
    const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: {} });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(JSON.parse(result.stderr).error, 'usage_error');
  }
});

test('main keeps success on stdout and failure on stderr', async () => {
  const success = capture();
  const code = await main(['project.list', '{}'], success.io, {
    env: env(), home: '/unused',
    fetch: async () => new Response(JSON.stringify({ results: [] }), { status: 200 }),
  });
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(success.values().stdout), { results: [] });
  assert.equal(success.values().stderr, '');

  const failure = capture();
  const failed = await main(['project.list', '{"apiKey":"forbidden"}'], failure.io, { env: {}, home: '/unused' });
  assert.equal(failed, 1);
  assert.equal(failure.values().stdout, '');
  assert.equal(JSON.parse(failure.values().stderr).error, 'usage_error');
});

test('the configured API key is rejected anywhere inside command JSON', async () => {
  let called = false;
  const captured = capture();
  const code = await main(['project.create', JSON.stringify({
    data: { name: 'x', identifier: 'X', description: `accidental ${fakeKey}` },
  })], captured.io, {
    env: env(), home: '/unused', fetch: async () => { called = true; },
  });
  assert.equal(code, 1);
  assert.equal(called, false);
  assert.equal(JSON.parse(captured.values().stderr).error, 'usage_error');
  assert.doesNotMatch(captured.values().stderr, new RegExp(fakeKey));
});

test('config file is loaded from Zylos path and env overrides individual fields', t => {
  const home = tempHome(t);
  const dir = path.join(home, 'zylos/components/plane-client');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({
    baseUrl: 'https://file.example.test', apiKey: fakeKey, workspaceSlug: 'file-ws', timeoutMs: 5000,
  }));
  fs.chmodSync(file, 0o600);
  const value = resolveConfig({ PLANE_WORKSPACE_SLUG: 'env-ws' }, home);
  assert.equal(value.baseUrl, 'https://file.example.test');
  assert.equal(value.workspaceSlug, 'env-ws');
  assert.equal(value.timeoutMs, 5000);
});

test('explicit config path wins and missing explicit path is an error', t => {
  const home = tempHome(t);
  const file = path.join(home, 'explicit.json');
  fs.writeFileSync(file, JSON.stringify({ baseUrl: 'https://x.test', apiKey: fakeKey, workspaceSlug: 'x' }));
  fs.chmodSync(file, 0o600);
  assert.equal(resolveConfig({ PLANE_CONFIG_PATH: file }, home).workspaceSlug, 'x');
  assert.throws(() => resolveConfig({ PLANE_CONFIG_PATH: path.join(home, 'missing') }, home), error => {
    assert.ok(error instanceof CliError);
    assert.equal(error.payload.error, 'config_error');
    return true;
  });
});

test('credential files with broad permissions are rejected on POSIX', { skip: process.platform === 'win32' }, t => {
  const home = tempHome(t);
  const file = path.join(home, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ baseUrl: 'https://x.test', apiKey: fakeKey, workspaceSlug: 'x' }));
  fs.chmodSync(file, 0o644);
  assert.throws(() => resolveConfig({ PLANE_CONFIG_PATH: file }, home), error => {
    assert.equal(error.payload.error, 'config_error');
    assert.match(error.payload.message, /0600/);
    assert.doesNotMatch(JSON.stringify(error.payload), new RegExp(fakeKey));
    return true;
  });
});

test('URL and timeout safety boundaries are enforced', () => {
  const cases = [
    env({ PLANE_BASE_URL: 'http://plane.example.test' }),
    env({ PLANE_BASE_URL: 'https://plane.example.test/api/v1' }),
    env({ PLANE_BASE_URL: 'https://plane.example.test?x=1' }),
    env({ PLANE_TIMEOUT_MS: '0' }),
  ];
  for (const item of cases) assert.throws(() => resolveConfig(item, '/unused'), CliError);
  assert.equal(resolveConfig(env({ PLANE_BASE_URL: 'http://127.0.0.1:1234' }), '/unused').baseUrl, 'http://127.0.0.1:1234');
  assert.equal(resolveConfig(env({ PLANE_BASE_URL: 'http://[::1]:1234' }), '/unused').baseUrl, 'http://[::1]:1234');
});

test('API key is absent from help, version, and config errors', async () => {
  const values = [];
  for (const args of [['version'], ['help']]) {
    const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { PLANE_API_KEY: fakeKey } });
    values.push(result.stdout, result.stderr);
  }
  const failure = capture();
  await main(['project.list', '{}'], failure.io, { env: { PLANE_API_KEY: fakeKey }, home: '/unused' });
  values.push(failure.values().stdout, failure.values().stderr);
  assert.doesNotMatch(values.join(''), new RegExp(fakeKey));
});
