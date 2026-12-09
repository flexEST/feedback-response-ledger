# Feedback Response Ledger

Catch gaps before publishing a feedback response summary. This offline CLI replays structured feedback events in export order, distinguishes a valid amended decision from an unexplained contradiction, and reports whether each open revision has both an acknowledgment and a current response. It never sends messages or modifies input.

## Try it

Requires Node.js 20 or later. No dependencies.

```sh
node ledger.mjs fixtures/demo.json --strict
node --test
```

The synthetic demo accepts a properly linked amendment for F-101. F-102 reopens but gets a reply to its old revision; the active revision still lacks a reply and acknowledgment. F-103 logs both a duplicate and a contradictory reply. The structured report is printed even with intentional exit 1.

## Export contract

Use UTF-8 JSON, a root object with an `events` array in authoritative processing order, and no duplicate object keys. Do not include feedback text, names, or contact details. Event IDs and feedback IDs are opaque, case-sensitive ASCII tokens (1–64 characters, with dot, dash and underscore allowed after the first alphanumeric). Each event has `id`, `feedback`, `type`, and an integer `revision` from 1 to 10,000. No times are guessed and no entries are reordered.

| Type | Rule |
| --- | --- |
| `submit` | Initialize an item open at revision 1. |
| `revise` | Increment an open item's revision by one. Its prior acknowledgment and response no longer satisfy the new revision. |
| `withdraw` | Close the current revision. No outstanding acknowledgment or response is required while closed. |
| `reopen` | Increment a closed item's revision by one and open it again. |
| `acknowledge` | Record explicit receipt of the open revision. A reply does not imply this. |
| `respond` | Give a first decision for the open revision. Add `decision`: `accepted`, `declined`, or `needs-info`. |
| `amend` | Change a decision explicitly. Add `decision` and `replaces`, the ID of the currently effective response for this revision. |

The JSON output lists each item and its currently effective response, if any. Findings provide an implicated event ID, or null for an outstanding obligation, plus revision or replacement evidence where relevant. A replayed event ID, contradictory reply, invalid amendment, or impossible transition is reported and cannot alter effective state. `stale_response` is an incoming reply to an earlier revision; `superseded_response` means a formerly valid response is not enough for the current revision. An open revision with no valid response is incomplete even if it once had a valid one. A closed item is listed but is not evaluated for open obligations.

Input is capped at 2 MiB and 10,000 events. Exit 0: valid report, including findings without `--strict`. Exit 1: findings in strict mode. Exit 2: input or usage error, no partial JSON. MIT licensed.
