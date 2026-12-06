#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
椰风小岛 · 业务数据生成器（测试环境快照）

原则：
- 只生成本来就存在的"现实痕迹"，不生成任何"判断规则/答案"；
- 时间锚点：今天 = 2026-12-05；历史窗口 90 天；
- 分布依据：Olist 真实电商数据集（订单状态/交付时长/评价星级/运费比）+ 2026 年公开费率与行业基准；
- 固定随机种子，可复现。

输出：../数据/*.csv
"""
from __future__ import annotations
import csv, random, datetime as dt, math, os
from pathlib import Path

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
# 每日基础单量：目标 90 天约 6090 单
base_per_day = 70.0
orders = []
oid = 100000
for d in DAYS:
    n = max(0, int(round(random.gauss(base_per_day * day_factor(d), 4))))
    for _ in range(n):
        sku = random.choices(list(SKU), weights=[SKU[k]["w"] for k in SKU])[0]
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

# ---------- 物流 ----------
# 头程 18-22 天，尾程 3-5 天；异常：延迟 5%、丢件 0.3%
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
    ))

# ---------- 退货与退款 ----------
# 退货率 6.8%；原因分布
RET_REASONS = [("尺寸/描述不符", 0.31), ("质量问题", 0.22), ("买错/不想要", 0.19),
               ("到货破损", 0.13), ("配件缺失", 0.09), ("物流太慢", 0.06)]
returns = []
for o in orders:
    if o["status"] != "delivered": continue
    sku_ret = SKU[o["sku"]]["ret"]
    if random.random() < sku_ret + 0.012:   # 近期略差于历史均值
        rr = random.choices([r[0] for r in RET_REASONS], weights=[r[1] for r in RET_REASONS])[0]
        returns.append(dict(order_id=o["order_id"], sku=o["sku"], reason=rr,
                            refund_usd="{:.2f}".format(float(o["price_usd"])),
                            date=o["order_date"]))

# ---------- 评价 ----------
# 评价率 6.8%（412 条 / ~6090 单）；星级 5:57.8% 4:19.3% 3:8.2% 1-2:14.7%
STAR_W = [0.578, 0.193, 0.082, 0.147]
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
delivered = [o for o in orders if o["status"] == "delivered"]
for o in delivered:
    if random.random() < 0.053:
        star = random.choices([5, 4, 3, 2, 1], weights=[0.565, 0.190, 0.090, 0.078, 0.077])[0]
        if star >= 4: txt, kind = random.choice(POS), ""
        elif star == 3: txt, kind = random.choice(MID), ""
        else:
            kind = random.choices(list(NEG), weights=[0.36, 0.26, 0.15, 0.10, 0.07, 0.06])[0]
            txt = random.choice(NEG[kind])
        reviews.append(dict(order_id=o["order_id"], sku=o["sku"], star=star,
                            date=o["order_date"], issue_type=kind, text=txt, source="buyer"))

# ---------- 库存与库龄 ----------
# 按近 30 天销量估在库；2 个 SKU 库龄 150+，8 个 90+
recent = [o for o in orders if o["order_date"] >= (TODAY - dt.timedelta(days=30)).isoformat() and o["status"] == "delivered"]
sales30 = {k: 0 for k in SKU}
for o in recent: sales30[o["sku"]] += o["qty"]
inventory = []
aged = {"KF-07": 158, "KF-14": 151, "KF-05": 127, "KF-10": 118, "KF-08": 104,
        "KF-15": 96, "KF-09": 93, "KF-04": 91}
for k in SKU:
    on_hand = max(20, int(sales30[k] * random.uniform(1.1, 2.2)))
    if k in ("KF-07", "KF-14"): on_hand = int(on_hand * 2.4)   # 压货
    age = aged.get(k, random.randint(12, 70))
    inventory.append(dict(sku=k, on_hand=on_hand, in_transit=random.choice([0, 0, 100, 200, 300, 500]),
                          age_days=age, cost_cny=SKU[k]["cost"],
                          storage_monthly_usd="{:.2f}".format(on_hand * (SKU[k]["weight"] / 1000 / 60) * (STORAGE_CUFT_Q4))))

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
        share = 0.6 if sup == "东莞A厂" else (0.25 if sup == "义乌B厂" else 0.15)
        for i, m in enumerate(months):
            drift = 1.0 + (0.015 * i)                       # 温和上涨
            if sup == "台州C厂" and m == dt.date(2026, 11, 1): drift *= 1.08  # 十一月涨价 8%
            # 三家同基准报价：A 质量最稳略贵、B 中等、C 最便宜但交期长（价差 12%–20%）
            factor = {"东莞A厂": 1.05, "义乌B厂": 0.93, "台州C厂": 0.88}[sup]
            base = SKU[k]["cost"] * factor * drift
            quotes.append(dict(
                quote_date=m.isoformat(), sku=k, supplier=sup, moq=cfg["moq"], currency="CNY",
                price_500=f"{base * cfg['tier'][0]:.2f}",
                price_1000=f"{base * cfg['tier'][1]:.2f}",
                price_3000=f"{base * cfg['tier'][2]:.2f}",
                lead_days=cfg["lead"], terms=cfg["terms"],
            ))

# ---------- 供应商沟通记录（真实痕迹）----------
sup_log = [
    ("2026-09-12", "东莞A厂-李经理", "KF-01 这个月的 3000 件按 0.83 的价走，月底前出。"),
    ("2026-09-28", "义乌B厂-小王", "500 件能做，但我们量产线是 3000 起，500 算样品线，单价要 3.2。"),
    ("2026-10-06", "义乌B厂-小王", "上次说的 20 号交，可能要拖到 8 号，厂里在赶别的单。"),
    ("2026-10-24", "深圳D货代", "美西这周舱位紧，头程要按 22 天算，旺季还要加 800 一柜。"),
    ("2026-11-03", "台州C厂-陈工", "原材料涨了，11 月起这个件单价上调 8%，不好意思。"),
    ("2026-11-18", "东莞A厂-李经理", "黑五这批已经出了，视频我一会儿发你，抽检报告随货。"),
    ("2026-11-25", "义乌B厂-小王", "你们那个 KF-07，退货要是多的话建议改结构，我们新模具能省一点料。"),
    ("2026-12-02", "新人", "老员工，KF-07 又来了两条差评，说尺寸比图小。"),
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

# ---------- 广告 ----------
ads = []
for d in DAYS:
    spend_total = random.gauss(85, 12)
    if dt.date(2026, 11, 20) <= d <= dt.date(2026, 12, 1): spend_total *= 1.8
    for k in SKU:
        w = SKU[k]["w"]
        spend = max(0.0, spend_total * w * random.uniform(0.7, 1.3))
        clicks = max(0, int(spend / random.uniform(0.8, 1.2)))
        ctr = random.uniform(0.0034, 0.0048)
        impr = int(clicks / ctr) if ctr else 0
        conv = random.uniform(0.06, 0.13)
        units = int(clicks * conv)
        sales = units * SKU[k]["price"]
        acos = spend / sales if sales > 0 else 0
        ads.append(dict(date=d.isoformat(), sku=k, spend_usd=f"{spend:.2f}", impressions=impr,
                        clicks=clicks, ctr=f"{ctr*100:.2f}%", orders=units,
                        sales_usd=f"{sales:.2f}", acos=f"{acos*100:.1f}%"))

# ---------- 老员工手填的选品单历史 ----------
# 过去 6 个月，13 期；只有结果与口语备注
remarks = [
    "先小批量 150 件试，卖得动再说",
    "这个退了 3 件，先别加",
    "价格压到 14.9 试试，别跟对面硬刚",
    "旺季前得备到 800，晚了排不上",
    "图片要重拍，客户说看着小",
    "工厂说 500 是样品线，先别下单",
    "这个不行，评论里全是尺寸问题",
    "跟卖的那个降价了，先不动价",
    "清仓，60 天没动了",
    "这个夏天的量已经过了，别再压",
    "让 A 厂先出 1000，质量稳",
    "义乌那边便宜 12%，但交期不稳",
]
def remark_for(qty: int) -> str:
    """备注与备货量自洽：小批量说试单，大批量说旺季/压货，清仓说清仓。"""
    if qty <= 200:
        return random.choice(["先小批量试，卖得动再加", "这个量先测一周，别急着加"])
    if qty <= 500:
        return random.choice(["按两周的量走", "这个退了 3 件，先别加太多"])
    if qty <= 1000:
        return random.choice(["旺季前得备够，别断货", "A 厂先出 1000，质量稳"])
    return random.choice(["这品走量，压一批", "春节前这批必须到货"])

plan_dates = [dt.date(2026, 6, 15) + dt.timedelta(days=14 * i) for i in range(13)]
plans = []
for i, pd_ in enumerate(plan_dates):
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
    with p.open("w", newline="", encoding="utf-8-sig") as f:
        wr = csv.DictWriter(f, fieldnames=header)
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
w("供应商报价.csv", quotes)
w("供应商记录.csv", [dict(date=a, contact=b, text=c) for a, b, c in sup_log])
w("平台费率与汇率.csv", [dict(项目=a, 值=b, 说明=c) for a, b, c in rates])
w("广告.csv", ads)
w("选品单历史.csv", plans)

# ---------- 汇总口径 ----------
tot = len(orders)
delivered_n = sum(1 for o in orders if o["status"] == "delivered")
rev_usd = sum(float(o["price_usd"]) for o in orders if o["status"] == "delivered")
stars = {i: sum(1 for r in reviews if r["star"] == i) for i in range(1, 6)}
neg = stars[1] + stars[2]
print("\n=== 生成汇总 ===")
print(f"订单 {tot} 单（delivered {delivered_n}，{delivered_n/tot*100:.1f}%）")
print(f"90 天成交额 ≈ ${rev_usd:,.0f}（≈ ¥{rev_usd*FX:,.0f}）")
print(f"评价 {len(reviews)} 条，1-2 星占比 {neg/len(reviews)*100:.1f}%")
print(f"退货 {len(returns)} 单，退货率 {len(returns)/delivered_n*100:.1f}%")
print(f"在库 SKU {len(inventory)} 个，库龄>90 天 {sum(1 for i in inventory if i['age_days']>90)} 个")
print(f"广告 {len(ads)} 行，选品单 {len(plans)} 行")
