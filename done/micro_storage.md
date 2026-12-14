# Generated storage, alias and download prices; µ$ records (^micro-storage)

PRINCIPLES.md §4.2.3a. Status: **done 2026-12-14.** The owner chose option 2 (keep prices, µ$
units) with storage at **$0.03 per decimal GB**, as advertised. The quote below also found that
the code had been charging $0.03 per GiB (30,000 µ$/GiB-month, below the 1.5× floor) while the
site said per GB; it now charges per GB (32,212 µ$/GiB-month), so large files cost about 7% more
than before and small files less (whole-µ$ rounding instead of whole cents).

Built: `calculateRetentionMicrodollars()` in `src/utils/pricing.js`; upload, extension and
upload-in-parts debits and refunds send `amount_microdollars`; retention payments and
transactions record `amount_microdollars` beside `amount_cents`; the web estimates and pricing
page use decimal GB and show µ$. Tests: `src/utils/pricing.test.js`, `src/api/micro-storage.test.js`.

## Quote (live `GET /v1/prices`, 2026-12-14)

Generated = the floor price `floorPrice()` in `src/pricing/generate.js` (price × 0.92 ≥ 1.5 × cost).

| SKU | Worst-case cost | Live price | Generated | Change | Set in |
|-----|----------------:|-----------:|----------:|-------:|--------|
| `storage_gib_month` | 18,769 µ$ | 32,212 µ$ ($0.03/GB-month; was really charged 30,000) | 30,602 µ$ | −5.0% | `BASE_RATE_PER_GB_PER_MONTH` |
| `storage_minimum` | 6,133 µ$ | 10,000 µ$ (1¢) | 9,999 µ$ | −1 µ$ | whole-cent rounding in `calculateRetentionCost` |
| `personal_alias_month` | 4,700 µ$ | 10,000 µ$ (1¢) | 7,663 µ$ | −23% | `PERSONAL_ALIAS_MONTHLY_CENTS` |
| `global_alias_year` | 56,152 µ$ | 1,000,000 µ$ ($1) | 91,553 µ$ | keep | abuse deterrent (docs/business/prices.md) |
| `alias_sale_fee_minimum` | 454 µ$ | 100,000 µ$ (10¢) | 741 µ$ | keep | abuse deterrent |
| `identified_download` | 1.34 µ$ | 3 µ$ | 3 µ$ | none | already generated |
| `bandwidth_request` | 1.24 µ$ | 3 µ$ | 3 µ$ | none | already generated |
| `funded_lease_minimum` | 78.5 µ$ | 128.06 µ$ | 129 µ$ | none | already generated (`MIN_LEASE_CHARGE_UC`) |

A second, larger effect: retention is rounded **up to a whole cent per upload or extension**
today. Charging in µ$ rounds up to a whole µ$ instead, so a file whose retention costs 1.2¢ would
pay 1.2¢, not 2¢. Small files (most uploads) are dominated by this rounding, not by the rate.

## Options for the owner

1. **Adopt generated prices:** storage at 30,602 µ$/GiB-month rounded to whole µ$, personal
   aliases at 7,663 µ$/month, global alias and sale fee unchanged as listed deterrents.
2. **Keep today's prices, change units only:** store and charge µ$, keep $0.03/GB-month and
   1¢/month personal aliases (both in band), keep the 1¢ per-upload minimum.
3. A mix: for example, generated storage rate with the 1¢ minimum kept.

## Steps once decided

1. Make `storage_gib_month`, `storage_minimum` and `personal_alias_month` charge their SKU price
   (`PRICE_MICRODOLLARS`) instead of the `src/utils/pricing.js` constants; debits send
   `amount_microdollars`. Update the retention quote API, SDK quote helpers, docs and
   `docs/business/prices.md` (`npm run prices`).
2. Store `*_microdollars` beside `*_cents` in payment records, transactions, retention payments
   and alias receipts for new writes; readers prefer µ$ and derive it from cents for old records.
   No rewrite of stored history is needed.
3. Remove the §4.2.3a deviation from AGENTS.md and tick `^micro-storage`.

Done means: every live price is `PRICE_MICRODOLLARS.<sku>`, new records carry µ$, and the
generator test checks no hand-set price.
