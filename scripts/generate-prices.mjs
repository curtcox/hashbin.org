#!/usr/bin/env node
// Writes docs/business/prices.md, the price table generated from src/utils/cost-policy.js
// (PRINCIPLES.md §4.2.3). src/pricing/generate.test.js fails if the file drifts or a price is
// below the floor. Run: npm run prices
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderPriceReport } from '../src/pricing/report.js';

const target = fileURLToPath(new URL('../docs/business/prices.md', import.meta.url));
writeFileSync(target, renderPriceReport());
console.log(`Wrote ${target}`);
