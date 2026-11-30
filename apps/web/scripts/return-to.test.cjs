const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');
function load(relative) {
  const filename = path.resolve(__dirname, '../app', relative);
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const localRequire = (name) => {
    if (name === '../leads/lead-query') return load('leads/lead-query.ts');
    throw new Error(`Unexpected dependency: ${name}`);
  };
  vm.runInNewContext(code, { exports, require: localRequire, URL, URLSearchParams }, { filename });
  return exports;
}
const { sanitizeAppReturnTo, loginHref } = load('lib/return-to.ts');
const { parseLeadViewQuery, buildLeadExportHref, sanitizeLeadReturnTo } = load('leads/lead-query.ts');
const origin = 'https://panel.example.test';
test('login retains submission and commission workspace context', () => {
  for (const target of ['/submissions/11111111-1111-4111-8111-111111111111', '/tools/commission-comparison', '/tools/oc-policy-verification?step=results']) {
    assert.equal(sanitizeAppReturnTo(target, origin), target);
    assert.equal(loginHref(target, origin), '/?returnTo=' + encodeURIComponent(target));
  }
});
test('login rejects external, unregistered and nested redirect targets', () => {
  for (const target of ['https://evil.test/', '//evil.test/', '/\\evil.test/', '/tools/unknown', '/submissions/not-a-uuid', '/dashboard?returnTo=//evil.test/']) {
    assert.equal(sanitizeAppReturnTo(target, origin), null, target);
    assert.equal(loginHref(target, origin), '/');
  }
});
test('phone filter survives lead navigation, login and export', () => {
  for (const filter of ['any', 'mobile', 'phone', 'none']) {
    const target = `/my-results?scope=mine&phoneFilter=${filter}&page=2`;
    const query = parseLeadViewQuery(new URL(target, origin).search, 'mine');
    assert.equal(query.phoneFilter, filter);
    assert.equal(sanitizeLeadReturnTo(target), target);
    assert.equal(sanitizeAppReturnTo(target, origin), target);
    assert.equal(buildLeadExportHref(query), `/api/leads/export?scope=mine&phoneFilter=${filter}`);
  }
  assert.throws(() => parseLeadViewQuery('phoneFilter=invalid', 'mine'));
  assert.throws(() => parseLeadViewQuery('phoneFilter=any&phoneFilter=none', 'mine'));
});
