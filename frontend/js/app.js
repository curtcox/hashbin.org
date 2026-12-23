/**
 * Main Application Entry Point
 * Handles page initialization, auth state management, and UI updates
 */

import { 
  initializeAuth, 
  getAuthState, 
  signIn, 
  signInWithDevice,
  signInWithDba,
  signOut, 
  onAuthStateChange,
  getProviderIcon
} from './auth-loader.js';

import { renderNavHeader } from './nav-header.js';
import { renderBanner } from './banner.js';
import { reports } from './problem-reports.js';
import { escapeHtml } from './html.js';

import { 
  authenticatedFetch, 
  formatBalance, 
  showElement, 
  hideElement, 
  setLoading,
  createSpinner,
  showToast,
  handleApiError
} from './utils.js';

// App state
let currentAuthState = null;
let balanceCache = null;
let signingInDevice = false;

/**
 * Initialize the application
 */
async function init() {
  renderBanner();
  console.log('Initializing HashBin.org application...');

  renderNavHeader();
  const authSection = document.getElementById('auth-section');
  if (authSection) {
    // Keep direct device sign-in available while the regular sign-in service loads.
    // eslint-disable-next-line no-unsanitized/property -- constant markup
    authSection.innerHTML = createUnauthenticatedHTML();
    setupUnauthenticatedHandlers();
  }
  
  // Initialize Clerk
  const authInitialized = await initializeAuth();
  
  if (!authInitialized) {
    // Often a content blocker, so it is recorded but brings no offer.
    reports.step('regular sign-in unavailable');
    showToast('Regular sign-in is unavailable. You can still use devicebasedauth.org.', 'error');
  }

  // Set up auth state listener
  await onAuthStateChange(handleAuthChange);

  // Update UI with initial auth state
  await updateAuthUI();

  console.log('Application initialized');
}

/**
 * Handle auth state changes
 */
async function handleAuthChange() {
  await updateAuthUI();
}

/**
 * Update authentication UI based on current state
 */
async function updateAuthUI() {
  if (signingInDevice) return;
  const authSection = document.getElementById('auth-section');
  if (!authSection) return;

  // Show loading state
  // eslint-disable-next-line no-unsanitized/property -- constant markup
  authSection.innerHTML = createAuthLoadingHTML();

  // Get current auth state
  const authState = await getAuthState();
  currentAuthState = authState;

  // Update UI based on auth state
  if (authState.authenticated) {
    const providerIcon = await getProviderIcon(authState.user.provider);
    // eslint-disable-next-line no-unsanitized/property -- createAuthenticatedHTML escapes the profile fields
    authSection.innerHTML = createAuthenticatedHTML(authState.user, providerIcon);
    setupAuthenticatedHandlers();
    // Fetch and display balance
    await updateBalance();
    // Show auth-only nav links
    showAuthOnlyNavigation();
  } else {
    // eslint-disable-next-line no-unsanitized/property -- constant markup
    authSection.innerHTML = createUnauthenticatedHTML();
    setupUnauthenticatedHandlers();
    // Hide auth-only nav links
    hideAuthOnlyNavigation();
  }
  
  // Update active page indicator
  updateActiveNavigation();
  
  // Update sidebar active navigation if sidebar exists
  if (document.querySelector('.dashboard-sidebar')) {
    updateSidebarActiveNavigation();
  }
}

/**
 * Create HTML for loading state
 */
function createAuthLoadingHTML() {
  return `
    <div class="auth-loading">
      <div class="spinner"></div>
      <span>Loading...</span>
    </div>
  `;
}

/**
 * Create HTML for unauthenticated state
 */
function createUnauthenticatedHTML() {
  return `
    <button class="btn-sign-in" id="sign-in-btn">Sign In</button>
    <button class="btn-sign-in" id="dba-account-sign-in-btn">Sign in with devicebasedauth.org</button>
    <button class="btn-sign-in" id="device-sign-in-btn">Use this browser as a device</button>
    <span id="device-sign-in-status" role="status"></span>
  `;
}

/**
 * Create HTML for authenticated state
 */
function createAuthenticatedHTML(user, providerIcon) {
  // Only render provider icon if we have a non-empty src
  const providerIconHTML = providerIcon
    ? `<img class="provider-icon" src="${escapeHtml(providerIcon)}" alt="${escapeHtml(user.provider)}" title="Signed in with ${escapeHtml(user.provider)}">` 
    : '';

  return `
    <div class="user-info">
      <img class="avatar" src="${escapeHtml(user.imageUrl)}" alt="${escapeHtml(user.fullName)}">
      <span class="user-name">${escapeHtml(user.fullName)}</span>
      ${user.provider === 'devicebasedauth.org' ? '<span class="user-name">devicebasedauth.org</span>' : ''}
      ${providerIconHTML}
    </div>
    <div class="balance" id="balance-display">
      <span class="balance-loading">Loading balance...</span>
    </div>
    <button class="btn-sign-out" id="sign-out-btn">
      <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
        <polyline points="16 17 21 12 16 7" />
        <line x1="21" y1="12" x2="9" y2="12" />
      </svg>
      <span>Sign Out</span>
    </button>
  `;
}

/**
 * Set up event handlers for unauthenticated state
 */
function setupUnauthenticatedHandlers() {
  const deviceButton = document.getElementById('device-sign-in-btn');
  deviceButton?.addEventListener('click', async () => {
    reports.step('sign in with this browser');
    signingInDevice = true;
    deviceButton.disabled = true;
    const regularButton = document.getElementById('sign-in-btn');
    regularButton.disabled = true;
    const status = document.getElementById('device-sign-in-status');
    status.textContent = 'Approve this browser at devicebasedauth.org. Link your account in Account Settings first.';
    try { await signInWithDevice(); }
    catch (error) { status.textContent = error.message; signingInDevice = false; deviceButton.disabled = false; regularButton.disabled = false; reports.failed('sign in with this browser', error); }
  });
  const accountButton = document.getElementById('dba-account-sign-in-btn');
  accountButton?.addEventListener('click', async () => {
    reports.step('sign in with devicebasedauth.org');
    accountButton.disabled = true;
    const status = document.getElementById('device-sign-in-status');
    status.textContent = 'Going to devicebasedauth.org…';
    try { await signInWithDba(); }
    catch (error) { status.textContent = error.message; accountButton.disabled = false; reports.failed('sign in with devicebasedauth.org', error); }
  });
  const signInBtn = document.getElementById('sign-in-btn');
  if (signInBtn) {
    signInBtn.addEventListener('click', handleSignIn);
  }
}

/**
 * Set up event handlers for authenticated state
 */
function setupAuthenticatedHandlers() {
  const signOutBtn = document.getElementById('sign-out-btn');
  if (signOutBtn) {
    signOutBtn.addEventListener('click', handleSignOut);
  }
}

/**
 * Handle sign in button click
 */
function handleSignIn() {
  reports.step('sign in');
  signIn();
}

/**
 * Handle sign out button click
 */
async function handleSignOut() {
  if (confirm('Are you sure you want to sign out?')) {
    await signOut();
  }
}

/**
 * Fetch and display user balance
 */
async function updateBalance() {
  const balanceDisplay = document.getElementById('balance-display');
  if (!balanceDisplay) return;

  try {
    // Show loading state
    balanceDisplay.innerHTML = '<span class="balance-loading">Loading...</span>';

    // Fetch balance from API
    const response = await authenticatedFetch('/api/balance');
    await handleApiError(response);
    
    const data = await response.json();
    balanceCache = data;

    // Display balance
    const balanceCents = data.balance_cents;
    const balanceFormatted = formatBalance(balanceCents);
    
    if (balanceCents === 0) {
      balanceDisplay.innerHTML = `
        <span class="balance-amount zero">${escapeHtml(balanceFormatted)}</span>
        <a href="/deposit.html" class="deposit-link">Add funds</a>
      `;
    } else {
      balanceDisplay.innerHTML = `
        <span class="balance-amount">${escapeHtml(balanceFormatted)}</span>
      `;
    }
  } catch (error) {
    console.error('Failed to fetch balance:', error);
    balanceDisplay.innerHTML = `
      <span class="balance-error" onclick="window.app.updateBalance()">
        Unable to load balance. Click to retry.
      </span>
    `;
  }
}

/**
 * Get current authentication state
 * @returns {Object|null} Current auth state or null
 */
export function getCurrentAuthState() {
  return currentAuthState;
}

/**
 * Get cached balance
 * @returns {Object|null} Cached balance data or null
 */
export function getCachedBalance() {
  return balanceCache;
}

/**
 * Show navigation items that require authentication
 */
function showAuthOnlyNavigation() {
  const authOnlyLinks = document.querySelectorAll('.nav-header nav a.auth-only');
  authOnlyLinks.forEach(link => {
    link.style.display = '';
  });
}

/**
 * Hide navigation items that require authentication
 */
function hideAuthOnlyNavigation() {
  const authOnlyLinks = document.querySelectorAll('.nav-header nav a.auth-only');
  authOnlyLinks.forEach(link => {
    link.style.display = 'none';
  });
}

/**
 * Update active navigation indicator based on current page
 */
function updateActiveNavigation() {
  const currentPath = window.location.pathname;
  const navLinks = document.querySelectorAll('.nav-header nav a');
  
  // Remove existing active states
  navLinks.forEach(link => {
    link.classList.remove('nav-active');
  });
  
  // Determine which nav item should be active
  let activeLink = null;
  
  // Dashboard pages (including sub-pages)
  if (currentPath === '/dashboard.html' || 
      currentPath === '/api-keys.html' || 
      currentPath === '/api-keys-create.html' || 
      currentPath === '/api-keys-detail.html' ||
      currentPath === '/deposit.html' ||
      currentPath.startsWith('/dashboard/')) {
    activeLink = document.querySelector('.nav-header nav a[href="/dashboard.html"]');
  }
  // Upload page
  else if (currentPath === '/upload.html') {
    activeLink = document.querySelector('.nav-header nav a[href="/upload.html"]');
  }
  // Retrieve and Info pages
  else if (currentPath === '/retrieve.html' || currentPath === '/info.html') {
    activeLink = document.querySelector('.nav-header nav a[href="/retrieve.html"]');
  }
  // Docs pages
  else if (currentPath.startsWith('/docs/')) {
    activeLink = document.querySelector('.nav-header nav a[href="/docs/"]');
  }
  
  // Apply active class
  if (activeLink) {
    activeLink.classList.add('nav-active');
  }
}

/**
 * Update sidebar active navigation indicator based on current page
 */
function updateSidebarActiveNavigation() {
  const currentPath = window.location.pathname;
  const sidebarLinks = document.querySelectorAll('.dashboard-sidebar nav a');
  
  // Remove existing active states
  sidebarLinks.forEach(link => {
    link.classList.remove('nav-active');
  });
  
  // Find and activate the matching sidebar link
  sidebarLinks.forEach(link => {
    const href = link.getAttribute('href');
    // A folder link covers its pages; /dashboard.html must not claim every /dashboard/ page.
    if (href && (currentPath === href || currentPath === href.replace('.html', '') ||
      (href.endsWith('/') && currentPath.startsWith(href)))) {
      link.classList.add('nav-active');
    }
  });
}

// Export functions for global access
window.app = {
  updateBalance,
  getCurrentAuthState,
  getCachedBalance,
  updateActiveNavigation,
  updateSidebarActiveNavigation
};

// Initialize when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
