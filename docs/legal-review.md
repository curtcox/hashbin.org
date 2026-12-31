# Legal Pages: Review Checklist

`frontend/terms.html` and `frontend/privacy.html` are written from this repo's decisions and code,
with the entity, address, contact, age, venue, liability cap and refunds the owner approved for
devicebasedauth.org on 2026-12-30. They aren't legal advice; the owner decided against a lawyer's
review (task L5), read both pages and approved publishing them on 2026-12-31. `frontend/dmca.html` stays a **draft** until the designated agent is registered (L7).

## Placeholders

| Placeholder | Pages |
|-------------|-------|
| `[EFFECTIVE DATE]`, `[DATE]` | DMCA |
| `[LEGAL ENTITY NAME]`, `[POSTAL ADDRESS]`, `[NUMBER, e.g. 3]`, `[PERIOD, e.g. 12 months]` | DMCA |
| `[AGENT NAME]`, `[PHONE]`, `[DMCA EMAIL]`, `[REGISTRATION NUMBER]` | DMCA §4 |

## Policy choices, as the pages now state them

1. **Unspent money is refundable, spent money is not** (Terms §3, §7). It is kept in tally, so
   deleting a HashBin account doesn't touch it. The owner withdraws the allowance and asks for a
   refund, which the operator makes to the original card.
2. **Alias sale proceeds are credit that is never paid out** (Terms, Aliases).
3. **Unused balance doesn't expire.** Some jurisdictions regulate stored-value balances.
4. **Reporter contact visibility.** Decided 2026-10-07: shown to every signed-in user and to
   admins, not to anonymous visitors (Privacy §3, DMCA §1).
5. **Copyright reports never expire.** Decided 2026-10-28 (S19): content stays blocked until an admin
   decides, or until a recorded counter-notice restores it 12 weekdays later (inside the 10–14
   business-day window) unless the reporter reports a court action. Upheld content can't be restored
   or re-uploaded (DMCA §3). Open question for the owner: whether deleting rather than only
   blocking upheld copyright content loses § 512(g) protection.
6. **Repeat infringers: 3 upheld removals in 365 days** (DMCA §5), the code defaults
   (`REPEAT_INFRINGER_*` in `src/api/admin-disputes.js`). Keep the page and the constants in sync.
   Closing the account is still a manual admin step.
7. **CSAM reporting** (Terms §5, Privacy §3, `take-it-down.html` §5): U.S. providers must
   report apparent CSAM to NCMEC (18 U.S.C. § 2258A). Set up a NCMEC CyberTipline account and an internal procedure.
8. **Intimate image removal process** (`frontend/take-it-down.html`, Terms §6, Privacy §3):
   written for the TAKE IT DOWN Act (removal duty in force since 2026-05-19).
   Valid reports block the content immediately and are decided within 48 hours; reports are
   private and never expire. The owner confirms the wording with `^legal-approve`.

## Ops steps outside the repo

- Register the DMCA designated agent with the U.S. Copyright Office (online directory; renew
  every 3 years) and put the registration number on `dmca.html`.
- Make sure the contact mailboxes above exist and are monitored.
