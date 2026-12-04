# MoonBeam Plugins Registry（月光社区插件索引仓库）

[MoonBeam（月光）](https://github.com/yelle233/MoonBeam) 的社区插件中央索引仓库。插件源代码与 `.zip` 安装包由各插件开发者在自己的 GitHub 仓库中独立维护，本仓库仅负责轻量登记与自动聚合索引。

## 架构说明

1. **轻量登记 (`plugins.json`)**：仅记录每个插件的 `id` 与 GitHub `repo`（可选 `subdir` / `tags`）。
2. **Issue 自动提交 (`.github/workflows/submit-plugin.yml`)**：开发者通过 [提交插件 Issue](https://github.com/yelle233/MoonBeam-Plugins/issues/new?template=submit-plugin.yml) 填写仓库地址后，工作流会自动拉取远端 `manifest.json` 校验并生成收录 PR。若 Issue 作者与触发者都在 [`trusted-authors.json`](./trusted-authors.json) 白名单内，PR 将自动合并上线；外部提交则保留 PR，等待维护者人工审核合并。
3. **定时聚合索引 (`.github/workflows/sync-registry.yml`)**：每 6 小时自动同步各插件仓库的 `manifest.json`、最新 Release `.zip` 资产、Star 数与更新时间，生成客户端直连读取的 [`registry.json`](./registry.json)。
4. **客户端直装与兜底**：MoonBeam「设置 → 插件市场 → 社区市场」默认读取本仓库 `registry.json`（并内置 jsDelivr CDN 回退），也支持直接粘贴任意 `owner/repo` 或 GitHub 仓库链接免审核测试安装。

## 插件仓库要求

开发者只需维护一个公开的 GitHub 仓库，包含：

```text
my-moonbeam-plugin/
├── manifest.json   # 必填：id, name, version, description, author, permissions
├── main.js         # 必填：插件入口脚本（或 manifest.main 指定的路径）
└── styles.css      # 可选：自定义样式表（manifest.styles 指定）
```

> 推荐在 GitHub Releases 发布包含上述文件的 `.zip` 压缩包（客户端将优先整包下载 `.zip`；若未发布 Release，客户端也会回退拉取仓库中的 `manifest.json` / `main.js` / `styles.css`）。

## 本地校验与生成

```bash
node scripts/validate-manifest.mjs plugins.json
node scripts/build-registry.mjs
```
