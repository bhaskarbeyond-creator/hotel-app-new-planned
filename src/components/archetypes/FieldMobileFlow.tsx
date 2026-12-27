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
  const { lang, setLang, t } = useI18n();

  return (
    <div
      aria-label={t('archetype.mobileFrameLabel')}
      className="w-full max-w-[360px] mx-auto bg-white border border-[#CBD5E1] rounded-2xl shadow-sm overflow-hidden"
    >
      <header className="px-4 py-3 bg-[#0F172A] text-white flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold truncate">{title}</h3>
          {subtitle && <p className="text-[11px] text-[#CBD5E1] truncate">{subtitle}</p>}
        </div>
        <div
          role="group"
          aria-label={t('app.langSelectorLabel')}
          className="inline-flex items-center rounded bg-[#1E293B] p-0.5 shrink-0"
        >
          {SUPPORTED_LANGUAGES.map((opt) => (
            <button
              key={opt.code}
              type="button"
              aria-label={opt.ariaLabel}
              aria-pressed={lang === opt.code}
              onClick={() => setLang(opt.code)}
              className={`min-h-8 px-1.5 text-[11px] font-medium rounded transition-colors ${
                lang === opt.code ? 'bg-white text-[#0F172A]' : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              {opt.nativeLabel}
            </button>
          ))}
        </div>
      </header>

      <div className="p-4 space-y-3 bg-[#F8FAFC]">
        {offline && <OfflineBanner />}

        {children}

        <div className="grid grid-cols-1 gap-2">
          {qrSlot ?? (
            <button
              type="button"
              onClick={onQrAction}
              className="min-h-11 w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF]"
            >
              <QrCode className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('action.showQr')}</span>
            </button>
          )}
          {gpsSlot ?? (
            <button
              type="button"
              onClick={onGpsAction}
              className="min-h-11 w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F1F5F9]"
            >
              <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('action.checkLocation')}</span>
            </button>
          )}
          {sosSlot ?? (
            <button
              type="button"
              onClick={onSosAction}
              className="min-h-11 w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#B91C1C] rounded-md hover:bg-[#991B1B]"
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
