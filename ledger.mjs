import fs from 'node:fs';

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const statuses = new Set(['accepted', 'declined', 'needs-info']);
const isId = x => typeof x === 'string' && idPattern.test(x);
const revision = x => Number.isInteger(x) && x > 0 && x <= 10_000;
const require = (condition, reason) => { if (!condition) throw Error(reason); };
const fields = { submit: ['revision'], revise: ['revision'], withdraw: ['revision'],
    reopen: ['revision'], acknowledge: ['revision'], respond: ['revision', 'decision'],
    amend: ['revision', 'decision', 'replaces'] };

function audit(input) {
    require(input && typeof input === 'object' && Array.isArray(input.events), 'events array required');
    require(input.events.length <= 10_000, 'too many events');
    const topicMap = new Map(), events = new Set(), findings = [];
    const note = (feedback, kind, event, detail = {}) => findings.push({ feedback, kind, event, ...detail });
    for (const [i, e] of input.events.entries()) {
        const where = 'event ' + (i + 1);
        require(e && typeof e === 'object' && isId(e.id) && isId(e.feedback) &&
            typeof e.type === 'string' && Object.hasOwn(fields, e.type), where + ': invalid identity or type');
        const keys = ['id', 'feedback', 'type', ...fields[e.type]];
        require(keys.every(k => Object.hasOwn(e, k)) && Object.keys(e).length === keys.length &&
            revision(e.revision), where + ': invalid fields or revision');
        require(!('decision' in e) || statuses.has(e.decision), where + ': invalid decision');
        require(!('replaces' in e) || isId(e.replaces), where + ': invalid replacement ID');
        const f = e.feedback;
        if (events.has(e.id)) { note(f, 'reused_event_id', e.id); continue; }
        events.add(e.id);
        let current = topicMap.get(f);
        if (!current) {
            if (e.type !== 'submit' || e.revision !== 1) { note(f, 'missing_submission', e.id); continue; }
            current = { revision: 1, open: true, acknowledged: false, response: null };
            topicMap.set(f, current);
            continue;
        }
        const startRevision = () => {
            current.revision = e.revision;
            current.open = true;
            current.acknowledged = false;
        };
        if (e.type === 'revise' || e.type === 'reopen') {
            if (current.open !== (e.type === 'revise') || e.revision !== current.revision + 1) {
                note(f, 'invalid_transition', e.id, { expectedRevision: current.revision + 1 });
            } else { startRevision(); }
            continue;
        }
        if (e.type === 'submit') { note(f, 'invalid_transition', e.id); continue; }
        if (e.revision !== current.revision) {
            const kind = (e.type === 'respond' || e.type === 'amend') && e.revision < current.revision ?
                'stale_response' : 'revision_mismatch';
            note(f, kind, e.id, { expectedRevision: current.revision, actualRevision: e.revision });
            continue;
        }
        if (!current.open) { note(f, 'event_after_withdrawal', e.id); continue; }
        if (e.type === 'withdraw') { current.open = false; continue; }
        if (e.type === 'acknowledge') {
            if (current.acknowledged) note(f, 'duplicate_acknowledgment', e.id);
            current.acknowledged = true;
            continue;
        }
        const prior = current.response;
        if (e.type === 'amend') {
            if (!prior || prior.id !== e.replaces || prior.revision !== e.revision) {
                note(f, 'invalid_amendment', e.id, { expectedResponse: prior?.revision === e.revision ? prior.id : null });
                continue;
            }
        } else if (prior?.revision === e.revision) {
            note(f, prior.decision === e.decision ? 'duplicate_reply' : 'contradictory_reply',
                e.id, { effectiveResponse: prior.id });
            continue;
        }
        current.response = { id: e.id, decision: e.decision, revision: e.revision };
    }
    const feedback = [...topicMap].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([id, f]) => {
        const effectiveResponse = f.open && f.response?.revision === f.revision ? f.response : null;
        if (f.open && !f.acknowledged) note(id, 'missing_acknowledgment', null, { revision: f.revision });
        if (f.open && !effectiveResponse) {
            if (f.response && f.response.revision !== f.revision)
                note(id, 'superseded_response', f.response.id, { revision: f.revision, responseRevision: f.response.revision });
            note(id, 'missing_response', null, { revision: f.revision });
        }
        return { id, revision: f.revision, open: f.open, acknowledged: f.acknowledged, effectiveResponse };
    });
    return { feedback, findings };
}

try {
    const args = process.argv.slice(2);
    require(args.length === 1 || (args.length === 2 && args[1] === '--strict'), 'usage: node ledger.mjs INPUT.json [--strict]');
    const fd = fs.openSync(args[0], 'r');
    let input;
    try {
        const max = 2 * 1024 * 1024;
        const st = fs.fstatSync(fd);
        require(st.isFile() && st.size <= max, 'input must be a regular file of at most 2 MiB');
        const buf = Buffer.alloc(max + 1);
        let len = 0, got = 0;
        while (len < buf.length && (got = fs.readSync(fd, buf, len, buf.length - len)) > 0) len += got;
        require(len <= max, 'input exceeds 2 MiB');
        input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, len)));
    } finally { fs.closeSync(fd); }
    const result = audit(input);
    console.log(JSON.stringify(result, null, 2));
    if (args[1] === '--strict' && result.findings.length) process.exitCode = 1;
} catch (err) {
    console.error('ledger:', err.message);
    process.exitCode = 2;
}
