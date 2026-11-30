# 联机房间云端设置

## 启用

1. 更新游戏网页的运行文件。此功能改动了 `mode/doudizhu.js`、`noname/game/index.js`、`noname/init/index.js`、`noname/library/index.js` 和 `noname/ui/create/menu/pages/startMenu.js`。线上有其他功能分支的改动时，先合并分支，再用合并后的文件更新网页。
2. 用本仓库的 `lobby/dist/cli.cjs` 覆盖现有大厅项目里的 `dist/cli.cjs`。覆盖后重启大厅。沿用现有的大厅启动命令和 WebSocket 地址。
3. 网页重新加载后，进入「联机大厅 → 创建房间」。在「模式」「武将」「卡牌」里设置规则，回到「模式」点「保存联机设置到云端」。看到保存成功即可建房。

保存会一次发布各联机模式的本机房间规则，包括武将包、禁用武将、「仅点将可用」、卡牌包、禁用卡牌和智斗三国自定义将池。大厅玩家都可以保存。大厅给配置记录一个递增的版本号（`revision`）：其他设备进入大厅时、或有人保存时，发现版本号变化就把云端配置写入本机，并刷新菜单。版本号没变时不会覆盖本机改动。点「启」建房时，房间按本机当前设置创建（例如云端是 8 人、本机刚改成 5 人，就按 5 人开）。单机偏好留在本机，房内临时调整的模式规则只作用于当前房间。

默认保存到大厅工作目录的 `room-settings.json`。重启时从该文件恢复。需要指定存放位置时，将 `NONAME_ROOM_SETTINGS_FILE` 设为大厅进程有写权限的文件路径。

## 手机

手机浏览器打开更新后的游戏页面、连接同一个大厅，创建和加入房间都会自动使用房间配置。与游戏版本兼容的旧安卓 App 可以直接加入房间。旧安卓 App 需要导入一次「云端建房」扩展（当前 2.0.0），才能自动加载云端配置、并按本机设置建房。已装过 1.0.0 的设备重新导入覆盖即可。

1. 取得 `noname-cloud-room-android.zip`（用本仓库 `mobile/cloud-room-settings/` 下的 `extension.js` 和 `info.json` 直接打成 ZIP，两个文件放在 ZIP 根目录；或从 [GitHub Release](https://github.com/shimu-huang666/noname-android-releases/releases/latest) 下载），保留 ZIP 压缩包。
2. 在安卓 App 的单机界面打开「选项 → 扩展 → 获取扩展 → 导入扩展」，选择 ZIP 后点「确定」。
3. 等待导入成功并自动重启。连接联机大厅后，若云端配置有更新会弹出一次提示。旧版菜单是连接前创建的，界面显示要重启 App 才更新，但建房读取的已经是同步后的本机配置。

旧版 App 只能加载云端配置，不能保存到云端；需要保存时请用网页或新版客户端。

## 构建大厅运行文件

在仓库根目录运行以下命令。大厅部署沿用现有的 `ws` 依赖。

```powershell
npx esbuild@0.25.12 lobby/src/cli.ts --bundle --platform=node --format=cjs --target=node20 --external:ws --outfile=lobby/dist/cli.cjs
```
