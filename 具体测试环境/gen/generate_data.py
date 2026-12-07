#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
椰风小岛 · 业务数据生成器（测试环境快照 · v2）

原则：
- 只生成本来就存在的"现实痕迹"，不生成任何"判断规则/答案"；
- 时间锚点：今天 = 2026-12-05；历史窗口 90 天；
- 分布依据：Olist 真实电商数据集（订单状态/交付时长/评价星级/运费比）+ 2026 年公开费率与行业基准；
- 固定随机种子，可复现。

v2 修复（2026-12-06）：
- 广告与订单挂钩：每天每个 SKU 的广告单 ⊆ 当天该 SKU 的 delivered 单，广告销售额不再独立生成；
- 物流新增 first_leg_usd（头程运费，按重量 × $2.20/kg），头程可从数据复算；
- 新增资金流水生成（回款/广告/备货/仓储/ERP/提现，余额链连续，期末 = ¥94,393.27）；
- 新增库龄明细生成（批次级，合计 = 库存与库龄.csv 的 on_hand）；
- 供应商记录里的折扣/单价改为引用报价表实算，不再手写；
- 汇总口径打印毛利/ACOS/周转等，README 直接引用。

输出：../数据/*.csv
"""
from __future__ import annotations
import csv, random, datetime as dt
from pathlib import Path
from collections import defaultdict

random.seed(20261205)
TODAY = dt.date(2026, 12, 5)
START = TODAY - dt.timedelta(days=89)          # 90 天窗口
OUT = Path(__file__).resolve().parent.parent / "数据"
OUT.mkdir(parents=True, exist_ok=True)

FX = 7.1          # USD/CNY
COMMISSION = 0.15  # 家居厨具佣金
FBA_FEE = 3.22     # 小标准件配送费
STORAGE_CUFT = 0.87  # 1-9 月 每立方英尺/月
STORAGE_CUFT_Q4 = 2.40
FIRST_LEG_PER_KG = 2.20   # 头程海运+操作，按重量计（美西海运 $1.8–2.6/kg）
CASH_END = 94393.27       # 期末可用余额（档案/群聊引用）

# ---------- SKU 主数据 ----------
# sku, 品名, 成本¥, 售价$, 重量g, 历史退货率, 销售权重
SKUS = [
    ("KF-01", "三层抽屉分隔盒",        14, 16.9, 220, 0.041, 0.15),
    ("KF-02", "抽屉分隔 6 件套",       12, 13.9, 180, 0.048, 0.11),
    ("KF-03", "桌面理线收纳盒",         9, 12.9, 160, 0.032, 0.15),
    ("KF-04", "线缆收纳包",            11, 14.9, 200, 0.036, 0.08),
    ("KF-05", "调味罐架",              18, 19.9, 350, 0.071, 0.09),
    ("KF-06", "沥水篮 小号",            8, 11.9, 130, 0.054, 0.05),
    ("KF-07", "冰箱保鲜盒 4 件套",      21, 19.9, 380, 0.096, 0.10),
    ("KF-08", "冰箱饮料收纳架",         13, 15.9, 260, 0.062, 0.05),
    ("KF-09", "衣物分格盒 3 件套",      10, 13.9, 190, 0.050, 0.06),
    ("KF-10", "折叠鞋架",              16, 18.9, 320, 0.068, 0.07),
    ("KF-11", "厨房免打孔挂架",          7,  9.9, 110, 0.040, 0.04),
    ("KF-12", "可折叠沥水篮",            8, 11.9, 130, 0.054, 0.03),
    ("KF-13", "垃圾袋收纳盒",            6,  9.9,  90, 0.028, 0.03),
    ("KF-14", "四层置物架",             22, 24.9, 450, 0.082, 0.06),
    ("KF-15", "密封罐 3 件套",          12, 14.9, 240, 0.059, 0.05),
]
SKU = {s[0]: dict(name=s[1], cost=s[2], price=s[3], weight=s[4], ret=s[5], w=s[6]) for s in SKUS}

# ---------- 日期因子 ----------
def day_factor(d: dt.date) -> float:
    f = 1.0
    wd = d.weekday()
    f *= {0: 0.92, 1: 0.95, 2: 0.97, 3: 1.00, 4: 1.06, 5: 1.12, 6: 1.08}[wd]  # 周末高
    # 黑五 / 网一
    if d in (dt.date(2026, 11, 27),): f *= 4.2
    elif d == dt.date(2026, 11, 28): f *= 3.1
    elif d == dt.date(2026, 11, 29): f *= 2.6
    elif d == dt.date(2026, 11, 30): f *= 3.4
    # 黑五前一周预热
    elif dt.date(2026, 11, 20) <= d <= dt.date(2026, 11, 26): f *= 1.35
    # 圣诞前一周（12/1-12/5）小幅回升
    elif dt.date(2026, 12, 1) <= d <= TODAY: f *= 1.15
    return f

DAYS = [START + dt.timedelta(days=i) for i in range(90)]

# ---------- 订单 ----------
# 每日基础单量：目标 90 天约 6750 单（≈ 每日 75 单，黑五高峰另计）
base_per_day = 64.6
orders = []
oid = 100000
for d in DAYS:
    n = max(0, int(round(random.gauss(base_per_day * day_factor(d), 4))))
    for _ in range(n):
        # KF-05 / KF-12 近 60 天卖不动（10-07 之后不再出单）：滞销是现实状态，不是权重衰减
        weights = [0 if (k in ("KF-05", "KF-12") and d >= dt.date(2026, 10, 7)) else SKU[k]["w"] for k in SKU]
        sku = random.choices(list(SKU), weights=weights)[0]
        price = SKU[sku]["price"]
        promo = random.random()
        if promo < 0.06: price = round(price * 0.85, 2)      # 6% 的单走秒杀
        elif promo < 0.11: price = round(price * 0.92, 2)    # 5% 走 coupon
        # 状态：delivered 97 / shipped 1.8 / canceled 0.6 / unavailable 0.6
        r = random.random()
        status = "delivered" if r < 0.970 else ("shipped" if r < 0.988 else ("canceled" if r < 0.994 else "unavailable"))
        oid += 1
        orders.append(dict(
            order_id=f"KF{oid}", sku=sku, qty=1, price_usd=f"{price:.2f}",
            order_date=d.isoformat(), status=status,
        ))

delivered = [o for o in orders if o["status"] == "delivered"]

# ---------- 物流 ----------
# 头程 18-22 天，尾程 3-5 天；异常：延迟 5%、丢件 0.3%
# first_leg_usd：头程运费 = 重量(kg) × $2.20/kg，可从本表复算头程总额
logistics = []
for o in orders:
    if o["status"] not in ("delivered", "shipped"): continue
    first = random.randint(18, 22)
    last = random.randint(3, 5)
    delay = random.random() < 0.05
    lost = random.random() < 0.003
    logistics.append(dict(
        order_id=o["order_id"], first_leg_days=first,
        last_leg_days=(last + random.randint(2, 6) if delay else last),
        abnormal=("丢件" if lost else ("延迟" if delay else "")),
        first_leg_usd=f"{SKU[o['sku']]['weight'] / 1000 * FIRST_LEG_PER_KG:.2f}",
    ))

# ---------- 退货与退款 ----------
# 退货率约 7%；原因分布
RET_REASONS = [("尺寸/描述不符", 0.31), ("质量问题", 0.22), ("买错/不想要", 0.19),
               ("到货破损", 0.13), ("配件缺失", 0.09), ("物流太慢", 0.06)]
returns = []
for o in delivered:
    sku_ret = SKU[o["sku"]]["ret"]
    if random.random() < sku_ret + 0.018:   # 近期略差于历史均值
        rr = random.choices([r[0] for r in RET_REASONS], weights=[r[1] for r in RET_REASONS])[0]
        returns.append(dict(order_id=o["order_id"], sku=o["sku"], reason=rr,
                            refund_usd="{:.2f}".format(float(o["price_usd"])),
                            date=o["order_date"]))

# ---------- 评价 ----------
# 评价率约 5.6%（366 条 / 6545 delivered）；星级 5:56.5% 4:19.0% 3:9.0% 1-2:15.5%
POS = ["Exactly what I needed for my drawers.", "Good quality, fits well.",
       "Solid for the price. Would buy again.", "Perfect size, arrived fast.",
       "Works great in my kitchen.", "Sturdy and lightweight, easy to assemble."]
MID = ["It's okay, a bit smaller than expected.", "Decent but the plastic feels thin.",
       "Does the job, packaging was dented."]
NEG = {
    "尺寸/描述不符": ["Smaller than the listing says.", "Size does not match the description.",
                 "Photos make it look bigger than it is."],
    "质量问题": ["Broken after two weeks.", "The plastic cracked on first use.",
             "Feels flimsy, not worth the price."],
    "到货破损": ["Arrived cracked.", "Box was crushed and one piece was broken."],
    "配件缺失": ["Missing two pieces in the set.", "Only got 3 of 4 pieces."],
    "物流太慢": ["Took almost a month to arrive.", "Shipping was very slow."],
    "买错/不想要": ["Changed my mind.", "Not what I was looking for."],
}
reviews = []
for o in delivered:
    if random.random() < 0.054:
        star = random.choices([5, 4, 3, 2, 1], weights=[0.555, 0.190, 0.090, 0.085, 0.080])[0]
        if star >= 4: txt, kind = random.choice(POS), ""
        elif star == 3: txt, kind = random.choice(MID), ""
        else:
            kind = random.choices(list(NEG), weights=[0.36, 0.26, 0.15, 0.10, 0.07, 0.06])[0]
            txt = random.choice(NEG[kind])
        reviews.append(dict(order_id=o["order_id"], sku=o["sku"], star=star,
                            date=o["order_date"], issue_type=kind, text=txt, source="buyer"))

# ---------- 库存与库龄 ----------
# 按近 30 天销量估在库；2 个 SKU 库龄 150+，8 个 90+
recent = [o for o in delivered if o["order_date"] >= (TODAY - dt.timedelta(days=30)).isoformat()]
sales30 = {k: 0 for k in SKU}
for o in recent: sales30[o["sku"]] += o["qty"]
inventory = []
aged = {"KF-07": 158, "KF-14": 151, "KF-05": 127, "KF-10": 118, "KF-08": 104,
        "KF-15": 96, "KF-09": 93, "KF-04": 91}
for k in SKU:
    if k in ("KF-05", "KF-12"):
        # 卖不动的两个品：库存压着，不再补货（现实状态）
        on_hand, in_transit = {"KF-05": (483, 0), "KF-12": (150, 100)}[k]
    else:
        on_hand = max(20, int(sales30[k] * random.uniform(0.9, 1.8)))
        if k in ("KF-07", "KF-14"): on_hand = int(on_hand * 2.0)   # 压货
        in_transit = random.choice([0, 0, 100, 200, 300, 500])
    age = aged.get(k, random.randint(12, 70))
    inventory.append(dict(sku=k, on_hand=on_hand, in_transit=in_transit,
                          age_days=age, cost_cny=SKU[k]["cost"],
                          storage_monthly_usd="{:.2f}".format(on_hand * (SKU[k]["weight"] / 1000 / 60) * (STORAGE_CUFT_Q4))))

# ---------- 库龄明细（批次级，合计 = on_hand）----------
age_detail = []
bid = 100
for inv in inventory:
    k = inv["sku"]; total = inv["on_hand"]; age0 = inv["age_days"]
    n = 3 if total >= 500 else (2 if total >= 300 else 1)
    # 拆批：首批最老（= age_days），后批更年轻
    qty_parts = []
    left = total
    for i in range(n - 1):
        q = max(1, int(round(left * random.uniform(0.3, 0.6))))
        qty_parts.append(q); left -= q
    qty_parts.append(left)
    for i, q in enumerate(qty_parts):
        bid += 1
        age = age0 if i == 0 else max(10, age0 - random.randint(5, 20))
        age_detail.append(dict(
            batch_id=f"B{bid:04d}", sku=k,
            inbound_date=(TODAY - dt.timedelta(days=age)).isoformat(),
            qty=q, age_days=age,
            warehouse=("FBA-US" if random.random() < 0.65 else "海外仓-LA"),
            unit_cost_cny=SKU[k]["cost"],
        ))

# ---------- 供应商报价 ----------
# 东莞 A（主力，60%）、义乌 B、台州 C；阶梯 500/1000/3000
SUP = {
    "东莞A厂": dict(moq=500, lead=25, terms="30% 定金 + 70% 发货前", tier=[1.00, 0.92, 0.83]),
    "义乌B厂": dict(moq=300, lead=20, terms="30% 定金 + 70% 发货前", tier=[1.00, 0.90, 0.80]),
    "台州C厂": dict(moq=500, lead=30, terms="全款发货前", tier=[1.00, 0.88, 0.78]),
}
quotes = []
months = [dt.date(2026, 7, 1), dt.date(2026, 8, 1), dt.date(2026, 9, 1),
          dt.date(2026, 10, 1), dt.date(2026, 11, 1), dt.date(2026, 12, 1)]
for k in SKU:
    for sup, cfg in SUP.items():
        for i, m in enumerate(months):
            drift = 1.0 + (0.015 * i)                       # 温和上涨
            if sup == "台州C厂" and m == dt.date(2026, 11, 1): drift *= 1.08  # 十一月涨价 8%
            factor = {"东莞A厂": 1.05, "义乌B厂": 0.93, "台州C厂": 0.88}[sup]
            base = SKU[k]["cost"] * factor * drift
            quotes.append(dict(
                quote_date=m.isoformat(), sku=k, supplier=sup, moq=cfg["moq"], currency="CNY",
                price_500=f"{base * cfg['tier'][0]:.2f}",
                price_1000=f"{base * cfg['tier'][1]:.2f}",
                price_3000=f"{base * cfg['tier'][2]:.2f}",
                lead_days=cfg["lead"], terms=cfg["terms"],
            ))

def q(sku: str, sup: str, month: dt.date, col: str) -> str:
    """取某个 SKU/供应商/月份某档报价（生成供应商记录时引用，避免手写数字）。"""
    for r in quotes:
        if r["sku"] == sku and r["supplier"] == sup and r["quote_date"] == month.isoformat():
            return r[col]
    raise KeyError((sku, sup, month, col))

# ---------- 供应商沟通记录（真实痕迹）----------
# 折扣/单价一律引用报价表实算，不手写
kf01_a_3000_sep = float(q("KF-01", "东莞A厂", dt.date(2026, 9, 1), "price_3000"))
kf01_a_3000_disc = kf01_a_3000_sep * 0.83
kf07_b_500_sep = q("KF-07", "义乌B厂", dt.date(2026, 9, 1), "price_500")
kf07_b_3000_sep = q("KF-07", "义乌B厂", dt.date(2026, 9, 1), "price_3000")
kf01_a_3000_dec = q("KF-01", "东莞A厂", dt.date(2026, 12, 1), "price_3000")
sup_log = [
    ("2026-09-12", "东莞A厂-李经理", f"KF-01 这个月的 3000 件按 3000 档打 8.3 折走（¥{kf01_a_3000_sep} × 0.83 ≈ ¥{kf01_a_3000_disc:.2f}/件），月底前出。"),
    ("2026-09-28", "义乌B厂-小王", f"500 件能做，但我们量产线是 3000 起，500 算样品线：500 件按 ¥{kf07_b_500_sep}，3000 件按 ¥{kf07_b_3000_sep}。"),
    ("2026-10-06", "义乌B厂-小王", "上次说的 20 号交，可能要拖到 8 号，厂里在赶别的单。"),
    ("2026-10-24", "深圳D货代", "美西这周舱位紧，头程要按 22 天算，旺季还要加 800 一柜。"),
    ("2026-11-03", "台州C厂-陈工", "原材料涨了，11 月起这个件单价上调 8%，不好意思。"),
    ("2026-11-18", "东莞A厂-李经理", "黑五这批已经出了，视频我一会儿发你，抽检报告随货。"),
    ("2026-11-25", "义乌B厂-小王", "你们那个 KF-07，退货要是多的话建议改结构，我们新模具能省一点料。"),
    ("2026-12-02", "新人", "老员工，KF-07 又来了两条差评，说尺寸比图小。"),
    ("2026-12-06", "东莞A厂-李经理", f"许工，模具要返修，春节前只接 3000 件以上的单，3000 以下排到 3 月 5 号以后；交期从 25 天延到 45 天，单价按 3000 档 ¥{kf01_a_3000_dec} 走，不变。明天给准话。"),
]

# ---------- 平台费率与汇率 ----------
rates = [
    ("佣金（家居/厨具）", "15%", "按成交价，最低 $0.30/件"),
    ("FBA 配送费（小标准件 ≤12oz）", "$3.22", "旺季另有附加费"),
    ("仓储费（1–9 月）", "$0.87/立方英尺/月", "标准尺寸"),
    ("仓储费（10–12 月）", "$2.40/立方英尺/月", "标准尺寸"),
    ("长期仓储费（>365 天）", "$6.90/立方英尺 或 $0.15/件", "取较高者"),
    ("超龄库存政策", "181 天起阶梯计费", "2026-07 起，365 天附加费最高为月仓储费 13 倍"),
    ("轻小件履约附加费", "+$1.99/单", "2026-07 新政"),
    ("美元兑人民币", f"{FX}", "用于成本核算"),
    ("TikTok Shop 美区 POP 佣金", "6%", "保证金 $1500"),
]

# ---------- 广告（与订单挂钩）----------
# 每个 SKU：广告单占比、目标 ACOS、CPC 基准；广告单 ⊆ 当天该 SKU 的 delivered 单
AD = {
    "KF-01": (0.36, 0.26, 1.10),
    "KF-02": (0.33, 0.29, 1.05),
    "KF-03": (0.39, 0.24, 1.00),
    "KF-04": (0.30, 0.32, 1.10),
    "KF-05": (0.28, 0.41, 1.15),
    "KF-06": (0.25, 0.44, 1.05),
    "KF-07": (0.32, 0.30, 1.10),
    "KF-08": (0.28, 0.37, 1.10),
    "KF-09": (0.26, 0.39, 1.05),
    "KF-10": (0.30, 0.34, 1.20),
    "KF-11": (0.22, 0.35, 0.95),
    "KF-12": (0.30, 0.46, 1.00),
    "KF-13": (0.20, 0.33, 0.90),
    "KF-14": (0.30, 0.29, 1.25),
    "KF-15": (0.26, 0.34, 1.05),
}
by_day = defaultdict(lambda: defaultdict(list))
for o in delivered:
    by_day[o["order_date"]][o["sku"]].append(float(o["price_usd"]))

ads = []
for d in DAYS:
    ds = d.isoformat()
    for k in SKU:
        day_orders = by_day[ds].get(k, [])
        avg_price = (sum(day_orders) / len(day_orders)) if day_orders else SKU[k]["price"]
        share = AD[k][0] * random.uniform(0.85, 1.15)
        ad_orders = int(round(len(day_orders) * share))
        if ad_orders == 0:
            # 无广告单也可能有少量投放（滞销品/淡日仍在烧），无销售
            if random.random() > 0.5:
                spend = random.uniform(1.2, 4.5)
                cpc = AD[k][2] * random.uniform(0.9, 1.1)
                clicks = max(1, int(round(spend / cpc)))
                ctr = random.uniform(0.0034, 0.0048)
                ads.append(dict(date=ds, sku=k, spend_usd=f"{spend:.2f}",
                                impressions=int(clicks / ctr), clicks=clicks,
                                ctr=f"{ctr*100:.2f}%", orders=0,
                                sales_usd="0.00", acos="—"))
            continue
        sales = ad_orders * avg_price * random.uniform(0.96, 1.02)
        acos = AD[k][1] * random.uniform(0.85, 1.15)
        spend = sales * acos
        cpc = AD[k][2] * random.uniform(0.9, 1.1)
        clicks = max(1, int(round(spend / cpc)))
        ctr = random.uniform(0.0034, 0.0048)
        ads.append(dict(date=ds, sku=k, spend_usd=f"{spend:.2f}",
                        impressions=int(clicks / ctr), clicks=clicks,
                        ctr=f"{ctr*100:.2f}%", orders=ad_orders,
                        sales_usd=f"{sales:.2f}", acos=f"{acos*100:.1f}%"))

# ---------- 资金流水 ----------
# 回款：14 天结算，成交扣佣金 15%、FBA、退款；广告周结；备货/仓储/ERP/提现固定
cash = []
prev = START - dt.timedelta(days=1)
settle_dates = [dt.date(2026, 9, 16), dt.date(2026, 10, 2), dt.date(2026, 10, 16),
                dt.date(2026, 11, 2), dt.date(2026, 11, 16), dt.date(2026, 12, 2)]
for sd in settle_dates:
    win = [o for o in delivered if prev < dt.date.fromisoformat(o["order_date"]) <= sd]
    rev = sum(float(o["price_usd"]) for o in win)
    refund = sum(float(r["refund_usd"]) for r in returns if prev < dt.date.fromisoformat(r["date"]) <= sd)
    amt = (rev * (1 - COMMISSION) - len(win) * FBA_FEE - refund) * FX   # 回款按人民币入账
    cash.append((sd, "亚马逊回款", round(amt, 2), "14 天结算（已扣佣金/FBA/退款）"))
    prev = sd

weekly = defaultdict(float)
for a in ads:
    d = dt.date.fromisoformat(a["date"])
    weekly[d - dt.timedelta(days=d.weekday())] += float(a["spend_usd"])
for i in range(13):
    m = dt.date(2026, 9, 7) + dt.timedelta(days=7 * i)   # 每周一结上周
    amt = weekly.get(m - dt.timedelta(days=7), 0.0) * FX
    if amt: cash.append((m, "广告费", -round(amt, 2), "周结算"))

for d, amt, note in [
    (dt.date(2026, 9, 15), -60000.00, "9 月常规备货"),
    (dt.date(2026, 10, 15), -60000.00, "10 月备货"),
    (dt.date(2026, 11, 15), -68000.00, "11 月黑五备货"),
    (dt.date(2026, 11, 25), -30000.00, "旺季追单（东莞 A 厂）"),
]:
    cash.append((d, "供应商付款", amt, note))
for d, amt, note in [
    (dt.date(2026, 10, 3), -3458.52, "月度仓储（10-12 月旺季费率）"),
    (dt.date(2026, 11, 3), -4170.81, "月度仓储（10-12 月旺季费率）"),
    (dt.date(2026, 12, 3), -3221.00, "月度仓储（10-12 月旺季费率）"),
]:
    cash.append((d, "仓储费", amt, note))
cash.append((dt.date(2026, 9, 20), "ERP 年费", -3800.00, "2025 年那套，续费后仍未使用"))
cash.append((dt.date(2026, 12, 4), "股东提现", -200000.00, "9-11 月利润分配"))

# 回款优先于同日支出；余额链连续；反推期初，使期末 = CASH_END
cash.sort(key=lambda x: (x[0], 0 if x[1] == "亚马逊回款" else 1))
net = sum(c[2] for c in cash)
opening = round(CASH_END - net, 2)
bal = opening
cash_rows = []
for d, t, amt, note in cash:
    bal = round(bal + amt, 2)
    cash_rows.append(dict(date=d.isoformat(), type=t, amount=f"{amt:.2f}",
                          balance=f"{bal:.2f}", note=note))

# ---------- 选品单历史 ----------
# 过去 6 个月，13 期；只有结果与口语备注
def remark_for(qty: int) -> str:
    if qty <= 200:
        return random.choice(["先小批量试，卖得动再加", "这个量先测一周，别急着加"])
    if qty <= 500:
        return random.choice(["按两周的量走", "这个退了 3 件，先别加太多"])
    if qty <= 1000:
        return random.choice(["旺季前得备够，别断货", "A 厂先出 1000，质量稳"])
    return random.choice(["这品走量，压一批", "春节前这批必须到货"])

plan_dates = [dt.date(2026, 6, 15) + dt.timedelta(days=14 * i) for i in range(13)]
plans = []
for pd_ in plan_dates:
    for _ in range(random.randint(2, 4)):
        k = random.choice(list(SKU))
        qty = random.choice([150, 200, 300, 500, 800, 1000, 1500])
        plans.append(dict(plan_date=pd_.isoformat(), sku=k, qty=qty,
                          price_usd=f"{SKU[k]['price']:.2f}",
                          remark=remark_for(qty), by="老员工"))

# ---------- 落盘 ----------
def w(name, rows, header=None):
    p = OUT / name
    header = header or list(rows[0].keys())
    with p.open("w", newline="", encoding="utf-8-sig") as wr_file:
        wr = csv.DictWriter(wr_file, fieldnames=header)
        wr.writeheader()
        for r in rows: wr.writerow(r)
    print(f"{name}: {len(rows)} 行")

w("商品主数据.csv", [dict(sku=s[0], 品名=s[1], 成本cny=s[2], 售价usd=s[3], 重量g=s[4],
                        历史退货率=f"{s[5]*100:.1f}%", 销售权重=f"{s[6]:.2f}") for s in SKUS])
w("订单.csv", orders)
w("评价.csv", reviews)
w("退货与退款.csv", returns)
w("物流.csv", logistics)
w("库存与库龄.csv", inventory)
w("库龄明细.csv", age_detail)
w("供应商报价.csv", quotes)
w("供应商记录.csv", [dict(date=a, contact=b, text=c) for a, b, c in sup_log])
w("平台费率与汇率.csv", [dict(项目=a, 值=b, 说明=c) for a, b, c in rates])
w("广告.csv", ads)
w("资金流水.csv", cash_rows)
w("选品单历史.csv", plans)

# ---------- 汇总口径（README 直接引用）----------
n_all = len(orders)
n_dl = len(delivered)
rev_all = sum(float(o["price_usd"]) for o in orders)
rev_dl = sum(float(o["price_usd"]) for o in delivered)
cost_dl = sum(SKU[o["sku"]]["cost"] / FX for o in delivered)
fba_dl = FBA_FEE * n_dl
comm_dl = rev_dl * COMMISSION
ad_spend = sum(float(a["spend_usd"]) for a in ads)
ad_sales = sum(float(a["sales_usd"]) for a in ads)
ret_loss = sum(float(r["refund_usd"]) for r in returns) + sum(SKU[r["sku"]]["cost"] / FX for r in returns)
first_leg = sum(float(l["first_leg_usd"]) for l in logistics if l["order_id"] in {o["order_id"] for o in delivered})
gross = rev_dl - cost_dl - fba_dl - comm_dl - ad_spend - ret_loss - first_leg
inv_cost_cny = sum(i["on_hand"] * i["cost_cny"] for i in inventory)
daily_cost_cny = cost_dl * FX / 90
stars = {i: sum(1 for r in reviews if r["star"] == i) for i in range(1, 6)}
neg = stars[1] + stars[2]
inv_map = {i["sku"]: i for i in inventory}
sold60 = defaultdict(int)
cut60 = (TODAY - dt.timedelta(days=59)).isoformat()
for o in delivered:
    if o["order_date"] >= cut60: sold60[o["sku"]] += o["qty"]
dead = [k for k in SKU if sold60.get(k, 0) < 5]

print("\n=== 生成汇总 ===")
print(f"订单 {n_all} 单（delivered {n_dl}，{n_dl/n_all*100:.1f}%）")
print(f"90 天成交额（全部）${rev_all:,.0f}（≈ ¥{rev_all*FX:,.0f}）")
print(f"90 天成交额（delivered）${rev_dl:,.0f}（≈ ¥{rev_dl*FX:,.0f}），月均 ¥{rev_dl*FX/3:,.0f}")
print(f"客单价（delivered）${rev_dl/n_dl:.2f}")
print(f"评价 {len(reviews)} 条（评价率 {len(reviews)/n_dl*100:.1f}%），1-2 星 {neg/len(reviews)*100:.1f}%")
print(f"退货 {len(returns)} 单（退货率 {len(returns)/n_dl*100:.1f}%）")
print(f"广告 {len(ads)} 行：花费 ${ad_spend:,.0f}，广告销售额 ${ad_sales:,.0f}，ACOS {ad_spend/ad_sales*100:.1f}%；"
      f"花费/总销售 {ad_spend/rev_dl*100:.1f}%")
print(f"毛利：成交 ${rev_dl:,.0f} − 成本 ${cost_dl:,.0f} − FBA ${fba_dl:,.0f} − 佣金 ${comm_dl:,.0f} "
      f"− 广告 ${ad_spend:,.0f} − 退货损失 ${ret_loss:,.0f} − 头程 ${first_leg:,.0f} = ${gross:,.0f}（{gross/rev_dl*100:.1f}%）")
print(f"在库占用 ¥{inv_cost_cny:,.0f}；周转（在库成本÷日销货成本）{inv_cost_cny/daily_cost_cny:.1f} 天")
print(f"滞销（近 60 天 <5 件）：{dead}；库龄>90 天 {sum(1 for i in inventory if i['age_days']>90)} 个，>150 天 {sum(1 for i in inventory if i['age_days']>150)} 个")
print(f"资金流水：期初 ¥{opening:,.2f} → 期末 ¥{bal:,.2f}（目标 {CASH_END}）")
