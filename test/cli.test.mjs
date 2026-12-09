import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../ledger.mjs', import.meta.url));
const demo = fileURLToPath(new URL('../fixtures/demo.json', import.meta.url));
const run = (file, strict = true) => spawnSync(process.execPath, [cli, file, ...(strict ? ['--strict'] : [])], { encoding: 'utf8' });
function fixture(events, cb, strict = true) {
    const dir = mkdtempSync(join(tmpdir(), 'feedback-ledger-test-'));
    try {
        const file = join(dir, 'input.json');
        writeFileSync(file, Buffer.isBuffer(events) ? events : JSON.stringify({events}));
        cb(run(file, strict));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}
const e = (id, type, revision = 1, fields = {}) => ({ id, feedback:'F', type, revision, ...fields });
const submit = e('a', 'submit');
const dec = decision => ({ decision });
const report = ({stdout}) => JSON.parse(stdout);
const kinds = r => report(r).findings.map(f => f.kind);

test('demo records exact kinds and keeps the first response in a contradiction', () => {
    const r = run(demo);
    assert.equal(r.status, 1);
    assert.deepEqual(kinds(r), ['stale_response', 'duplicate_reply', 'contradictory_reply',
        'missing_acknowledgment', 'superseded_response', 'missing_response']);
    assert.equal(report(r).feedback[0].effectiveResponse.id, 'e4');
    assert.equal(report(r).feedback[2].effectiveResponse.id, 'e12');
});
test('complete open revision and chained amendment pass strict', () => fixture([
    submit, e('b','acknowledge'), e('c','respond',1,dec('needs-info')),
    e('d','amend',1,{decision:'accepted',replaces:'c'}),
    e('e','amend',1,{decision:'declined',replaces:'d'})
], r => {
    assert.equal(r.status, 0);
    assert.deepEqual(kinds(r), []);
    assert.equal(report(r).feedback[0].effectiveResponse.decision,'declined');
}));
test('amendments require one exact effective predecessor', () => fixture([
    submit, e('b','acknowledge'), e('c','respond',1,dec('accepted')),
    e('d','amend',1,{decision:'declined',replaces:'wrong'})
], r => {
    assert.equal(r.status, 1);
    assert.deepEqual(kinds(r), ['invalid_amendment']);
    assert.equal(report(r).findings[0].expectedResponse,'c');
    assert.equal(report(r).feedback[0].effectiveResponse.decision,'accepted');
}));
test('withdrawal suspends obligations and rejects late events', () => fixture([
    submit, e('b','withdraw'), e('c','respond',1,dec('declined'))
], r => {
    assert.deepEqual(kinds(r), ['event_after_withdrawal']);
    assert.equal(report(r).feedback[0].open, false);
    assert.equal(report(r).feedback[0].effectiveResponse, null);
}));
test('revision resets acknowledgment and ignores wrong-revision entries', () => fixture([
    submit, e('b','acknowledge'), e('c','revise',2), e('d','acknowledge',1),
    e('e','respond',2,dec('accepted'))
], r => {
    assert.deepEqual(kinds(r), ['revision_mismatch','missing_acknowledgment']);
    assert.equal(report(r).feedback[0].revision,2);
}));
test('invalid lifecycle and orphan events do not create fake state', () => fixture([
    e('z','acknowledge'), submit, e('b','reopen',2), e('c','revise',4), e('d','withdraw')
], r => {
    assert.deepEqual(kinds(r), ['missing_submission','invalid_transition','invalid_transition']);
    assert.equal(report(r).feedback[0].revision,1);
}));
test('reused IDs and duplicate acknowledgments are distinct', () => fixture([
    submit, e('b','acknowledge'), e('b','withdraw'), e('c','acknowledge'),e('d','respond',1,dec('declined'))
], r => {
    assert.deepEqual(kinds(r), ['reused_event_id','duplicate_acknowledgment']);
    assert.equal(report(r).feedback[0].open,true);
}));
test('malformed fields, malformed JSON and invalid UTF-8 fail without partial reports', () => {
    for (const input of [[submit, e('b','respond',1,dec('maybe'))], Buffer.from('{'), Buffer.from([0xff])]) {
        fixture(input, r => {
            assert.equal(r.status,2);
            assert.equal(r.stdout,'');
            assert.match(r.stderr,/^ledger:/);
        });
    }
});
test('non-strict runs return 0 even with findings', () => fixture([submit], r => {
    assert.equal(r.status,0);
    assert.deepEqual(kinds(r), ['missing_acknowledgment', 'missing_response']);
}, false));
