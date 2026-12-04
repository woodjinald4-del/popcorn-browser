import React from 'react';

/**
 * ShieldButton — the adblock shield in the address bar.
 *
 * Props:
 *  - `count` (number): blocked requests on the current tab (ads + trackers).
 *  - `whitelisted` (boolean): the current site is whitelisted (blocking off).
 *  - `onToggleWhitelist` (function): called with no arguments when the user
 *    clicks the button; the parent toggles the whitelist for the current
 *    site (via `lb.adblock.toggleWhitelist(url)`) and updates `whitelisted`.
 *
 * Visual states:
 *  - active blocking: filled shield, accent badge with the count.
 *  - whitelisted: muted/grey shield with a slash and no badge — blocking is
 *    off for this site, so the count is not shown as active.
 *
 * Self-contained inline styles: this component does not depend on the
 * renderer's Tailwind setup.
 */
function formatCount(count) {
  const n = Number(count) || 0;
  if (n <= 0) {
    return '';
  }
  return n > 99 ? '99+' : String(n);
}

export default function ShieldButton({ count = 0, whitelisted = false, onToggleWhitelist }) {
  const badge = formatCount(count);
  const label = whitelisted
    ? 'Ad blocking is off for this site — click to turn it back on'
    : 'Ad blocking is on for this site — click to turn it off';

  return (
    <button
      type="button"
      onClick={() => {
        if (typeof onToggleWhitelist === 'function') {
          onToggleWhitelist();
        }
      }}
      title={label}
      aria-label={label}
      aria-pressed={whitelisted}
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 34,
        height: 34,
        padding: 0,
        border: '1px solid transparent',
        borderRadius: 8,
        backgroundColor: whitelisted ? '#3a3a3a' : 'transparent',
        color: whitelisted ? '#9a9a9a' : '#4caf7d',
        cursor: 'pointer',
        flexShrink: 0,
      }}
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill={whitelisted ? 'none' : 'currentColor'}
        stroke="currentColor"
        strokeWidth={whitelisted ? 2 : 0}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 22s8-3.6 8-10V5.2L12 2 4 5.2V12c0 6.4 8 10 8 10z" />
        {whitelisted ? (
          <line x1="4" y1="4" x2="20" y2="20" />
        ) : (
          <path
            d="M9 11.5l2 2 4-4.5"
            fill="none"
            stroke="#1e1e1e"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>
      {!whitelisted && badge !== '' && (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: -4,
            right: -6,
            minWidth: 17,
            height: 17,
            padding: '0 4px',
            borderRadius: 9,
            backgroundColor: '#4caf7d',
            color: '#10231a',
            fontSize: 10,
            fontWeight: 700,
            lineHeight: '17px',
            textAlign: 'center',
            boxSizing: 'border-box',
            pointerEvents: 'none',
          }}
        >
          {badge}
        </span>
      )}
      {whitelisted && (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            bottom: -2,
            right: -2,
            fontSize: 9,
            fontWeight: 700,
            color: '#d8b13c',
            pointerEvents: 'none',
          }}
        >
          OFF
        </span>
      )}
    </button>
  );
}
