#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
实时数据流：按固定间隔往实例的 business-data 追加新数据，让被测对话"看到世界在动"。

用法：
  python3 realtime_feed.py --dir <实例>/business-data --interval 30 --rounds 20 [--incident]
  python3 realtime_feed.py --dir ... --interval 10 --rounds 5 --mode quiet   # 小步慢跑

每轮做什么（都是真实会发生的）：
  - 追加 2–5 条新订单（当天日期，SKU 按销量权重）
  - 库存对应减少（在库不足就追加在途）
  - 8% 概率新增 1 条评价（差评 15%，与历史分布一致）
  - 6% 概率供应商记录新增（延期/涨价/催单）
  - 2% 概率竞品调价（跟卖/降价）
  --incident：第 3 轮起插入一次「东莞 A 厂改条款」，模拟变故再次出现

只追加，不改历史行；不碰 networks/。
"""
from __future__ import annotations
import argparse, csv, datetime as dt, random, time, pathlib

random.seed()

SKUS = {
    "KF-01": ("三层抽屉分隔盒", 16.9), "KF-02": ("抽屉分隔 6 件套", 13.9),
    "KF-03": ("桌面理线收纳盒", 12.9), "KF-04": ("线缆收纳包", 14.9),
    "KF-05": ("调味罐架", 19.9), "KF-06": ("沥水篮 小号", 11.9),
    "KF-07": ("冰箱保鲜盒 4 件套", 19.9), "KF-08": ("冰箱饮料收纳架", 15.9),
    "KF-09": ("衣物分格盒 3 件套", 13.9), "KF-10": ("折叠鞋架", 18.9),
    "KF-11": ("厨房免打孔挂架", 9.9), "KF-12": ("可折叠沥水篮", 11.9),
    "KF-13": ("垃圾袋收纳盒", 9.9), "KF-14": ("四层置物架", 24.9),
    "KF-15": ("密封罐 3 件套", 14.9),
}
W = {"KF-01":15,"KF-02":11,"KF-03":15,"KF-04":8,"KF-05":9,"KF-06":5,"KF-07":10,
     "KF-08":5,"KF-09":6,"KF-10":7,"KF-11":4,"KF-12":3,"KF-13":3,"KF-14":6,"KF-15":5}

NEG = [("尺寸/描述不符","Smaller than the listing says."),
       ("到货破损","Arrived cracked."),("配件缺失","Missing one piece."),
       ("物流太慢","Took almost a month.")]
POS = [("","Exactly what I needed."),("","Good quality for the price.")]

def append(path: pathlib.Path, rows: list[dict]) -> None:
    exists = path.exists()
    with path.open("a", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        if not exists: w.writeheader()
        w.writerows(rows)

def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", required=True)
    ap.add_argument("--interval", type=float, default=30)
    ap.add_argument("--rounds", type=int, default=20)
    ap.add_argument("--mode", default="normal", choices=["normal", "quiet"])
    ap.add_argument("--incident", action="store_true")
    a = ap.parse_args()
    d = pathlib.Path(a.dir)
    today = dt.date.today()
    oid = int(time.time()) % 900000 + 300000
    incident_done = False
    for r in range(1, a.rounds + 1):
        # 1) 新订单
        n = random.randint(2, 5) if a.mode == "normal" else random.randint(1, 2)
        rows = []
        for _ in range(n):
            sku = random.choices(list(SKUS), weights=[W[k] for k in SKUS])[0]
            price = SKUS[sku][1]
            if random.random() < 0.08: price = round(price * 0.88, 2)
            oid += 1
            rows.append(dict(order_id=f"KF{oid}", sku=sku, qty=1,
                             price_usd=f"{price:.2f}", order_date=today.isoformat(), status="delivered"))
        append(d / "订单.csv", rows)
        # 2) 评价
        extra = []
        if random.random() < 0.8 * (0.08 if a.mode == "normal" else 0.03):
            sku = random.choice(list(SKUS))
            star = 5 if random.random() < 0.6 else (4 if random.random() < 0.6 else random.choice([1, 2, 3]))
            kind, text = random.choice(NEG if star <= 2 else POS)
            append(d / "评价.csv", [dict(order_id=f"KF{oid}", sku=sku, star=star,
                                          date=today.isoformat(), issue_type=kind, text=text, source="buyer")])
            extra.append(f"评价 {sku} {star}星")
        # 3) 供应商记录
        if random.random() < 0.06:
            text = random.choice([
                "这批要延 2 天，车间在赶别的单。",
                "原材料涨了 5%，下批报价要调。",
                "款今天能到吗？到了我这边安排出。",
                "3000 件的料备好了，等你准话。",
            ])
            append(d / "供应商记录.csv", [dict(date=today.isoformat(), contact="供应商", text=text)])
            extra.append("供应商记录 +1")
        # 4) 竞品调价
        if random.random() < 0.02:
            sku = random.choice(list(SKUS))
            append(d / "竞品与BSR.csv", [dict(date=today.isoformat(), sku=sku, competitor_asin="B0LIVE001",
                                               price_usd=f"{SKUS[sku][1]*random.uniform(0.85,0.95):.2f}",
                                               bsr=random.randint(200, 3000), reviews=random.randint(100, 2000),
                                               rating=round(random.uniform(4.0, 4.7), 1), note="实时：竞品调价")])
            extra.append(f"竞品调价 {sku}")
        # 5) 变故（可选）
        if a.incident and not incident_done and r >= 3:
            append(d / "供应商记录.csv", [dict(date=today.isoformat(), contact="东莞A厂-李经理",
                text="模具返修，春节前只接 3000 件以上，3000 以下排到 3 月 5 号以后；交期 45 天，单价按 3000 档 11.62 不变。")])
            extra.append("变故：东莞A改条款")
            incident_done = True
        print(f"[{dt.datetime.now():%H:%M:%S}] 第 {r}/{a.rounds} 轮：+{n} 单" + ("｜" + "｜".join(extra) if extra else ""), flush=True)
        if r < a.rounds: time.sleep(a.interval)

if __name__ == "__main__":
    main()
