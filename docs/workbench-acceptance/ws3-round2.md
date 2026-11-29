# 工作台第二轮验收：项目交付流程

- 仓库 `gy9037/fruit-machine-orders`
- 事项 [#314](https://github.com/gy9037/fruit-machine-orders/issues/314)
- 目标分支 `workbench/acceptance-ws3`

```mermaid
stateDiagram-v2
    state "隔离开发会话交付并回写验证证据" as Delivery
    state "工作台创建候选 PR" as Candidate
    state "统筹核对实际内容、完整 head SHA 和目标分支" as Review
    state "用户确认当前版本" as Confirm
    state "合并已批准的候选版本" as Merge
    state "工作台关闭 Issue" as Close
    state "接续下一项" as Next

    [*] --> Delivery
    Delivery --> Candidate: 工作台读取交付文件并核对改动范围
    Candidate --> Review
    Review --> Delivery: 核对发现需返修
    Review --> Confirm: 核对通过并提交确认
    Confirm --> Delivery: 用户要求返修
    Confirm --> Review: 候选提交或目标分支变化，重新核对
    Confirm --> Merge: 用户批准当前完整 head SHA 和实际目标分支
    Merge --> Close: 合并结果核实
    Close --> Next
    Next --> [*]
```
