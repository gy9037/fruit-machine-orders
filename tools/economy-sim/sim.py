#!/usr/bin/env python3
"""M1 数值模型；Python 标准库，无游戏运行时依赖。金额均为整数最小货币单位。"""
import argparse
import csv
import hashlib
import itertools
import json
import math
import random
import statistics
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def bp(value, factor):
    return value * factor // 10000


def choose(rng, weights):
    keys = list(weights)
    return rng.choices(keys, weights=list(weights.values()), k=1)[0]


def quantile(values, q):
    values = sorted(values)
    return values[round((len(values) - 1) * q)]


class Model:
    def __init__(self, config, profile):
        self.config = config
        self.p = config['params']
        self.profile = profile
        self.slots = self.p['SLOT_TABLE']
        self.symbols = list(self.p['SYMBOL_FRUIT_MAP'])
        self.components = {c['id']: c for c in self.p['COMPONENTS']}
        self.tiers = {t['id']: t for t in self.p['ORDER_TIERS']}
        self.prices = dict(self.p['FRUIT_PRICES'])
        self.prices.update({f'junk_{q}': v['junk_price'] for q, v in self.p['QUALITY_TABLE'].items()})
        self.prices.update({f'component:{c["id"]}': self.p['QUALITY_TABLE'][c['quality']]['component_price'] for c in self.components.values()})

    def effects(self, installed=()):
        result = {k: 10000 for k in ('cost_bp', 'yield_bp', 'recycle_bp', 'order_reward_bp', 'reveal_bp')}
        for cid in sorted(installed):  # 固定 ID 顺序，跨语言不可采用不稳定遍历顺序。
            for key in result:
                result[key] = bp(result[key], self.components[cid].get(key, 10000))
        return result

    def weights(self, installed=()):
        weights = list(self.p['PROFILE_TABLE'][self.profile]['slot_weights'])
        # 权重用有理数等价的整数积，不在此取整；再归一化。
        for cid in sorted(installed):
            c = self.components[cid]
            if 'weight_symbol' in c:
                weights = [w * (c['weight_bp'] if s['symbol'] == c['weight_symbol'] else 10000) for s, w in zip(self.slots, weights)]
        return weights

    def cost(self, bets, installed=()):
        return bp(sum(bets.values()) * self.p['BET_COIN_MINOR'], self.effects(installed)['cost_bp'])

    def score_minor(self, slot, bets, installed=()):
        raw = bets.get(slot['symbol'], 0) * slot['multiplier'] * self.p['SCORE_VALUE_MINOR']
        return bp(raw, self.effects(installed)['yield_bp'])

    def mint(self, inventory, remainders, slot, bets, installed=()):
        value = self.score_minor(slot, bets, installed)
        fruit = self.p['SYMBOL_FRUIT_MAP'][slot['symbol']]
        count, remainder = divmod(remainders[fruit] + value, self.prices[fruit])
        inventory[fruit] += count
        remainders[fruit] = remainder
        return count, remainder

    def analytic(self, installed=()):
        weights = self.weights(installed)
        total = sum(weights)
        effects = self.effects(installed)
        rows = []
        baskets = [(s, {s: self.p['MIN_BET']}) for s in self.symbols]
        baskets.append(('all_eight', {s: self.p['MIN_BET'] for s in self.symbols}))
        for name, bets in baskets:
            cost = self.cost(bets, installed)
            outcomes = [(self.score_minor(s, bets, installed) * effects['recycle_bp'] / 10000 / cost, w / total) for s, w in zip(self.slots, weights)]
            mean = sum(v * prob for v, prob in outcomes)
            rows.append({'profile': self.profile, 'basket': name, 'rtp': mean,
                         'hit_rate': sum(prob for v, prob in outcomes if v > 0),
                         'profit_rate': sum(prob for v, prob in outcomes if v > 1),
                         'return_sd': math.sqrt(max(0, sum(prob * v * v for v, prob in outcomes) - mean * mean))})
        return rows

    def install_allowed(self, ids):
        if len(ids) > self.p['COMPONENT_SLOTS'] or len(set(ids)) != len(ids):
            return False
        effect = self.effects(ids)
        for key, bounds in [('cost_bp', 'COMPONENT_COST_BP_BOUNDS'), ('yield_bp', 'COMPONENT_YIELD_BP_BOUNDS')]:
            lo, hi = self.p[bounds]
            if not lo <= effect[key] <= hi:
                return False
        # 大数值押分的舍入优势也必须覆盖；此处另由 validate 枚举 1—50 押分校验。
        return max(r['rtp'] for r in self.analytic(ids)) <= self.p['COMPONENT_RTP_CAP'] + 1e-10

    def order_value(self, tier):
        return sum(self.prices[k] * n for k, n in tier['needs'].items())

    def box_analytic(self, box):
        qualities = self.p['QUALITY_TABLE']
        total = sum(box['quality_weights'].values())
        unit_ev = component_p = cells = seconds = 0
        for q, w in box['quality_weights'].items():
            prob = w / total
            cp = box['component_bp'][q] / 10000
            unit_ev += prob * ((1 - cp) * qualities[q]['junk_price'] + cp * qualities[q]['component_price'])
            component_p += prob * cp
            cells += prob * qualities[q]['cells']
            seconds += prob * qualities[q]['reveal_seconds']
        total_counts = sum(box['counts'].values())
        count = sum(int(n) * w for n, w in box['counts'].items()) / total_counts
        return {'box': box['id'], 'price': box['price'], 'mean_items': count, 'mean_cells': count * cells,
                'salvage_ev': unit_ev * count, 'salvage_rtp': unit_ev * count / box['price'],
                'component_per_item': component_p,
                'at_least_one_component': 1 - sum(w / total_counts * (1 - component_p) ** int(n) for n, w in box['counts'].items()),
                'mean_search_seconds': self.p['BOX_OPEN_SECONDS'] + count * seconds}


def validate(config):
    p = config['params']
    assert len(p['SLOT_TABLE']) == 24
    assert len({s['id'] for s in p['SLOT_TABLE']}) == 24
    assert set(p['SYMBOL_FRUIT_MAP']) == {s['symbol'] for s in p['SLOT_TABLE']}
    assert sorted(s['multiplier'] for s in p['SLOT_TABLE'] if s['symbol'] == 'bar') == [25, 50, 100]
    assert p['MIN_BET'] == 1 and p['MAX_BET_PER_SYMBOL'] == 50
    for profile, values in p['PROFILE_TABLE'].items():
        assert len(values['slot_weights']) == 24 and min(values['slot_weights']) > 0
        model = Model(config, profile)
        assert all(abs(row['rtp'] - values['target_rtp']) < .00001 for row in model.analytic())
        for n in range(p['COMPONENT_SLOTS'] + 1):
            for ids in itertools.combinations(model.components, n):
                if not model.install_allowed(ids):
                    continue
                effects = model.effects(ids)
                weights = model.weights(ids)
                for symbol in model.symbols:
                    for bet in range(1, p['MAX_BET_PER_SYMBOL'] + 1):
                        bets = {symbol: bet}
                        ev = sum(w * model.score_minor(s, bets, ids) for s, w in zip(model.slots, weights)) / sum(weights)
                        assert ev * effects['recycle_bp'] / 10000 / model.cost(bets, ids) <= p['COMPONENT_RTP_CAP'] + 1e-10
        for b in p['BOX_TYPES']:
            assert max(map(int, b['counts'])) * max(q['cells'] for q in p['QUALITY_TABLE'].values()) <= b['grid_cells']
            assert all(0 <= x <= 10000 for x in b['component_bp'].values())
    return True


def hand_examples(config):
    m = Model(config, 'baseline')
    inventory, rem = Counter(), Counter()
    m.mint(inventory, rem, m.slots[0], {'apple': 2, 'orange': 1})
    assert inventory['apple'] == 40 and rem['apple'] == 0
    cash = m.p['START_CASH'] - m.cost({'apple': 2, 'orange': 1}) + inventory['apple'] * m.prices['apple']
    assert cash == 8700
    inventory, rem = Counter(), Counter()
    star_small = next(s for s in m.slots if s['symbol'] == 'star' and s['multiplier'] == 2)
    assert m.mint(inventory, rem, star_small, {'star': 1}) == (1, 75)
    assert m.mint(inventory, rem, star_small, {'star': 1}) == (2, 25)
    assert inventory['grape'] * m.prices['grape'] + rem['grape'] == 400
    tier = m.p['ORDER_TIERS'][0]
    value = m.order_value(tier)
    bond, reward = bp(value, tier['bond_bp']), bp(value, tier['reward_bp'])
    assert (value, bond, reward) == (1000, 200, 1400)
    assert 5000 - bond + bond + reward == 6400
    assert 5000 - bond == 4800
    # 真实调用模拟账户的补助、回收、还款路径。
    s = Session(m, random.Random(0), 'recycle')
    s.cash, s.rem['grape'] = 35, 10
    s.sell_all()
    assert s.recover(0) and (s.cash, s.debt) == (1200, 1155)
    s.cash -= 100
    m.mint(s.inventory, s.rem, m.slots[0], {'apple': 1})
    s.sell_all()
    assert (s.cash, s.debt) == (1350, 905)
    assert s.wealth() == 445
    return {'multi_bet_cash': cash, 'two_star_value': 400, 'order_success_cash': 6400,
            'order_fail_cash': 4800, 'recovery_cash': s.cash, 'recovery_debt': s.debt, 'recovery_net_worth': s.wealth()}


class Session:
    def __init__(self, model, rng, policy):
        self.m, self.p, self.rng, self.policy = model, model.p, rng, policy
        self.settings = model.config['simulation']
        self.cash = self.p['START_CASH']
        self.inventory, self.rem = Counter(), Counter()
        self.installed = []
        self.active, self.pool = [], []
        self.debt = self.grants = self.repaid = 0
        self.last_recovery = -self.p['RECOVERY_COOLDOWN_SECONDS']
        self.last_box = -self.settings['box_interval_seconds']
        self.stats = Counter()
        self.paused_seconds = 0
        self.tiers = {t['id']: t for t in self.p['ORDER_TIERS']}
        self.refill(self.p['ORDER_INITIAL_COUNT'])

    def income(self, value):
        withheld = min(self.debt, bp(value, self.p['RECOVERY_WITHHOLD_BP']))
        self.debt -= withheld
        self.repaid += withheld
        self.cash += value - withheld

    def value(self, inventory=None):
        inventory = self.inventory if inventory is None else inventory
        return sum(n * self.m.prices[k] for k, n in inventory.items())

    def free_assets(self):
        return self.cash + self.value() + sum(self.rem.values())

    def wealth(self):
        installed_value = sum(self.m.prices['component:' + cid] for cid in self.installed)
        return self.free_assets() + sum(o['bond'] for o in self.active) + installed_value - self.debt

    def sell(self, key, count):
        assert 0 <= count <= self.inventory[key]
        self.inventory[key] -= count
        price = count * self.m.prices[key]
        # 回收分拣器只影响水果的普通回收；订单与杂物不享受加价。
        if key in self.p['FRUIT_PRICES']:
            price = bp(price, self.m.effects(self.installed)['recycle_bp'])
        self.income(price)
        self.stats['recycle_bonus'] += price - count * self.m.prices[key]
        self.stats['recycle_income'] += price

    def sell_all(self):
        for key, n in list(self.inventory.items()):
            if n:
                self.sell(key, n)
        for fruit, value in list(self.rem.items()):
            price = bp(value, self.m.effects(self.installed)['recycle_bp'])
            self.income(price)
            self.stats['recycle_bonus'] += price - value
            self.stats['recycle_income'] += price
            self.rem[fruit] = 0

    def recover(self, now):
        # 资格基于全部未安装可变现资产；冻结本金未释放时不发放。
        if self.active or self.free_assets() >= self.p['RECOVERY_THRESHOLD']:
            return False
        if now - self.last_recovery < self.p['RECOVERY_COOLDOWN_SECONDS']:
            return False
        self.sell_all()
        amount = self.p['RECOVERY_TARGET'] - self.cash
        assert amount > 0
        self.cash += amount
        self.debt += amount
        self.grants += amount
        self.last_recovery = now
        self.stats['recovery_count'] += 1
        return True

    def refill(self, n):
        for _ in range(min(n, self.p['ORDER_POOL_CAP'] - len(self.pool))):
            self.pool.append(choose(self.rng, {t['id']: t['weight'] for t in self.tiers.values()}))

    def orders(self, now, final=False):
        # 到期先处理，截止时刻交付失败；库存保留，冻结赔偿只扣一次。
        for o in list(self.active):
            tier = self.tiers[o['tier']]
            if now >= o['deadline']:
                self.active.remove(o)
                self.stats['orders_failed'] += 1
                self.stats['penalties'] += o['bond']
            elif all(self.inventory[k] >= n for k, n in tier['needs'].items()):
                for k, n in tier['needs'].items():
                    self.inventory[k] -= n
                self.cash += o['bond']  # 解冻不属于新收入，不抽还周转金。
                self.income(o['reward'])
                self.stats['order_income'] += o['reward']
                self.stats['order_premium'] += o['reward'] - self.m.order_value(tier)
                self.stats['orders_completed'] += 1
                self.stats['completed_' + tier['id']] += 1
                self.active.remove(o)
        if final or self.policy == 'recycle' or self.debt:
            return
        for tid in list(self.pool):
            if len(self.active) >= self.p['ORDER_ACTIVE_CAP']:
                break
            tier = self.tiers[tid]
            value = self.m.order_value(tier)
            bond = bp(value, tier['bond_bp'])
            reserved = Counter()
            for o in self.active:
                reserved.update(self.tiers[o['tier']]['needs'])
            coverage = sum(min(max(0, self.inventory[k] - reserved[k]), n) * self.m.prices[k] for k, n in tier['needs'].items())
            minimum = self.settings[self.policy + '_order_coverage_bp']
            if self.cash < bond + self.p['ORDER_ACCEPT_RESERVE'] or coverage * 10000 < value * minimum:
                # 拒单免罚；每个决策点处理可见订单，下个补单周期才补。
                self.pool.remove(tid)
                self.stats['orders_rejected'] += 1
                continue
            self.cash -= bond
            reward = bp(bp(value, tier['reward_bp']), self.m.effects(self.installed)['order_reward_bp'])
            self.active.append({'tier': tid, 'bond': bond, 'reward': reward, 'deadline': now + tier['deadline_seconds']})
            self.stats['orders_accepted'] += 1
            self.stats['accepted_' + tid] += 1
            self.pool.remove(tid)
        # 已有库存可立即交齐，不额外推进任何时钟。
        if self.active:
            self.orders(now, final=True)

    def liquidate_surplus(self):
        if self.policy == 'recycle':
            self.sell_all()
            return
        keep = Counter()
        for o in self.active:
            keep.update(self.tiers[o['tier']]['needs'])
        # 保留一份小单库存；只代表代理策略，不是强制仓储规则。
        for tier_id in ('small', 'salvage'):
            for k, n in self.tiers[tier_id]['needs'].items():
                keep[k] = max(keep[k], n)
        if self.policy == 'aggressive':
            for k, n in self.tiers['medium']['needs'].items():
                keep[k] = max(keep[k], n)
        for key, n in list(self.inventory.items()):
            if n > keep[key]:
                self.sell(key, n - keep[key])
        # 尾数不用于订单，始终回收，仍经周转扣还。
        for fruit, value in list(self.rem.items()):
            if value:
                price = bp(value, self.m.effects(self.installed)['recycle_bp'])
                self.income(price)
                self.stats['recycle_bonus'] += price - value
                self.stats['recycle_income'] += price
                self.rem[fruit] = 0

    def target(self):
        missing = Counter()
        for order in self.active:
            missing.update(self.tiers[order['tier']]['needs'])
        if not missing and self.policy != 'recycle':
            missing.update(self.tiers['small']['needs'])
        for k in missing:
            missing[k] = max(0, missing[k] - self.inventory[k]) * self.m.prices[k]
        fruit = max(missing, key=missing.get) if missing else 'apple'
        if not missing or not missing[fruit]:
            return 'apple'
        return next((s for s, f in self.p['SYMBOL_FRUIT_MAP'].items() if f == fruit), 'apple')

    def buy_box(self, now):
        if self.policy == 'recycle' or self.debt or now - self.last_box < self.settings['box_interval_seconds']:
            return
        box = self.p['BOX_TYPES'][0]  # 策略有意只买旧货箱；其他箱分别解析和抽样。
        reserve = self.settings[self.policy + '_box_reserve']
        if self.cash < box['price'] + reserve:
            return
        self.cash -= box['price']
        self.stats['box_spend'] += box['price']
        self.stats['boxes'] += 1
        self.last_box = now
        count = int(choose(self.rng, box['counts']))
        self.paused_seconds += self.p['BOX_OPEN_SECONDS']
        for _ in range(count):
            quality = choose(self.rng, box['quality_weights'])
            self.paused_seconds += self.p['QUALITY_TABLE'][quality]['reveal_seconds'] * self.m.effects(self.installed)['reveal_bp'] / 10000
            if self.rng.randrange(10000) < box['component_bp'][quality]:
                candidates = [c['id'] for c in self.m.components.values() if c['quality'] == quality]
                cid = self.rng.choice(candidates)
                self.stats['components_found'] += 1
                self.stats['box_salvage_value'] += self.m.prices['component:' + cid]
                if cid not in self.installed and self.m.install_allowed(self.installed + [cid]):
                    # 模拟用确定的“先到先装”策略，满槽不替换；不是推荐最优策略。
                    self.installed.append(cid)
                    self.stats['components_installed'] += 1
                else:
                    self.inventory['component:' + cid] += 1
            else:
                self.inventory['junk_' + quality] += 1
                self.stats['box_salvage_value'] += self.m.prices['junk_' + quality]

    def run(self):
        checkpoints, trace = self.settings['cash_checkpoints'], []
        duration, step = self.settings['active_seconds'], self.settings['decision_seconds']
        for now in range(0, duration + 1, step):
            self.orders(now, final=now == duration)
            if now in checkpoints:
                trace.append({'active_seconds': now, 'cash': self.cash, 'frozen': sum(o['bond'] for o in self.active),
                              'inventory_value': self.value() + sum(self.rem.values()), 'debt': self.debt, 'net_worth': self.wealth()})
            if now == duration:
                break
            if now and now % self.p['ORDER_REFILL_SECONDS'] < step:
                self.refill(self.p['ORDER_REFILL_COUNT'])
            self.liquidate_surplus()
            symbol = self.target()
            bets = {symbol: self.p['MIN_BET']}
            cost = self.m.cost(bets, self.installed)
            if self.cash < cost:
                self.stats['cash_shortfall_steps'] += 1
                self.sell_all()  # 缺钱时放弃保留库存，优先继续经营。
            if self.cash < cost:
                self.stats['exhausted_steps'] += 1
                self.recover(now)
            if self.cash < cost:
                self.stats['unable_bet_steps'] += 1
                continue
            self.cash -= cost
            self.stats['bet_spend'] += cost
            slot = self.rng.choices(self.m.slots, weights=self.m.weights(self.installed), k=1)[0]
            raw = self.m.score_minor(slot, bets, self.installed)
            self.m.mint(self.inventory, self.rem, slot, bets, self.installed)
            self.stats['raw_reward'] += raw
            self.stats['spins'] += 1
            self.stats['hits'] += int(raw > 0)
            self.buy_box(now)
        expected = (self.p['START_CASH'] - self.stats['bet_spend'] + self.stats['raw_reward']
                    + self.stats['order_premium'] - self.stats['penalties'] - self.stats['box_spend']
                    + self.stats['box_salvage_value'] + self.stats['recycle_bonus'])
        assert self.wealth() == expected, (self.wealth(), expected)
        # 未结订单是右删失数据，不在会话结束时擅自判失败。
        result = dict(self.stats)
        result.update({'cash_end': self.cash, 'net_worth_end': self.wealth(), 'debt_end': self.debt,
                       'grants': self.grants, 'repaid': self.repaid, 'orders_pending': len(self.active),
                       'paused_search_seconds': self.paused_seconds})
        return result, trace


def mc_draws(model, draws, seed):
    rng = random.Random(seed)
    totals, squares, hits, profits = Counter(), Counter(), Counter(), Counter()
    basket_profits = 0
    for slot in rng.choices(model.slots, weights=model.weights(), k=draws):
        symbol = slot['symbol']
        value = slot['multiplier']
        totals[symbol] += value
        squares[symbol] += value * value
        hits[symbol] += 1
        profits[symbol] += int(value > 1)
        basket_profits += int(value > 8)
    rows = []
    for theory in model.analytic():
        key = theory['basket']
        if key == 'all_eight':
            total, square, hit = sum(totals.values()) / 8, sum(squares.values()) / 64, draws
            profit = basket_profits
        else:
            total, square, hit, profit = totals[key], squares[key], hits[key], profits[key]
        mean = total / draws
        sd = math.sqrt(max(0, square / draws - mean * mean))
        rows.append(dict(theory, mc_rtp=mean, mc_hit_rate=hit / draws,
                         mc_profit_rate=profit / draws if profit is not None else None,
                         mc_rtp_se=sd / math.sqrt(draws)))
    return rows


def mc_boxes(model, draws, seed):
    rng = random.Random(seed)
    rows = []
    for box in model.p['BOX_TYPES']:
        values, components = [], 0
        for _ in range(draws):
            value, found = 0, False
            for _ in range(int(choose(rng, box['counts']))):
                quality = choose(rng, box['quality_weights'])
                is_component = rng.randrange(10000) < box['component_bp'][quality]
                found |= is_component
                value += model.p['QUALITY_TABLE'][quality]['component_price' if is_component else 'junk_price']
            values.append(value)
            components += found
        rows.append(dict(model.box_analytic(box), mc_salvage_ev=statistics.mean(values),
                         mc_at_least_one_component=components / draws,
                         mc_salvage_se=statistics.stdev(values) / math.sqrt(draws)))
    return rows


def write_csv(path, rows):
    if not rows:
        return
    with path.open('w', newline='', encoding='utf-8') as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def run(config, args):
    validate(config)
    examples = hand_examples(config)
    out = Path(args.output)
    out.mkdir(parents=True, exist_ok=True)
    settings = config['simulation']
    profiles = list(config['params']['PROFILE_TABLE']) if args.profile == 'all' else [args.profile]
    summaries, trajectories, traces, raw_rows, boxes = [], [], [], [], []
    for pi, profile in enumerate(profiles):
        model = Model(config, profile)
        # 每个 profile 的随机流种子由稳定索引确定，不受 --profile 的选择影响。
        profile_index = list(config['params']['PROFILE_TABLE']).index(profile)
        raw_rows.extend(mc_draws(model, args.draws, args.seed + profile_index))
        if not boxes:
            boxes = mc_boxes(model, min(args.draws, 50000), args.seed + 999)
        for policy_index, policy in enumerate(settings['policies']):
            sessions, checkpoints = [], {t: [] for t in settings['cash_checkpoints']}
            for i in range(args.sessions):
                seed = args.seed + profile_index * 10000000 + policy_index * 1000000 + i
                result, trace = Session(model, random.Random(seed), policy).run()
                sessions.append(result)
                for row in trace:
                    checkpoints[row['active_seconds']].append(row)
                    if i == 0:
                        traces.append(dict(profile=profile, policy=policy, seed=seed, **row))
            total = lambda key: sum(s.get(key, 0) for s in sessions)
            mean = lambda key: total(key) / args.sessions
            rate = lambda key: sum(s.get(key, 0) > 0 for s in sessions) / args.sessions
            completed, failed, accepted = total('orders_completed'), total('orders_failed'), total('orders_accepted')
            summaries.append({'profile': profile, 'policy': policy, 'sessions': args.sessions,
                'spins_mean': mean('spins'), 'raw_rtp': total('raw_reward') / total('bet_spend'),
                'hit_rate': total('hits') / total('spins'),
                'cash_end_p10': quantile([s['cash_end'] for s in sessions], .1),
                'cash_end_p50': quantile([s['cash_end'] for s in sessions], .5),
                'cash_end_p90': quantile([s['cash_end'] for s in sessions], .9),
                'net_worth_mean': mean('net_worth_end'), 'debt_mean': mean('debt_end'),
                'profitable_session_rate': sum(s['net_worth_end'] > model.p['START_CASH'] for s in sessions) / args.sessions,
                'cash_shortfall_session_rate': rate('cash_shortfall_steps'), 'exhausted_session_rate': rate('exhausted_steps'),
                'recovery_session_rate': rate('recovery_count'), 'recovery_count_mean': mean('recovery_count'),
                'unable_bet_steps_mean': mean('unable_bet_steps'), 'grant_mean': mean('grants'),
                'orders_accepted_mean': accepted / args.sessions,
                'order_completion_resolved': completed / (completed + failed) if completed + failed else None,
                'order_completion_accepted': completed / accepted if accepted else None,
                'orders_pending_mean': mean('orders_pending'), 'penalty_mean': mean('penalties'),
                'recycle_income_mean': mean('recycle_income'), 'order_income_mean': mean('order_income'),
                'order_premium_mean': mean('order_premium'), 'boxes_mean': mean('boxes'),
                'box_spend_mean': mean('box_spend'), 'components_installed_mean': mean('components_installed'),
                'paused_search_seconds_mean': mean('paused_search_seconds'),
                'tiers': {t: {'accepted': total('accepted_' + t), 'completed': total('completed_' + t)} for t in model.tiers}})
            for t, rows in checkpoints.items():
                if not rows:
                    continue
                trajectories.append({'profile': profile, 'policy': policy, 'active_seconds': t,
                    'cash_p10': quantile([r['cash'] for r in rows], .1),
                    'cash_p50': quantile([r['cash'] for r in rows], .5),
                    'cash_p90': quantile([r['cash'] for r in rows], .9),
                    'net_worth_mean': statistics.mean(r['net_worth'] for r in rows),
                    'frozen_mean': statistics.mean(r['frozen'] for r in rows),
                    'debt_mean': statistics.mean(r['debt'] for r in rows)})
    sha = hashlib.sha256(Path(args.config).read_bytes()).hexdigest()
    report = {'config_sha256': sha, 'sim_sha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
              'python_version': sys.version.split()[0], 'seed': args.seed, 'draws_per_profile': args.draws,
              'sessions_per_policy': args.sessions, 'hand_examples_minor': examples,
              'raw_draws': raw_rows, 'boxes': boxes, 'sessions': summaries}
    (out / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    write_csv(out / 'raw-draws.csv', raw_rows)
    write_csv(out / 'sessions.csv', [{k: v for k, v in row.items() if k != 'tiers'} for row in summaries])
    write_csv(out / 'cash-trajectories.csv', trajectories)
    write_csv(out / 'sample-traces.csv', traces)
    write_csv(out / 'boxes.csv', boxes)
    lines = ['# M1 经济模拟结果', '', '[推导] 固定种子的模型结果；不是试玩或平衡验收。', '',
             f'配置 SHA-256：`{sha}`。种子 {args.seed}；每组 {args.draws} 次独立抽样；每策略 {args.sessions} 条经营轨迹。', '',
             '|参数|策略|原始 RTP|命中|期末现金 P10/P50/P90（币）|资产耗尽|周转触发|完成率（已结案）|均值净资产（币）|',
             '|---|---|---:|---:|---|---:|---:|---:|---:|']
    for s in summaries:
        f = s['order_completion_resolved']
        completion = f'{f:.1%}' if f is not None else '—'
        money = '/'.join(f'{s[k]/100:.2f}' for k in ['cash_end_p10', 'cash_end_p50', 'cash_end_p90'])
        lines.append(f'|{s["profile"]}|{s["policy"]}|{s["raw_rtp"]:.2%}|{s["hit_rate"]:.2%}|{money}|{s["exhausted_session_rate"]:.1%}|{s["recovery_session_rate"]:.1%}|{completion}|{s["net_worth_mean"]/100:.2f}|')
    lines += ['', '金额明细与删失订单见 report.json、sessions.csv；现金轨迹见 cash-trajectories.csv；首条样本仅供调试，不能代表典型玩家。', '']
    (out / 'report.md').write_text('\n'.join(lines))
    print('\n'.join(lines))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', default=str(ROOT / 'config.json'))
    parser.add_argument('--profile', default='all', choices=['all', 'conservative', 'baseline', 'generous'])
    parser.add_argument('--sessions', type=int)
    parser.add_argument('--draws', type=int)
    parser.add_argument('--seed', type=int)
    parser.add_argument('--output', default=str(ROOT / 'results'))
    parser.add_argument('--check', action='store_true', help='只验证配置、组件边界和手算例子')
    args = parser.parse_args()
    config = json.loads(Path(args.config).read_text())
    args.sessions = args.sessions if args.sessions is not None else config['simulation']['sessions']
    args.draws = args.draws if args.draws is not None else config['simulation']['draws']
    args.seed = args.seed if args.seed is not None else config['simulation']['seed']
    parser.error('sessions 和 draws 必须为正整数') if args.sessions <= 0 or args.draws <= 0 else None
    if args.check:
        validate(config)
        print(json.dumps(hand_examples(config), ensure_ascii=False, indent=2))
    else:
        run(config, args)


if __name__ == '__main__':
    main()
