"""V12 Final. Monthly scenarios, separate pilot screening and SQLite batch reconciliation. Synthetic tests only."""
from __future__ import annotations
import math
import random

# ==============================================================================
# FROZEN GLOBAL CONSTANTS (Pilot Baseline — India Sec 115BAA + V11 Drag)
# ==============================================================================
DRAG_BPS = 368                # 3.68% = 1 - 0.98 * 0.99 + 0.007
NET_BPS = 10000 - DRAG_BPS    # 9632
TAX_RATE = 0.2517             # 25.17% Sec 115BAA corporate tax
AFTER_TAX = 1.0 - TAX_RATE    # 0.7483
TARGET_FLOOR_MARGIN = 0.30    # Hard 30.00% post-tax floor
GREEN_TARGET_MARGIN = 0.35    # Buffered >= 35.00% GREEN target

# Baseline operator parameters (Staffing-v11 ch. 37)
N_SIGNED = 80
K_ACTIVE = 64
D_DELIV = 14
U_ACCEPT = 11
H_REMEDY = 2
B_AVOID_PAISE = 21500         # Rs 215.00 net coordination reduction per accepted report
W_SWITCH_PAISE = 1000         # Rs 10.00 monthly switching cost
MIN_SWITCH_EDGE_PAISE = 100   # >= Rs 1.00 strictly positive edge over Local after W
LOCAL_FEE_PAISE = 4500        # Rs 45.00 comparable local fee
FIXED_Q_BASE_PAISE = 30000 + 50000 + 10662  # Rs 906.62 (upkeep + disruption + setup)
REMEDY_UNIT_PAISE = 40170     # Rs 401.70 per full remedy (hotel 200 + agency 100 + workers 101.70)

# Tier 1: Zero-Switching-Loss Local-Cap Tariff
S_BASE_PAISE = 23000          # Rs 230.00/mo base
F_USE_PAISE = 2200            # Rs 22.00/accepted report

# Tier 2: Gain-Share on Independently Verified Recovery (bank-cleared UTR vs 90-day baseline)
THETA_SHARE = 0.55            # 55% platform / 45% operator (Rs 0 billed on failed recovery)
V_SUCC_TARGET_INR = 2000.00   # 25.2% of Rs 7,930/mo leakage pool -> dR=Rs 1,100, op keeps +Rs 900

# Actual Day-1 funded reserve assumption (explicitly tested — never defaulted to required!)
PILOT_DAY1_FUNDED_RESERVE = 40000.00

STATE_RANK = {"GREEN": 0, "AMBER": 1, "RED": 2, "EXIT": 3}
MAX_PILOT_EVENTS = 12         # Frozen controlled pilot cap (per cohort validation phase)


def _require_int(name: str, value: object, *, min_value: int = 0, max_value: int | None = None) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{name} must be an integer (got {type(value).__name__})")
    if value < min_value:
        raise ValueError(f"{name} must be >= {min_value} (got {value})")
    if max_value is not None and value > max_value:
        raise ValueError(f"{name} must be <= {max_value} (got {value})")
    return value


def _require_float(
    name: str, value: object, *, min_value: float = 0.0, max_value: float | None = None,
    allow_negative: bool = False,
) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{name} must be numeric (got {type(value).__name__})")
    f = float(value)
    if not math.isfinite(f):
        raise ValueError(f"{name} must be finite (got {value})")
    if not allow_negative and f < min_value:
        raise ValueError(f"{name} must be >= {min_value} (got {f})")
    if max_value is not None and f > max_value:
        raise ValueError(f"{name} must be <= {max_value} (got {f})")
    return f


def _require_bool(name: str, value: object) -> bool:
    if not isinstance(value, bool):
        raise ValueError(f"{name} must be a bool (got {type(value).__name__})")
    return value


def tier1_fee_paise(u: int, w_switch_paise: int = W_SWITCH_PAISE) -> int:
    _require_int("u", u, min_value=0)
    _require_int("w_switch_paise", w_switch_paise, min_value=0)
    if u == 0:
        return 0
    two_part = S_BASE_PAISE + F_USE_PAISE * u
    local_net_cap = max(0, LOCAL_FEE_PAISE * u - w_switch_paise - MIN_SWITCH_EDGE_PAISE)
    return min(two_part, local_net_cap)


def manual_profit_paise(d: int, cancellations: int = 2, protect_pct: int = 85) -> int:
    """Matched manual monthly profit in integer paise (exact V11 ch. 37 formula)."""
    _require_int("d", d, min_value=0)
    _require_int("cancellations", cancellations, min_value=0)
    _require_int("protect_pct", protect_pct, min_value=0, max_value=100)
    return d * (2300 * protect_pct - 104000) - 960000 - 50000 * cancellations


def operator_profits_paise(
    u: int, *, d: int | None = None, h: int = H_REMEDY,
    b_paise: int = B_AVOID_PAISE, w_paise: int = W_SWITCH_PAISE,
    replays: int = 3, cancellations: int = 2, tier2_net_gain_paise: int = 0,
) -> dict[str, int]:
    """Compare Manual vs Local @ Rs 45 vs Tier 1 (+ optional Tier 2 net operator gain)."""
    _require_int("u", u, min_value=0)
    _require_int("h", h, min_value=0)
    _require_int("b_paise", b_paise, min_value=0)
    _require_int("w_paise", w_paise, min_value=0)
    _require_int("replays", replays, min_value=0)
    _require_int("cancellations", cancellations, min_value=0)
    _require_int("tier2_net_gain_paise", tier2_net_gain_paise, min_value=0)
    deliveries = (u + replays) if d is None else _require_int("d", d, min_value=0)
    if deliveries < u:
        raise ValueError(f"deliveries ({deliveries}) cannot be less than accepted reports u ({u})")
    m = manual_profit_paise(deliveries, cancellations=cancellations)
    q = FIXED_Q_BASE_PAISE + h * REMEDY_UNIT_PAISE
    local_gain = u * (b_paise - LOCAL_FEE_PAISE) - q
    t1_fee = tier1_fee_paise(u, w_switch_paise=w_paise)
    t1_switch = 0 if u == 0 else w_paise
    t1_gain = u * b_paise - t1_fee - q - t1_switch
    return {
        "u": u,
        "d": deliveries,
        "manual": m,
        "local": m + local_gain,
        "tier1": m + t1_gain,
        "tier1_plus_tier2": m + t1_gain + tier2_net_gain_paise,
        "t1_vs_manual": t1_gain,
        "t1_vs_local": t1_gain - local_gain,
        "t12_vs_manual": t1_gain + tier2_net_gain_paise,
    }


def monthly_comparison_only(
    u: int, *, d: int | None = None, h: int = H_REMEDY,
    b_paise: int = B_AVOID_PAISE, w_paise: int = W_SWITCH_PAISE,
    replays: int = 3, cancellations: int = 2,
    min_abs_profit_paise: int = 1,
    projected_tier2_net_paise: int = 0,  # Intentionally NEVER credited for enrollment!
) -> dict:
    """
    Automated pre-enrollment eligibility gate (strictly Tier 1 only).
    Requires ALL of:
      1. Strictly positive absolute Tier 1 monthly profit (>= min_abs_profit_paise, default > Rs 0)
      2. Strictly beats matched Manual alternative (t1_vs_manual > 0)
      3. Strictly beats Local @ Rs 45 after switching cost W (t1_vs_local > 0)
      4. Zero dependence on unverified Tier 2 recoveries (projected_tier2_net_paise ignored)
    """
    _require_int("u", u, min_value=0)
    _require_int("min_abs_profit_paise", min_abs_profit_paise, min_value=1)
    _require_int("projected_tier2_net_paise", projected_tier2_net_paise, min_value=0)
    _ = projected_tier2_net_paise  # Explicitly excluded from enrollment decision
    p = operator_profits_paise(
        u, d=d, h=h, b_paise=b_paise, w_paise=w_paise,
        replays=replays, cancellations=cancellations, tier2_net_gain_paise=0,
    )
    checks = {
        "positive_absolute_profit": p["tier1"] >= min_abs_profit_paise,
        "beats_manual": p["t1_vs_manual"] > 0,
        "beats_local_after_switch": p["t1_vs_local"] > 0,
        "zero_tier2_dependence": True,
    }
    reasons = [name for name, ok in checks.items() if not ok]
    eligible = all(checks.values())
    return {
        "eligible": eligible,
        "decision": "MONTHLY_PASS" if eligible else "HOLD_MANUAL",
        "checks": checks,
        "failed_reasons": reasons,
        "profits": p,
    }


def pilot_case(*, allocation, d, u, cancellations, local_u, h, b_paise=21500,
               local_extra_paise=0, extra_cost_paise=0, replays=None,
               projected_tier2_net_paise=0):
    """Single one-month batch. All allocated bookings must be accounted for."""
    _require_int('allocation', allocation,min_value=1,max_value=12)
    for x in (d,u,cancellations,local_u,h,b_paise,local_extra_paise,extra_cost_paise,projected_tier2_net_paise):
        _require_int('count or paise',x,min_value=0)
    if replays is not None:
        _require_int('replays',replays,min_value=0)
        if replays!=d-u: raise ValueError('Replay mismatch')
    if d+cancellations!=allocation or max(u,local_u)>d or b_paise>35000:
        raise ValueError('Impossible pilot totals or savings')
    p=operator_profits_paise(u,d=d,h=h,cancellations=cancellations,b_paise=b_paise,replays=d-u)
    t=p['tier1']-extra_cost_paise
    l=p['local']+(local_u-u)*(b_paise-4500)+local_extra_paise
    m=p['manual']
    ok=h<=2 and t>100000 and t-m>=10000 and t-l>=1000
    return dict(manual=m,local=l,tier1=t,manual_edge=t-m,local_edge=t-l,
                replays=d-u,tier2_credit=0,decision='PASS' if ok else 'HOLD')

def enroll_operator(db,operator_id,events,**params):
    """One shared SQLite database, immutable reservations, no automatic release."""
    import re,json
    def code(x):
        if not isinstance(x,str) or not re.fullmatch('[A-Za-z0-9_-]{1,48}',x.strip()):
            raise ValueError('Use coded IDs')
        return x.strip().upper()
    key=code(operator_id)
    if not isinstance(events,(tuple,list)):raise ValueError('Supply event IDs')
    ids=[code(x) for x in events]
    if len(ids)!=len(set(ids)):raise ValueError('Duplicate event')
    result=pilot_case(allocation=len(ids),**params)
    if result['decision']!='PASS':raise ValueError('HOLD: operator floors')
    db.execute('BEGIN IMMEDIATE')
    try:
        db.execute('CREATE TABLE IF NOT EXISTS plans(operator TEXT PRIMARY KEY, plan TEXT)')
        db.execute('CREATE TABLE IF NOT EXISTS events(event TEXT PRIMARY KEY, operator TEXT)')
        if db.execute('SELECT count(*) FROM events').fetchone()[0]+len(ids)>12:
            raise ValueError('Shared pilot full')
        if db.execute('SELECT 1 FROM plans WHERE operator=?',(key,)).fetchone():
            raise ValueError('Duplicate operator')
        db.execute('INSERT INTO plans VALUES (?,?)',(key,json.dumps([params,result])))
        for i in ids:
            if db.execute('SELECT 1 FROM events WHERE event=?',(i,)).fetchone():
                raise ValueError('Duplicate event')
            db.execute('INSERT INTO events VALUES (?,?)',(i,key))
        db.commit()
    except BaseException:
        db.rollback()
        raise
    return result

def reconcile(db,operator_id,rows,**costs):
    """Replay actual event outcomes against the exact locked ID set."""
    key=operator_id.strip().upper()
    expected={r[0] for r in db.execute('SELECT event FROM events WHERE operator=?',(key,))}
    if not expected or len(rows)!=len(expected) or {r['event'].strip().upper() for r in rows}!=expected:
        raise ValueError('Missing, duplicate or extra event')
    if any(r['outcome'] not in ('ACCEPT','MANUAL','CANCEL') or
           r['local'] not in ('0','1') or (r['outcome']=='CANCEL' and r['local']=='1')
           or not r['evidence'].strip() for r in rows):
        raise ValueError('Invalid outcome or missing evidence')
    c=sum(r['outcome']=='CANCEL' for r in rows)
    return pilot_case(allocation=len(rows),d=len(rows)-c,u=sum(r['outcome']=='ACCEPT' for r in rows),
                      cancellations=c,local_u=sum(int(r['local']) for r in rows),**costs)


def acq_annuity_inr(n_signed: int, upfront_per_team: float = 240.0, r: float = 0.01, months: int = 12) -> int:
    _require_int("n_signed", n_signed, min_value=0)
    _require_float("upfront_per_team", upfront_per_team, min_value=0.0)
    _require_float("r", r, min_value=0.0)
    _require_int("months", months, min_value=1)
    if n_signed == 0 or upfront_per_team == 0.0:
        return 0
    if r == 0.0:
        return math.ceil((upfront_per_team * n_signed) / months)
    pmt = upfront_per_team * (r / (1.0 - (1.0 + r) ** (-months)))
    return math.ceil(pmt * n_signed)


def acq_unamortized_balance(principal: float, elapsed_months: int, r: float = 0.01, months: int = 12) -> float:
    _require_float("principal", principal, min_value=0.0)
    _require_int("elapsed_months", elapsed_months, min_value=0)
    _require_float("r", r, min_value=0.0)
    _require_int("months", months, min_value=1)
    if principal == 0.0 or elapsed_months >= months:
        return 0.0
    if r == 0.0:
        return max(0.0, principal * (1.0 - elapsed_months / months))
    pmt = principal * (r / (1.0 - (1.0 + r) ** (-months)))
    return max(0.0, principal * (1.0 + r) ** elapsed_months - pmt * (((1.0 + r) ** elapsed_months - 1.0) / r))


def unit_cost_inr(
    k: int, n: int, f_base: float, inc: float, c_team: float, c_a: float,
    alpha: float, c_mod: float, d: int = D_DELIV, u: int = U_ACCEPT,
) -> float:
    _require_int("k", k, min_value=1)
    _require_int("n", n, min_value=k)
    _require_float("f_base", f_base, min_value=0.0)
    _require_float("inc", inc, min_value=0.0)
    _require_float("c_team", c_team, min_value=0.0)
    _require_float("c_a", c_a, min_value=0.0)
    _require_float("alpha", alpha, min_value=0.0, max_value=1.0)
    _require_float("c_mod", c_mod, min_value=0.0)
    _require_int("d", d, min_value=0)
    _require_int("u", u, min_value=0, max_value=d)
    f_acq = acq_annuity_inr(n)
    f_tot = f_base + f_acq
    shared = ((1.285 * f_tot) + inc) / k
    shared_ceil = math.ceil(shared * 100.0) / 100.0
    return shared_ceil + c_team + d * c_a + u * 0.25 + alpha * c_mod


def dynamic_shutdown_reserve(
    *, k: int, n: int, f_base: float, c_team: float, c_a: float,
    c_mod: float, alpha: float, d: int, u: int, elapsed_months: int = 0,
) -> dict[str, float]:
    _require_int("k", k, min_value=0)
    _require_int("n", n, min_value=k)
    _require_float("f_base", f_base, min_value=0.0)
    _require_float("c_team", c_team, min_value=0.0)
    _require_float("c_a", c_a, min_value=0.0)
    _require_float("c_mod", c_mod, min_value=0.0)
    _require_float("alpha", alpha, min_value=0.0, max_value=1.0)
    _require_int("d", d, min_value=0)
    _require_int("u", u, min_value=0, max_value=d)
    _require_int("elapsed_months", elapsed_months, min_value=0)
    fixed_notice_overrun = round(f_base * 1.25, 2)
    var_runoff = round(k * (c_team + d * c_a + u * 0.25 + alpha * c_mod), 2)
    closeout_incident = round(2300.00 * max(1, math.ceil(max(1, k) / 64.0)), 2)
    statutory_final_filings = 3500.00 + round(10.00 * max(0, k - 64), 2)
    legal_notice_settlement = 2500.00 + round(15.00 * max(0, k - 64), 2)
    dpdp_export_purge = round(3000.00 + 25.00 * k, 2)
    remedy_count = max(2, math.ceil(max(1, k) / 32.0))
    remedy_contingency = round(remedy_count * 401.70, 2)
    gross_exit_reserve = round(
        fixed_notice_overrun + var_runoff + closeout_incident
        + statutory_final_filings + legal_notice_settlement
        + dpdp_export_purge + remedy_contingency,
        2,
    )
    unamort_acq = round(acq_unamortized_balance(240.0 * n, elapsed_months), 2)
    return {
        "fixed_notice_overrun": fixed_notice_overrun,
        "var_runoff": var_runoff,
        "closeout_incident": closeout_incident,
        "statutory_final_filings": statutory_final_filings,
        "legal_notice_settlement": legal_notice_settlement,
        "dpdp_export_purge": dpdp_export_purge,
        "remedy_count": float(remedy_count),
        "remedy_contingency": remedy_contingency,
        "gross_exit_reserve": gross_exit_reserve,
        "unamort_acq_balance": unamort_acq,
        "total_capital_at_risk": round(gross_exit_reserve + unamort_acq, 2),
    }


def classify_state(
    *, pre_tax_cash_per_team: float, unpaid_claim_breach: bool,
    reserve_balance: float, required_exit_reserve: float,
    post_tax_margin: float, consecutive_amber_months: int,
    c_a: float, f_base: float, mrr_verified: float,
    h_remedies: int, q_paid_share: float,
) -> str:
    """MECE priority-ordered 4-state circuit breaker (EXIT -> RED -> AMBER -> GREEN)."""
    _require_float("pre_tax_cash_per_team", pre_tax_cash_per_team, allow_negative=True)
    _require_bool("unpaid_claim_breach", unpaid_claim_breach)
    _require_float("reserve_balance", reserve_balance, min_value=0.0)
    _require_float("required_exit_reserve", required_exit_reserve, min_value=0.0)
    if isinstance(post_tax_margin, bool) or not isinstance(post_tax_margin, (int, float)) or math.isnan(post_tax_margin):
        raise ValueError(f"post_tax_margin must be a non-NaN number (got {post_tax_margin})")
    _require_int("consecutive_amber_months", consecutive_amber_months, min_value=0)
    _require_float("c_a", c_a, min_value=0.0)
    _require_float("f_base", f_base, min_value=0.0)
    _require_float("mrr_verified", mrr_verified, min_value=0.0)
    _require_int("h_remedies", h_remedies, min_value=0)
    _require_float("q_paid_share", q_paid_share, min_value=0.0, max_value=1.0)
    if (
        pre_tax_cash_per_team < 0.0
        or unpaid_claim_breach
        or reserve_balance < required_exit_reserve
    ):
        return "EXIT"

    if (
        post_tax_margin < 0.15
        or consecutive_amber_months >= 2
        or c_a > 7.00
        or f_base > 0.30 * mrr_verified
        or h_remedies > 2
    ):
        return "RED"

    if (
        post_tax_margin < TARGET_FLOOR_MARGIN
        or c_a > 4.00
        or q_paid_share < 0.355
        or f_base > 0.24 * mrr_verified
    ):
        return "AMBER"

    return "GREEN"


def evaluate_scenario(
    label: str, *, k: int, n: int, u: int, d: int, h: int,
    f_base: float, inc: float, c_team: float, c_a: float, c_mod: float,
    alpha: float, phi: float, actual_reserve_balance: float,
    v_succ: float = V_SUCC_TARGET_INR, theta: float = THETA_SHARE,
    consecutive_amber: int = 0, unpaid_breach: bool = False,
    elapsed_months: int = 0,
) -> dict:
    """Evaluate a live scenario against an EXPLICIT actual_reserve_balance (no tautology)."""
    _require_float("alpha", alpha, min_value=0.0, max_value=1.0)
    _require_float("phi", phi, min_value=0.0, max_value=1.0)
    _require_float("actual_reserve_balance", actual_reserve_balance, min_value=0.0)
    _require_float("v_succ", v_succ, min_value=0.0)
    _require_float("theta", theta, min_value=0.0, max_value=1.0)
    q = alpha * (1.0 - phi)
    r0 = tier1_fee_paise(u) / 100.0
    dR = theta * v_succ
    r_avg = round(r0 + q * dR, 2)
    r_net = math.floor(r_avg * 100.0 * NET_BPS / 10000.0) / 100.0
    c_avg = round(unit_cost_inr(k, n, f_base, inc, c_team, c_a, alpha, c_mod, d=d, u=u), 2)
    pre = round(r_net - c_avg, 2)
    post = round(pre * AFTER_TAX, 2) if pre > 0 else pre
    margin = (post / r_avg) if r_avg > 0 else -math.inf
    mrr_fleet = round(r_avg * k, 2)
    opex_ratio_pct = math.inf if mrr_fleet <= 0.0 else (f_base / mrr_fleet) * 100.0
    res = dynamic_shutdown_reserve(
        k=k, n=n, f_base=f_base, c_team=c_team, c_a=c_a, c_mod=c_mod,
        alpha=alpha, d=d, u=u, elapsed_months=elapsed_months,
    )
    req_exit = res["gross_exit_reserve"]
    reserve_gap = round(actual_reserve_balance - req_exit, 2)
    state = classify_state(
        pre_tax_cash_per_team=pre,
        unpaid_claim_breach=unpaid_breach,
        reserve_balance=actual_reserve_balance,
        required_exit_reserve=req_exit,
        post_tax_margin=margin,
        consecutive_amber_months=consecutive_amber,
        c_a=c_a,
        f_base=f_base,
        mrr_verified=mrr_fleet,
        h_remedies=h,
        q_paid_share=q,
    )
    return {
        "label": label, "k": k, "u": u, "q": q, "r0": r0, "r_avg": r_avg,
        "c_avg": c_avg, "pre": pre, "post": post,
        "margin_pct": -math.inf if math.isinf(margin) else margin * 100.0,
        "fleet_post": round(post * k, 2), "mrr_fleet": mrr_fleet,
        "opex_ratio_pct": opex_ratio_pct,
        "actual_reserve": actual_reserve_balance, "req_exit_reserve": req_exit,
        "reserve_gap": reserve_gap, "state": state,
    }


def run_all_tests() -> None:
    # 1. Zero-revenue & zero-k safety (formerly raised ZeroDivisionError!)
    z = evaluate_scenario(
        "ZERO_REV_STRESS (u=0, q=0, k=64)", k=64, n=80, u=0, d=3, h=0,
        f_base=11500, inc=1200, c_team=75, c_a=4, c_mod=15, alpha=0.0, phi=1.0,
        actual_reserve_balance=PILOT_DAY1_FUNDED_RESERVE,
    )
    assert z["mrr_fleet"] == 0.0
    assert math.isinf(z["opex_ratio_pct"]) and z["opex_ratio_pct"] > 0
    assert math.isinf(z["margin_pct"]) and z["margin_pct"] < 0
    assert z["state"] == "EXIT"
    try:
        unit_cost_inr(0, 0, 11500, 1200, 75, 4, 0.5, 15)
    except ValueError:
        pass
    else:
        raise AssertionError("k=0 must raise ValueError")

    # 2. Tier 1 monotonicity + zero switching loss vs Local @ Rs 45 across u = 0..25
    prev_fee = -1
    for u in range(26):
        f_t1 = tier1_fee_paise(u)
        assert f_t1 >= prev_fee, f"tier1_fee_paise not monotonic at u={u}"
        prev_fee = f_t1
        if u == 0:
            assert f_t1 == 0
        else:
            assert LOCAL_FEE_PAISE * u - (f_t1 + W_SWITCH_PAISE) >= MIN_SWITCH_EDGE_PAISE

    # 3. Operator profitability vs BOTH matched Manual AND Local across u = 0..20 (H = 0, 1, 2)
    print("=== OPERATOR PROFIT VS MANUAL & LOCAL (u = 0..20, H = 2, replays = 3, B = Rs 215) ===")
    first_beats_manual = {}
    for h in (0, 1, 2):
        first_beats_manual[h] = next(
            u for u in range(21) if operator_profits_paise(u, h=h)["t1_vs_manual"] > 0
        )
    assert first_beats_manual == {0: 6, 1: 8, 2: 11}, f"Unexpected break-evens: {first_beats_manual}"
    for u in [0, 5, 8, 9, 10, 11, 14, 18, 20]:
        op = operator_profits_paise(u, h=2, tier2_net_gain_paise=90000)  # +Rs 900 net on verified Tier 2
        assert op["tier1"] >= op["local"] or u == 0
        print(
            f"  u={u:2d} (d={op['d']:2d}): Manual=Rs {op['manual']/100:8.2f} | Local=Rs {op['local']/100:8.2f} | "
            f"T1=Rs {op['tier1']/100:8.2f} (vs M: {op['t1_vs_manual']/100:+8.2f}, vs L: {op['t1_vs_local']/100:+6.2f}) | "
            f"T1+T2=Rs {op['tier1_plus_tier2']/100:8.2f}"
        )
    print(f"  Exact pure Tier 1 break-even vs Manual (replays=3, B=Rs 215): H=0 -> u>={first_beats_manual[0]}, H=1 -> u>={first_beats_manual[1]}, H=2 -> u>={first_beats_manual[2]}")

    # 4. Strengthened randomized MECE + exact predicate + monotonicity tests (10,000 tuples)
    rng = random.Random(20261224)
    for _ in range(10000):
        inp = dict(
            pre_tax_cash_per_team=rng.uniform(-200, 600),
            unpaid_claim_breach=rng.choice([True, False]),
            reserve_balance=rng.uniform(0, 100000),
            required_exit_reserve=rng.uniform(20000, 70000),
            post_tax_margin=rng.uniform(-0.3, 0.55),
            consecutive_amber_months=rng.randint(0, 4),
            c_a=rng.uniform(1, 15),
            f_base=rng.uniform(3000, 30000),
            mrr_verified=rng.uniform(0, 150000),
            h_remedies=rng.randint(0, 5),
            q_paid_share=rng.uniform(0.0, 1.0),
        )
        st = classify_state(**inp)
        exit_cond = (
            inp["pre_tax_cash_per_team"] < 0.0
            or inp["unpaid_claim_breach"]
            or inp["reserve_balance"] < inp["required_exit_reserve"]
        )
        red_cond = (
            inp["post_tax_margin"] < 0.15
            or inp["consecutive_amber_months"] >= 2
            or inp["c_a"] > 7.00
            or inp["f_base"] > 0.30 * inp["mrr_verified"]
            or inp["h_remedies"] > 2
        )
        amber_cond = (
            inp["post_tax_margin"] < TARGET_FLOOR_MARGIN
            or inp["c_a"] > 4.00
            or inp["q_paid_share"] < 0.355
            or inp["f_base"] > 0.24 * inp["mrr_verified"]
        )
        # Exact MECE equivalence check (independent oracle)
        if st == "EXIT":
            assert exit_cond
        elif st == "RED":
            assert (not exit_cond) and red_cond
        elif st == "AMBER":
            assert (not exit_cond) and (not red_cond) and amber_cond
        else:
            assert st == "GREEN" and (not exit_cond) and (not red_cond) and (not amber_cond)

        # Monotonicity: worsening ANY single risk parameter must never downgrade severity
        r0 = STATE_RANK[st]
        for worsen in (
            dict(pre_tax_cash_per_team=inp["pre_tax_cash_per_team"] - 100.0),
            dict(reserve_balance=max(0.0, inp["reserve_balance"] - 10000.0)),
            dict(post_tax_margin=inp["post_tax_margin"] - 0.10),
            dict(consecutive_amber_months=inp["consecutive_amber_months"] + 1),
            dict(c_a=inp["c_a"] + 2.0),
            dict(f_base=inp["f_base"] + 5000.0),
            dict(h_remedies=inp["h_remedies"] + 1),
            dict(q_paid_share=max(0.0, inp["q_paid_share"] - 0.10)),
            dict(mrr_verified=max(0.0, inp["mrr_verified"] - 10000.0)),
        ):
            st_worse = classify_state(**{**inp, **worsen})
            assert STATE_RANK[st_worse] >= r0, f"Monotonicity violated: {st} -> {st_worse} under {worsen}"

    # 5. Live scenario evaluation with ACTUAL available reserve balances
    print("\n=== FROZEN PILOT SCENARIO MATRIX (ACTUAL DAY-1 RESERVE = Rs 40,000 UNLESS SCALED) ===")
    cases = [
        evaluate_scenario("GREEN (Pilot Base, k=64, q=37.5%, u=11)", k=64, n=80, u=11, d=14, h=2, f_base=11500, inc=1200, c_team=75, c_a=4, c_mod=15, alpha=0.50, phi=0.25, actual_reserve_balance=40000.00),
        evaluate_scenario("AMBER (Base, low q=24.5%, u=11)", k=64, n=80, u=11, d=14, h=2, f_base=11500, inc=1200, c_team=75, c_a=4, c_mod=15, alpha=0.35, phi=0.30, actual_reserve_balance=40000.00),
        evaluate_scenario("GREEN (Base, low u=8, q=37.5%)", k=64, n=80, u=8, d=11, h=2, f_base=11500, inc=1200, c_team=75, c_a=4, c_mod=15, alpha=0.50, phi=0.25, actual_reserve_balance=40000.00),
        evaluate_scenario("EXIT  (Elevated, un-topped Rs 40k res)", k=64, n=80, u=11, d=14, h=2, f_base=15000, inc=1800, c_team=85, c_a=7, c_mod=30, alpha=0.50, phi=0.25, actual_reserve_balance=40000.00),
        evaluate_scenario("AMBER (Elevated, funded Rs 46k res)", k=64, n=80, u=11, d=14, h=2, f_base=15000, inc=1800, c_team=85, c_a=7, c_mod=30, alpha=0.50, phi=0.25, actual_reserve_balance=46000.00),
        evaluate_scenario("RED   (Severe, funded Rs 53k res)", k=64, n=80, u=11, d=14, h=2, f_base=18000, inc=2300, c_team=99, c_a=10, c_mod=40, alpha=0.35, phi=0.30, actual_reserve_balance=53000.00),
        evaluate_scenario("EXIT  (Scale k=100, un-topped Rs 40k)", k=100, n=125, u=11, d=14, h=2, f_base=11500, inc=1200, c_team=75, c_a=4, c_mod=15, alpha=0.50, phi=0.25, actual_reserve_balance=40000.00),
        evaluate_scenario("GREEN (Scale k=100, funded Rs 48k)", k=100, n=125, u=11, d=14, h=2, f_base=11500, inc=1200, c_team=75, c_a=4, c_mod=15, alpha=0.50, phi=0.25, actual_reserve_balance=48000.00),
        evaluate_scenario("GREEN (Scale k=160, funded Rs 65k)", k=160, n=200, u=11, d=14, h=2, f_base=14000, inc=2300, c_team=75, c_a=4, c_mod=15, alpha=0.50, phi=0.25, actual_reserve_balance=65000.00),
    ]
    for c in cases:
        opex_str = "inf" if math.isinf(c["opex_ratio_pct"]) else f"{c['opex_ratio_pct']:.1f}%"
        print(
            f"  [{c['state']:5s}] {c['label']}: R_avg=Rs {c['r_avg']:.2f}, C=Rs {c['c_avg']:.2f}, "
            f"Post=Rs {c['post']:+.2f} ({c['margin_pct']:+.2f}%), F/MRR={opex_str}, "
            f"Res=Rs {c['actual_reserve']:,.0f}/{c['req_exit_reserve']:,.2f} (gap {c['reserve_gap']:+,.2f})"
        )

    assert cases[0]["state"] == "GREEN" and cases[0]["margin_pct"] >= 35.0
    assert cases[1]["state"] == "AMBER"
    assert cases[2]["state"] == "GREEN" and cases[2]["margin_pct"] >= 30.0
    assert cases[3]["state"] == "EXIT" and cases[3]["reserve_gap"] < 0   # Real shortfall caught!
    assert cases[4]["state"] == "AMBER" and cases[4]["reserve_gap"] > 0
    assert cases[5]["state"] == "RED" and cases[5]["post"] > 0.0
    assert cases[6]["state"] == "EXIT" and cases[6]["reserve_gap"] < 0   # Must top up reserve before scaling!
    assert cases[7]["state"] == "GREEN" and cases[7]["margin_pct"] >= 40.0
    assert cases[8]["state"] == "GREEN" and cases[8]["margin_pct"] >= 45.0

    # 6. Automated operator-level enrollment eligibility gate (strictly Tier 1 only)
    print("\n=== OPERATOR MONTHLY_PASSMENT ELIGIBILITY GATE (TIER 1 ONLY — ZERO TIER 2 CREDIT) ===")
    min_enroll_u = {}
    for h in (0, 1, 2):
        min_enroll_u[h] = next(
            u for u in range(26) if monthly_comparison_only(u, h=h)["eligible"]
        )
        print(f"  H={h} remedies: first MONTHLY_PASS-eligible usage (Tier 1 alone, profit > Rs 0) = u>={min_enroll_u[h]}")

    # Verify projected Tier 2 CANNOT override a failing Tier 1 gate (e.g. u=10, H=2)
    g_reject = monthly_comparison_only(10, h=2, projected_tier2_net_paise=90000)
    assert not g_reject["eligible"] and g_reject["decision"] == "HOLD_MANUAL"
    assert g_reject["failed_reasons"] == ["beats_manual"]

    # Verify low-usage u=8, H=1 beats Manual & Local YET fails positive absolute profit -> HOLD_MANUAL
    g_neg_abs = monthly_comparison_only(8, h=1, projected_tier2_net_paise=90000)
    assert g_neg_abs["checks"]["beats_manual"] and g_neg_abs["checks"]["beats_local_after_switch"]
    assert not g_neg_abs["checks"]["positive_absolute_profit"]
    assert not g_neg_abs["eligible"] and g_neg_abs["decision"] == "HOLD_MANUAL"

    # Verify u=11, H=2 passes ALL 4 checks with zero Tier 2 credit (and also clears V11's > Rs 1,000 floor)
    g_pass = monthly_comparison_only(11, h=2, min_abs_profit_paise=100001)
    assert g_pass["eligible"] and g_pass["decision"] == "MONTHLY_PASS"
    assert g_pass["profits"]["tier1"] == 238298
    assert g_pass["profits"]["t1_vs_manual"] == 17298
    assert g_pass["profits"]["t1_vs_local"] == 1300
    print(
        f"  u=10, H=2 (with +Rs 900 projected T2 ignored): {g_reject['decision']} (failed: {g_reject['failed_reasons']})\n"
        f"  u= 8, H=1 (beats M & L, abs=Rs {g_neg_abs['profits']['tier1']/100:.2f} <= 0): {g_neg_abs['decision']} (failed: {g_neg_abs['failed_reasons']})\n"
        f"  u=11, H=2 (abs=Rs {g_pass['profits']['tier1']/100:.2f}, vs M=+Rs {g_pass['profits']['t1_vs_manual']/100:.2f}, vs L=+Rs {g_pass['profits']['t1_vs_local']/100:.2f}): {g_pass['decision']}"
    )

    import sqlite3,tempfile
    from pathlib import Path
    def reject(fn):
        try:fn()
        except ValueError:return
        raise AssertionError('Invalid request accepted')
    for fn in (lambda:tier1_fee_paise(True),lambda:tier1_fee_paise(-1),
               lambda:operator_profits_paise(10,d=9),lambda:manual_profit_paise(10,protect_pct=101),
               lambda:unit_cost_inr(64,80,float('nan'),1200,75,4,.5,15),
               lambda:unit_cost_inr(64,80,11500,1200,75,4,1.5,15),
               lambda:unit_cost_inr(81,80,11500,1200,75,4,.5,15),
               lambda:_require_bool('breach',1)):reject(fn)
    plan=dict(d=12,u=11,local_u=11,cancellations=0,h=2)
    ids=[f'E{i}' for i in range(12)]
    with tempfile.TemporaryDirectory() as td:
        path=Path(td)/'test.db'
        db=sqlite3.connect(path)
        for patch in [dict(d=14),dict(u=13),dict(replays=3),dict(cancellations=2),dict(local_u=12),
                      dict(u=10,projected_tier2_net_paise=90000),dict(h=3),dict(u=True),dict(d=11,cancellations=1)]:
            reject(lambda:enroll_operator(db,'X',ids,**(plan|patch)))
        for op,ls in [(' ',ids),('A',ids+['Z']),('A',ids[:-1]+['e0'])]:
            reject(lambda:enroll_operator(db,op,ls,**plan))
        p=enroll_operator(db,'OP-001',ids,**plan)
        assert (p['tier1'],p['manual'],p['local'],p['tier2_credit'])==(155298,138000,153998,0)
        db.close();db=sqlite3.connect(path)
        for key in ('op-001','OP-002'):
            reject(lambda:enroll_operator(db,key,['X'+i for i in ids],**plan))
        rows=[dict(event=i,outcome='ACCEPT',local='1',evidence='mock') for i in ids]
        rows[-1].update(outcome='MANUAL',local='0')
        assert reconcile(db,'OP-001',rows,h=2)==p
        rows[-1]['local']='1'
        assert reconcile(db,'OP-001',rows,h=2)['local_edge']==-15700
        reject(lambda:reconcile(db,'OP-001',rows[:-1],h=2))
        assert db.execute('SELECT count(*) FROM events').fetchone()[0]==12
        db.close()
    count=0
    for a in range(1,13):
        for d in range(a+1):
            for u in range(d+1):
                for l in range(d+1):
                    for h in range(3):
                        x=pilot_case(allocation=a,d=d,u=u,cancellations=a-d,local_u=l,h=h)
                        m=91500*d-960000-50000*(a-d)
                        q=90662+h*40170
                        t=m-q+u*21500-(min(24000+2200*u,4500*u-100) if u else 0)
                        alt=m-q+l*17000
                        assert (m,t,alt)==(x['manual'],x['tier1'],x['local'])
                        assert (x['decision']=='PASS')==(t>=max(100001,m+10000,alt+1000))
                        count+=1
    print('V12 FINAL: shared-cap, persistence, actual reconciliation and',count,'economic cases passed.')

if __name__=='__main__':
    if not __debug__:raise SystemExit('Run without -O')
    run_all_tests()
