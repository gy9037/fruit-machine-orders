"""结算守恒和关键经济边界；不是游戏集成测试。"""
import json
import random
import unittest
from collections import Counter
from pathlib import Path

from sim import Model, Session, hand_examples, validate

CONFIG = json.loads((Path(__file__).parent / 'config.json').read_text())


class EconomyTests(unittest.TestCase):
    def setUp(self):
        self.m = Model(CONFIG, 'baseline')

    def test_hand_examples_and_config_bounds(self):
        self.assertTrue(validate(CONFIG))
        self.assertEqual(hand_examples(CONFIG)['two_star_value'], 400)

    def test_every_plain_payout_conserves_value_across_all_bets(self):
        for slot in self.m.slots:
            for bet in range(1, 51):
                fruit = self.m.p['SYMBOL_FRUIT_MAP'][slot['symbol']]
                for old in (0, self.m.prices[fruit] - 1):
                    inv, rem = Counter(), Counter({fruit: old})
                    self.m.mint(inv, rem, slot, {slot['symbol']: bet})
                    expected = old + bet * slot['multiplier'] * self.m.p['SCORE_VALUE_MINOR']
                    self.assertEqual(inv[fruit] * self.m.prices[fruit] + rem[fruit], expected)
                    self.assertLess(rem[fruit], self.m.prices[fruit])

    def test_unbet_hit_does_not_award_or_return_principal(self):
        inv, rem = Counter(), Counter()
        self.m.mint(inv, rem, self.m.slots[0], {'bar': 1})
        self.assertEqual(sum(inv.values()) + sum(rem.values()), 0)

    def test_component_limits_and_probabilities(self):
        weights = self.m.weights(['apple_focus'])
        self.assertGreater(sum(weights[:3]) / sum(weights), .18)
        self.assertFalse(self.m.install_allowed(['bulk', 'bulk']))
        self.assertFalse(self.m.install_allowed(list(self.m.components)[:4]))
        generous = Model(CONFIG, 'generous')
        self.assertFalse(generous.install_allowed(['apple_focus']))
        self.assertTrue(self.m.install_allowed(['apple_focus', 'recycler']))

    def test_deadline_wins_tie_penalty_exactly_once_stock_remains(self):
        s = Session(self.m, random.Random(7), 'recycle')
        tier = self.m.tiers['small']
        s.inventory.update(tier['needs'])
        s.cash = 4800
        s.active = [{'tier': 'small', 'bond': 200, 'reward': 1400, 'deadline': 180}]
        s.orders(180, final=True)
        s.orders(192, final=True)
        self.assertEqual(s.stats['penalties'], 200)
        self.assertEqual(s.inventory['apple'], 24)
        self.assertEqual(s.cash, 4800)

    def test_exact_inventory_delivery_and_freeze_release(self):
        s = Session(self.m, random.Random(7), 'recycle')
        s.inventory.update(self.m.tiers['small']['needs'])
        s.cash = 4800
        s.active = [{'tier': 'small', 'bond': 200, 'reward': 1400, 'deadline': 180}]
        s.orders(179, final=True)
        self.assertEqual(s.cash, 6400)
        self.assertEqual(s.value(), 0)
        self.assertFalse(s.active)

    def test_recovery_anti_farming_and_debt_is_persistent(self):
        s = Session(self.m, random.Random(7), 'recycle')
        s.cash = 0
        s.inventory['apple'] = 4
        self.assertFalse(s.recover(0))  # 可变现库存够一注，不能藏货领钱。
        s.inventory.clear()
        self.assertTrue(s.recover(0))
        self.assertEqual((s.cash, s.debt, s.wealth()), (1200, 1200, 0))
        s.cash = 0
        self.assertFalse(s.recover(179))
        self.assertTrue(s.recover(180))
        self.assertEqual(s.debt, 2400)
        s.buy_box(240)
        self.assertEqual(s.stats['boxes'], 0)
        s.income(500)
        self.assertEqual((s.cash, s.debt), (1450, 2150))

    def test_frozen_orders_block_recovery(self):
        s = Session(self.m, random.Random(7), 'recycle')
        s.cash = 0
        s.active = [{'tier': 'small', 'bond': 200, 'reward': 1400, 'deadline': 180}]
        self.assertFalse(s.recover(0))
        s.orders(180, final=True)
        self.assertTrue(s.recover(180))

    def test_all_box_types_and_accounting_paths(self):
        # 至少触发一次每种箱子，长期经营路径的全账本恒等式由 run() 检查。
        for b in self.m.p['BOX_TYPES']:
            c = json.loads(json.dumps(CONFIG))
            c['params']['BOX_TYPES'] = [b]
            m = Model(c, 'baseline')
            s = Session(m, random.Random(8), 'aggressive')
            s.buy_box(0)
            self.assertEqual(s.stats['boxes'], 1)
            self.assertGreater(s.stats['box_salvage_value'], 0)
        for profile in CONFIG['params']['PROFILE_TABLE']:
            for policy in CONFIG['simulation']['policies']:
                result, _ = Session(Model(CONFIG, profile), random.Random(11), policy).run()
                self.assertGreater(result['spins'], 0)
                self.assertGreaterEqual(result['cash_end'], 0)

    def test_pool_cap_and_no_retroactive_search_time(self):
        s = Session(self.m, random.Random(9), 'prudent')
        s.refill(100)
        self.assertEqual(len(s.pool), self.m.p['ORDER_POOL_CAP'])
        s.active = [{'tier': 'small', 'bond': 200, 'reward': 1400, 'deadline': 180}]
        s.buy_box(0)
        self.assertGreater(s.paused_seconds, 0)
        self.assertEqual(s.active[0]['deadline'], 180)


if __name__ == '__main__':
    unittest.main()
