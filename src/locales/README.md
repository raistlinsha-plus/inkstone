# 界面语言与维护

在设置里选择「语言 / Language」，切换后当前窗口立即更新。也可以跟随系统。系统按偏好顺序匹配支持的语言，中文按书写体系匹配简体或繁体。地区格式沿用系统设置。手动选择会保存在当前设备，同一应用的其他窗口也会收到变更。

界面语言和回答语言分别设置。切换界面语言不修改笔记、引用、模型名称、原文或凭据，也不触发翻译请求。图谱示例使用本机规则可识别的字段。永久删除时，按界面提示输入原样的「删除」，注意首字使用简体。该操作仍由后端核对。

## 维护文案

- `msg` 使用简体中文作为消息标识，在 [en.json](en.json) 保存英文。组件内的中英文文案也可以使用 `translate`。
- [ui.json](ui.json) 每行一个标识，依次为繁体中文、日语、韩语、西班牙语、法语、德语。相同简体中文有多个用途时，可用简体中文、制表符、英文组成上下文键。新增文案时保持六列完整。
- 纯数字占位使用 `{0}`、`{1}` 等。文件名、人名、原句等动态值放在标签外单独渲染，避免误改。保留快捷键、技术参数、示例与确认词。
- 运行 `npx vitest run src/i18n.test.tsx src/assistant/answerVisual.locale.test.ts` 检查系统匹配、切换、保留草稿、数字占位和题卡。更改长标签后另查小窗口、深色界面和键盘焦点。

## 版本说明

六种新增界面语言含本地工具辅助的翻译初稿和手工修订，仍需母语使用者校对。未覆盖的动态消息可能沿用英文或简体中文。故事有简体中文、繁体中文和英文版本，其他界面语言下使用英文故事。部分内置模板和后端提示仍沿用既有语言。

繁体初稿借助 [OpenCC](https://github.com/BYVoid/OpenCC) 的[离线 Python 实现](https://pypi.org/project/opencc-python-reimplemented/)转换。其余语言初稿借助 [M2M100 418M](https://huggingface.co/facebook/m2m100_418M) 的[量化版本](https://huggingface.co/jncraton/m2m100_418M-ct2-int8)，使用 [SentencePiece](https://github.com/google/sentencepiece) 和 [CTranslate2](https://github.com/OpenNMT/CTranslate2) 在本机处理应用文案。应用不包含这些开发工具或翻译模型权重。
