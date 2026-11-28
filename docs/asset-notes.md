<spec-entry category="design" keywords="image-generation,photography,classic-ui" date="2026-11-28" source="output/imagegen/classic-concept-prompt.txt:1">

本项目图片使用用户指定的提供商与模型生成。实际模型标识为 `gpt-image-2.6-sunburst`，由提供商模型列表确认。没有在应用代码中加入图片生成接口、凭据或上传照片流程。

最终产物：

- `output/imagegen/classic-concept.png`：完整主屏视觉参考，1536 × 1024。
- `public/samples/alpine.jpg`：阿尔卑斯山湖泊示例照片，1536 × 1024。
- `public/samples/coast.jpg`：意大利海岸示例照片，1536 × 1024。

最终提示全文分别保存在 `output/imagegen/classic-concept-prompt.txt`、`output/imagegen/alpine-prompt.txt`、`output/imagegen/coast-prompt.txt`。样片是生成摄影图像，无真实相机 EXIF，不应伪造设备、镜头或曝光信息。

生成方式：先调用 imagegen skill 的 bundled CLI；该服务返回图片 URL，而脚本要求 base64，导致成功响应无法由脚本保存。随后通过同一指定模型的图片生成 HTTP API 获取 URL 并下载，以 Pillow 验证并存储为真实 PNG / JPEG。没有修改 skill 脚本，也未切换模型。凭据仅通过 getpass 输入进程，未写入文件。

已对全部 3 张输出使用 view_image 检查：主屏布局完整、图像正常、样片无水印、无多余文字。设计参考中的生成文字瑕疵使用规范中文修正；参考含 7 张胶片缩略图，应用实际仅提供 2 张样片，目录计数必须反映真实数据。参考中的相机信息仅为设计示意，不进入样片元数据。

</spec-entry>
