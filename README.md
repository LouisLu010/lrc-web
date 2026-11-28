# Classic · Web 暗房

一个可在浏览器中运行的本地照片工作台，使用 React、TypeScript、Vite、Canvas 和 IndexedDB。提供 Lightroom Classic 风格的三栏编辑与胶片带工作流，照片不上传到服务器。

**这是独立实现的可用初版，尚未达到 Lightroom Classic 的完整功能或逐像素成像一致性。** 按需求不包含地图和联机拍摄。

## 启动

建议使用 Node.js 24 LTS。

```sh
npm ci
npm run dev -- --port 5173
```

打开 `http://localhost:5173`。生产构建运行 `npm run build`，生成的 `dist` 目录可通过静态 HTTP 服务访问。运行 `npm run preview` 可预览生产构建。

请使用 localhost 或 HTTPS；导入文件的内容校验需要安全浏览器环境。应用不需要 API Key，也不会连接图片生成服务。

## GitHub Pages

在线地址：<https://louislu010.github.io/lrc-web/>。

推送到 `main` 后，`.github/workflows/pages.yml` 会安装依赖、运行单元测试、构建并部署。仓库的 Settings → Pages → Build and deployment 使用 GitHub Actions。构建路径自动采用 Pages 提供的站点子路径，样片与静态资源会随之适配。

本机检查相同部署路径：

```sh
npm run build -- --base=/lrc-web/
npm run preview -- --base=/lrc-web/ --port 4173
```

打开 `http://localhost:4173/lrc-web/`。在线站点的照片和修改仍保存在访问者自己的浏览器中，不会写入 GitHub 仓库，也不会自动迁移本机 localhost 目录。

## 当前可用功能

| 模块 | 已实现 |
| --- | --- |
| 图库 | 多文件导入、拖放导入、内容去重、网格与胶片带、单选/多选/范围选择、星级、留用/排除、颜色标签、关键字、EXIF、搜索、排序、收藏夹 |
| 修改照片 | 非破坏性曝光、对比度、高光/阴影、白/黑色阶、色温/色调、饱和度/自然饱和度、黑白、清晰度、去朦胧、锐化、暗角、颗粒、点曲线、HSL 分色、预设、亮度分析自动调整 |
| 裁剪与蒙版 | 自由及固定比例裁剪、旋转、翻转、拉直、径向/线性蒙版、局部曝光/色温/饱和度、蒙版反转 |
| 编辑管理 | 历史、撤销/重做、前后比较、复制/粘贴设置、多图同步、自动保存和刷新恢复 |
| 导出 | JPEG、PNG、WebP、质量、尺寸、文件名后缀、文字水印、多图 ZIP |
| 画册 | 标题、单张/双张/四张布局、页面排序、全册打印及浏览器保存 PDF |
| 幻灯片 | 手动切换、定时播放、间隔设置、暂停、全屏 |
| 打印 | 联系表、A4/Letter、列数、页边距、标题/文件名，输出实际编辑后的照片 |
| Web | 深色/浅色画廊、标题、大图查看、内嵌照片的独立 HTML 下载，可离线打开 |

## 与 Lightroom Classic 的差异

- 输入支持 JPEG、PNG、WebP、GIF 静态画面。**不支持相机 RAW、DNG、TIFF、HEIC 解码**，请先转换；不是 RAW 开发引擎。
- 自研像素处理算法与 Adobe Camera Raw 不同；没有 Adobe 配置文件、相机/镜头校正数据库、XMP 或 `.lrcat` 目录兼容。
- 尚未实现 AI 降噪、生成式移除、修复画笔、主体识别蒙版、HDR/全景合成、透视校正、色彩分级、印刷 ICC 软打样、出版商集成及完整的目录管理功能。
- 当前蒙版为柔边径向及纵向线性渐变，不包含画笔、自动对象识别或自由旋转线性渐变。
- 曲线使用线性插值；锐化、颗粒、清晰度属于浏览器实现。不同输出尺寸下这些空间效果可能有细微差别。
- 预览最大长边为 1400 px；原尺寸导出保留裁剪尺寸。为控制浏览器内存，输出限制为 3200 万像素、单边 16384 px，超限会明确报错，可选择较小导出尺寸。
- 输出使用浏览器的 sRGB 图像处理，不保留原始 EXIF，不提供 16 位导出、广色域专业色彩管理或 Adobe 数值一一对应。
- 画册和打印通过浏览器打印对话框完成；保存 PDF 需要在对话框选择“保存为 PDF”。Web 模块生成 HTML 文件，不自动发布到互联网。
- 当前只有本机浏览器存储，没有账号同步、独立目录备份/恢复或云端保存。清除站点数据、换浏览器或换站点端口都会影响目录访问。关闭前请确认“已保存到本地”；浏览器崩溃或强制终止时不能保证未提交的修改已经落盘。
- 目前验证以 Chromium 为主；其他浏览器、大规模图库、专业打印机和各种相机文件需要继续测试。

## 操作

默认带有 2 张生成摄影样片，方便立即尝试。样片没有相机 EXIF，界面显示未提供，不编造设备信息。

点击“导入照片…”或把文件拖到窗口。双击图库照片进入修改；右侧调整会自动保存，双击滑块标签可归零。裁剪时在照片上框选，然后点击“完成裁剪”。复制设置或多选照片后“同步设置”可进行批量调整。

在小屏幕上，右上方的面板按钮打开调整抽屉；画册等模块的设置位于预览下方。建议桌面浏览器进行精细调色。

| 快捷键 | 操作 |
| --- | --- |
| G / D | 图库 / 修改照片 |
| R | 裁剪 |
| Y 或反斜杠 | 前后对比 |
| 左/右方向键 | 切换照片 |
| 0–5 | 星级 |
| P / X / U | 留用 / 排除 / 取消标记 |
| ⌘ / Ctrl + Z | 撤销 |
| ⌘ / Ctrl + Shift + Z | 重做 |
| ⌘ / Ctrl + C / V | 复制 / 粘贴调整 |
| ⌘ / Ctrl + A | 选中当前集合 |
| ⌘ / Ctrl + 点击 | 多选 |
| Shift + 点击 | 范围选择 |

## 验证与代码

```sh
npm test
npm run test:coverage
npx playwright install chromium
npm run test:e2e
npm run build
```

单元测试覆盖像素算法、导入校验、EXIF、目录事务、历史和导出。Playwright 测试实际导入、像素变化、撤销、刷新恢复、下载文件解码、ZIP、负数输入、切图并发、打印、幻灯片和离线画廊。浏览器测试临时产物位于 `/tmp/lrc-qa/test-results`。

- `src/lib/image-engine.ts`：像素处理、几何变换、直方图和图像编码。
- `src/lib/catalog.ts` / `storage.ts`：导入、历史、IndexedDB。
- `src/hooks/useCatalog.ts`：保存队列和目录状态。
- `src/components/`：编辑、图库、发布模块和共享控件。
- `e2e/`：编辑、发布及回归测试。
- `output/imagegen/`：用户指定 `gpt-image-2.6-sunburst` 模型生成的参考设计与提示。
- `public/samples/`：生成样片；来源说明在 `docs/asset-notes.md`。

设计依据包括 Adobe 的 Workspace basics 与 Develop module 公开文档。项目与 Adobe 无隶属关系，不包含 Adobe 源码、专有算法、标志或商业素材。
