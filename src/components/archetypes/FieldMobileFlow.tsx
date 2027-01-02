/**
 * AtithiOps V14.30 — Enterprise Archetype 6: FieldMobileFlow
 * 360px mobile-first frame with EN / తె / हि badge, OfflineBanner, and QR/GPS/SOS slots.
 */
import React from 'react';
import { MapPin, QrCode, ShieldAlert } from 'lucide-react';
import { OfflineBanner } from '../AppStates';
import { SUPPORTED_LANGUAGES, useI18n } from '../../i18n';

export interface FieldMobileFlowProps {
  title: string;
  subtitle?: string;
  offline?: boolean;
  onQrAction?: () => void;
  onGpsAction?: () => void;
  onSosAction?: () => void;
  qrSlot?: React.ReactNode;
  gpsSlot?: React.ReactNode;
  sosSlot?: React.ReactNode;
  children?: React.ReactNode;
}

export function FieldMobileFlow({
  title,
  subtitle,
  offline = false,
  onQrAction,
  onGpsAction,
  onSosAction,
  qrSlot,
  gpsSlot,
  sosSlot,
  children,
}: FieldMobileFlowProps) {
  const { locale, setLang, t } = useI18n();

  return (
    <div
      aria-label={t('archetype.mobileFrameLabel')}
      className="w-full max-w-[360px] mx-auto bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-card)] shadow-[var(--ao-elevation-1)] overflow-hidden"
    >
      <header className="px-4 py-3 bg-[var(--ao-ink)] text-[var(--ao-inverse)] flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold break-words">{title}</h3>
          {subtitle && <p className="text-[11px] opacity-80 break-words">{subtitle}</p>}
        </div>
        <div
          role="group"
          aria-label={t('app.langSelectorLabel')}
          className="inline-flex flex-wrap max-w-full items-center rounded-[var(--ao-radius-sm)] bg-[var(--ao-petrol-dark)] p-0.5 shrink-0"
        >
          {SUPPORTED_LANGUAGES.map((opt) => (
            <button
              key={opt.code}
              type="button"
              aria-label={opt.nativeLabel + " — " + opt.ariaLabel}
              lang={opt.code}
              aria-pressed={locale === opt.code}
              onClick={() => setLang(opt.code)}
              className={`ao-focus min-h-11 min-w-11 px-1.5 text-[11px] font-medium rounded-[var(--ao-radius-sm)] transition-colors ${
                locale === opt.code ? 'bg-[var(--ao-surface)] text-[var(--ao-ink)]' : 'text-[var(--ao-inverse)] opacity-85 hover:opacity-100'
              }`}
            >
              {opt.nativeLabel}
            </button>
          ))}
        </div>
      </header>

      <div className="p-4 space-y-3 bg-[var(--ao-tonal-soft)]">
        {offline && <OfflineBanner />}

        {children}

        <div className="grid grid-cols-1 gap-2">
          {qrSlot ?? (
            <button
              type="button"
              onClick={onQrAction}
              className="ao-focus min-h-11 w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-[var(--ao-inverse)] bg-[var(--ao-petrol)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-petrol-dark)]"
            >
              <QrCode className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('action.showQr')}</span>
            </button>
          )}
          {gpsSlot ?? (
            <button
              type="button"
              onClick={onGpsAction}
              className="ao-focus min-h-11 w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-[var(--ao-ink)] bg-[var(--ao-surface)] border border-[var(--ao-border-control)] rounded-[var(--ao-radius-md)] hover:bg-[var(--ao-hover-tint)]"
            >
              <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('action.checkLocation')}</span>
            </button>
          )}
          {sosSlot ?? (
            <button
              type="button"
              onClick={onSosAction}
              className="ao-focus min-h-11 w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-[var(--ao-inverse)] bg-[var(--ao-danger-fg)] rounded-[var(--ao-radius-md)] hover:opacity-95"
            >
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('action.sos')}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
