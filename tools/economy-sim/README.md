# M1 经济模拟器

> **历史规则模型**：本目录的 `config.json` 与 `results/` 对应 `m1-economy-1` 八果映射（铃铛→梨等）。现行游戏配置是 `config/m1.config.json` 的 `m1-economy-2`（#83 第 1 项／#103 四果单果与果篮），规则见 `docs/plan/02-economy.md` §2.4；新旧对比的固定种子断言在 `tests/fruit-basket-sim-103.test.ts`。本模型未按四果规则重跑。

这是 [02-economy.md](../../docs/plan/02-economy.md) 的配套模型，不是游戏实现。它用同一组参数计算奖励换算、24 格 RTP、订单账本、箱子期望和资金周转，并跑固定种子的经营轨迹。

## 运行

需要 Python 3.11+，无第三方依赖。

```bash
cd tools/economy-sim
python3 sim.py --check                 # 手算断言与配置边界
python3 test_model.py                  # 10 组守恒／边界单元测试
python3 sim.py --sessions 1500 --draws 200000 --output results
```

`--output` 会写 `report.md`、`report.json`、`sessions.csv`、`cash-trajectories.csv`、`raw-draws.csv`、`sample-traces.csv`。`results/` 是 2026-10-19 用 1500 条轨迹、每组 200,000 次抽样生成的固定种子结果，供文档引用；不是试玩证据。R4 模拟基于 B 垫付台账；若用户选 A 简单校准，恢复相关指标需重跑。

## 边界

- `config.json` 全部数值是 `[项目设定]`／`[提案]`，不是原厂概率，也不是用户已批准参数。
- RTP 是基础水果回收价值，不含订单溢价、箱子、组件未来用途或试玩体验。
- 模拟验证的是模型内部一致性和敏感性，不验证“好玩”“平衡”或长期留存。
- 修改参数后必须重跑 `--check` 和 `test_model.py`，并更新 02-economy.md 中被引用的结果表。
