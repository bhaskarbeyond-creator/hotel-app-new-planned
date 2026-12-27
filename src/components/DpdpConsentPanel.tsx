/**
 * L1 — DPDP Rule 3 Privacy Notice & Granular Consent (Preview Only)
 * Honest in-memory state only — zero DB persistence or fake server consent confirmation.
 */
import React, { useState } from 'react';
import { Download, Info, ShieldCheck, Trash2 } from 'lucide-react';
import { useI18n } from '../i18n';

interface ConsentState {
  whatsappAlerts: boolean;
  qrAttendance: boolean;
  payoutProcessing: boolean;
}

const INITIAL_CONSENTS: ConsentState = {
  whatsappAlerts: false,
  qrAttendance: false,
  payoutProcessing: false,
};

export function DpdpConsentPanel() {
  const { t } = useI18n();
  const [consents, setConsents] = useState<ConsentState>(INITIAL_CONSENTS);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const selectedCount =
    Number(consents.whatsappAlerts) +
    Number(consents.qrAttendance) +
    Number(consents.payoutProcessing);

  const handleToggle = (key: keyof ConsentState) => {
    setConsents((prev) => ({ ...prev, [key]: !prev[key] }));
    setStatusMessage(null);
  };

  const handleSavePreview = () => {
    setStatusMessage(t('dpdp.statusSaved'));
  };

  const handleExportRequest = () => {
    setStatusMessage(t('dpdp.statusExported'));
  };

  const handleWithdrawAll = () => {
    setConsents(INITIAL_CONSENTS);
    setStatusMessage(t('dpdp.statusWithdrawn'));
  };

  const items: Array<{
    key: keyof ConsentState;
    id: string;
    title: string;
    desc: string;
  }> = [
    {
      key: 'whatsappAlerts',
      id: 'dpdp-toggle-whatsapp',
      title: t('dpdp.toggleWhatsappTitle'),
      desc: t('dpdp.toggleWhatsappDesc'),
    },
    {
      key: 'qrAttendance',
      id: 'dpdp-toggle-qr',
      title: t('dpdp.toggleQrTitle'),
      desc: t('dpdp.toggleQrDesc'),
    },
    {
      key: 'payoutProcessing',
      id: 'dpdp-toggle-payout',
      title: t('dpdp.togglePayoutTitle'),
      desc: t('dpdp.togglePayoutDesc'),
    },
  ];

  return (
    <section
      data-testid="dpdp-consent-panel"
      aria-labelledby="dpdp-panel-title"
      className="space-y-4"
    >
      <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:p-6 space-y-5">
        <header className="space-y-1.5 border-b border-[#E2E8F0] pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2
              id="dpdp-panel-title"
              className="text-lg font-semibold text-[#0F172A] flex items-center gap-2"
            >
              <ShieldCheck className="h-5 w-5 text-[#1D4ED8] shrink-0" aria-hidden="true" />
              <span>{t('dpdp.title')}</span>
            </h2>
            <span className="text-xs font-mono text-[#475569] tabular-nums">
              L1 · {t('dpdp.selectedCount')}: {selectedCount}/3
            </span>
          </div>
          <p className="text-sm text-[#475569]">{t('dpdp.subtitle')}</p>
        </header>

        <div
          role="note"
          className="flex items-start gap-2.5 px-4 py-3 bg-[#EFF6FF] border border-[#BFDBFE] rounded-md text-xs text-[#1E3A8A]"
        >
          <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{t('dpdp.previewNotice')}</span>
        </div>

        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-[#0F172A]">{t('dpdp.noticeHeading')}</h3>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md space-y-1">
              <dt className="text-xs font-medium text-[#475569]">{t('dpdp.purposeLabel')}</dt>
              <dd className="text-xs text-[#0F172A] leading-relaxed">{t('dpdp.purposeValue')}</dd>
            </div>
            <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md space-y-1">
              <dt className="text-xs font-medium text-[#475569]">{t('dpdp.retentionLabel')}</dt>
              <dd className="text-xs text-[#0F172A] leading-relaxed">{t('dpdp.retentionValue')}</dd>
            </div>
            <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md space-y-1">
              <dt className="text-xs font-medium text-[#475569]">{t('dpdp.grievanceLabel')}</dt>
              <dd className="text-xs font-mono text-[#0F172A] break-all">{t('dpdp.grievanceValue')}</dd>
            </div>
            <div className="p-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md space-y-1">
              <dt className="text-xs font-medium text-[#475569]">{t('dpdp.rightsLabel')}</dt>
              <dd className="text-xs text-[#0F172A] leading-relaxed">{t('dpdp.rightsValue')}</dd>
            </div>
          </dl>
        </div>

        <div className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-[#0F172A]">{t('dpdp.togglesHeading')}</h3>
            <p className="text-xs text-[#475569] mt-0.5">{t('dpdp.togglesHint')}</p>
          </div>
          <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-md">
            {items.map((item) => (
              <label
                key={item.key}
                htmlFor={item.id}
                className="flex items-start gap-3 p-3.5 min-h-11 cursor-pointer hover:bg-[#F8FAFC] transition-colors"
              >
                <input
                  id={item.id}
                  type="checkbox"
                  checked={consents[item.key]}
                  onChange={() => handleToggle(item.key)}
                  className="mt-0.5 h-5 w-5 rounded border-[#94A3B8] text-[#1D4ED8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] shrink-0"
                />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium text-[#0F172A]">{item.title}</span>
                  <span className="block text-xs text-[#475569]">{item.desc}</span>
                </span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2">
          <button
            type="button"
            onClick={handleSavePreview}
            className="min-h-11 px-4 py-2 text-xs font-medium text-white bg-[#1D4ED8] rounded-md hover:bg-[#1E40AF] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2"
          >
            {t('dpdp.saveBtn')}
          </button>
          <button
            type="button"
            onClick={handleExportRequest}
            className="min-h-11 px-4 py-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#0F172A] bg-white border border-[#CBD5E1] rounded-md hover:bg-[#F8FAFC] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
          >
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('dpdp.exportBtn')}</span>
          </button>
          <button
            type="button"
            onClick={handleWithdrawAll}
            className="min-h-11 px-4 py-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#7F1D1D] bg-[#FEF2F2] border border-[#FECACA] rounded-md hover:bg-[#FEE2E2] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C]"
          >
            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('dpdp.withdrawBtn')}</span>
          </button>
        </div>

        {statusMessage && (
          <div
            role="status"
            data-testid="dpdp-status-banner"
            className="px-4 py-3 bg-[#F8FAFC] border border-[#CBD5E1] rounded-md text-xs text-[#0F172A]"
          >
            {statusMessage}
          </div>
        )}
      </div>
    </section>
  );
}

export default DpdpConsentPanel;
