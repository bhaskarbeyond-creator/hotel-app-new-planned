import React from 'react';

export type IllustrationName =
  | 'banquet-key'
  | 'brass-arch'
  | 'calendar-gala'
  | 'check-in-qr'
  | 'offline-cloud'
  | 'rangoli-arc'
  | 'receipt-ledger'
  | 'safe-lock'
  | 'team-lead-star'
  | 'thali-ring'
  | 'verified-bell'
  | 'zero-fee-shield';

const ILLUSTRATION_SRC: Record<IllustrationName, string> = {
  'banquet-key': new URL('../../ui-kit/illustrations/banquet-key.svg', import.meta.url).href,
  'brass-arch': new URL('../../ui-kit/illustrations/brass-arch.svg', import.meta.url).href,
  'calendar-gala': new URL('../../ui-kit/illustrations/calendar-gala.svg', import.meta.url).href,
  'check-in-qr': new URL('../../ui-kit/illustrations/check-in-qr.svg', import.meta.url).href,
  'offline-cloud': new URL('../../ui-kit/illustrations/offline-cloud.svg', import.meta.url).href,
  'rangoli-arc': new URL('../../ui-kit/illustrations/rangoli-arc.svg', import.meta.url).href,
  'receipt-ledger': new URL('../../ui-kit/illustrations/receipt-ledger.svg', import.meta.url).href,
  'safe-lock': new URL('../../ui-kit/illustrations/safe-lock.svg', import.meta.url).href,
  'team-lead-star': new URL('../../ui-kit/illustrations/team-lead-star.svg', import.meta.url).href,
  'thali-ring': new URL('../../ui-kit/illustrations/thali-ring.svg', import.meta.url).href,
  'verified-bell': new URL('../../ui-kit/illustrations/verified-bell.svg', import.meta.url).href,
  'zero-fee-shield': new URL('../../ui-kit/illustrations/zero-fee-shield.svg', import.meta.url).href,
};

export const ILLUSTRATION_NAMES: readonly IllustrationName[] = Object.keys(
  ILLUSTRATION_SRC
) as IllustrationName[];

export interface IllustrationProps {
  name: IllustrationName;
  size?: number;
  className?: string;
  alt?: string;
  decorative?: boolean;
}

/**
 * Renders one of the 12 frozen MIT Hospitality Motif SVGs from ui-kit/illustrations/.
 * When decorative is true (or alt is omitted), renders with alt="" and aria-hidden="true".
 */
export function Illustration({
  name,
  size = 96,
  className = '',
  alt = '',
  decorative,
}: IllustrationProps) {
  const isDecorative = decorative ?? alt.trim().length === 0;
  return (
    <img
      src={ILLUSTRATION_SRC[name]}
      width={size}
      height={size}
      alt={isDecorative ? '' : alt}
      aria-hidden={isDecorative ? true : undefined}
      loading="lazy"
      decoding="async"
      className={`inline-block shrink-0 select-none ${className}`.trim()}
    />
  );
}
