// Renders GET /v1/books (src/api/books.js) as a table. Every value goes in through textContent.
const dollars = cents => `${cents < 0 ? "−" : ""}$${(Math.abs(cents) / 100).toFixed(2)}`;

function cell(row, text) {
  const td = document.createElement('td');
  td.textContent = text;
  row.append(td);
}

async function load() {
  const body = document.getElementById('months');
  try {
    const response = await fetch('/v1/books');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const books = await response.json();
    body.replaceChildren();
    for (const month of [...books.months].reverse()) {
      const row = document.createElement('tr');
      cell(row, month.period);
      for (const value of [month.revenue_cents, month.revenue_kept_cents, month.metered_costs_cents, month.fixed_costs_cents, month.surplus_cents]) cell(row, dollars(value));
      cell(row, month.margin === null ? '—' : `${Math.round(month.margin * 100)}%`);
      body.append(row);
    }
    const notes = document.getElementById('notes');
    for (const note of books.notes || []) {
      const item = document.createElement('li');
      item.textContent = note;
      notes.append(item);
    }
  } catch (error) {
    body.replaceChildren();
    const row = document.createElement('tr');
    cell(row, `The books could not be loaded (${error.message}).`);
    row.firstChild.colSpan = 7;
    body.append(row);
  }
}

load();
