# <img src="assets/smile.svg" width="32" alt=""> X 单 GIF 助手

[English](README.md) · **简体中文**

在 X（Twitter）上右键一张动图，单独保存为表情包、高清 GIF 或原画 MP4。即使一条帖子里有多张动图，也只处理你选中的那一张。

适用于桌面版 Chrome 116 及以上版本。扩展使用 Manifest V3，转码在浏览器内完成，无需安装本地程序或配置服务器。

<p align="center">
  <img src="docs/menu.webp" alt="右键菜单示例，保留复制 GIF 地址并提供三种保存格式" width="52%">
  <img src="docs/settings.webp" alt="扩展设置中可选择下载位置、切换语言和开启短视频" width="43%">
</p>

## 安装

1. 在本仓库点 **Code → Download ZIP** 并解压，或使用 Git 克隆仓库。
2. 打开 `chrome://extensions/`，开启右上角的**开发者模式**。
3. 点击**加载已解压的扩展程序**，选择直接包含 [manifest.json](manifest.json) 的文件夹。
4. 刷新已打开的 X 标签页。建议把扩展固定到 Chrome 工具栏，方便更改下载位置。

更新时保留原安装目录，替换文件后在扩展管理页点击**重新加载**，再刷新 X。

## 保存一张动图

在 `x.com` 或 `twitter.com` 上，将鼠标放到想保存的那张 GIF 上并右键。X 的「复制 GIF 地址」仍可使用，在旁边的扩展菜单里选择保存格式即可。

| 格式 | 输出 | 适合 |
| --- | --- | --- |
| 表情包 | 循环 GIF，最多 950 KB | 聊天分享、收藏表情 |
| 高清动图 | 循环 GIF，最多 4.5 MB | 保留更多细节和动作 |
| 原画 MP4 | 直接下载可用的 MP4，优先选择高码率版本 | 保留完整视频、后续剪辑 |

X 上的 GIF 通常以静音循环视频播放。选择 GIF 时，扩展会自动调整分辨率、帧率和颜色数量，输出无限循环的 GIF89a。若仍然超出上限，会提示失败。是否自动播放或允许收藏为表情，取决于接收端应用和设置。

- 按住 **Shift** 再右键，可临时跳过扩展菜单。
- 要处理普通视频，请在扩展里开启**支持普通短视频**。新安装默认关闭。
- 转 GIF 最多截取前 **12 秒**，源视频不得超过 **45 MB**。直接保存 MP4 不受这两项限制。
- 同一页面里的任务依次处理。转换时请保留原标签页，等右下角出现保存结果再关闭。

## 下载位置

默认使用 Chrome 的下载目录。要保存到其他位置，点击扩展图标，在**下载位置**一栏点**选择文件夹**，再通过系统窗口选择并允许写入。也可以在**使用指南**里选择。两档 GIF 和 MP4 共用这个位置。

- **更改**可切换到另一个目录。取消选择会保留原设置。右侧的回转箭头可恢复浏览器默认下载目录。
- **授权**表示 Chrome 记得目录，但需要你再次允许写入。点击授权即可继续使用原目录。下载时遇到此提示，及时确认即可继续本次保存。
- 自选文件夹由扩展直接写入，文件可能不会出现在 Chrome 的下载记录中。重名文件会自动加上 ` (1)`、` (2)` 等序号。
- 旧版设置的相对子文件夹会继续生效，直到在本机选择新位置或恢复默认。

## 常见问题

**右键后没有菜单，或找不到视频地址？**

先确认扩展已启用并刷新页面。在引用帖、轮播卡片或灯箱里，可以先播放目标媒体，再右键。扩展需要找到对应的完整 MP4，无法确认目标时请重试。

**目录明明选过，为什么还提示无法访问？**

如果显示「授权」，先允许写入。若目录已经移动、删除，或浏览器拒绝访问，请点「更改」重新选择，也可以恢复默认目录。扩展不会在没有授权时悄悄把文件保存到别处。

**指南里的示例能下载吗？**

示例用于预览菜单和查看格式说明。实际下载请前往 X 页面操作。

## 权限与隐私

| 范围 | 用途 |
| --- | --- |
| `x.com`、`twitter.com` | 在页面内解析帖子媒体信息、识别右键目标，并显示菜单和进度 |
| `video.twimg.com` | 获取选中的视频 |
| `downloads` | 使用 Chrome 默认下载目录并跟踪下载状态 |
| `storage` | 保存语言和短视频偏好，以及临时下载状态 |
| `offscreen` | 为 GIF 下载创建和释放临时 Blob 地址 |

扩展在页面内存中暂存帖子 ID、作者名和媒体链接。视频从 X 的媒体服务器获取，解码与压缩在本机完成，不会将媒体上传到开发者服务器。自选文件夹的句柄保存在扩展本机的 IndexedDB 中，不随账号同步。语言和短视频偏好可通过 Chrome 同步。

## 开发

源代码可直接加载，无需构建。界面支持简体中文、繁体中文、英语、日语、韩语和西班牙语。

| 文件 | 职责 |
| --- | --- |
| [inject.js](inject.js) · [content.js](content.js) | 匹配帖子媒体、定位播放器、处理右键操作和转码队列 |
| [lib/encoder.js](lib/encoder.js) | 抽帧、调色板量化和体积控制 |
| [background.js](background.js) · [offscreen.js](offscreen.js) | 获取视频、保存文件和管理临时资源 |
| [lib/save-folder.js](lib/save-folder.js) | 目录选择、授权和本机存储 |
| [popup.html](popup.html) · [guide.html](guide.html) | 扩展设置和交互指南 |

在仓库根目录运行以下命令，可从当前提交打包扩展，排除文档、截图和 Git 元数据。

```sh
git archive --format=zip --output=x-gif-wechat.zip HEAD -- \
  manifest.json THIRD_PARTY_LICENSES.txt _locales assets icons lib \
  background.js content.js inject.js offscreen.html offscreen.js \
  popup.html popup.css popup.js guide.html guide.css guide.js ui.css
```

GIF 编码使用 [gifenc 1.0.3](https://github.com/mattdesl/gifenc)，许可证见 [第三方许可声明](THIRD_PARTY_LICENSES.txt)。
