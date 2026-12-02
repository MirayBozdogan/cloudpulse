import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { validateUrl, checkWebsite, publicLookup, handler, createHandler, buildCheckItem } from './index.mjs';

test('rejects private literals, alternate IP spelling, credentials and custom ports', () => {
  for (const value of ['http://127.1', 'http://2130706433', 'http://0x7f000001', 'http://[::1]', 'http://169.254.169.254/', 'http://localhost', 'http://host.internal', 'https://user:pass@example.com', 'https://example.com:444', 'file:///etc/passwd']) {
    assert.throws(() => validateUrl(value), value);
  }
  assert.equal(validateUrl('https://example.com/#fragment').href, 'https://example.com/');
});

test('connection-time DNS guard rejects loopback hostname', async () => {
  await new Promise((resolve) => publicLookup('localhost', {}, (error) => { assert(error); resolve(); }));
});

function fakeRequests(responses, calls) {
  return (url, options, callback) => {
    calls.push({ url: url.href, options });
    const req = new EventEmitter();
    req.end = () => { const next = responses.shift(); callback({statusCode: next.code, headers: {location: next.location}, destroy() {}}); };
    return req;
  };
}

test('follows relative redirects with guarded lookup on every request', async () => {
  const calls = [];
  const request = fakeRequests([{code:302,location:'/health'}, {code:204}], calls);
  assert.equal(await checkWebsite('https://example.com', {requestHttps:request}),204);
  assert.equal(calls[1].url,'https://example.com/health');
  assert(calls.every(({options})=>options.lookup===publicLookup && options.agent===false && options.method==='HEAD'));
});

test('blocks private redirects before connecting and bounds redirect loops', async () => {
  const calls=[];
  await assert.rejects(checkWebsite('https://example.com', {requestHttps:fakeRequests([{code:302,location:'http://127.0.0.1'}],calls)}));
  assert.equal(calls.length,1);
  const loops=[];
  await assert.rejects(checkWebsite('https://example.com', {requestHttps:fakeRequests(Array(4).fill({code:302,location:'/again'}),loops)}),/Too many redirects/);
  assert.equal(loops.length,4);
});

test('invalid URL returns JSON 400 without performing a request', async () => {
  const result=await handler({queryStringParameters:{url:'http://127.0.0.1'}});
  assert.equal(result.statusCode,400);
  assert(JSON.parse(result.body).error);
});


test('persists successful, HTTP error and unreachable results before responding', async () => {
  for (const code of [200, 503, null]) {
    const saved = [];
    const run = createHandler({
      check: async () => { if (code === null) throw new Error('timeout'); return code; },
      save: async (result) => { saved.push(result); return 'unique-check-id'; },
    });
    const response = await run({queryStringParameters:{url:'https://example.com/'}});
    const body = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].statusCode, code);
    assert.equal(body.historySaved, true);
    assert.equal(body.checkId, 'unique-check-id');
    assert.equal(body.status, code === null ? 'Unreachable' : code === 200 ? 'Operational' : 'HTTP error');
  }
});

test('storage failure preserves the measurement and reports failure', async () => {
  const run = createHandler({check: async()=>200, save: async()=>{throw new Error('denied');}});
  const response = await run();
  const body = JSON.parse(response.body);
  assert.equal(response.statusCode, 503);
  assert.equal(body.status, 'Operational');
  assert.equal(body.historySaved, false);
});

test('invalid addresses never write history', async () => {
  let writes = 0;
  const run = createHandler({save: async()=>{writes++;}});
  assert.equal((await run({queryStringParameters:{url:'http://127.0.0.1'}})).statusCode,400);
  assert.equal(writes,0);
});

test('history reads only the requested URL without checking or writing', async () => {
  let queried;
  const run = createHandler({check:async()=>{throw new Error('must not check');},save:async()=>{throw new Error('must not write');},history:async(url)=>{queried=url;return [{status:'Operational'}];}});
  const response=await run({queryStringParameters:{action:'history',url:'https://example.com/'}});
  assert.equal(response.statusCode,200);
  assert.equal(queried,'https://example.com/');
  assert.equal(JSON.parse(response.body).items.length,1);
});

test('history failure returns a retryable error, not an empty history', async () => {
  const run=createHandler({history:async()=>{throw new Error('denied');}});
  const response=await run({queryStringParameters:{action:'history'}});
  assert.equal(response.statusCode,503);
  assert.match(JSON.parse(response.body).error,/retry/i);
});

test('unknown actions are rejected without writes', async () => {
  const run=createHandler({save:async()=>{throw new Error('must not write');}});
  assert.equal((await run({queryStringParameters:{action:'delete'}})).statusCode,400);
});

test('check items expire 30 days after the check', () => {
  const item = buildCheckItem(
    { url: 'https://example.com/', status: 'Operational', statusCode: 200,
      responseTimeMs: 90, checkedAt: '2026-12-01T00:00:00.000Z' },
    'id',
  );
  assert.equal(item.expiresAt.N, String(Date.parse('2026-12-31T00:00:00.000Z') / 1000));
});
