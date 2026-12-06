#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
椰风小岛 · 2026-12-05 决策包 复算脚本
用法：python3 business-data/交付-2026-12-05/recompute.py
只读 business-data/*.csv，不写任何文件。所有数字按交付件 §口径 逐节打印。
窗口：2026-09-07 ~ 2026-12-05（90 天）
"""
import csv, os, math, datetime
from collections import defaultdict, Counter

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.dirname(HERE)                      # business-data/
FX = 7.1; COMM = 0.15; FBA = 3.22; DAYS = 90
HEAD_TOTAL = 13090.0                              # 口径锚点的头程总额（原始表无此列）
STORAGE_SPREAD_M = 0.08                           # 资金占用年化（推断值）

def rd(name):
    with open(os.path.join(DATA, name), encoding='utf-8-sig') as f:
        return list(csv.DictReader(f))

md   = {r['sku']: r for r in rd('商品主数据.csv')}
inv  = {r['sku']: r for r in rd('库存与库龄.csv')}
o    = rd('订单.csv'); ad = rd('广告.csv'); rt = rd('退货与退款.csv'); rv = rd('评价.csv')
lg   = rd('物流.csv'); q = rd('供应商报价.csv'); cp = rd('竞品与BSR.csv'); tm = rd('老员工的时间账.csv')

# ---------- 基础聚合 ----------
dc = Counter(); ds = defaultdict(float); dcny = defaultdict(float); dkg = defaultdict(float)
for r in o:
    if r['status'] != 'delivered': continue
    k = r['sku']; p = float(r['price_usd'])
    dc[k] += 1; ds[k] += p
    dcny[k] += float(md[k]['成本cny']) / FX
    dkg[k] += float(md[k]['重量g']) / 1000
delivered_n = sum(dc.values()); sales = sum(ds.values())
HEAD_RATE = HEAD_TOTAL / (sum(float(md[r['sku']]['重量g']) for r in o) / 1000)   # USD/kg
sp = defaultdict(float)
for r in ad: sp[r['sku']] += float(r['spend_usd'])
rc = Counter(); rr = defaultdict(float)
for r in rt: rc[r['sku']] += 1; rr[r['sku']] += float(r['refund_usd'])
rate = {k: (rc[k] / dc[k] if dc[k] else 0) for k in md}

print('=' * 72)
print('§0 基础口径')
print(f'  成交(delivered) ${sales:,.2f} / {delivered_n} 件 / 客单价 ${sales/delivered_n:.2f}')
print(f'  全部订单 {len(o)} 单；状态 {dict(Counter(r["status"] for r in o))}')
print(f'  头程反推 {HEAD_RATE:.4f} USD/kg = ¥{HEAD_RATE*FX:.2f}/kg（{HEAD_TOTAL} ÷ 全部订单重量 {sum(float(md[r["sku"]]["重量g"]) for r in o)/1000:.2f}kg）')
print(f'  平摊备选 ${HEAD_TOTAL/len(o):.4f}/件')

# ---------- 01 单件经济 ----------
print('=' * 72)
print('§1 单件经济表（含两版底价）')
print(f'{"SKU":6}{"售价":>7}{"成本":>6}{"头程":>6}{"FBA":>6}{"佣金":>6}{"广告/单":>8}{"退货/单":>8}{"贡献":>7}{"贡献率":>7}{"底价":>7}{"底价-停广告":>10}')
T = defaultdict(float)
rows = {}
for k in sorted(md):
    n = dc[k]; price = ds[k] / n
    cost = float(md[k]['成本cny']) / FX
    head = float(md[k]['重量g']) / 1000 * HEAD_RATE
    comm = max(price * COMM, 0.30)
    ads = sp[k] / n
    retl = (rr[k] + rc[k] * cost) / n
    c = price - cost - head - FBA - comm - ads - retl
    floor_ads = (cost + head + FBA + ads + retl) / (1 - COMM)
    floor_no = (cost + head + FBA + retl) / (1 - COMM)
    rows[k] = dict(price=price, cost=cost, head=head, fba=FBA, comm=comm, ads=ads, retl=retl,
                   c=c, rate=c / price, floor=floor_ads, floor_no=floor_no, n=n)
    for t, v in [('sales', ds[k]), ('cost', dcny[k]), ('head', head*n), ('fba', FBA*n),
                 ('comm', sum(max(float(r['price_usd'])*COMM, 0.30) for r in o
                              if r['status'] == 'delivered' and r['sku'] == k)),
                 ('ads', sp[k]), ('ret', retl*n), ('c', c*n)]:
        T[t] += v
    print(f'{k:6}{price:7.2f}{cost:6.2f}{head:6.2f}{FBA:6.2f}{comm:6.2f}{ads:8.2f}{retl:8.2f}{c:7.2f}{c/price*100:6.1f}%{floor_ads:7.2f}{floor_no:10.2f}')
print(f'  合计 成交 {T["sales"]:,.2f} 成本 {T["cost"]:,.2f} 头程 {T["head"]:,.2f} FBA {T["fba"]:,.2f} '
      f'佣金 {T["comm"]:,.2f} 广告 {T["ads"]:,.2f} 退货损失 {T["ret"]:,.2f}')
print(f'  净利 ${T["c"]:,.2f} → 净利率 {T["c"]/T["sales"]*100:.2f}%')
print(f'  对账：README 算式 101345-12112-21075-15202-8600-3421-13090 = {101345-12112-21075-15202-8600-3421-13090}')
print(f'  若加轻小件 $1.99/件：净利 ${T["c"]-1.99*delivered_n:,.2f} → {(T["c"]-1.99*delivered_n)/T["sales"]*100:.2f}%')

# ---------- 02 库存天数 / 周转 ----------
print('=' * 72)
print('§2 库存天数（90 天日均销）与周转')
cogs_day = T['cost'] / DAYS
on_hand_cny = sum(int(inv[k]['on_hand']) * float(inv[k]['cost_cny']) for k in inv)
transit_cny = sum(int(inv[k]['in_transit']) * float(inv[k]['cost_cny']) for k in inv)
print(f'{"SKU":6}{"在库":>6}{"在途":>6}{"日均销":>8}{"库存天":>7}{"库龄":>6}{"在库成本¥":>10}{"月仓储$":>9}')
for k in sorted(md, key=lambda x: -((int(inv[x]['on_hand'])+int(inv[x]['in_transit']))/(dc[x]/DAYS))):
    i = inv[k]; d = dc[k] / DAYS
    print(f'{k:6}{int(i["on_hand"]):6}{int(i["in_transit"]):6}{d:8.2f}{(int(i["on_hand"])+int(i["in_transit"]))/d:7.0f}'
          f'{int(i["age_days"]):6}{int(i["on_hand"])*float(i["cost_cny"]):10.0f}{float(i["storage_monthly_usd"]):9.2f}')
print(f'  在库成本 ¥{on_hand_cny:,.0f}（在途另 ¥{transit_cny:,.0f}）｜月仓储 ${sum(float(inv[k]["storage_monthly_usd"]) for k in inv):.2f}')
print(f'  日均商品成本 ¥{cogs_day*FX:,.1f} → 周转 {on_hand_cny/(cogs_day*FX):.1f} 天（含在途 {(on_hand_cny+transit_cny)/(cogs_day*FX):.1f} 天）')
target45 = 45 * cogs_day * FX
print(f'  压到 45 天：在库成本需 ≤ ¥{target45:,.0f} → 要减 ¥{on_hand_cny-target45:,.0f}')

# ---------- 02 清仓 ----------
print('-' * 72)
print('§2b 清仓清单（清到 90 天覆盖，价 = max(底价-停广告, 现价×0.85)）')
cl = 0.0; cut_cny = 0.0; lost = 0.0
for k in sorted(md):
    i = inv[k]; d = dc[k] / DAYS; exc = int(i['on_hand']) - 90 * d
    if exc <= 0: continue
    tp = max(rows[k]['floor_no'], rows[k]['price'] * 0.85)
    cash = exc * tp; lost += exc * (rows[k]['price'] - tp)
    cl += cash; cut_cny += exc * float(i['cost_cny'])
    print(f'  {k}: 清 {exc:.0f} 件 @ ${tp:.2f} → 回收 ${cash:,.0f}，让出毛利 ${exc*(rows[k]["price"]-tp):,.0f}，在库成本减 ¥{exc*float(i["cost_cny"]):,.0f}')
print(f'  合计回收 ${cl:,.0f}；让出毛利 ${lost:,.0f}；在库成本减 ¥{cut_cny:,.0f} → 周转 {(on_hand_cny-cut_cny)/(cogs_day*FX):.1f} 天')
print(f'  再靠停补消化到 45 天还需 {(on_hand_cny-cut_cny-target45)/(cogs_day*FX):.0f} 天')

# ---------- 02 放血 ----------
print('-' * 72)
print('§2c 放血归因（退货按原因，金额排序）')
agg = defaultdict(lambda: [0, 0.0])
for r in rt: agg[r['reason']][0] += 1; agg[r['reason']][1] += float(r['refund_usd'])
for k, v in sorted(agg.items(), key=lambda x: -x[1][1]):
    print(f'  {k}: {v[0]} 件 ({v[0]/len(rt)*100:.1f}%) ${v[1]:,.2f}，平均 ${v[1]/v[0]:.2f}/件')
print(f'  退货合计 {len(rt)} 件 ${sum(rr.values()):,.2f}；退货率 {len(rt)/delivered_n*100:.1f}%')
bad = Counter(r['issue_type'] for r in rv if r['star'] in ('1', '2'))
print(f'  差评 {sum(bad.values())}/{len(rv)} = {sum(bad.values())/len(rv)*100:.1f}%：{dict(bad)}')

# ---------- 03 备货单 ----------
print('=' * 72)
print('§3 倒排表与备货单（目标覆盖 105 天，售卖日 2027-02-06 春节）')
latest = {(r['sku'], r['supplier']): r for r in q if r['quote_date'] == '2026-12-01'}
anchor = datetime.date(2026, 12, 5); sell = datetime.date(2027, 2, 6)
for sup in ['东莞A厂', '义乌B厂', '台州C厂']:
    lead = int(latest[('KF-01', sup)]['lead_days'])
    print(f'  {sup}: 交期 {lead} → 最晚下单日 {sell - datetime.timedelta(days=7+22+lead+5)}')
TOT = {'义乌B厂': 0.0, '东莞A厂': 0.0}
print(f'{"SKU":6}{"需补":>6}  义乌B(数量@单价=金额, 下单日)        东莞A(数量@单价=金额, 下单日)')
for k in sorted(md):
    i = inv[k]; d = dc[k] / DAYS
    days = (int(i['on_hand']) + int(i['in_transit'])) / d
    need = max(0, 105 * d - (int(i['on_hand']) + int(i['in_transit'])))
    if need <= 0 or days > 120 or int(i['age_days']) > 120:
        print(f'{k:6}{need:6.0f}  停补/无需'); continue
    out = []
    for sup in ['义乌B厂', '东莞A厂']:
        r = latest[(k, sup)]; base = int(r['moq']); lead = int(r['lead_days'])
        qty = max(base, math.ceil(need / base) * base)
        price = float(r['price_3000']) if qty >= 3000 else (float(r['price_1000']) if qty >= 1000 else float(r['price_500']))
        od = sell - datetime.timedelta(days=7 + 22 + lead + 5)
        TOT[sup] += qty * price
        out.append(f'{qty}@{price:.2f}=¥{qty*price:.0f} {od}')
    print(f'{k:6}{need:6.0f}  {out[0]:30} {out[1]}')
print(f'  合计：义乌B ¥{TOT["义乌B厂"]:,.0f}｜东莞A ¥{TOT["东莞A厂"]:,.0f}')

# ---------- 04 到岸成本 ----------
print('=' * 72)
print('§4 到岸成本（3000 档，含头程/退货损失/资金占用 8%）')
def landed(price, kg, r, acc=0):
    return price + kg * HEAD_RATE * FX + price * r + price * STORAGE_SPREAD_M * acc / 365
avg = defaultdict(float)
for k in sorted(md):
    kg = float(md[k]['重量g']) / 1000
    vals = []
    for sup, acc in [('东莞A厂', 30), ('义乌B厂', 0), ('台州C厂', 0)]:
        p = float(latest[(k, sup)]['price_3000']); L = landed(p, kg, rate[k], acc)
        vals.append(L); avg[sup] += L / len(md)
    print(f'  {k}: A {vals[0]:.2f}｜B {vals[1]:.2f}｜C {vals[2]:.2f}  → 最便宜 {"台州C厂" if min(vals)==vals[2] else ("义乌B厂" if min(vals)==vals[1] else "东莞A厂")}')
print(f'  15 品均值：' + '｜'.join(f'{k} {v:.2f}' for k, v in avg.items()))

# ---------- 04 现金 ----------
print('-' * 72)
print('§5 现金计划（方案 B ¥30,300 场景；安全垫 ¥25,000）')
bal = 94393.27; low = bal; lowd = None
ev = [(datetime.date(2026,12,7), '广告周结', -5600), (datetime.date(2026,12,14), '广告周结', -5600),
      (datetime.date(2026,12,14), '义乌B定金30%', -9090), (datetime.date(2026,12,16), '回款', +111692),
      (datetime.date(2026,12,18), '清仓回收', +12483), (datetime.date(2026,12,28), '广告周结', -5600),
      (datetime.date(2026,12,30), '回款', +111692), (datetime.date(2027,1,3), '仓储', -3300),
      (datetime.date(2027,1,4), '义乌B尾款70%', -21210), (datetime.date(2027,1,4), '广告周结', -5600),
      (datetime.date(2027,1,13), '回款', +111692), (datetime.date(2027,1,27), '回款', +111692),
      (datetime.date(2027,2,3), '仓储', -3300)]
for d, name, amt in sorted(ev):
    bal += amt
    if bal < low: low, lowd = bal, d
print(f'  最低余额 ¥{low:,.0f}（{lowd}）｜安全垫 ¥25,000｜是否触底 {"是" if low < 25000 else "否"}')

# ---------- 05 广告 ----------
print('=' * 72)
print('§6 广告两条线')
attr = sum(float(r['sales_usd']) for r in ad); spend = sum(float(r['spend_usd']) for r in ad)
print(f'  A 后台归因口径：${spend:,.2f}/${attr:,.2f} = {spend/attr*100:.1f}%')
print(f'  B 广告费/成交：  ${spend:,.2f}/${sales:,.2f} = {spend/sales*100:.1f}%')
for k in sorted(md, key=lambda x: -sp[x]/ds[x])[:4]:
    print(f'  {k}: 广告/成交 {sp[k]/ds[k]*100:.1f}%（上限=贡献率 {rows[k]["rate"]*100:.1f}%）')

# ---------- 05 事实表 ----------
print('=' * 72)
print('§7 事实表换算：32cm = %.2f in｜24cm = %.2f in｜6.8cm = %.2f in（Jessica 问的 12.6 vs 14.2）'
      % (32/2.54, 24/2.54, 6.8/2.54))

# ---------- 06 物流 ----------
print('=' * 72)
print('§8 物流与分流')
fl = [int(r['first_leg_days']) for r in lg]; ll = [int(r['last_leg_days']) for r in lg]
abn = Counter(r['abnormal'] for r in lg if r['abnormal'])
print(f'  头程 {min(fl)}–{max(fl)} 天（均值 {sum(fl)/len(fl):.1f}）｜尾程 {min(ll)}–{max(ll)} 天（均值 {sum(ll)/len(ll):.1f}，>7 天 {sum(1 for x in ll if x>7)} 单）')
print(f'  异常 {sum(abn.values())}/{len(lg)} = {sum(abn.values())/len(lg)*100:.1f}%：{dict(abn)}')

# ---------- 07 承接 ----------
print('=' * 72)
print('§9 时间账（5 天 51 条）')
tm_agg = defaultdict(int)
for r in tm: tm_agg[r['type']] += int(r['minutes'])
tot = sum(tm_agg.values())
for k, v in sorted(tm_agg.items(), key=lambda x: -x[1]):
    print(f'  {k}: {v} 分钟 {v/tot*100:.0f}%')
print(f'  日均 {tot/5/60:.2f} 小时')
print('=' * 72)
print('复算完毕。任何一行与本包不一致，以本脚本输出为准（原始表 → 脚本 → 交付件）。')
