import test from 'node:test';
import assert from 'node:assert/strict';
import { parseConfig } from '../src/config.ts';
import { loadPort } from '../src/app.ts';

test('parseConfig 解析键值，忽略空行和注释', (t, done) => {
  parseConfig('a=1\n\n# c\nb = 2', (err, cfg) => {
    assert.equal(err, null);
    assert.deepEqual(cfg, { a: '1', b: '2' });
    done();
  });
});

test('parseConfig 遇到无效行返回错误', (t, done) => {
  parseConfig('oops', (err) => {
    assert.match(String(err?.message), /无效行：oops/);
    done();
  });
});

test('loadPort 读取 PORT', (t, done) => {
  loadPort('PORT=8080', (err, port) => {
    assert.equal(err, null);
    assert.equal(port, 8080);
    done();
  });
});
