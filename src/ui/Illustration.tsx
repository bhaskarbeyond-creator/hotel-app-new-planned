import React from 'react';
import banquetKeyUrl from '../../ui-kit/illustrations/banquet-key.svg';
import brassArchUrl from '../../ui-kit/illustrations/brass-arch.svg';
import calendarGalaUrl from '../../ui-kit/illustrations/calendar-gala.svg';
import checkInQrUrl from '../../ui-kit/illustrations/check-in-qr.svg';
import offlineCloudUrl from '../../ui-kit/illustrations/offline-cloud.svg';
import rangoliArcUrl from '../../ui-kit/illustrations/rangoli-arc.svg';
import receiptLedgerUrl from '../../ui-kit/illustrations/receipt-ledger.svg';
import safeLockUrl from '../../ui-kit/illustrations/safe-lock.svg';
import teamLeadStarUrl from '../../ui-kit/illustrations/team-lead-star.svg';
import thaliRingUrl from '../../ui-kit/illustrations/thali-ring.svg';
import verifiedBellUrl from '../../ui-kit/illustrations/verified-bell.svg';
import zeroFeeShieldUrl from '../../ui-kit/illustrations/zero-fee-shield.svg';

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
  'banquet-key': banquetKeyUrl,
  'brass-arch': brassArchUrl,
  'calendar-gala': calendarGalaUrl,
  'check-in-qr': checkInQrUrl,
  'offline-cloud': offlineCloudUrl,
  'rangoli-arc': rangoliArcUrl,
  'receipt-ledger': receiptLedgerUrl,
  'safe-lock': safeLockUrl,
  'team-lead-star': teamLeadStarUrl,
  'thali-ring': thaliRingUrl,
  'verified-bell': verifiedBellUrl,
  'zero-fee-shield': zeroFeeShieldUrl,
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
