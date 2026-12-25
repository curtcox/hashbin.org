const DO_BINDINGS = '^(USER_PROFILES|CONTENT_METADATA|PAYMENT_RECORDS|DISPUTE_RECORD|DISPUTE_INDEX|ALERT_STORE|APPLICATION_REGISTRY|PLATFORM_STATS|INFRASTRUCTURE_COST|SUPPLIER_REGISTRY|ADMIN_ACTION_LOG|DELETION_RECORD|ALIAS_RECORDS|AUDIT_LOG|BACKUP_INDEX|EXPIRATION_INDEX|DBA_REVOCATIONS|DBA_LINKS|DOMAIN_PROOFS)$';

const DO_BOUNDARY_RULES = [
  {
    selector: 'CallExpression[callee.property.name="idFromName"]',
    message: 'Access Durable Objects through a client in src/durable-objects/clients/ instead of calling idFromName() directly.',
  },
  {
    selector: 'CallExpression[callee.property.name="idFromString"]',
    message: 'Access Durable Objects through a client in src/durable-objects/clients/ instead of calling idFromString() directly.',
  },
  {
    selector: 'CallExpression[callee.property.name="newUniqueId"]',
    message: 'Access Durable Objects through a client in src/durable-objects/clients/ instead of calling newUniqueId() directly.',
  },
  {
    selector: `CallExpression[callee.type="MemberExpression"][callee.property.name="get"][callee.object.property.name=/${DO_BINDINGS}/]`,
    message: 'Access Durable Objects through a client in src/durable-objects/clients/ instead of calling .get() on a DO namespace.',
  },
];

const JSON_RESPONSE_RULES = [
  {
    selector: 'NewExpression[callee.name="Response"] > CallExpression.arguments:first-child[callee.object.name="JSON"][callee.property.name="stringify"]',
    message: 'Use jsonResponse / jsonNoStore / jsonPrivate / jsonError from src/api/conventions.js (or Response.json) instead of new Response(JSON.stringify(...)).',
  },
  {
    selector: 'FunctionDeclaration[id.name=/^(json|jsonResponse|jsonNoStore|jsonPrivate|jsonError)$/]',
    message: 'Import jsonResponse / jsonNoStore / jsonPrivate / jsonError from src/api/conventions.js instead of defining a local JSON response helper.',
  },
  {
    selector: 'VariableDeclarator[id.name=/^(jsonResponse|jsonNoStore|jsonPrivate|jsonError)$/]',
    message: 'Import jsonResponse / jsonNoStore / jsonPrivate / jsonError from src/api/conventions.js instead of defining a local JSON response helper.',
  },
  {
    selector: 'VariableDeclarator[id.name="json"] :matches(CallExpression[callee.object.name="Response"][callee.property.name="json"], NewExpression[callee.name="Response"])',
    message: 'Import jsonResponse / jsonNoStore / jsonPrivate / jsonError from src/api/conventions.js instead of defining a local json() response helper.',
  },
];

const MONEY_CONSTANT_RULES = [
  {
    selector: 'VariableDeclarator[id.name=/^(MICRO_PER_CENT|MICROS_PER_CENT|MICRODOLLARS_PER_CENT|CENT_MICRODOLLARS)$/]',
    message: 'Import MICRO_PER_CENT, centsToMicrodollars, or microdollarsToCents from src/utils/money.js instead of redefining cent conversion constants.',
  },
  {
    selector: 'BinaryExpression[operator=/^[*/]$/][right.type="Literal"][right.raw=/^10_?000$/]',
    message: 'Use centsToMicrodollars / microdollarsToCents / MICRO_PER_CENT from src/utils/money.js instead of bare 10_000 arithmetic.',
  },
  {
    selector: 'BinaryExpression[operator="*"][left.type="Literal"][left.raw=/^10_?000$/]',
    message: 'Use centsToMicrodollars / MICRO_PER_CENT from src/utils/money.js instead of bare 10_000 arithmetic.',
  },
];

const PROVIDER_BOUNDARY_RULES = [
  {
    selector: 'MemberExpression[property.name=/^CLERK_(SECRET_KEY|PUBLISHABLE_KEY|WEBHOOK_SECRET)$/]',
    message: 'Read Clerk keys only inside src/providers/sign-in/.',
  },
  {
    selector: 'MemberExpression[object.name="env"][property.name=/^[A-Z_]*BUCKET$/]',
    message: 'Access R2 buckets only through contentStore(env) / backupStore(env) in src/providers/storage/.',
  },
  {
    selector: 'MemberExpression[object.property.name="env"][property.name=/^[A-Z_]*BUCKET$/]',
    message: 'Access R2 buckets only through contentStore(env) / backupStore(env) in src/providers/storage/.',
  },
];

module.exports = {
  // ESLint 8 cannot parse JSON import attributes (`import x from './y.json' with { type: 'json' }`).
  // The diagram editor is ported page code kept in step with curtcox/modl, not this repo's style.
  // src/vendor/ is third-party code copied in unchanged (its README says how to refresh it).
  ignorePatterns: ['src/app-safety.js', 'src/vendor/', 'frontend/js/dba-sdk.js', 'frontend/js/subetha-reports.js', 'workers/run-origin/src/index.js', 'frontend/sdk/v*/', 'scripts/reports/pages/diagram-oauth.js'],
  env: {
    es2022: true,
    node: true,
  },
  settings: {
    node: {
      version: '>=22.0.0',
    },
  },
  extends: [
    'eslint:recommended',
    'plugin:promise/recommended',
    'plugin:node/recommended',
    'plugin:jsdoc/recommended',
  ],
  plugins: ['security', 'no-unsanitized', 'promise', 'node', 'jsdoc'],
  // Worktrees live under .claude/worktrees/ inside the main checkout; don't merge its config too.
  root: true,
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
  },
  rules: {
    // Security rules
    'no-eval': 'error',
    'no-implied-eval': 'error',
    'no-new-func': 'error',
    'no-script-url': 'error',
    'security/detect-object-injection': 'off',
    'security/detect-non-literal-regexp': 'error',
    'security/detect-non-literal-fs-filename': 'error',
    'security/detect-eval-with-expression': 'error',
    'security/detect-no-csrf-before-method-override': 'error',
    'no-unsanitized/method': 'error',
    'no-unsanitized/property': 'error',
    'jsdoc/require-jsdoc': 'off',
    'jsdoc/require-param': 'off',
    'jsdoc/require-returns': 'off',
    'jsdoc/require-returns-description': 'off',
    // A name and type often say enough; describe the ones that need it.
    'jsdoc/require-param-description': 'off',
    'jsdoc/require-property-description': 'off',
    'jsdoc/no-undefined-types': ['error', { definedTypes: ['ArrayBufferView', 'DurableObjectState', 'DurableObjectStorage', 'HeadersInit'] }],
    'jsdoc/check-types': 'off',
    
    // The package is private, so devDependency imports are fine everywhere.
    'node/no-unpublished-import': 'off',
    'node/shebang': 'off',
    // `.then(onFulfilled, onRejected)` handles rejection; side-effect callbacks need not return.
    'promise/catch-or-return': ['error', { allowThen: true }],
    'promise/always-return': 'off',

    // General best practices
    'no-console': 'off', // Console is acceptable in Workers
    // A leading underscore marks a name kept only to leave it out of a copy or to hold its place.
    'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
  },
  overrides: [
    {
      // Static pages, the GitHub Pages helpers and the browser SDK run in browsers, not Node.
      files: ['frontend/**/*.js', 'scripts/reports/pages/**/*.js', 'scripts/owned-apps/ai-fleet-host.mjs', 'scripts/owned-apps/ai-host-handoff.mjs'],
      env: { browser: true, worker: true, node: false },
      rules: {
        'node/no-missing-import': 'off',
        'node/no-unsupported-features/es-syntax': 'off',
        // Values passed through escapeHtml (frontend/js/html.js) are safe to interpolate.
        'no-unsanitized/property': ['error', { escape: { methods: ['escapeHtml'] } }],
        'no-unsanitized/method': ['error', { escape: { methods: ['escapeHtml'] } }],
      },
    },
    {
      // Cloudflare Workers expose service-worker globals such as `caches`.
      // Boundary rules enforce DO clients, shared JSON helpers, money constants, and provider isolation.
      files: ['src/**/*.js', 'workers/**/*.js'],
      env: { serviceworker: true },
      globals: { scheduler: 'readonly' },
      rules: {
        'no-restricted-imports': ['error', {
          paths: [{ name: '@clerk/backend', message: 'Access Clerk only through src/providers/sign-in/.' }],
        }],
        'no-restricted-syntax': [
          'error',
          ...DO_BOUNDARY_RULES,
          ...JSON_RESPONSE_RULES,
          ...MONEY_CONSTANT_RULES,
          ...PROVIDER_BOUNDARY_RULES,
        ],
      },
    },
    {
      files: ['src/durable-objects/clients/**/*.js'],
      rules: {
        'no-restricted-syntax': ['error', ...JSON_RESPONSE_RULES, ...MONEY_CONSTANT_RULES, ...PROVIDER_BOUNDARY_RULES],
      },
    },
    {
      files: ['src/api/conventions.js'],
      rules: {
        'no-restricted-syntax': ['error', ...DO_BOUNDARY_RULES, ...MONEY_CONSTANT_RULES, ...PROVIDER_BOUNDARY_RULES],
      },
    },
    {
      files: ['src/utils/money.js'],
      rules: {
        'no-restricted-syntax': ['error', ...DO_BOUNDARY_RULES, ...JSON_RESPONSE_RULES, ...PROVIDER_BOUNDARY_RULES],
      },
    },
    {
      files: ['src/providers/**/*.js'],
      rules: {
        'no-restricted-imports': 'off',
        'no-restricted-syntax': ['error', ...DO_BOUNDARY_RULES, ...JSON_RESPONSE_RULES, ...MONEY_CONSTANT_RULES],
      },
    },
    {
      // Code that runs in a page: the run-origin bootstrap and Playwright `page.evaluate` bodies.
      files: ['workers/run-origin/src/bootstrap.js', 'scripts/measure-hosted-run-origin.mjs'],
      env: { browser: true },
    },
    {
      // Deployed as it stands, so it carries no inline comment: the promise's rejection is handled there.
      files: ['scripts/owned-apps/ai-fleet-host.mjs'],
      rules: { 'promise/no-promise-in-callback': 'off' },
    },
    {
      // The SDK validates that names contain no control characters.
      files: ['frontend/sdk/**/*.js'],
      rules: { 'no-control-regex': 'off' },
    },
    {
      // hashbinSandbox.import() loads fetched code inside the sandbox worker on purpose (always a
      // blob: URL). The file must stay byte-identical to the latest sdk/v*/ release, so it can't
      // carry an inline disable comment; this skips only the import() check.
      files: ['frontend/sdk/hashbin.js'],
      rules: {
        'no-unsanitized/method': ['error', { escape: { methods: ['escapeHtml'] } }, { import: { properties: [] } }],
      },
    },
    {
      files: ['scripts/**/*.mjs', 'scripts/**/*.js', 'spec/**/*.mjs'],
      rules: {
        'no-process-exit': 'off',
        // Command-line tools read and write the paths they are given; no request reaches them.
        'security/detect-non-literal-fs-filename': 'off',
      },
    },
    {
      files: ['**/*.test.js'],
      rules: {
        'node/no-unpublished-import': 'off',
        'node/no-unsupported-features/es-syntax': 'off',
        'node/no-unsupported-features/node-builtins': 'off',
        'no-restricted-imports': 'off',
        'no-restricted-syntax': 'off',
        // Tests exercise eval-like inputs on purpose (inline scripts, javascript: URLs).
        'no-new-func': 'off',
        'no-script-url': 'off',
        // Paths and patterns in tests come from this repository.
        'security/detect-non-literal-fs-filename': 'off',
        'security/detect-non-literal-regexp': 'off',
      },
    },
  ],
};
