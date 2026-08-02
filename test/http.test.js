'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { CliError, executeRequest } = require('../plane.js');

const fakeKey = 'plane_fake_test_key_123456789';

async function withServer(handler, run) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  try {
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

function config(baseUrl, timeoutMs = 2_000) {
  return { baseUrl, apiKey: fakeKey, workspaceSlug: 'ws', timeoutMs };
}

async function errorPayload(promise) {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof CliError);
    return error.payload;
  }
  assert.fail('expected CliError');
}

test('HTTP mapping sends the API key only as a header and preserves cursor envelopes', async () => {
  await withServer(async (req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.headers['x-api-key'], fakeKey);
    assert.match(req.headers['user-agent'], /^zylos-plane-client\//);
    assert.equal(req.url, '/api/v1/workspaces/ws/projects/p/work-items/?per_page=1');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ results: [{ id: 'one' }], next_cursor: 'next' }));
  }, async baseUrl => {
    const value = await executeRequest({ method: 'GET', path: '/api/v1/workspaces/ws/projects/p/work-items/?per_page=1' }, config(baseUrl));
    assert.deepEqual(value, { results: [{ id: 'one' }], next_cursor: 'next' });
  });
});

test('POST body and bare array responses remain unchanged', async () => {
  await withServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    assert.equal(req.headers['content-type'], 'application/json');
    assert.deepEqual(JSON.parse(raw), { issues: ['a', 'b'] });
    res.setHeader('content-type', 'application/json');
    res.end('[{"id":"a"}]');
  }, async baseUrl => {
    const value = await executeRequest({ method: 'POST', path: '/membership/', body: { issues: ['a', 'b'] } }, config(baseUrl));
    assert.deepEqual(value, [{ id: 'a' }]);
  });
});

test('offset response objects remain unchanged', async () => {
  await withServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ count: 2, offset: 1, results: [{ id: 'b' }] }));
  }, async baseUrl => {
    const value = await executeRequest({ method: 'GET', path: '/offset/' }, config(baseUrl));
    assert.deepEqual(value, { count: 2, offset: 1, results: [{ id: 'b' }] });
  });
});

test('204 has a stable JSON success shape', async () => {
  await withServer((_req, res) => { res.statusCode = 204; res.end(); }, async baseUrl => {
    assert.deepEqual(await executeRequest({ method: 'DELETE', path: '/x/' }, config(baseUrl)), { ok: true, status: 204 });
  });
});

for (const status of [403, 404, 429, 500]) {
  test(`HTTP ${status} preserves status, details, request id, and Retry-After`, async () => {
    let requests = 0;
    await withServer((_req, res) => {
      requests++;
      res.statusCode = status;
      res.setHeader('content-type', 'application/json');
      res.setHeader('x-request-id', `req-${status}`);
      res.setHeader('retry-after', '17');
      res.end(JSON.stringify({ detail: `status ${status}` }));
    }, async baseUrl => {
      const value = await errorPayload(executeRequest({ method: 'GET', path: '/x/' }, config(baseUrl)));
      assert.equal(value.error, 'http_error');
      assert.equal(value.status, status);
      assert.deepEqual(value.details, { detail: `status ${status}` });
      assert.equal(value.requestId, `req-${status}`);
      assert.equal(value.retryAfter, '17');
      assert.equal(requests, 1, 'client must not retry');
    });
  });
}

test('non-JSON success is a protocol error; non-JSON HTTP failure remains actionable', async () => {
  await withServer((req, res) => {
    res.statusCode = req.url === '/ok' ? 200 : 502;
    res.end('upstream is not JSON');
  }, async baseUrl => {
    const ok = await errorPayload(executeRequest({ method: 'GET', path: '/ok' }, config(baseUrl)));
    assert.equal(ok.error, 'protocol_error');
    const bad = await errorPayload(executeRequest({ method: 'GET', path: '/bad' }, config(baseUrl)));
    assert.equal(bad.error, 'http_error');
    assert.equal(bad.details.text, 'upstream is not JSON');
  });
});

test('timeouts are network errors and do not expose the API key', async () => {
  await withServer((_req, res) => {
    setTimeout(() => { res.end('{}'); }, 100);
  }, async baseUrl => {
    const value = await errorPayload(executeRequest({ method: 'GET', path: '/slow' }, config(baseUrl, 10)));
    assert.equal(value.error, 'network_error');
    assert.match(value.message, /timed out/);
    assert.doesNotMatch(JSON.stringify(value), new RegExp(fakeKey));
  });
});

test('server error bodies are recursively redacted', async () => {
  await withServer((_req, res) => {
    res.statusCode = 400;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ detail: `echo ${fakeKey}`, nested: { header: `X-API-Key: ${fakeKey}` } }));
  }, async baseUrl => {
    const value = await errorPayload(executeRequest({ method: 'GET', path: '/echo' }, config(baseUrl)));
    const text = JSON.stringify(value);
    assert.doesNotMatch(text, new RegExp(fakeKey));
    assert.match(text, /REDACTED/);
  });
});

test('server error strings remain bounded', async () => {
  await withServer((_req, res) => {
    res.statusCode = 400;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ detail: 'x'.repeat(5_000) }));
  }, async baseUrl => {
    const value = await errorPayload(executeRequest({ method: 'GET', path: '/long-error' }, config(baseUrl)));
    assert.equal(value.details.detail.length, 2_000);
  });
});

test('successful bodies cannot echo the configured API key', async () => {
  await withServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ note: `unexpected ${fakeKey}` }));
  }, async baseUrl => {
    const value = await executeRequest({ method: 'GET', path: '/echo' }, config(baseUrl));
    assert.doesNotMatch(JSON.stringify(value), new RegExp(fakeKey));
    assert.match(value.note, /REDACTED/);
  });
});

test('successful bodies preserve strings longer than the error text limit while redacting secrets', async () => {
  const prefix = 'x'.repeat(5_000);
  await withServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ description_html: `${prefix} ${fakeKey}` }));
  }, async baseUrl => {
    const value = await executeRequest({ method: 'GET', path: '/long' }, config(baseUrl));
    assert.equal(value.description_html, `${prefix} [REDACTED]`);
    assert.ok(value.description_html.length > 2_000);
  });
});

test('the request timeout remains active while reading the response body', async () => {
  await withServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.write('{"pending":');
    setTimeout(() => res.end('true}'), 100);
  }, async baseUrl => {
    const value = await errorPayload(executeRequest({ method: 'GET', path: '/slow-body' }, config(baseUrl, 10)));
    assert.equal(value.error, 'network_error');
    assert.match(value.message, /timed out/);
  });
});

test('transport failures are sanitized network errors', async () => {
  const failingFetch = async () => { throw new Error(`connect failed using ${fakeKey}`); };
  const value = await errorPayload(executeRequest({ method: 'GET', path: '/x' }, config('https://example.test'), failingFetch));
  assert.equal(value.error, 'network_error');
  assert.doesNotMatch(JSON.stringify(value), new RegExp(fakeKey));
});
