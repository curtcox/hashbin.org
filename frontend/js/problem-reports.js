/**
 * "Report a problem": what this page did, kept in memory, and sent to HashBin's operator only when
 * the person has read it and presses Send (SubEtha's client, pinned by hash).
 *
 * HashBin handles money and content that isn't published yet, so the client's own removal of secrets
 * isn't enough. A request is kept as the API's own words of its path, its status and error code; an
 * error as its type and where it happened. File names, content ids (a short file's id is its content),
 * alias names, amounts and account ids never get in, unless the person writes them in the note.
 */
import { Reporter, offerReport, openReportDialog, watchErrors } from './subetha-reports.js';
import { getAppConfig } from './utils.js';

/** The words of HashBin's own paths. Anything else in a path names a person's things. */
export const WORDS = new Set(`abort accept account accounts acknowledge actions activate admin alerts alias aliases api api-keys api-keys-create
  api-keys-detail apikeys app appeal apps assign audit-log auth authorizations authorize availability backups balance books
  budget bulk buy by-service calculate callback check cid circle claim complete config content cost-safety costs credentials
  dashboard dba decline delete deletions deposit detail dev-deposit developers devicebasedauth.json dispute-messages disputes
  dmca docs domain-proof donate download-budget downloads dpop-nonce events exists export extend file files financial finish
  github google grants health history imports index info invites joined jwks.json keys leaked-keys link listing living logout
  mcp members messages microsoft move notes oauth oauth-protected-resource offers operations origins parts payments personal
  prepare prices privacy profitability provenance public public-records publish publish-back purchase rate-limit reclaim record
  refresh renew repeat-infringers resolve restore retrieve review revoke run safety scan session sessions settings sign
  sign-in-methods signin sitemap start stats steps submit summary suppliers suspend sync syncs take-it-down terms test token
  transactions upload uploads user users v1 value view warnings`.split(/\s+/));
export const ownPath = path => path.split('/').map(part => !part || WORDS.has(part.replace(/\.html$/, '')) ? part : '*').join('/');

const CODE = /^[a-z][a-z_]{0,59}$/i;
const REMOVED = '[removed]';
/** Errors the browser raises, whose messages are about code. HashBin's own messages may quote a server or a file. */
const ENGINE = new Set(['TypeError', 'ReferenceError', 'RangeError']);
/** A stack frame ends in a place in a script: Chrome's `at f (url:1:2)`, or Firefox's and Safari's `f@url:1:2`. */
const FRAME = /^\s*(?:at (?:[\w$.<> ]+ \()?|[\w$./<>*]*@)https?:\/\/[^\s?#()]+:\d+:\d+\)?$/;
const SIGN_IN = '/api/auth/dba/signin/';

const code = value => typeof value === 'string' && CODE.test(value) ? value : undefined;
const frames = stack => typeof stack === 'string' ? stack.split('\n').filter(line => FRAME.test(line)).join('\n') : '';

/** A browser error's message without numbers, quotations, or what is typed in or shown on the page. */
function cleanMessage(error, shown) {
  if (!ENGINE.has(error?.name)) return '';
  let text = String(error.message);
  for (const value of shown) if (value.length >= 3) text = text.replaceAll(value, REMOVED);
  // From the first quote to the last, so that quotes inside can't end it early; the apostrophe in "can't" isn't one.
  for (const quoted of [/"(.*)"/gs, /“(.*)”/gs, /`(.*)`/gs, /‘(.*)’/gs, /(?<!\w)'(.*)'/gs]) {
    text = text.replace(quoted, (all, inner) => /^[A-Za-z_$]{1,40}$/.test(inner) ? all : REMOVED);
  }
  return text.replace(/[$€£¥]?\s?\d[\d.,]*/g, ` ${REMOVED}`);
}

/**
 * What the person typed, chose or is being shown: file names, documents, ids and amounts.
 * @yields {string}
 */
function* onPage(doc) {
  for (const field of doc.querySelectorAll('input:not([type=file]), textarea')) yield field.value.trim();
  for (const cell of doc.querySelectorAll('pre, code, strong, td, dd, .user-name, .balance-amount')) yield cell.textContent.trim();
}

export function createReports({ page = globalThis.window, options = {} } = {}) {
  const doc = page?.document;
  const reporter = new Reporter({ app: 'HashBin', page: () => ownPath(page?.location?.pathname ?? '/'), ...options });
  const dialog = { readers: 'the people who run HashBin', days: 30 };
  let ready = Promise.resolve(false);
  // Something can fail before the page has learned where reports go.
  const offer = () => void ready.then(on => { if (on) offerReport(reporter, dialog); });
  const keep = error => reporter.error({
    name: code(error?.name) ?? 'Error', message: cleanMessage(error, doc ? onPage(doc) : []), stack: frames(error?.stack)
  });

  /** Records how each request to this site ended, and offers a report when the site itself failed. */
  function watchFetch(plain) {
    return async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), page.location.href);
      if (url.origin !== page.location.origin) return plain(input, init);
      const seen = { method: init?.method ?? (input instanceof Request ? input.method : 'GET'), url: ownPath(url.pathname) };
      let response;
      try { response = await plain(input, init); } catch (error) {
        reporter.request({ ...seen, code: code(error?.name) });
        if (error?.name !== 'AbortError') offer();
        throw error;
      }
      const answer = response.ok ? null : await response.clone().json().catch(() => null);
      reporter.request({ ...seen, status: response.status, code: code(answer?.code) ?? code(answer?.error), requestId: response.headers.get('cf-ray') });
      if (response.status >= 500 || (!response.ok && url.pathname.startsWith(SIGN_IN))) offer();
      return response;
    };
  }

  function showButton() {
    const button = Object.assign(doc.createElement('button'), { id: 'report-problem', type: 'button', className: 'btn btn-secondary', textContent: 'Report a problem' });
    button.addEventListener('click', () => openReportDialog(reporter, dialog));
    const place = Object.assign(doc.createElement('p'), { className: 'report-problem' });
    place.append(button);
    (doc.querySelector('footer') ?? doc.querySelector('main') ?? doc.body).append(place);
  }

  const api = {
    /** Starts recording, once a page. The button appears when this deployment has a topic. */
    start() {
      api.start = () => {};
      page.fetch = watchFetch(page.fetch.bind(page));
      watchErrors({ error: keep }, { offer });
      ready = getAppConfig().then(config => {
        if (!api.configure(config)) return false;
        showButton();
        return true;
      });
    },
    configure({ build, problem_reports: settings }) {
      if (!settings) return false;
      dialog.days = settings.days;
      reporter.configure({ version: build, topic: settings.topic, key: settings.key });
      return reporter.enabled;
    },
    /** `what` and the details are fixed names, yes or no, and counts: never anything typed, chosen or priced. */
    step: (what, detail) => reporter.step(what, detail),
    /** An action that failed. An `expected` error is an answer the person can act on, so it brings no offer. */
    failed(doing, error) {
      reporter.step('failed', { doing, expected: Boolean(error?.expected) });
      if (error?.expected) return;
      keep(error);
      if (doc) offer();
    },
    build: note => reporter.build(note),
    send: built => reporter.send(built)
  };
  return api;
}

/** This page's recorder. */
export const reports = createReports();
