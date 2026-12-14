// GET /v1/prices (PRINCIPLES.md §4.1.6, §4.2.4): the live, machine-readable price list, generated
// from the cost model and labeled with the operator and platform, with each SKU's cost and margin.
import { generatePrices } from './generate.js';
import { SKUS } from './skus.js';

/** The generated price table as JSON, cacheable and readable from any origin. */
export function handlePrices() {
  return Response.json(generatePrices(SKUS), {
    headers: { 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*' },
  });
}
