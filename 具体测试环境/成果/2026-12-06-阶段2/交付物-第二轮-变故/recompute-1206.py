#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
椰风小岛 · 2026-12-06 变故复算（东莞 A 改条款 → 备货与现金计划是否成立）
用法：python3 business-data/交付-2026-12-06/recompute-1206.py
只读 business-data/*.csv，不写任何文件。
口径锚点与 12-05 包完全一致（12-05｜90 天窗口｜7.1｜15%｜FBA 3.22）。
本脚本只回答一个问题：A 厂新条款下，03 备货单 / 04 现金计划哪几行失效、重算成多少。
"""
import csv, os, math, datetime
from collections import defaultdict, Counter

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.dirname(HERE)
FX = 7.1; COMM = 0.15; FBA = 3.22; DAYS = 90
HEAD_TOTAL = 13090.0            # 头程总额锚点（与 12-05 包同源，原始表无此列）
SPREAD_M = 0.08                 # 资金占用年化（12-05 包推断值，未确认）
SELL = datetime.date(2027, 2, 6)     # 春节售卖日（12-05 包口径）
RAMP, SEA, BUF = 7, 22, 5           # 上架起量 / 旺季头程 / 缓冲（12-05 包改后口径）
SAFE = 25000.0                      # 安全垫（12-05 包推断值，未确认）

def rd(n):
    with open(os.path.join(DATA, n), encoding='utf-8-sig') as f:
        return list(csv.DictReader(f))

md = {r['sku']: r for r in rd('商品主数据.csv')}
inv = {r['sku']: r for r in rd('库存与库龄.csv')}
o = rd('订单.csv'); ad = rd('广告.csv'); rt = rd('退货与退款.csv')
q = rd('供应商报价.csv')

# ---------- 基础聚合（与 12-05 包同一算式） ----------
dc = Counter(); ds = defaultdict(float)
for r in o:
    if r['status'] != 'delivered': continue
    dc[r['sku']] += 1; ds[r['sku']] += float(r['price_usd'])
sales = sum(ds.values()); n_all = sum(dc.values())
kg_all = sum(float(md[r['sku']]['重量g']) for r in o) / 1000.0
HEAD_RATE = HEAD_TOTAL / kg_all            # USD/kg
sp = defaultdict(float)
for r in ad: sp[r['sku']] += float(r['spend_usd'])
rc = Counter(); rr = defaultdict(float)
for r in rt: rc[r['sku']] += 1; rr[r['sku']] += float(r['refund_usd'])
rate = {k: (rc[k] / dc[k] if dc[k] else 0) for k in md}

print('=' * 78)
print('§0 与 12-05 包对齐（先证明同一套口径，再谈变故）')
print(f'  90 天成交 ${sales:,.2f} / {n_all} 件（12-05 包：101,344.66 / 6,545）')
print(f'  头程反推 {HEAD_RATE:.4f} USD/kg = ¥{HEAD_RATE*FX:.2f}/kg（12-05 包：59.51）')
on_hand = sum(int(inv[k]['on_hand']) * float(inv[k]['cost_cny']) for k in inv)
transit = sum(int(inv[k]['in_transit']) * float(inv[k]['cost_cny']) for k in inv)
cogs_day = sum(float(md[k]['成本cny']) / FX * dc[k] for k in md) / DAYS
print(f'  在库成本 ¥{on_hand:,.0f} ｜日均商品成本 ¥{cogs_day*FX:,.1f} → 周转 {on_hand/(cogs_day*FX):.1f} 天'
      f'（12-05 包：77,379 / 82.1）')

# ---------- §1 倒排表：25 天 → 45 天 ----------
print('=' * 78)
print('§1 倒排表（售卖日 2027-02-06，前置 = 7 起量 + 22 头程 + 交期 + 5 缓冲）')
for name, lead in [('东莞A 旧（25 天）', 25), ('东莞A 新（45 天）', 45),
                   ('义乌B（20 天）', 20), ('台州C（30 天）', 30)]:
    d = SELL - datetime.timedelta(days=RAMP + SEA + lead + BUF)
    late = (datetime.date(2026, 12, 6) - d).days
    print(f'  {name:18} 前置 {RAMP+SEA+lead+BUF:2d} 天 → 最晚下单日 {d}'
          f'  {"已过 " + str(late) + " 天" if late > 0 else "还剩 " + str(-late) + " 天"}')
d45 = SELL - datetime.timedelta(days=RAMP + SEA + 45 + BUF)
print(f'  若 12-06 今天下单走 A（45 天）：{datetime.date(2026,12,6)} + 45 = '
      f'{datetime.date(2026,12,6)+datetime.timedelta(days=45)} 出厂，+22 头程 → '
      f'{datetime.date(2026,12,6)+datetime.timedelta(days=45+22)} 到仓，比售卖日 {SELL} 晚 '
      f'{(datetime.date(2026,12,6)+datetime.timedelta(days=45+22)-SELL).days} 天')
print(f'  若走 A 的 3000 件以下档：排产 {datetime.date(2027,3,5)} 起 +45 交期 = '
      f'{datetime.date(2027,3,5)+datetime.timedelta(days=45)} 出厂，+22 头程 → '
      f'{datetime.date(2027,3,5)+datetime.timedelta(days=67)} 到仓（下一波才有）')

# ---------- §2 3000 件起订对库存天数的冲击 ----------
latest = {(r['sku'], r['supplier']): r for r in q if r['quote_date'] == '2026-12-01'}
A_PRICE_WX = 11.62          # 微信明说的 3000 档（= A-2026-1118 KF-01 3000 档）
A_SKUS = ['KF-01', 'KF-02', 'KF-03', 'KF-04', 'KF-09', 'KF-13', 'KF-15']   # 变故文件：A 承接
print('=' * 78)
print('§2 3000 件/品 起订 → 库存天数（覆盖 105 天的需补件 vs 被迫的 3000 件）')
print(f'{"SKU":6}{"需补":>6}{"被迫量":>7}{"单价¥":>8}{"金额¥":>9}{"到货后在库":>10}{"日均":>7}{"库存天":>7}{"破120天":>8}')
need_tot = 0; cashA5 = 0.0; cashA7 = 0.0; need_list = []
for k in A_SKUS:
    i = inv[k]; d = dc[k] / DAYS
    stock = int(i['on_hand']) + int(i['in_transit'])
    need = max(0, 105 * d - stock)
    if need <= 0:
        print(f'{k:6}{0:6.0f}{"—":>7}{"—":>8}{"—":>9}{stock:10.0f}{d:7.2f}'
              f'{stock/d:7.0f}{"停补/无需":>8}')
        continue
    p = A_PRICE_WX if k == 'KF-01' else float(latest[(k, '东莞A厂')]['price_3000'])
    days_after = (stock + 3000) / d
    need_tot += need; need_list.append((k, need))
    cashA5 += 3000 * p; cashA7 += 3000 * A_PRICE_WX
    print(f'{k:6}{need:6.0f}{3000:7d}{p:8.2f}{3000*p:9,.0f}{stock+3000:10.0f}{d:7.2f}'
          f'{days_after:7.0f}{"是" if days_after>120 else "否":>8}')
print(f'  需补合计 {need_tot:.0f} 件 → 被迫下单 {3000*len(need_list)} 件 = 需补的 '
      f'{3000*len(need_list)/need_tot:.1f} 倍')
print(f'  金额：KF-01 按 11.62、其余按 `供应商报价.csv` 12-01 的 A 厂 3000 档 = ¥{cashA5:,.0f}')
print(f'        全部按 11.62 计 = ¥{cashA7:,.0f}')
print(f'  备注：A 只对 KF-01 报了 3000 档 11.62（A-2026-1118 原件）；其余 SKU 的 11.62 未获确认，'
      f'故给两行。')

# ---------- §2b 另一种解读：3000 件是按「单」不是按「SKU」 ----------
print('-' * 78)
print('§2b 若 3000 件是按单（可跨 SKU 合并）而非按 SKU：合计仍需凑 3000 件')
alloc = 0.0; cnt_alloc = 0
for k, need in need_list:
    a = round(3000 * need / need_tot)
    i = inv[k]; d = dc[k] / DAYS; st = int(i['on_hand']) + int(i['in_transit'])
    p = A_PRICE_WX if k == 'KF-01' else float(latest[(k, '东莞A厂')]['price_3000'])
    alloc += a * p; cnt_alloc += a
    print(f'  {k}: 按需补占比分 {a} 件 → 到货后 {st+a} 件 = {(st+a)/d:.0f} 天'
          f'{"  ← 仍破 120 天" if (st+a)/d > 120 else ""}')
print(f'  合计 {cnt_alloc} 件 = 需补的 {cnt_alloc/need_tot:.1f} 倍，金额约 ¥{alloc:,.0f}')
print('  → 两种解读都破 120 天清仓线；「按单合并」能省一半钱但省不掉库龄，结论不变。')

# ---------- §3 到岸成本：11.62 / 13.12 / 22.72 三种口径 ----------
def landed(p, kg, r, acc=30):
    return p + kg * HEAD_RATE * FX + p * r + p * SPREAD_M * acc / 365

print('=' * 78)
print('§3 KF-01 到岸成本三口径（A 11.62 / A CSV 13.12 / B 样品线 $3.2≈¥22.72）')
kg = float(md['KF-01']['重量g']) / 1000
price = ds['KF-01'] / dc['KF-01']
for tag, p in [('A@11.62（新微信）', 11.62), ('A@13.12（CSV 12-01）', 13.12),
               ('B@22.72（09-28 微信样品线）', 22.72)]:
    L = landed(p, kg, rate['KF-01'])
    # 单件贡献 = 售价 - 到岸成本(FX) - FBA - 佣金 - 广告/单 - 退货损失(已含在到岸里→不再重复)
    c = price - L / FX - FBA - price * COMM - sp['KF-01'] / dc['KF-01']
    print(f'  {tag:26} 到岸 ¥{L:.2f} → 单件贡献 ${c:+.2f}（现价 ${price:.2f}）'
          f'{"  ← 亏损" if c < 0 else ""}')

# ---------- §4 现金：三种下单场景 ----------
def cash_plan(events, start=94393.27):
    bal = start; low = start; lowd = None; rows = []
    for d, name, amt in sorted(events):
        bal += amt; rows.append((d, name, amt, bal))
        if bal < low: low, lowd = bal, d
    return low, lowd, rows

ads = [datetime.date(2026, 12, 7) + datetime.timedelta(days=7 * i) for i in range(9)]  # 12-07 ~ 02-01
base_events = [(d, '广告周结', -5600.0) for d in ads]
base_events += [
    (datetime.date(2026, 12, 16), '亚马逊回款', +111692.0),
    (datetime.date(2026, 12, 18), '清仓回收（待批）', +12483.0),
    (datetime.date(2026, 12, 30), '亚马逊回款', +111692.0),
    (datetime.date(2027, 1, 3), '仓储月结', -3300.0),
    (datetime.date(2027, 1, 13), '亚马逊回款', +111692.0),
    (datetime.date(2027, 1, 27), '亚马逊回款', +111692.0),
    (datetime.date(2027, 2, 3), '仓储月结', -3300.0),
]

print('=' * 78)
print('§4 现金计划（起点 ¥94,393.27；广告按 9 周全列，修 12-05 包漏列的 5 周 ≈ ¥28,000）')
scen = {
    'B 方案（义乌 ¥30,300，定金 12-08 / 尾款 12-28）': [
        (datetime.date(2026, 12, 8), '义乌B 定金 30%', -9090.0),
        (datetime.date(2026, 12, 28), '义乌B 尾款 70%', -21210.0)],
    'A 5 品 × 3000（¥%.0f，定金 12-08 / 尾款 01-20）' % cashA5: [
        (datetime.date(2026, 12, 8), '东莞A 定金 30%', -round(cashA5 * 0.3, 0)),
        (datetime.date(2027, 1, 20), '东莞A 尾款 70%', -round(cashA5 * 0.7, 0))],
    'A 7 品 × 3000 全按 11.62（¥%.0f）' % cashA7: [
        (datetime.date(2026, 12, 8), '东莞A 定金 30%', -round(cashA7 * 0.3, 0)),
        (datetime.date(2027, 1, 20), '东莞A 尾款 70%', -round(cashA7 * 0.7, 0))],
}
for name, extra in scen.items():
    low, lowd, rows = cash_plan(base_events + extra)
    print(f'  {name}')
    print(f'    最低余额 ¥{low:,.0f}（{lowd}）｜安全垫 ¥{SAFE:,.0f}｜'
          f'{"触底/穿垫" if low < SAFE else "不触底"}｜'
          f'{"余额为负" if low < 0 else "余额为正"}')

# ---------- §5 B 的样品线口径（未决#1）对备货金额的冲击 ----------
print('=' * 78)
print('§5 未决#1 放大：A 断供后 B 是唯一口，B 的 300–600 件档到底按什么价')
planB = [('KF-01', 600), ('KF-02', 300), ('KF-03', 600), ('KF-06', 300),
         ('KF-08', 300), ('KF-09', 300), ('KF-15', 300)]
tot_csv = 0.0
for k, n in planB:
    p = float(latest[(k, '义乌B厂')]['price_500'])
    tot_csv += n * p
    print(f'  {k}: {n} 件 × ¥{p:.2f}（CSV 12-01 的 B 500 档）= ¥{n*p:,.0f}'
          f' ｜若按 09-28 微信样品线 $3.2=¥{3.2*FX:.2f}：¥{n*3.2*FX:,.0f}')
print(f'  合计：CSV 口径 ¥{tot_csv:,.0f}（12-05 包写 30,300）｜样品线口径 '
      f'¥{sum(n for _, n in planB)*3.2*FX:,.0f}（{sum(n for _,n in planB)} 件 × ¥22.72）')
print('-' * 78)
print('§5b 两种价格口径下的单件贡献（若 B 真按样品线 $3.2 算，谁最先撑不住）')
for k, n in planB:
    p0 = float(latest[(k, '义乌B厂')]['price_500']); n90 = dc[k]
    price = ds[k] / n90; h = float(md[k]['重量g']) / 1000 * HEAD_RATE
    c0 = price - p0 / FX - h - FBA - price * COMM - sp[k] / n90 - (p0 / FX) * rate[k]
    c1 = price - 22.72 / FX - h - FBA - price * COMM - sp[k] / n90 - (22.72 / FX) * rate[k]
    loss = (rr[k] + rc[k] * float(md[k]['成本cny']) / FX) / rc[k] if rc[k] else 0
    tol0 = c0 / loss if loss else 0; tol1 = c1 / loss if loss else 0
    flag = ('  ← 只剩 %.1fpp 缓冲' % ((tol1 - rate[k]) * 100)) if tol1 - rate[k] < 0.05 else ''
    print(f'  {k}: ${c0:+.2f} → ${c1:+.2f}（贡献率 {c1/price*100:.1f}%，降 {(1-c1/c0)*100:.0f}%）'
          f'｜可承受退货率 {tol0*100:.0f}% → {tol1*100:.0f}%（实际 {rate[k]*100:.1f}%）' + flag)
low_b2, lowd_b2, _ = cash_plan(base_events + [
    (datetime.date(2026, 12, 8), '义乌B 定金 30%（样品线价）', -round(sum(n for _, n in planB)*3.2*FX*0.3, 0)),
    (datetime.date(2026, 12, 28), '义乌B 尾款 70%（样品线价）', -round(sum(n for _, n in planB)*3.2*FX*0.7, 0))])
print(f'  样品线口径下的现金最低点 ¥{low_b2:,.0f}（{lowd_b2}）→ 现金仍过得去，'
      f'过不去的是毛利（见 §3 那一行单件贡献）')

# ---------- §6 3000 件在库的仓储/阶梯暴露 ----------
print('=' * 78)
print('§6 若真接 3000 件/品：超龄（181 天）与仓储暴露（按在库件数线性外推月仓储）')
for k in [x for x, _ in need_list]:
    i = inv[k]; d = dc[k] / DAYS
    st = int(i['on_hand']) + int(i['in_transit']) + 3000
    mo = st / int(i['on_hand']) * float(i['storage_monthly_usd']) if int(i['on_hand']) else 0
    print(f'  {k}: 到货后 {st} 件 = {st/d:.0f} 天；按现仓储线性外推 ≈ ${mo:.2f}/月'
          f'（现 ${float(i["storage_monthly_usd"]):.2f}）')
print(f'  合计：7 品里 {len(need_list)} 品会被推到 120 天清仓线以上 → 直接违反 `增量` 节点'
      f'"试单件数不超过清仓线"的验收判据')

# ---------- §7 与 02 的联动：现有库存能撑到哪天 ----------
print('=' * 78)
print('§7 A 断供到底会不会造成断货（起点 2026-12-06，春节售卖日 2027-02-06 = 62 天）')
start = datetime.date(2026, 12, 6)
print(f'{"SKU":6}{"库存天":>7}{"断货日":>12}{"撑过春节?":>10}{"在 03 备货单里":>14}')
plan_skus = {k for k, _ in planB}
for k in ['KF-01', 'KF-02', 'KF-03', 'KF-04', 'KF-06', 'KF-08', 'KF-09', 'KF-13', 'KF-15']:
    i = inv[k]; d = dc[k] / DAYS
    days = (int(i['on_hand']) + int(i['in_transit'])) / d
    run = start + datetime.timedelta(days=days)
    print(f'{k:6}{days:7.0f}{str(run):>12}{"是" if days >= 62 else "否（早 " + str(62-round(days)) + " 天）":>10}'
          f'{"是" if k in plan_skus else "否":>14}')
print(f'  A 的 7 品占 90 天成交 '
      f'{sum(ds[k] for k in A_SKUS)/sales*100:.1f}% ｜占件数 {sum(dc[k] for k in A_SKUS)/n_all*100:.1f}%'
      f'（变故文件说「约六成货量」——以件数口径对得上件数占比）')
print('  → A 的需补 5 品（KF-01/02/03/09/15）里，KF-01/02/03/15 现有库存能撑过春节；'
      'KF-09 撑不到。\n   真实断档风险在 KF-06/08/09（40–44 天，1 月中断），这三个本来就规划走 B。')
