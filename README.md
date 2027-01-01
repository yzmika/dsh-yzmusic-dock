# dsh-yzmusic-dock 椰梓音乐

DeepSeek Harness 音乐插件：输入框表情按钮右边多一个蓝色音符按钮，点开是悬浮音乐播放器。

## 功能

- 导入本地 mp3（点面板右上角「＋ 导入音乐」或把 .mp3 拖进面板）
- 歌单搜索（歌名 / 歌手，不区分大小写，Esc 清空）
- 排序：默认顺序 / 歌名 A→Z / 歌名 Z→A / 最近添加
- 删除两步确认（点 × 变「确认」，3 秒内再点才删）
- 播放 / 暂停、进度条、上一首 / 下一首、单曲循环
- 导入的歌存在 `uploads/`（可写时），同时在本机 IndexedDB 留一份备份
- `assets/` 里放了两首示范 mp3（`k448.mp3`、`bedtime.mp3`），目前没有在代码里预载，可以先忽略或删掉

## 安装（以 DSH 为例）

把整个目录放进 DSH 的 web profile，然后在 DSH 里启用：

```bash
# 插件目录放在 DSH 的 web profile 下（本机路径示例）
# ~/.dsh/profiles/web/dsh-yzmusic-dock
# 重启/刷新 DSH web，音乐按钮会出现在输入框工具行
```

`package.json` 里的 `dsh` 字段负责声明客户端 bundle 与宿主的 `cordis.patch.yml`。

## 上传自己的 GitHub

在插件目录里执行（把 `<你的用户名>` 换成你的 GitHub 账号）：

```bash
cd ~/.dsh/profiles/web/dsh-yzmusic-dock
git init -b main
git add .
git commit -m "feat: dsh-yzmusic-dock 音乐插件"
git remote add origin https://github.com/<你的用户名>/dsh-yzmusic-dock.git
git push -u origin main
```

先去 GitHub 网页右上角 + → New repository，仓库名填 `dsh-yzmusic-dock`，**不要**勾选 Initialize with README，创建后复制上面的 `git remote add` 地址。推送时会要求你输入 GitHub 用户名和 Personal Access Token（密码栏）。

## 许可

MIT
