# ADR-0004: 用 Node 参考实例做响应级对等测试

- 状态：已采用
- 日期：2026-11-30

## 背景

重写要求是「行为不变」：同一份 `data/*.json`、同一批客户端（Flutter / 小程序 / Web）
必须得到逐字节兼容的响应。只靠 Rust 单元测试无法证明这一点，因为真正的规格是
`trash/trash.js` 里 5800 行既有行为——中文报错文案、状态码、字段顺序之外的一切细节、
Cookie 属性、CORS 头、缓存头、限流窗口。

## 决策

保留 Node 服务作为**可执行的规格**，用一层薄薄的对比工具同时请求两个实现：

- `devtools/parity/compare.mjs` —— 无状态 GET 用例（`spec.json`），逐字段比较 JSON，
  忽略天然易变的字段（`id`、`createdAt`、`date`、`token`、`exp` 等）。
- `devtools/parity/flows.mjs` —— 有状态流程（注册 → 登录 → 改名 → 生日 → 登出 → 注销），
  两边各用自己的账号（`parityA` / `parityB`），比较前把昵称与手机号归一化。
- `devtools/parity/run-parity.ps1` —— 一键：构建 Rust、用临时数据副本启动 10203、
  跑对比、停服务。

隔离方式：Node 侧整份复制 `trash/` 目录（`DATA_DIR` 在 `trash/trash.js:36` 写死为
`__dirname/data`，无法用环境变量覆盖），Rust 侧用 `DATA_DIR` 指向另一份 `data` 副本。
两份副本来自同一个快照，因此任何响应差异都只能来自实现差异。

## 后果

- 差异被压缩成一行 `path: a vs b`，回归成本极低；CI/本地都能跑。
- 外部依赖（GLM、ShowAPI、APNs）在无密钥时两边都返回 503，这本身就校验了降级路径。
- 对比工具不是规格的来源：任何「两边都错」的行为仍需对照产品预期判断；Node 只是
  当前线上行为的基准。
- 新增路由时必须同时补 `spec.json` 用例，否则覆盖率会悄悄退化。