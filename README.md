# RE: Enhanced Image Viewer

基于 Enhanced Image Viewer v6.21 修改的 Chrome 图片查看扩展（Manifest V3）。在浏览器中直接打开图片时，用一个可缩放、平移、旋转、翻转的查看器替换 Chrome 自带的图片页面，并为 Reddit、X、Pixiv 等站点内嵌的图片提供同样的操作。

与原版相比，这个版本：

- 界面只保留简体中文，去掉了 `_locales` / `chrome.i18n`
- 用 `declarativeNetRequest` 屏蔽 `enhancedimageviewer.com` 的所有请求，扩展不再与原作者的站点通信
- 删除了更新日志页和联系页
- 修复了平移大图时的卡顿、"保持图片在窗口内"会把拖动过的图片弹回原位等问题
- 降低了内容脚本和 Service Worker 的空闲开销：没有适配规则的页面不读取设置、不轮询 DOM

## 功能

- **完整的图片查看器**：缩放、平移、90° 旋转、水平/垂直翻转、像素化显示（适合像素画和放大检查细节）、透明图片显示棋盘格背景
- **初始缩放与位置**：实际大小、填充窗口、仅大于窗口时填充；图片可停靠在九宫格的任一位置
- **背景**：纯色（可自选颜色，SVG 单独设置）或当前图片的模糊版本
- **右键菜单**："在当前标签页查看图片"以全屏覆盖层打开，不离开当前页面；"在当前标签页打开图片"直接跳转到图片地址
- **特殊图片**：`blob:`、`data:` 图片和 SVG 文档会转到扩展内置的查看页打开
- **原图重定向**：Google Photos、Google Drive、Bilibili 的缩略图链接自动跳转到原始尺寸；Reddit 的 `preview.redd.it` 预览图重定向到 `i.redd.it` 原图
- **站内增强**：以下站点的图片可直接在页面中使用查看器操作，每个站点可在设置中单独关闭
  - Reddit、Instagram、Pinterest、X、Pixiv、Fandom、Bilibili
  - 30 余个图片托管网站（imgbox、postimg、pixhost、imagebam、imx.to 等）
  - Danbooru、Gelbooru、Rule 34、Rule34Hentai、Fapello、ImageFap

## 安装

扩展未上架 Chrome 网上应用店，需要以开发者模式加载：

1. 下载本仓库（`git clone` 或 Code → Download ZIP 后解压）
2. 打开 `chrome://extensions`，开启右上角的"开发者模式"
3. 点击"加载已解压的扩展程序"，选择仓库根目录

适用于 Chrome 及其他 Chromium 内核浏览器（Edge、Brave 等）。

更新：拉取新代码后，在扩展卡片上点击刷新按钮，并刷新已打开的网页。

## 操作方式

### 鼠标

| 操作 | 增强模式（默认） | Chrome 默认模式 |
| --- | --- | --- |
| 左键单击 | 在适应窗口与实际大小之间切换 | 同左 |
| 左键拖动 | 平移图片 | 同左 |
| Alt + 左键拖动 | Chrome 原生行为（如拖出图片） | 同左 |
| 滚轮 | 缩放 | 垂直滚动 |
| Ctrl + 滚轮 | 垂直滚动 | 缩放 |
| Shift + 滚轮 | 水平滚动 | 同左 |
| Alt + 滚轮 | 旋转 | 同左 |

每种滚轮操作的方向都可以在设置中单独反转。

### 键盘

以下为默认按键，均可在设置页中重新绑定：

| 按键 | 动作 |
| --- | --- |
| `Q` / `E` | 逆时针 / 顺时针旋转 90° |
| `H` / `V` | 水平 / 垂直翻转 |
| `P` | 切换像素化显示 |
| `T` | 切换棋盘格背景 |
| `↑` `↓` `←` `→` | 移动视图 |
| `Esc` | 关闭图片覆盖层 |

## 设置

点击工具栏中的扩展图标，或在 `chrome://extensions` 中打开扩展的"选项"。设置保存在 `chrome.storage.sync`，登录同一 Chrome 账号的设备间会自动同步。

## 权限说明

| 权限 | 用途 |
| --- | --- |
| `<all_urls>` 主机权限 | 在所有图片页面和适配站点上运行内容脚本 |
| `contextMenus` | 图片右键菜单项 |
| `storage` | 保存设置 |
| `webNavigation` | 检测原图重定向目标，以及单页应用切换路由后重新注入脚本 |
| `scripting` | 向尚未加载内容脚本的标签页注入查看器 |
| `declarativeNetRequest` | Reddit 预览图重定向，屏蔽原作者站点 |

扩展不收集、不上传任何数据，也不发起统计或遥测请求。

## 开发

纯 JavaScript，无构建步骤、无依赖，Chrome 按仓库中的文件原样加载。

```text
manifest.json
rules.json              declarativeNetRequest 规则
src/
  defaults.js           所有运行环境共享的默认设置
  background.js         Service Worker：右键菜单、消息转发、原图重定向
  content/content.js    内容脚本：查看器引擎与各站点适配
  content/*.css         各站点的注入样式
  options/              设置页
  viewer/viewer.html    blob:/data:/SVG 图片的查看页
  tutorial/             首次安装时打开的教程页
```

修改后在 `chrome://extensions` 刷新扩展；改动内容脚本时还需刷新目标网页。

新增站点适配：简单的图片托管站只需在 `content.js` 的 `IMAGE_HOSTING_ROWS` 中加一行 `match` + `run`；需要独立开关的站点同时在 `defaults.js` 里加设置项、在 `options.js` 的站点列表里加复选框。

## 致谢与声明

本项目修改自 Enhanced Image Viewer 扩展 v6.21，感谢原作者。本仓库与原作者无关联，问题请在本仓库的 Issues 中反馈，不要联系原作者。

## 许可证

[MIT](LICENSE)
