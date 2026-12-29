/**
 * AtithiOps — Wave V4-08H.2: Standby Bench & Rapid Callouts Panel
 *
 * Promoted AGENCY destinations (6):
 *   - agency.dispatch.no-show (no-show-desk)
 *   - agency.standby.pool (standby-pool)
 *   - agency.standby.callouts (rapid-callouts)
 *   - agency.standby.confirmations (confirmation-queue)
 *   - agency.standby.zones (standby-zones)
 *   - agency.standby.history (standby-history)
 *
 * Security, Privacy & Light-Mode Invariants:
 *   - Strictly Light Mode `--ao-*` tokens (zero raw 6-digit hexes, zero dark classes, zero banned utilities).
 *   - Zero browser storage; AbortController + generation guards; credentials: 'include' + X-CSRF-Token.
 *   - External channels (SMS_TEMPLATE, WHATSAPP_TEMPLATE, VOICE_IVR) fail closed on server with 503 PROVIDER_NOT_CONFIGURED.
 *   - Rs. 0 worker fee forever · Zero-penalty worker standby decline/timeout.
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MapPin,
  Radio,
  RefreshCw,
  Users,
  XCircle,
} from 'lucide-react';
import * as z from 'zod/mini';
import {
  buildCookieRequestHeaders,
  formatReauthBannerMessage,
  shouldClearSessionForAuthError,
  type ClientBookingDetail,
  type ClientBookingItem,
  type ClientSessionUser,
} from '../domain/productApiClient';
import { useI18n, type SupportedLang } from '../i18n';
import {
  Button,
  StatusPill,
  SurfaceCard,
  ZeroFeeTrustShield,
  type StatusPillTone,
} from '../ui';

export type StandbyCalloutsTab = 'pool' | 'callouts' | 'confirmations' | 'zones' | 'history';

export interface StandbyCalloutsPanelProps {
  authToken?: string | null;
  authUser?: ClientSessionUser | null;
  bookingId?: string | null;
  bookings?: readonly ClientBookingItem[];
  detail?: ClientBookingDetail | null;
  initialTab?: StandbyCalloutsTab;
  onBookingUpdated?: (bookingId: string) => void;
  onCurrentSessionRevoked?: (notice?: { status: number; code: string; message: string }) => void;
}

const batchSummarySchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  bookingId: z.string(),
  bookingTitle: z.string(),
  roleCode: z.string(),
  startsAt: z.string(),
  originalAssignmentId: z.nullable(z.string()),
  initiatedByUserId: z.string(),
  triggerCode: z.string(),
  status: z.enum(['DISPATCHED', 'FILLED', 'CANCELLED', 'TIMED_OUT']),
  requestedHeadcount: z.number(),
  candidateCount: z.number(),
  acceptedCount: z.number(),
  declinedCount: z.number(),
  promotedCount: z.number(),
  expiresAt: z.string(),
  createdAt: z.string(),
  workerFeePaise: z.literal(0),
});
export type ClientCalloutBatch = z.infer<typeof batchSummarySchema>;

const batchOfferSchema = z.object({
  id: z.string(),
  workerId: z.string(),
  workerAlias: z.string(),
  standbyPoolId: z.nullable(z.string()),
  standbyClaimId: z.nullable(z.string()),
  zoneCode: z.nullable(z.string()),
  priorityRank: z.number(),
  channelCode: z.string(),
  derivedStatus: z.string(),
  expiresAt: z.string(),
  createdAt: z.string(),
  canPromote: z.boolean(),
});

const batchDetailSchema = z.object({
  id: z.string(),
  bookingId: z.string(),
  bookingTitle: z.string(),
  roleCode: z.string(),
  originalAssignmentId: z.nullable(z.string()),
  triggerCode: z.string(),
  status: z.enum(['DISPATCHED', 'FILLED', 'CANCELLED', 'TIMED_OUT']),
  requestedHeadcount: z.number(),
  candidateCount: z.number(),
  expiresAt: z.string(),
  createdAt: z.string(),
  workerFeePaise: z.literal(0),
  offers: z.array(batchOfferSchema),
  events: z.array(
    z.object({
      id: z.string(),
      offerId: z.nullable(z.string()),
      eventCode: z.string(),
      reasonCode: z.string(),
      createdAt: z.string(),
    })
  ),
});
export type ClientCalloutBatchDetail = z.infer<typeof batchDetailSchema>;

const zoneItemSchema = z.object({
  id: z.string(),
  zoneCode: z.string(),
  venueLabel: z.string(),
  radiusMeters: z.number(),
  readyBand: z.enum(['NONE', '<5', '5-9', '10-24', '25+']),
  suppressed: z.boolean(),
  readyCount: z.nullable(z.number()),
  assignedCount: z.nullable(z.number()),
  createdAt: z.string(),
});
export type ClientStandbyZone = z.infer<typeof zoneItemSchema>;

const poolRowSchema = z.object({
  id: z.string(),
  workerLabelMasked: z.optional(z.string()),
  worker_label_masked: z.optional(z.string()),
  roleName: z.optional(z.string()),
  role_name: z.optional(z.string()),
  priorityRank: z.optional(z.number()),
  priority_rank: z.optional(z.number()),
  availabilityStatus: z.optional(z.string()),
  availability_status: z.optional(z.string()),
});

const LOCALE_BY_LANG: Readonly<Record<SupportedLang, string>> = {
  en: 'en-IN',
  te: 'te-IN',
  hi: 'hi-IN',
};

const COPY: Readonly<
  Record<
    SupportedLang,
    {
      liveBadge: string;
      heading: string;
      subtitle: string;
      refresh: string;
      loading: string;
      loadMore: string;
      syncedPrefix: string;
      noDataState: string;
      insufficientSample: string;
      externalChannelNote: string;
      launchTitle: string;
      bookingLabel: string;
      assignmentLabel: string;
      triggerLabel: string;
      channelLabel: string;
      zoneLabel: string;
      headcountLabel: string;
      launchButton: string;
      launching: string;
      cancelBatchButton: string;
      promoteButton: string;
      inspectButton: string;
      emptyPool: string;
      emptyBatches: string;
      emptyConfirmations: string;
      emptyZones: string;
      tabs: Readonly<Record<StandbyCalloutsTab, string>>;
    }
  >
> = {
  en: {
    liveBadge: 'Live',
    heading: 'Standby Bench & Rapid Callouts',
    subtitle:
      'Dispatch zone-aware backup callout waves, monitor worker confirmations, and atomically promote accepted seats.',
    refresh: 'Refresh',
    loading: 'Loading standby callouts...',
    loadMore: 'Load more batches',
    syncedPrefix: 'Synced',
    noDataState: 'NO_DATA',
    insufficientSample: 'INSUFFICIENT_SAMPLE (<5)',
    externalChannelNote:
      'IN_APP dispatch is live. SMS, WhatsApp, and Voice channels fail closed (503) until provider templates are configured.',
    launchTitle: 'Launch Rapid Callout Batch',
    bookingLabel: 'Target Booking',
    assignmentLabel: 'Seat to Replace (Optional for launch, required for promote)',
    triggerLabel: 'Trigger Reason',
    channelLabel: 'Channel',
    zoneLabel: 'Zone Code (Optional)',
    headcountLabel: 'Requested Seats',
    launchButton: 'Dispatch Callout Batch',
    launching: 'Dispatching...',
    cancelBatchButton: 'Cancel Open Batch',
    promoteButton: 'Promote to Replacement',
    inspectButton: 'Inspect Offers',
    emptyPool: 'No agency standby pool members registered yet.',
    emptyBatches: 'No standby callout batches dispatched yet.',
    emptyConfirmations: 'Select an open batch above to review worker confirmations and promotions.',
    emptyZones: 'No active venue zones configured in this tenant.',
    tabs: {
      pool: 'Standby Pool',
      callouts: 'Rapid Callouts',
      confirmations: 'Confirmations',
      zones: 'Zone Readiness',
      history: 'History',
    },
  },
  te: {
    liveBadge: 'లైవ్',
    heading: 'స్టాండ్‌బై బెంచ్ & రాపిడ్ కాల్‌అవుట్‌లు',
    subtitle:
      'జోన్ ఆధారిత బ్యాకప్ కాల్‌అవుట్‌లను పంపండి, అంగీకారాలను చూడండి మరియు ఆమోదించిన సిబ్బందిని ప్రమోట్ చేయండి.',
    refresh: 'రిఫ్రెష్',
    loading: 'స్టాండ్‌బై కాల్‌అవుట్‌లు లోడ్ అవుతున్నాయి...',
    loadMore: 'మరిన్ని బ్యాచ్‌లు',
    syncedPrefix: 'సింక్ అయిన సమయం',
    noDataState: 'NO_DATA',
    insufficientSample: 'INSUFFICIENT_SAMPLE (<5)',
    externalChannelNote:
      'IN_APP కాల్‌అవుట్ సిద్ధంగా ఉంది. ప్రొవైడర్ సెటప్ పూర్తయ్యే వరకు SMS/WhatsApp/Voice ఫెయిల్-క్లోజ్డ్‌గా ఉంటాయి.',
    launchTitle: 'రాపిడ్ కాల్‌అవుట్ బ్యాచ్ ప్రారంభించండి',
    bookingLabel: 'బుకింగ్',
    assignmentLabel: 'మార్చాల్సిన సీటు (ప్రమోట్ కోసం అవసరం)',
    triggerLabel: 'కారణం',
    channelLabel: 'ఛానెల్',
    zoneLabel: 'జోన్ కోడ్',
    headcountLabel: 'అవసరమైన సిబ్బంది',
    launchButton: 'కాల్‌అవుట్ పంపండి',
    launching: 'పంపబడుతోంది...',
    cancelBatchButton: 'బ్యాచ్ రద్దు చేయండి',
    promoteButton: 'రిప్లేస్‌మెంట్‌కు ప్రమోట్ చేయండి',
    inspectButton: 'ఆఫర్‌లను చూడండి',
    emptyPool: 'స్టాండ్‌బై పూల్ సభ్యులు ఇంకా లేరు.',
    emptyBatches: 'ఇంకా స్టాండ్‌బై కాల్‌అవుట్ బ్యాచ్‌లు పంపబడలేదు.',
    emptyConfirmations: 'నిర్ధారణలు చూడటానికి ఒక బ్యాచ్‌ను ఎంచుకోండి.',
    emptyZones: 'జోన్‌లు ఇంకా కాన్ఫిగర్ చేయబడలేదు.',
    tabs: {
      pool: 'స్టాండ్‌బై పూల్',
      callouts: 'రాపిడ్ కాల్‌అవుట్‌లు',
      confirmations: 'నిర్ధారణ క్యూ',
      zones: 'జోన్ సిద్ధత',
      history: 'చరిత్ర',
    },
  },
  hi: {
    liveBadge: 'लाइव',
    heading: 'स्टैंडबाय बेंच और त्वरित कॉलआउट',
    subtitle:
      'ज़ोन के अनुसार बैकअप कॉलआउट भेजें, वर्कर पुष्टि ट्रैक करें और स्वीकृत सीटों को सुरक्षित प्रमोट करें।',
    refresh: 'रीफ़्रेश',
    loading: 'स्टैंडबाय कॉलआउट लोड हो रहे हैं...',
    loadMore: 'और बैच लोड करें',
    syncedPrefix: 'सिंक समय',
    noDataState: 'NO_DATA',
    insufficientSample: 'INSUFFICIENT_SAMPLE (<5)',
    externalChannelNote:
      'IN_APP कॉलआउट लाइव है। SMS, WhatsApp और Voice चैनल प्रदाता कॉन्फ़िगरेशन तक फेल-क्लोज़्ड (503) रहते हैं।',
    launchTitle: 'नया कॉलआउट बैच भेजें',
    bookingLabel: 'लक्ष्य बुकिंग',
    assignmentLabel: 'बदलने वाली सीट (प्रमोशन के लिए आवश्यक)',
    triggerLabel: 'कारण',
    channelLabel: 'चैनल',
    zoneLabel: 'ज़ोन कोड (वैकल्पिक)',
    headcountLabel: 'आवश्यक संख्या',
    launchButton: 'कॉलआउट बैच भेजें',
    launching: 'भेजा जा रहा है...',
    cancelBatchButton: 'ओपन बैच रद्द करें',
    promoteButton: 'रिप्लेसमेंट के लिए प्रमोट करें',
    inspectButton: 'ऑफ़र देखें',
    emptyPool: 'अभी कोई स्टैंडबाय पूल सदस्य पंजीकृत नहीं है।',
    emptyBatches: 'अभी तक कोई कॉलआउट बैच नहीं भेजा गया है।',
    emptyConfirmations: 'पुष्टि देखने के लिए ऊपर से कोई बैच चुनें।',
    emptyZones: 'इस टेनेंट में कोई सक्रिय ज़ोन नहीं मिला।',
    tabs: {
      pool: 'स्टैंडबाय पूल',
      callouts: 'त्वरित कॉलआउट',
      confirmations: 'पुष्टि कतार',
      zones: 'ज़ोन तैयारी',
      history: 'इतिहास',
    },
  },
};

function batchStatusTone(status: ClientCalloutBatch['status']): StatusPillTone {
  if (status === 'FILLED') return 'success';
  if (status === 'DISPATCHED') return 'petrol';
  if (status === 'CANCELLED') return 'danger';
  return 'neutral';
}

function formatIsoIst(iso: string, lang: SupportedLang): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  try {
    return new Intl.DateTimeFormat(LOCALE_BY_LANG[lang] ?? 'en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Kolkata',
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

export function StandbyCalloutsPanel({
  authToken,
  authUser,
  bookingId,
  bookings = [],
  detail = null,
  initialTab = 'callouts',
  onBookingUpdated,
  onCurrentSessionRevoked,
}: StandbyCalloutsPanelProps) {
  const { lang } = useI18n();
  const copy = COPY[lang] ?? COPY.en;
  const headingId = useId();

  const canManage = authUser?.role === 'AGENCY' || authUser?.role === 'ADMIN';

  const [activeTab, setActiveTab] = useState<StandbyCalloutsTab>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const [batches, setBatches] = useState<ClientCalloutBatch[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selectedBatch, setSelectedBatch] = useState<ClientCalloutBatchDetail | null>(null);
  const [zones, setZones] = useState<ClientStandbyZone[]>([]);
  const [poolEntries, setPoolEntries] = useState<Array<z.infer<typeof poolRowSchema>>>([]);
  const [asOf, setAsOf] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Batch creation form state
  const [targetBookingId, setTargetBookingId] = useState<string>(
    bookingId ?? bookings[0]?.id ?? ''
  );
  useEffect(() => {
    if (bookingId) setTargetBookingId(bookingId);
    else if (!targetBookingId && bookings[0]?.id) setTargetBookingId(bookings[0].id);
  }, [bookingId, bookings, targetBookingId]);

  const [targetOrigAsgId, setTargetOrigAsgId] = useState<string>('');
  const [triggerCode, setTriggerCode] = useState<
    'NO_SHOW_SHORTFALL' | 'LAST_MINUTE_DROPOUT' | 'AGENCY_ESCALATION' | 'MANUAL_FILL'
  >('NO_SHOW_SHORTFALL');
  const [channelCode, setChannelCode] = useState<
    'IN_APP' | 'SMS_TEMPLATE' | 'WHATSAPP_TEMPLATE' | 'VOICE_IVR'
  >('IN_APP');
  const [zoneCodeInput, setZoneCodeInput] = useState('');
  const [requestedHeadcount, setRequestedHeadcount] = useState(1);

  const genRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const assignmentOptions = useMemo(() => detail?.assignments ?? [], [detail?.assignments]);

  const handleApiFailure = useCallback(
    (status: number, json: unknown): string => {
      const obj = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
      const code =
        typeof obj.code === 'string' && obj.code.trim()
          ? obj.code.trim()
          : typeof obj.error === 'string' && obj.error.trim()
            ? obj.error.trim()
            : `HTTP_${status}`;
      const message =
        typeof obj.error === 'string' && obj.error.trim() && obj.error.trim() !== code
          ? obj.error.trim()
          : typeof obj.message === 'string' && obj.message.trim()
            ? obj.message.trim()
            : `Request failed (${code})`;
      if (shouldClearSessionForAuthError(status, code)) {
        onCurrentSessionRevoked?.({
          status,
          code,
          message: formatReauthBannerMessage(code),
        });
      }
      return `${code}: ${message}`;
    },
    [onCurrentSessionRevoked]
  );

  const buildPanelHeaders = useCallback(
    (method: 'GET' | 'POST', extra?: Record<string, string>) =>
      buildCookieRequestHeaders({
        method,
        hasJsonBody: method === 'POST',
        extraHeaders: {
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          ...(extra ?? {}),
        },
      }),
    [authToken]
  );

  const loadBatchDetail = useCallback(
    async (id: string, signal?: AbortSignal) => {
      const res = await fetch(`/api/v1/standby-callouts/batches/${encodeURIComponent(id)}`, {
        method: 'GET',
        credentials: 'include',
        headers: buildPanelHeaders('GET'),
        signal,
      });
      const json: unknown = await res.json().catch(() => ({}));
      if (signal?.aborted) return;
      if (!res.ok) {
        setErrorMsg(handleApiFailure(res.status, json));
        return;
      }
      const obj = json as { item?: unknown; asOf?: string };
      const parsed = batchDetailSchema.safeParse(obj.item);
      if (parsed.success) {
        setSelectedBatch(parsed.data);
      }
      if (typeof obj.asOf === 'string') setAsOf(obj.asOf);
    },
    [buildPanelHeaders, handleApiFailure]
  );

  const refreshData = useCallback(
    async (cursorArg: string | null = null, append = false) => {
      if (!canManage) return;
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const myGen = ++genRef.current;

      setLoading(true);
      setErrorMsg(null);

      try {
        const qs = new URLSearchParams({ limit: '20' });
        if (cursorArg) qs.set('cursor', cursorArg);
        const [batchesRes, zonesRes, poolRes] = await Promise.all([
          fetch(`/api/v1/standby-callouts/batches?${qs.toString()}`, {
            method: 'GET',
            credentials: 'include',
            headers: buildPanelHeaders('GET'),
            signal: ctrl.signal,
          }),
          fetch('/api/v1/standby-callouts/zones?limit=50', {
            method: 'GET',
            credentials: 'include',
            headers: buildPanelHeaders('GET'),
            signal: ctrl.signal,
          }),
          fetch('/api/v1/pilot-ops/standby-pool', {
            method: 'GET',
            credentials: 'include',
            headers: buildPanelHeaders('GET'),
            signal: ctrl.signal,
          }),
        ]);

        const batchesJson = await batchesRes.json().catch(() => ({}));
        const zonesJson = await zonesRes.json().catch(() => ({}));
        const poolJson = await poolRes.json().catch(() => ({}));

        if (ctrl.signal.aborted || myGen !== genRef.current) return;

        if (!batchesRes.ok) {
          setErrorMsg(handleApiFailure(batchesRes.status, batchesJson));
          return;
        }
        const bObj = batchesJson as { items?: unknown[]; nextCursor?: string | null; asOf?: string };
        const parsedBatches = (bObj.items ?? [])
          .map((item) => batchSummarySchema.safeParse(item))
          .filter((r): r is { success: true; data: ClientCalloutBatch } => r.success)
          .map((r) => r.data);
        setBatches((prev) => (append ? [...prev, ...parsedBatches] : parsedBatches));
        setNextCursor(bObj.nextCursor ?? null);
        if (typeof bObj.asOf === 'string') setAsOf(bObj.asOf);

        if (zonesRes.ok) {
          const zObj = zonesJson as { items?: unknown[] };
          const parsedZones = (zObj.items ?? [])
            .map((item) => zoneItemSchema.safeParse(item))
            .filter((r): r is { success: true; data: ClientStandbyZone } => r.success)
            .map((r) => r.data);
          setZones(parsedZones);
        }

        if (poolRes.ok) {
          const rawPool = Array.isArray((poolJson as { data?: unknown[] }).data)
            ? (poolJson as { data: unknown[] }).data
            : Array.isArray(poolJson)
              ? poolJson
              : [];
          const parsedPool = rawPool
            .map((item) => poolRowSchema.safeParse(item))
            .filter((r): r is { success: true; data: z.infer<typeof poolRowSchema> } => r.success)
            .map((r) => r.data);
          setPoolEntries(parsedPool);
        }

        if (!append && parsedBatches[0] && !selectedBatch) {
          await loadBatchDetail(parsedBatches[0].id, ctrl.signal);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError' || myGen !== genRef.current) return;
        setErrorMsg('NETWORK_ERROR: Unable to load standby callouts.');
      } finally {
        if (myGen === genRef.current) setLoading(false);
      }
    },
    [buildPanelHeaders, canManage, handleApiFailure, loadBatchDetail, selectedBatch]
  );

  useEffect(() => {
    void refreshData(null, false);
    return () => {
      abortRef.current?.abort();
    };
  }, [refreshData]);

  const handleLaunchBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetBookingId || mutating) return;
    setMutating(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const idemKey = `callout-${targetBookingId.slice(0, 8)}-${Date.now()}`;
      const body: Record<string, unknown> = {
        bookingId: targetBookingId,
        triggerCode,
        channelCode,
        requestedHeadcount: Math.max(1, Math.min(500, Number(requestedHeadcount) || 1)),
      };
      if (targetOrigAsgId) body.originalAssignmentId = targetOrigAsgId;
      if (zoneCodeInput.trim()) body.zoneCode = zoneCodeInput.trim().toUpperCase();

      const res = await fetch('/api/v1/standby-callouts/batches', {
        method: 'POST',
        credentials: 'include',
        headers: buildPanelHeaders('POST', {
          'Idempotency-Key': idemKey,
        }),
        body: JSON.stringify(body),
      });
      const json: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(handleApiFailure(res.status, json));
        return;
      }
      const createdId = (json as { item?: { id?: string } }).item?.id;
      setNoticeMsg(`Dispatched standby callout batch${createdId ? ` (${createdId.slice(0, 8)})` : ''}.`);
      await refreshData(null, false);
      if (createdId) await loadBatchDetail(createdId);
      onBookingUpdated?.(targetBookingId);
    } finally {
      setMutating(false);
    }
  };

  const handleCancelBatch = async (batchId: string) => {
    if (mutating) return;
    setMutating(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch(`/api/v1/standby-callouts/batches/${encodeURIComponent(batchId)}/cancel`, {
        method: 'POST',
        credentials: 'include',
        headers: buildPanelHeaders('POST'),
        body: JSON.stringify({}),
      });
      const json: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(handleApiFailure(res.status, json));
        return;
      }
      setNoticeMsg('Callout batch cancelled with zero worker reliability penalty.');
      await refreshData(null, false);
      await loadBatchDetail(batchId);
    } finally {
      setMutating(false);
    }
  };

  const handlePromoteOffer = async (offerId: string, batch: ClientCalloutBatchDetail) => {
    if (mutating) return;
    const origAsg = batch.originalAssignmentId || targetOrigAsgId;
    if (!origAsg) {
      setErrorMsg('ORIGINAL_ASSIGNMENT_REQUIRED: Select an original assignment seat before promoting.');
      return;
    }
    setMutating(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch(`/api/v1/standby-callouts/offers/${encodeURIComponent(offerId)}/promote`, {
        method: 'POST',
        credentials: 'include',
        headers: buildPanelHeaders('POST'),
        body: JSON.stringify({
          originalAssignmentId: origAsg,
          reason: 'Agency standby desk promoted accepted callout offer',
        }),
      });
      const json: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(handleApiFailure(res.status, json));
        return;
      }
      setNoticeMsg('Standby offer atomically promoted into replacement consent queue.');
      await refreshData(null, false);
      await loadBatchDetail(batch.id);
      onBookingUpdated?.(batch.bookingId);
    } finally {
      setMutating(false);
    }
  };

  if (!canManage) {
    return (
      <SurfaceCard elevation={1} padding="md">
        <p className="text-sm text-[var(--ao-danger-fg)]">
          Standby bench & rapid callout dispatch is restricted to Staffing Agencies and Operations Admins.
        </p>
      </SurfaceCard>
    );
  }

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-5"
      data-testid="standby-callouts-panel"
    >
      <SurfaceCard elevation={1} padding="md" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill tone="petrol" label={copy.liveBadge} />
              <h2 id={headingId} className="ao-editorial-h1 text-xl text-[var(--ao-ink)]">
                {copy.heading}
              </h2>
            </div>
            <p className="text-xs text-[var(--ao-ink-soft)]">{copy.subtitle}</p>
            {asOf && (
              <p className="text-xs text-[var(--ao-muted)] tabular-nums">
                {copy.syncedPrefix}: {formatIsoIst(asOf, lang)} IST
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="secondary"
            className="min-h-11 shrink-0"
            leftIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
            disabled={loading || mutating}
            onClick={() => void refreshData(null, false)}
          >
            {copy.refresh}
          </Button>
        </div>

        <ZeroFeeTrustShield compact />

        <nav aria-label={copy.heading} className="flex flex-wrap gap-2">
          {(['pool', 'callouts', 'confirmations', 'zones', 'history'] as const).map((tab) => {
            const selected = activeTab === tab;
            return (
              <Button
                key={tab}
                type="button"
                variant={selected ? 'primary' : 'secondary'}
                aria-pressed={selected}
                className="min-h-11 text-xs"
                onClick={() => setActiveTab(tab)}
                data-testid={`standby-callouts-tab-${tab}`}
              >
                {copy.tabs[tab]}
              </Button>
            );
          })}
        </nav>
      </SurfaceCard>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[var(--ao-danger-border)] bg-[var(--ao-danger-bg)] p-3 text-xs text-[var(--ao-danger-fg)]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {noticeMsg && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-2 rounded-lg border border-[var(--ao-success-border)] bg-[var(--ao-success-bg)] p-3 text-xs text-[var(--ao-ink)]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-[var(--ao-success-fg)]" aria-hidden="true" />
          <span>{noticeMsg}</span>
        </div>
      )}

      {loading && (
        <SurfaceCard elevation={1} padding="md">
          <p role="status" aria-live="polite" className="text-sm text-[var(--ao-ink-soft)]">
            {copy.loading}
          </p>
        </SurfaceCard>
      )}

      {activeTab === 'pool' && !loading && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="standby-pool-view">
          <h3 className="text-base font-semibold text-[var(--ao-ink)]">{copy.tabs.pool}</h3>
          {poolEntries.length === 0 ? (
            <p className="text-sm text-[var(--ao-ink-soft)]">{copy.emptyPool}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {poolEntries.map((row) => {
                const alias = row.workerLabelMasked ?? row.worker_label_masked ?? 'WRK-MASKED';
                const roleName = row.roleName ?? row.role_name ?? 'Banquet Steward';
                const rank = row.priorityRank ?? row.priority_rank ?? 1;
                const status = row.availabilityStatus ?? row.availability_status ?? 'READY';
                return (
                  <div
                    key={row.id}
                    className="rounded-lg border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3 flex items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-mono text-sm font-semibold text-[var(--ao-ink)]">{alias}</p>
                      <p className="text-xs text-[var(--ao-ink-soft)]">
                        {roleName} · Rank #{rank}
                      </p>
                    </div>
                    <StatusPill tone={status === 'READY' ? 'success' : 'petrol'} label={status} />
                  </div>
                );
              })}
            </div>
          )}
        </SurfaceCard>
      )}

      {(activeTab === 'callouts' || activeTab === 'confirmations' || activeTab === 'history') && (
        <>
          {activeTab === 'callouts' && (
            <SurfaceCard elevation={1} padding="md" className="space-y-4">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
                <h3 className="text-base font-semibold text-[var(--ao-ink)]">{copy.launchTitle}</h3>
              </div>
              <p className="text-xs text-[var(--ao-ink-soft)] rounded-md border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] px-3 py-2">
                {copy.externalChannelNote}
              </p>
              <form onSubmit={(e) => void handleLaunchBatch(e)} className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs font-medium text-[var(--ao-ink)]">
                  <span>{copy.bookingLabel}</span>
                  <select
                    value={targetBookingId}
                    onChange={(e) => setTargetBookingId(e.target.value)}
                    className="w-full min-h-11 rounded-md border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
                  >
                    <option value="">-- Select booking --</option>
                    {bookings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title} ({b.roleCode})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs font-medium text-[var(--ao-ink)]">
                  <span>{copy.assignmentLabel}</span>
                  <select
                    value={targetOrigAsgId}
                    onChange={(e) => setTargetOrigAsgId(e.target.value)}
                    className="w-full min-h-11 rounded-md border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
                  >
                    <option value="">-- Select seat if replacing --</option>
                    {assignmentOptions.map((a) => (
                      <option key={a.id} value={a.id}>
                        Seat #{a.seatNo} · {a.workerName || a.workerId.slice(0, 8)} ({a.status})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs font-medium text-[var(--ao-ink)]">
                  <span>{copy.triggerLabel}</span>
                  <select
                    value={triggerCode}
                    onChange={(e) =>
                      setTriggerCode(e.target.value as typeof triggerCode)
                    }
                    className="w-full min-h-11 rounded-md border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
                  >
                    <option value="NO_SHOW_SHORTFALL">NO_SHOW_SHORTFALL</option>
                    <option value="LAST_MINUTE_DROPOUT">LAST_MINUTE_DROPOUT</option>
                    <option value="AGENCY_ESCALATION">AGENCY_ESCALATION</option>
                    <option value="MANUAL_FILL">MANUAL_FILL</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs font-medium text-[var(--ao-ink)]">
                  <span>{copy.channelLabel}</span>
                  <select
                    value={channelCode}
                    onChange={(e) =>
                      setChannelCode(e.target.value as typeof channelCode)
                    }
                    className="w-full min-h-11 rounded-md border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
                  >
                    <option value="IN_APP">IN_APP (Live)</option>
                    <option value="SMS_TEMPLATE">SMS_TEMPLATE (Provider Unconfigured)</option>
                    <option value="WHATSAPP_TEMPLATE">WHATSAPP_TEMPLATE (Provider Unconfigured)</option>
                    <option value="VOICE_IVR">VOICE_IVR (Provider Unconfigured)</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs font-medium text-[var(--ao-ink)]">
                  <span>{copy.zoneLabel}</span>
                  <input
                    type="text"
                    value={zoneCodeInput}
                    onChange={(e) => setZoneCodeInput(e.target.value)}
                    placeholder="BLR_EAST"
                    className="w-full min-h-11 rounded-md border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)]"
                  />
                </label>

                <label className="space-y-1 text-xs font-medium text-[var(--ao-ink)]">
                  <span>{copy.headcountLabel}</span>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={requestedHeadcount}
                    onChange={(e) => setRequestedHeadcount(Number(e.target.value) || 1)}
                    className="w-full min-h-11 rounded-md border border-[var(--ao-border)] bg-[var(--ao-surface)] px-3 text-sm text-[var(--ao-ink)] tabular-nums"
                  />
                </label>

                <div className="sm:col-span-2 flex justify-end pt-1">
                  <Button
                    type="submit"
                    variant="primary"
                    className="min-h-11"
                    disabled={!targetBookingId || mutating}
                  >
                    {mutating ? copy.launching : copy.launchButton}
                  </Button>
                </div>
              </form>
            </SurfaceCard>
          )}

          {!loading && batches.length === 0 && (
            <SurfaceCard elevation={1} padding="md">
              <p className="text-sm text-[var(--ao-ink-soft)]">{copy.emptyBatches}</p>
            </SurfaceCard>
          )}

          {batches.length > 0 && (
            <div className="space-y-3" data-testid="standby-batches-list">
              {batches.map((b) => (
                <SurfaceCard key={b.id} elevation={1} padding="md" className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusPill tone={batchStatusTone(b.status)} label={b.status} />
                        <span className="font-semibold text-sm text-[var(--ao-ink)]">
                          {b.bookingTitle || b.roleCode}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--ao-ink-soft)] mt-1 tabular-nums">
                        {b.triggerCode} · Candidates {b.candidateCount} · Accepted {b.acceptedCount} ·
                        Promoted {b.promotedCount} / {b.requestedHeadcount} · Expires{' '}
                        {formatIsoIst(b.expiresAt, lang)} IST
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        className="min-h-11 text-xs"
                        onClick={() => void loadBatchDetail(b.id)}
                      >
                        {copy.inspectButton}
                      </Button>
                      {b.status === 'DISPATCHED' && (
                        <Button
                          type="button"
                          variant="danger"
                          className="min-h-11 text-xs"
                          leftIcon={<XCircle className="h-4 w-4" aria-hidden="true" />}
                          disabled={mutating}
                          onClick={() => void handleCancelBatch(b.id)}
                        >
                          {copy.cancelBatchButton}
                        </Button>
                      )}
                    </div>
                  </div>
                </SurfaceCard>
              ))}
              {nextCursor && (
                <div className="flex justify-center">
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11"
                    disabled={loading}
                    onClick={() => void refreshData(nextCursor, true)}
                  >
                    {copy.loadMore}
                  </Button>
                </div>
              )}
            </div>
          )}

          {selectedBatch ? (
            <SurfaceCard elevation={1} padding="md" className="space-y-4" data-testid="standby-batch-inspector">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
                  <h3 className="text-base font-semibold text-[var(--ao-ink)]">
                    Batch Offers & Timeline ({selectedBatch.bookingTitle})
                  </h3>
                </div>
                <StatusPill tone={batchStatusTone(selectedBatch.status)} label={selectedBatch.status} />
              </div>
              <div className="space-y-2">
                {selectedBatch.offers.map((offer) => (
                  <div
                    key={offer.id}
                    className="rounded-lg border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-mono text-sm font-semibold text-[var(--ao-ink)]">
                        {offer.workerAlias} (Rank #{offer.priorityRank})
                      </p>
                      <p className="text-xs text-[var(--ao-ink-soft)]">
                        {offer.derivedStatus} · {offer.channelCode}
                        {offer.zoneCode ? ` · Zone ${offer.zoneCode}` : ''}
                      </p>
                    </div>
                    {offer.canPromote && (
                      <Button
                        type="button"
                        variant="primary"
                        className="min-h-11 text-xs"
                        disabled={mutating}
                        onClick={() => void handlePromoteOffer(offer.id, selectedBatch)}
                      >
                        {copy.promoteButton}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              {selectedBatch.events.length > 0 && (
                <div className="border-t border-[var(--ao-border)] pt-3 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ao-ink-soft)]">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Append-Only Callout Audit Events</span>
                  </div>
                  <ul className="space-y-1 text-xs text-[var(--ao-muted)] tabular-nums">
                    {selectedBatch.events.slice(0, 10).map((ev) => (
                      <li key={ev.id}>
                        {formatIsoIst(ev.createdAt, lang)} IST · {ev.eventCode} ({ev.reasonCode})
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </SurfaceCard>
          ) : (
            activeTab === 'confirmations' &&
            !loading && (
              <SurfaceCard elevation={1} padding="md">
                <p className="text-sm text-[var(--ao-ink-soft)]">{copy.emptyConfirmations}</p>
              </SurfaceCard>
            )
          )}
        </>
      )}

      {activeTab === 'zones' && !loading && (
        <SurfaceCard elevation={1} padding="md" className="space-y-3" data-testid="standby-zones-view">
          <h3 className="text-base font-semibold text-[var(--ao-ink)]">{copy.tabs.zones}</h3>
          {zones.length === 0 ? (
            <p className="text-sm text-[var(--ao-ink-soft)]">{copy.emptyZones}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {zones.map((zItem) => {
                const bandLabel =
                  zItem.readyBand === 'NONE'
                    ? copy.noDataState
                    : zItem.suppressed
                      ? copy.insufficientSample
                      : `${zItem.readyBand} (${zItem.readyCount ?? zItem.readyBand})`;
                return (
                  <div
                    key={zItem.id}
                    className="rounded-lg border border-[var(--ao-border)] bg-[var(--ao-tonal-soft)] p-3 flex items-start justify-between gap-2"
                  >
                    <div>
                      <div className="flex items-center gap-1.5">
                        <MapPin className="h-4 w-4 text-[var(--ao-petrol)]" aria-hidden="true" />
                        <span className="text-sm font-semibold text-[var(--ao-ink)]">
                          {zItem.venueLabel}
                        </span>
                      </div>
                      <p className="text-xs font-mono text-[var(--ao-muted)] mt-0.5 tabular-nums">
                        {zItem.zoneCode} · {zItem.radiusMeters}m
                      </p>
                    </div>
                    <StatusPill
                      tone={
                        zItem.suppressed
                          ? 'warn'
                          : zItem.readyBand === 'NONE'
                            ? 'neutral'
                            : 'success'
                      }
                      label={bandLabel}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </SurfaceCard>
      )}
    </section>
  );
}

export default StandbyCalloutsPanel;
