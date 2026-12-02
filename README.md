# dsh-tencent-meeting-market

一份手工维护的 DeepSeek Harness 插件索引。装上它，「插件 → 发现」里会多出一个市场源，里面是腾讯会议等经挑选的插件。

索引本体是公开的静态 JSON：

```
https://ikevss.github.io/dsh-tencent-meeting-market/index.json
```

**不想装这个包也行**：直接打开 DSH 的「插件 → 发现」，把这个地址手动添加进去，效果一样。这个 npm 包只是省掉手动添加这一步。

## 装法

```bash
dsh plugin --profile desktop add dsh-tencent-meeting-market
```

或者在 DSH 的「插件」页里添加插件，填包名 `dsh-tencent-meeting-market`。

装完重启 DSH（或等热重载生效），「插件 → 发现」里会多出一个市场。

## 它做什么、不做什么

**做**：把索引地址加进你已配置的市场源；顺带打开 DSH 的「自定义插件市场」开关（如果还没开）。

**不做**：不联网抓取、不替你安装任何插件、不替你做选择、不碰你的其他配置。

索引里的每个条目都写明了它从哪装（npm 还是 Git）、需要哪个 DSH 版本，你点安装时才走 DSH 自己的安装流程，它自己带审批。

## 关掉之后

关掉这个插件，只会让它自己加的索引留在原地——它不删你的任何插件。想彻底移除，去「插件 → 发现」里把那个市场源删掉。

## 索引里有什么

| 插件 | 做什么 |
| --- | --- |
| [腾讯会议](https://github.com/ikevss/dsh-tencent-meeting) | 在 DSH 里管腾讯会议，并用你自己的模型生成六份会后文档 |
| [开放插件市场](https://dshopen.org/) | 官方维护的大市场，1500+ 插件 |

两份索引可以同时存在，Discover 会分别列出。

## 索引怎么来的

`scripts/build-index.mjs` 从 npm registry 和 GitHub API 实拉版本号、发布时间、star 数、下载量，不手写。

```bash
git clone https://github.com/ikevss/dsh-tencent-meeting-market.git
cd dsh-tencent-meeting-market
GITHUB_TOKEN=xxx node scripts/build-index.mjs --out .
```

生成物是 `index.json` 和 `icons/`（图标按内容 sha256 命名，和 dshopen.org 同一约定）。改完跑一次就行，CI 不自动跑——索引更新的时机由人决定。

这个脚本只在仓库里，不进 npm 包：装插件的人只需要索引，不需要生成器。

## 格式

用的是 DSH 的插件市场索引格式 1：`@deepseek-ai/dsh-plugin-market-index` 定义，DSH 自带的校验器会验。

## 许可

MIT。
