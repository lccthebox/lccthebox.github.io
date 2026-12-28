import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { checkAll, decide, lookAt, MARKER, SITES } from './core.mjs';

const site = { id: 'a', name: '가', url: 'https://a.test/', type: 'text/html' };
const down = (id, blind = false) => ({ id, name: id, url: `https://${id}.test/`, ok: false, blind, detail: '응답 코드 500' });
const up = id => ({ ...down(id), ok: true });

test('감시 목록의 번호는 겹치지 않는다', () => assert.equal(new Set(SITES.map(s => s.id)).size, SITES.length));

test('순간 실패는 문제로 보지 않고, 계속 실패하면 문제로 본다', async () => {
  let n = 0;
  const flaky = async () => ({ ok: ++n > 1, blind: false, detail: 'x' });
  const opts = { sleep: async () => {} };
  assert.equal((await checkAll([site], { ...opts, look: flaky }))[0].ok, true);
  let calls = 0;
  const dead = async () => { calls++; return { ok: false, blind: false, detail: 'x' }; };
  assert.equal((await checkAll([site], { ...opts, look: dead }))[0].ok, false);
  assert.equal(calls, 3);
});

test('이슈는 하나만 열고, 같은 문제에는 다시 알리지 않는다', () => {
  assert.equal(decide([up('a')], undefined, 'u').action, 'none');
  const first = decide([down('a'), up('b')], undefined, 'u');
  assert.equal(first.action, 'create');
  assert.ok(first.body.includes(MARKER));
  const same = decide([down('a'), up('b')], { body: first.body }, 'u');
  assert.equal(same.action, 'update');
  assert.equal(same.comment, null);
  assert.match(decide([down('a'), down('b')], { body: first.body }, 'u').comment, /새 문제: b/);
  assert.equal(decide([up('a'), up('b')], { body: first.body }, 'u').action, 'close');
});

test('나았다가 다시 고장 난 곳은 다시 알린다', () => {
  const both = decide([down('a'), down('b')], undefined, 'u');
  const oneLeft = decide([down('a'), up('b')], { body: both.body }, 'u');
  assert.match(decide([down('a'), down('b')], { body: oneLeft.body }, 'u').comment, /b/);
});

test('실제 응답을 읽어 오류·문구·차단·지연을 구분한다', async t => {
  const server = createServer((req, res) => {
    if (req.url === '/slow') return;
    if (req.url === '/blocked') res.setHeader('x-vercel-mitigated', 'challenge');
    res.writeHead({ '/500': 500, '/blocked': 403 }[req.url] ?? 200, { 'content-type': 'text/html' });
    res.end('안녕 THE BOX');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const at = (path, extra) => lookAt({ ...site, url: `http://127.0.0.1:${server.address().port}${path}`, ...extra }, 300);
  assert.equal((await at('/', { contains: 'THE BOX' })).ok, true);
  assert.match((await at('/', { contains: '없는 말' })).detail, /문구/);
  assert.match((await at('/', { minBytes: 999 })).detail, /짧음/);
  assert.match((await at('/', { header: 'content-security-policy' })).detail, /보안 헤더/);
  assert.match((await at('/', { type: 'javascript' })).detail, /형식/);
  assert.match((await at('/500')).detail, /500/);
  assert.equal((await at('/blocked')).blind, true);
  assert.match((await at('/slow')).detail, /응답 없음/);
});
